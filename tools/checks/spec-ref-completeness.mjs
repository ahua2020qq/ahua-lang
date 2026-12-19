#!/usr/bin/env node
// Ahua T09①：规范内部引用完整率检查器（D9 硬门槛之一："每条诊断码有定义、
// 每个非终结符有产生式或 deferred 标记、每个被引用符号有声明"）。
//
// 判定口径（写死，便于跨席对账）：
//   定义 = 出现在"定义形状"行里：`- `E_X` — 说明`、`| `E_X` | 说明 |`、`` `E_X`: ``、
//          或位于标题含"诊断码 / diagnostic / error code / registry"的注册表小节内；
//   引用 = 任何其它出现位置（含散文提及）；
//   区间引用 `C1–C8` 展开为端点 C1、C8（不误判为不存在的符号）；
//   E_* 码另认 schema/diagnostics.json 这类注册表（{registry, codes:[{code}]}）为权威定义源；
//   文法两条通道：围栏内 EBNF（`name <- ...`）与 Peggy 文件（.pegjs/.peggy，规则名行首无缩进）；
//   severity：FAIL = 结构性缺失（门槛不达标）；WARN = 可疑但不构成失败；
//   引用完整率只按 FAIL 判 100%，WARN 另计数不并入。
// 扫描文件类型：.md/.txt（符号通道）、.pegjs/.peggy（文法通道）、.json（注册表通道，仅含 "registry" 键者）。
// 退出码：0 = 无 FAIL；1 = 有 FAIL；2 = 用法/输入错误。
// 诊断输出与 ahuav 接口草案同构：{code,node_id,path,expected,actual,hint,fixable,patch_template}。
import fs from "node:fs";
import path from "node:path";
// AHUA_STABLE_AT=<ISO> 时输出件用同一时刻，便于台账快照跨重跑保持稳定（不冻结会每次改 bytes）。
const STABLE_AT = () => process.env.AHUA_STABLE_AT || new Date().toISOString();

const args = process.argv.slice(2);
function flag(name, dflt) {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : dflt;
}
const AS_JSON = flag("--json", null);
const LIST_MD = flag("--list-md", null);
const STRICT = args.includes("--strict");
const SHOW = args.includes("--show");
const VALUE_FLAGS = new Set(["--json", "--list-md"]);   // 带值的开关，其后继参数不得被当成扫描根目录
const ROOTS = [];
for (let i = 0; i < args.length; i++) {
  if (VALUE_FLAGS.has(args[i])) { i++; continue; }
  if (args[i].startsWith("--")) continue;
  ROOTS.push(args[i]);
}
if (!ROOTS.length) ROOTS.push("docs");

// 注册表小节必须显式带"注册表/registry/登记/表"这类口径词；只含"诊断码"三字的标题
// （如"引用了未注册诊断码"）不得把整篇散文免检为定义——这是 REF-REJECT-UNDEF-CODE 钉住的漏抓点。
const DIAG_HEAD_RE = /注册表|登记表|registry|error code|diagnostic\s*(code|registry|index)|检查项|规则表|门槛表/i;
const START_RE = /^\s*#\s*start\s*[:：]\s*([a-z][a-z0-9_]*)/;
// 区间引用展开后的合法规则名（C1–C8 → 端点 C1、C8）；缺此定义会让含区间写法的文件直接抛 ReferenceError。
const RULE_NS = /^[CDABM](?:[1-9]|10)$/;
const CODE_RE = /\b(E_[A-Z][A-Z0-9_]{2,})\b/g;
const SYMBOL_RE = /\b(C10|C[1-9]|D1[0-9]|D[1-9]|B1[0-9]|B[1-9]|M[1-9]|A[1-9]|T-[A-Z]+|OA[1-9]|RT-[A-Z])(?![0-9A-Za-z_])/g;
const RANGE_RE = /\b([CDABM])(\d+)\s*[–—]\s*([CDABM])(\d+)\b/g;
const DEF_SHAPE = /^\s*(?:[-*]\s+|\|)\s*(?:\*\*)?\s*`?\b(E_[A-Z][A-Z0-9_]{2,}|C10|C[1-9]|D1[0-9]|D[1-9]|B1[0-9]|B[1-9]|M[1-9]|A[1-9]|T-[A-Z]+)\b`?/;
const DEF_INLINE = /\b(E_[A-Z][A-Z0-9_]{2,}|C10|C[1-9]|D1[0-9]|D[1-9]|B1[0-9]|B[1-9]|M[1-9]|A[1-9]|T-[A-Z]+)\b\s*(?:[:=—-])\s*\S/;
const DEFERRED_ONE = /^\s*#\s*(?:deferred|DEFERRED|待补)\s*[:：]?\s*([A-Za-z_][A-Za-z0-9_]*)(?:\s*[—–-]\s*(.+))?$/;
const PROD_RE = /^\s*([a-z][a-z0-9_]*)\s*(?:<-|::=|=|→)\s*(.+)$/;
const GRAMMAR_INFO = /^(peg|grammar|ebnf|ahua-grammar|ahua)\b/i;
// 只列 PEG 运算符级别的常见名，不作为"业务非终结符"的免检名单（首版名单过宽，把夹具里的
// ident/body 当内置放过，导致 G_UNDECLARED_NONTERMINAL 漏抓——已由 REF-REJECT-MISSING-PROD 钉住）。
const BUILTIN = new Set(["ws", "comment", "eof"]);
// ---- Peggy (.pegjs/.peggy) 通道 ----
// 规范文法用 Peggy 写法：规则名行首无缩进独占一行，`=` 与延续的 `/` 分支缩进在下一行
// （`program\n  = _ header _ (_ item)* _ EOF`）。上面的 PROD_RE 是围栏内 EBNF 通道，
// 对这种形状抽出 0 条产生式 —— 即 M1 的文法分量此前根本没测到 normative 文法。
const PEG_RULE = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s*=(.*))?$/;
const PEG_CONT = /^\s*(?:=|\/)/;
const PEG_MARKER = /^\s*\/\/\s*(deferred|待补|start)\s*[:：]\s*([A-Za-z_][A-Za-z0-9_]*)(?:\s*[—–-]\s*(.*))?$/;
const PEG_REF_RE = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

// 逐字符清洗：先按 Peggy 语义剥掉字符串字面量与注释（顺序敏感——`url` 那行的字符串里含
// `//`，先剥注释会把后半行连同引用一起吃掉），再剥字符类，剩下的是运算符和规则名。
function pegClean(src) {
  let out = "", i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '"' || c === "'") { const q = c; i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } i++; out += " "; continue; }
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; out += " "; continue; }
    if (c === "[") { let j = i + 1; if (src[j] === "^") j++; if (src[j] === "]") j++; while (j < src.length && src[j] !== "]") { if (src[j] === "\\") j++; j++; } out += src.slice(i, Math.min(j + 1, src.length)).replace(/[A-Za-z0-9_]/g, " "); i = j + 1; continue; }
    out += c; i++;
  }
  return out;
}

const findings = [];
function emit(code, severity, file, line, expected, actual, hint) {
  findings.push({
    code, severity, node_id: `${file}:${line}`, path: `${file}#${line}`,
    expected, actual, hint, fixable: true,
    patch_template: `在 ${file} 第 ${line} 行附近补上声明/产生式，或把该符号标记为 deferred 并写明理由。`,
  });
}

function scanPeg(rel, lines) {
  const G = { defined: new Set(), order: [], edges: new Map(), deferred: new Map(), referenced: [], start: null, file: rel };
  const rhs = new Map(); // name -> {text, line}
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const mk = ln.match(PEG_MARKER);
    if (mk) {
      if (mk[1] === "start") { if (!G.start) G.start = mk[2]; }
      else G.deferred.set(mk[2], { line: i + 1, reason: (mk[3] || "").trim() });
      continue;
    }
    if (cur === null || !PEG_CONT.test(ln)) {
      const m = PEG_RULE.test(ln) && !/^\s/.test(ln) ? ln.match(PEG_RULE) : null;
      if (m) {
        const name = m[1];
        if (G.defined.has(name)) { emit("G_DUPLICATE_PRODUCTION", "FAIL", rel, i + 1, `非终结符 ${name} 只应有一个产生式`, `重复定义（首处第 ${rhs.get(name).line} 行）`, "删除重复规则或改名为不同非终结符。"); }
        G.defined.add(name); G.order.push(name);
        cur = { name, line: i + 1 };
        rhs.set(name, rhs.has(name) ? { text: rhs.get(name).text + " " + (m[2] || ""), line: rhs.get(name).line } : { text: m[2] || "", line: i + 1 });
        continue;
      }
    }
    if (cur !== null && PEG_CONT.test(ln)) { const r = rhs.get(cur.name); r.text += " " + ln; }
  }
  for (const [name, r] of rhs) {
    const cleaned = pegClean(r.text);
    const found = [];
    for (const m of cleaned.matchAll(PEG_REF_RE)) { G.referenced.push({ name: m[1], lhs: name, line: r.line }); found.push(m[1]); }
    G.edges.set(name, found);
  }
  return G;
}

const registries = [];
// 诊断码注册表（schema/diagnostics.json 形状：{registry, pattern, codes:[{code}]}）是 E_* 码的
// 单一权威定义源——schema/README 写死"CI 以该注册表对账（每条码有定义，M1）"。
// 只有在扫描范围内、且文本含 "registry" 键的 .json 才当注册表解析（避免把 examples/ 里故意
// 损坏的负例夹具误判成注册表解析失败）。
function loadRegistry(rel, text) {
  if (!/"registry"\s*:/.test(text)) return;
  let doc = null;
  try { doc = JSON.parse(text); } catch (e) {
    emit("R_REGISTRY_UNPARSEABLE", "FAIL", rel, 1, "注册表 JSON 应可解析", `JSON.parse 失败：${String(e.message).slice(0, 80)}`, "修复该文件语法；否则 E_* 码的完整性判定不成立。");
    return;
  }
  if (!doc || typeof doc.registry !== "string" || !Array.isArray(doc.codes)) return;
  const names = new Set(registries.map((r) => r.registry));
  if (names.has(doc.registry)) emit("R_REGISTRY_DUPLICATE", "WARN", rel, 1, `${doc.registry} 只应有一处权威注册表`, "同名注册表出现多次", "保留权威文件，其余改由引用。");
  let n = 0;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/"code"\s*:\s*"([^"]+)"\s*,?/);
    if (m) { const t = m[1]; if (!defs.has(t)) defs.set(t, []); defs.get(t).push({ file: rel, line: i + 1 }); n++; }
  }
  for (const c of doc.codes) {
    if (!c || typeof c.code !== "string") continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.code)) emit("R_REGISTRY_CODE_MALFORMED", "WARN", rel, 1, `注册表码 ${c.code} 应匹配命名规则`, "非法码名", "按注册表 pattern 更正。");
    if (!c.description) emit("R_REGISTRY_CODE_NODESC", "WARN", rel, 1, `${c.code} 应有描述`, "缺 description 字段", "补描述，否则诊断不可行动。");
  }
  if (n !== doc.codes.length) emit("R_REGISTRY_LINE_MISS", "WARN", rel, 1, `注册表声明 ${doc.codes.length} 条码`, `按行扫描到 ${n} 条 "code" 字段`, "注册表写法变更（如数组内联），需同步本脚本口径。");
  registries.push({ registry: doc.registry, file: rel, codes: n, version: doc.version || null });
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(md|txt|json|pegjs|peggy)$/i.test(e.name)) out.push(p);
  }
  return out;
}

const files = [];
for (const r of ROOTS) {
  const abs = path.resolve(r);
  if (!fs.existsSync(abs)) { console.error("输入路径不存在:", r); process.exit(2); }
  if (fs.statSync(abs).isFile()) files.push(abs);
  else walk(abs, files);
}
if (!files.length) { console.error("无可检查文件（根目录为空？）"); process.exit(2); }

// pass 1：收集定义、引用、文法产生式
const defs = new Map();   // token -> [{file,line}]
const refs = new Map();   // token -> [{file,line}]
const productions = new Map(); // 文件 -> {defined:Set, deferred:Set, referenced:[{name,file,line}]}
const grammarFiles = [];

for (const abs of files) {
  const rel = path.relative(process.cwd(), abs).replace(/\\/g, "/");
  if (/\.json$/i.test(abs)) { loadRegistry(rel, fs.readFileSync(abs, "utf8")); continue; }
  if (/\.(pegjs|peggy)$/i.test(abs)) {
    const G = scanPeg(rel, fs.readFileSync(abs, "utf8").split(/\r?\n/));
    if (G.defined.size || G.referenced.length || G.deferred.size) grammarFiles.push(G);
    else emit("G_EMPTY_GRAMMAR", "WARN", rel, 1, "文法文件应至少含一条产生式", "未解析到任何规则", "确认写法是否为 Peggy（规则名行首无缩进 + 缩进的 `=` 行）。");
    continue;
  }
  if (!/\.(md|txt)$/i.test(abs)) continue;
  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
  let inDiagHead = false, heading = "";
  let inGrammar = false, gramLang = "";
  const G = { defined: new Set(), order: [], edges: new Map(), deferred: new Map(), referenced: [], start: null, file: rel };

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^#{1,6}\s/.test(ln)) { heading = ln.replace(/^#+\s*/, ""); inDiagHead = DIAG_HEAD_RE.test(heading); }
    const fence = ln.match(/^\s*```+\s*([A-Za-z0-9_+-]*)\s*$/);
    if (fence) {
      if (!inGrammar && GRAMMAR_INFO.test(fence[1] || "")) { inGrammar = true; gramLang = fence[1]; continue; }
      if (inGrammar && fence[1] === "") { inGrammar = false; continue; }
    }
    if (inGrammar) {
      const sm = ln.match(START_RE);
      if (sm) { G.start = sm[1]; continue; }
      const dm = ln.match(DEFERRED_ONE);
      if (dm) { G.deferred.set(dm[1], { line: i + 1, reason: (dm[2] || "").trim() }); continue; }
      const p = ln.match(PROD_RE);
      if (p) {
        if (G.defined.has(p[1])) emit("G_DUPLICATE_PRODUCTION", "FAIL", rel, i + 1, `非终结符 ${p[1]} 只应有一个产生式`, `重复定义`, "删除重复产生式或改名为不同非终结符。");
        G.defined.add(p[1]);
        G.order.push(p[1]);
        const rhs = p[2].replace(/["'][^"']*["']/g, " ").replace(/#[^\n]*/g, "");
        const rh = [];
        for (const m of rhs.matchAll(/\b([a-z][a-z0-9_]{2,})\b/g)) { G.referenced.push({ name: m[1], lhs: p[1], line: i + 1 }); rh.push(m[1]); }
        G.edges.set(p[1], (G.edges.get(p[1]) || []).concat(rh));
      }
      continue;
    }
    // 注册表小节内的免检"定义"仍须是列表/表格行；散文提及不算定义。
    const listOrTable = /^\s*(?:[-*]\s+|\|)/.test(ln);
    const defShape = DEF_SHAPE.test(ln) || (inDiagHead && listOrTable && /\b(E_[A-Z][A-Z0-9_]{2,}|C10|C[1-9])\b/.test(ln));
    const defInline = DEF_INLINE.test(ln);
    const isDefHere = defShape || defInline;
    const toks = new Set();
    for (const m of ln.matchAll(CODE_RE)) toks.add(m[1]);
    for (const m of ln.matchAll(SYMBOL_RE)) toks.add(m[1]);
    // 区间引用展开为端点，但只接受"无前导零"的规则命名空间（C01 这类是探针/夹具 id，不是规范符号）
    for (const m of ln.matchAll(RANGE_RE)) {
      if (m[1] !== m[3]) continue;
      for (const t of [m[1] + m[2], m[3] + m[4]]) if (RULE_NS.test(t)) toks.add(t);
    }
    for (const t of toks) {
      const bucket = isDefHere ? defs : refs;
      if (!bucket.has(t)) bucket.set(t, []);
      bucket.get(t).push({ file: rel, line: i + 1 });
    }
  }
  if (G.defined.size || G.referenced.length || G.deferred.size) { G.file = rel; grammarFiles.push(G); }
}

// pass 2：判定引用完整性
for (const [tok, uses] of refs) {
  if (defs.has(tok)) continue;
  for (const u of uses) {
    const isCode = /^E_/.test(tok);
    emit(isCode ? "E_REF_UNDEFINED_CODE" : "E_REF_UNDEFINED_SYMBOL", STRICT ? "FAIL" : uses.length >= 2 ? "FAIL" : "WARN",
      u.file, u.line,
      `${tok} 应有定义行（注册表条目或 "- \`${tok}\` — 说明" 形状）`,
      `仅在散文/引用位置出现 ${uses.length} 次，全树无定义形状`,
      isCode ? "在诊断码注册表小节里补一行定义；或把该行改写为定义形状。" : "在检查项/决策表里补该符号的声明条目。");
  }
}
for (const [tok, ds] of defs) {
  const files_ = new Set(ds.map((d) => d.file));
  if (files_.size > 1) { const d = ds[1]; emit("E_SYMBOL_MULTIPLY_DEFINED", "WARN", d.file, d.line, `${tok} 只应有一处权威定义`, `在 ${files_.size} 个文件中各有一处定义形状（首处 ${ds[0].file}:${ds[0].line}）`, "保留权威定义，其余改为引用。"); }
}
for (const G of grammarFiles) {
  for (const r of G.referenced) {
    if (G.defined.has(r.name) || G.deferred.has(r.name) || BUILTIN.has(r.name)) continue;
    emit("G_UNDECLARED_NONTERMINAL", "FAIL", G.file, r.line, `非终结符 ${r.name} 应有产生式或 deferred 标记`, `被 ${r.lhs} 引用但既无产生式也无 deferred`, "补产生式，或写 `# deferred: ${r.name} — 理由`。");
  }
  for (const [name, d] of G.deferred) if (!d.reason || d.reason.length < 4) emit("G_DEFERRED_NO_REASON", "WARN", G.file, d.line, "deferred 标记应写明理由", "无理由文本（<4 字符）", "补充为何推迟与目标版本。");
  // 可达性只从入口判定：入口＝文法块内 `# start: X`，否则首条产生式。
  // 顶层规则天然无人引用，旧口径"凡未被引用即不可达"会把每个文法入口误报成死产生式。
  const start = G.start && G.defined.has(G.start) ? G.start : G.order[0];
  if (start) {
    const seen = new Set([start]);
    const q = [start];
    while (q.length) {
      const n = q.shift();
      for (const r of G.edges.get(n) || []) if (!seen.has(r) && (G.defined.has(r) || G.deferred.has(r))) { seen.add(r); q.push(r); }
    }
    for (const name of G.defined) if (!seen.has(name)) emit("G_UNREACHABLE_PRODUCTION", "WARN", G.file, 1, `非终结符 ${name} 应自入口 ${start} 可达`, `从入口 ${start} 不可达`, "确认是否为另一入口、补 start 标记，或删除死产生式。");
  }
}

const fails = findings.filter((f) => f.severity === "FAIL");
const warns = findings.filter((f) => f.severity === "WARN");
// M1 引用完整率的机器可读口径：分母＝扫描范围内出现过的被引用符号（散文/表格/文法引用各算一次），
// 分子＝其中有权威定义者的数量。只按 FAIL 判是否达 100%；WARN 单独计数，不并入完整率。
const refTokens = [...refs.keys()];
const refOk = refTokens.filter((t) => defs.has(t)).length;
const nt = { total: 0, defined: 0 };
for (const G of grammarFiles) {
  const all = new Set(G.referenced.map((r) => r.name));
  for (const name of all) { nt.total++; if (G.defined.has(name) || G.deferred.has(name) || BUILTIN.has(name)) nt.defined++; }
}
const structuralFails = fails.filter((f) => /^E_REF_UNDEFINED_(CODE|SYMBOL)$/.test(f.code) || f.code === "G_UNDECLARED_NONTERMINAL").length;
const summary = {
  tool: "spec-ref-completeness", node: process.version, at: STABLE_AT(),
  roots: ROOTS, strict: STRICT, files_scanned: files.length,
  tokens_defined: defs.size, tokens_undefined_refs: refTokens.length - refOk,
  grammar_blocks: grammarFiles.length,
  grammar_rules: grammarFiles.reduce((a, g) => a + g.defined.size, 0),
  diagnostic_registries: registries,
  completeness: {
    symbol_refs: { total: refTokens.length, defined: refOk, ratio: refTokens.length ? refOk / refTokens.length : 1 },
    grammar_nonterminals: { total: nt.total, defined: nt.defined, ratio: nt.total ? nt.defined / nt.total : 1 },
    structural_fails: structuralFails,
  },
  counts: { FAIL: fails.length, WARN: warns.length },
  reference_completeness: structuralFails ? "未达 100%" : "100%（在本次扫描范围内，另有 WARN " + warns.length + " 条）",
  findings,
};
if (AS_JSON) { fs.mkdirSync(path.dirname(path.resolve(AS_JSON)), { recursive: true }); fs.writeFileSync(AS_JSON, JSON.stringify(summary, null, 2) + "\n"); }
// —— --list-md：逐行清单（PM m-d42c09fb761e 第 5 条）。report_only：不作通过判据，只是后续修 docs 的输入。
if (LIST_MD) {
  const byFile = new Map();
  for (const f of findings) {
    const rel = String(f.node_id).split(":")[0];
    if (!byFile.has(rel)) byFile.set(rel, []);
    byFile.get(rel).push(f);
  }
  const lines = [
    `# docs 引用完整率逐行清单（report_only）`, "",
    `> 生成件：\`tools/checks/spec-ref-completeness.mjs\`；扫描面 ${ROOTS.join(", ")}（--strict=${STRICT}）；`,
    `> 本表**不作为任何通过判据**（PM 裁定 m-d42c09fb761e 第 5 条），只作后续修 docs 的输入。`,
    `> 判定行见 \`${AS_JSON || "(未出 JSON)"}\`：FAIL ${fails.length} / WARN ${warns.length} / 结构性缺失 ${structuralFails}。`, "",
    "| 文件 | 行 | 码 | 严重度 | 实况 | 修法 |", "| --- | ---: | --- | --- | --- | --- |",
  ];
  for (const [rel, fs2] of [...byFile].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const f of fs2.sort((a, b) => Number(a.node_id.split(":")[1] || 0) - Number(b.node_id.split(":")[1] || 0))) {
      const line = String(f.node_id).split(":")[1] || "-";
      const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\r?\n/g, " ").slice(0, 180);
      lines.push(`| \`${rel}\` | ${line} | \`${f.code}\` | ${f.severity} | ${esc(f.actual)} | ${esc(f.hint || f.patch_template || "")} |`);
    }
  }
  lines.push("", `共 ${findings.length} 行（FAIL ${fails.length} / WARN ${warns.length}）；无发现的行不列（未列出≠已核对，只是本次规则未命中）。`, "");
  fs.mkdirSync(path.dirname(path.resolve(LIST_MD)), { recursive: true });
  fs.writeFileSync(LIST_MD, lines.join("\n"));
  console.log("逐行清单 →", path.relative(process.cwd(), path.resolve(LIST_MD)).replace(/\\/g, "/"));
}
if (SHOW || !AS_JSON) for (const f of findings) console.log(`${f.severity.padEnd(4)} ${f.code.padEnd(26)} ${f.node_id}  ${f.actual.slice(0, 80)}`);
console.log(`扫描 ${files.length} 文件 / 文法块 ${grammarFiles.length}（产生式 ${summary.grammar_rules}）/ 注册表 ${registries.length} 份 / 符号引用完整率 ${summary.completeness.symbol_refs.defined}/${summary.completeness.symbol_refs.total} / 非终结符 ${nt.defined}/${nt.total}`);
console.log(`FAIL ${fails.length} / WARN ${warns.length} / 结构性缺失 ${structuralFails} / 判定 ${summary.reference_completeness}`);
console.log("JSON →", AS_JSON || "(未输出)");
process.exit(fails.length ? 1 : 0);
