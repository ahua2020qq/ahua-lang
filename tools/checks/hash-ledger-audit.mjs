#!/usr/bin/env node
// Ahua T09②：台账 / sha256 核验脚本。读 docs/file-hashes-*.md 这类哈希台账表，
// 逐行重算并输出差异清单（D9 硬门槛"交付物可核验"的执行件）。
//
// 台账表口径（本脚本据 decision-plan v0.2 修订项 9 的主张写死）：
//   列名识别：文件/file/path、sha256、bytes、codepoints、utf16_units、LF_count、行数/lines
//   计数定义：bytes=磁盘字节数；codepoints=String 迭代器计数；utf16_units=s.length；
//             LF_count="\n" 出现次数（不等于"行数"——若文件以 CRLF 结尾或有行尾换行差异，两者可差 1）
//   自引用行：台账文件指向自己 ⇒ 结构上不可能在写入那次为真（写入后哈希即变），
//             记 KNOWN-STALE（severity=WARN，附说明），不算 FAIL，但也不放行：
//             正确做法是自引用改由 commit/release note 外部记录（见 docs/file-hashes-*.md 抬头声明）。
// 退出码：0 = 无 FAIL；1 = 有 FAIL；2 = 用法/输入错误。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
// AHUA_STABLE_AT=<ISO> 时输出件用同一时刻，便于台账快照跨重跑保持稳定（不冻结会每次改 bytes）。
const STABLE_AT = () => process.env.AHUA_STABLE_AT || new Date().toISOString();

const args = process.argv.slice(2);
function flag(name, dflt) { const i = args.indexOf(name); return i > -1 ? args[i + 1] : dflt; }
const LEDGERS = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--json" || args[i] === "--root" || args[i] === "--gen" || args[i] === "--title" || args[i] === "--exclude") { i++; continue; }
  if (args[i].startsWith("--")) continue;
  LEDGERS.push(args[i]);
}
const AS_JSON = flag("--json", null);
const SHOW = args.includes("--show");
const ROOT = path.resolve(flag("--root", process.cwd()));
// --exclude：按路径子串（逗号分隔，不用正则以免注入）跳过登记件。
// 用途：门禁集（conformance/held-out/）冻结前实现方不得读取其内容，而核验哈希本身就要读字节
// ——被排除的行记 SKIP（不算通过），落实"不可评 ≠ 通过"。
const EXCLUDE = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--exclude") EXCLUDE.push(...String(args[i + 1] || "").split(",").map((s) => s.trim()).filter(Boolean));
const isExcluded = (p) => { const rel = p.replace(/\\/g, "/"); return EXCLUDE.some((g) => rel.includes(g)); };
let excludedRows = 0;
if (!LEDGERS.length) { console.error("用法: node hash-ledger-audit.mjs <台账.md ...> [--json out] [--root 仓库根] [--exclude 子串,子串] [--show]\n      node hash-ledger-audit.mjs <文件或目录 ...> --gen 输出台账.md [--title 标题]"); process.exit(2); }

const findings = [];
function emit(code, severity, node_id, expected, actual, hint, extra = {}) {
  findings.push({ code, severity, node_id, path: node_id, expected, actual, hint, fixable: true, patch_template: extra.patch || `按实测值更正该行；或把该行从台账移除（外部快照件不应由自己记账）。`, ...extra });
}
const COLS = {
  file: /^(文件|file|path|路径)$/i,
  sha256: /^sha256$/i,
  bytes: /^bytes$/i,
  codepoints: /^codepoints$/i,
  utf16: /^(utf16_units|utf16)$/i,
  lf: /^(lf_count|lf)$/i,
  lines: /^(行数|lines|line_count)$/i,
};
const strip = (s) => String(s || "").trim().replace(/^`|`$/g, "").replace(/\*\*/g, "").trim();
function measure(abs) {
  const b = fs.readFileSync(abs);
  const s = b.toString("utf8");
  let cp = 0; for (const _ of s) cp++;
  return {
    sha256: crypto.createHash("sha256").update(b).digest("hex"),
    bytes: b.length, codepoints: cp, utf16_units: s.length,
    LF_count: (s.match(/\n/g) || []).length,
    CRLF_count: (s.match(/\r\n/g) || []).length,
    split_lines: s.split(/\r?\n/).length - (s.endsWith("\n") ? 1 : 0),
  };
}

let rowsTotal = 0, rowsOk = 0;
const seenRows = new Map();

// —— --gen：将"手工填哈希"这一步消掉，台账漂移从源头消除（PM 台账 10 处 FAIL 全是手填后文件又改了）。
const GEN = flag("--gen", null);
if (GEN) {
  const SKIP_DIR = new Set(["node_modules", "out", "runs", "selftest_runs"]);
  const targets = [];
  const walk = (p) => {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) { if (!isExcluded(p)) targets.push(p); else excludedRows++; return; }
    if (!fs.existsSync(p)) { console.error("路径不存在:", p); process.exit(2); }
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.name.startsWith(".") || SKIP_DIR.has(e.name)) continue;
      const c = path.join(p, e.name);
      if (e.isDirectory()) walk(c); else if (isExcluded(c)) excludedRows++; else targets.push(c);
    }
  };
  for (const t of LEDGERS) walk(path.resolve(t));
  targets.sort((a, b) => a.localeCompare(b));
  const outAbs = path.resolve(GEN);
  const rows = targets.filter((t) => path.resolve(t) !== outAbs).map((t) => {
    const m = measure(t);
    const rel = path.relative(ROOT, t).replace(/\\/g, "/") || path.basename(t);
    return `| \`${rel}\` | \`${m.sha256}\` | ${m.bytes} | ${m.codepoints} | ${m.utf16_units} | ${m.LF_count} |`;
  });
  const title = flag("--title", "交付物哈希台账（由 hash-ledger-audit.mjs --gen 生成）");
  const md = `# ${title}\n\n口径：\`sha256 | bytes | codepoints | utf16_units | LF_count\`；路径相对仓库根 \`${ROOT.replace(/\\/g, "/")}\`。\n\n> 本表不自引用；自身哈希由生成它的 commit / release note 记录。\n> 重新生成：\`node tools/checks/hash-ledger-audit.mjs <路径...> --gen <本文件>\`，随后用本脚本核验自身。\n\n| 文件 | sha256 | bytes | codepoints | utf16_units | LF_count |\n| --- | --- | ---: | ---: | ---: | ---: |\n${rows.join("\n")}\n`;
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.writeFileSync(outAbs, md);
  console.log(`生成 ${rows.length} 行 →`, path.relative(ROOT, outAbs).replace(/\\/g, "/"));
  process.exit(0);
}

for (const ledger of LEDGERS) {
  let abs = path.resolve(ledger);
  if (!fs.existsSync(abs)) { console.error("台账不存在:", ledger); process.exit(2); }
  // 传目录（如 runs/<runId>/）时按约定找目录内的台账件，避免 readFileSync 抛 EISDIR 崩栈。
  if (fs.statSync(abs).isDirectory()) {
    const cand = ["HASHES.md", "hashes.md", "MANIFEST.md"].map((n) => path.join(abs, n)).find((p) => fs.existsSync(p));
    if (!cand) { console.error(`目录 ${ledger} 内没有台账件（HASHES.md / hashes.md / MANIFEST.md）；先用 --gen 生成`); process.exit(2); }
    abs = cand;
  }
  const ledgerRel = path.relative(ROOT, abs).replace(/\\/g, "/");
  const text = fs.readFileSync(abs, "utf8");
  const lines = text.split(/\r?\n/);
  let header = null, hdrLine = 0;
  const declaresNoSelfRef = /不自引用|不记录自身|self[- ]?reference/i.test(text);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!/^\s*\|/.test(ln)) { if (header && !/^\s*\|/.test(lines[i - 1] || "")) header = null; continue; }
    const cells = ln.split("|").slice(1, -1).map(strip);
    if (!cells.some((c) => COLS.file.test(c))) continue;
    if (!cells.some((c) => COLS.sha256.test(c))) { emit("L_TABLE_NO_SHA_COL", "FAIL", `${ledgerRel}:${i + 1}`, "台账表须含 sha256 列", `表头=${cells.join(",")}`, "补 sha256 列，否则该行不可核验。"); continue; }
    header = {}; cells.forEach((c, j) => { for (const [k, re] of Object.entries(COLS)) if (re.test(c)) header[k] = j; });
    hdrLine = i + 1;
    if (header.lines !== undefined && header.lf === undefined) emit("L_LINES_CONVENTION_UNDEFINED", "WARN", `${ledgerRel}:${i + 1}`, '台账应使用 LF_count（或注明"行数"= LF 计数）', '表头用"行数"但未定义按 LF / CRLF / split 哪种口径', '改列名为 LF_count，或在口径行写明定义。');
    if (header.bytes === undefined) emit("L_COLUMN_UNSPECIFIED", "WARN", `${ledgerRel}:${i + 1}`, "台账应含 bytes 列（四元组之一）", `缺 bytes`, "补齐交付口径列。");
    i++; // 跳到 |---| 分隔行
    continue;
  }
  // 第二遍：真正逐行核验（表头可能出现在多个表）
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^\s*\|/.test(ln) === false) { if (cur && !/^\s*\|/.test(lines[i - 1])) cur = null; continue; }
    const cells = ln.split("|").slice(1, -1).map(strip);
    if (cells.some((c) => COLS.file.test(c)) && cells.some((c) => COLS.sha256.test(c))) {
      cur = {}; cells.forEach((c, j) => { for (const [k, re] of Object.entries(COLS)) if (re.test(c)) cur[k] = j; });
      continue;
    }
    if (!cur || /^\s*\|[\s:|-]+\|\s*$/.test(ln)) continue;
    const fp = cells[cur.file];
    if (!fp || /^-+$/.test(fp)) continue;
    rowsTotal++;
    const isAbs = /^[A-Za-z]:[\\/]/.test(fp) || fp.startsWith("/");
    const target = isAbs ? fp.replace(/\\/g, "/") : path.join(ROOT, fp).replace(/\\/g, "/");
    if (isExcluded(target)) {
      excludedRows++;
      emit("L_TARGET_EXCLUDED", "WARN", `${ledgerRel}:${i + 1}`, "该行在本次运行中被有意跳过（未读取字节）", `${target} 命中 --exclude`, "该行既不计通过也不计失败：如需核验，请由 guardian/PM 在不共享给实现方的会话里跑同一条命令并附 JSON。");
      continue;
    }
    const seen = seenRows.get(ledgerRel) || new Set();
    seenRows.set(ledgerRel, seen);
    if (seen.has(target)) emit("L_DUPLICATE_ROW", "WARN", `${ledgerRel}:${i + 1}`, "同一文件只应有一行", `${target} 重复登记`, "删除重复行。");
    seen.add(target);
    if (target === abs.replace(/\\/g, "/") || path.resolve(target) === abs) {
      rowsOk++;
      emit("L_SELF_HASH_ROW", "WARN", `${ledgerRel}:${i + 1}`, "台账不自引用（自哈希由 commit/release note 记录）", `本表第 ${i + 1} 行仍登记自身`, declaresNoSelfRef ? "抬头声明与表内容矛盾：删除该行，或删去声明。" : "删除该行并改外部记录。", { patch: "删除自引用行；自哈希写入 commit message 或 release note。" });
      continue;
    }
    if (!fs.existsSync(target)) { emit("L_FILE_MISSING", "FAIL", `${ledgerRel}:${i + 1}`, "登记文件应存在", `${target} 不存在`, "更正路径或删除该行。"); continue; }
    const m = measure(target);
    const claimed = cur.sha256 !== undefined ? cells[cur.sha256] : "";
    if (!/^[0-9a-f]{64}$/i.test(claimed)) { emit("L_MALFORMED_HASH", "FAIL", `${ledgerRel}:${i + 1}`, "sha256 应为 64 位十六进制", `值="${claimed}"`, "重算并填入完整 sha256。"); continue; }
    let bad = false;
    if (claimed.toLowerCase() !== m.sha256) { emit("L_HASH_MISMATCH", "FAIL", `${ledgerRel}:${i + 1}`, `sha256=${claimed}`, `实测 sha256=${m.sha256}（bytes=${m.bytes}）`, "文件已改动而台账未更新（或路径指向了别的文件）：按实测更正。"); bad = true; }
    for (const [k, name] of [["bytes", "bytes"], ["codepoints", "codepoints"], ["utf16", "utf16_units"], ["lf", "LF_count"]]) {
      if (cur[k] === undefined) continue;
      const c = Number(cells[cur[k]]);
      if (!Number.isFinite(c)) { emit("L_MALFORMED_NUMBER", "WARN", `${ledgerRel}:${i + 1}`, `${name} 应为整数`, `值="${cells[cur[k]]}"`, "填实测三元组数值。"); continue; }
      if (c !== m[name]) { emit(name === "LF_count" ? "L_LINES_MISMATCH" : "L_VALUE_MISMATCH", "FAIL", `${ledgerRel}:${i + 1}`, `${name}=${c}`, `实测 ${name}=${m[name]}（该文件 CRLF=${m.CRLF_count}，split 行数=${m.split_lines}）`, `${name} 口径不清或与实测不符：按口径行更正。`); bad = true; }
    }
    if (cur.lines !== undefined) {
      const c = Number(cells[cur.lines]);
      if (c !== m.LF_count && c !== m.split_lines) { emit("L_LINES_MISMATCH", "FAIL", `${ledgerRel}:${i + 1}`, `行数=${c}`, `实测 LF_count=${m.LF_count}、split 行数=${m.split_lines}`, "行数口径未定义，两种口径都对不上。"); bad = true; }
    }
    if (!bad) rowsOk++;
  }
}

const fails = findings.filter((f) => f.severity === "FAIL");
const warns = findings.filter((f) => f.severity === "WARN");
const summary = {
  tool: "hash-ledger-audit", node: process.version, at: STABLE_AT(), root: ROOT,
  ledgers: LEDGERS, exclude: EXCLUDE, rows_total: rowsTotal, rows_verified_ok: rowsOk, rows_excluded: excludedRows,
  counts: { FAIL: fails.length, WARN: warns.length }, findings,
};
if (AS_JSON) { fs.mkdirSync(path.dirname(path.resolve(AS_JSON)), { recursive: true }); fs.writeFileSync(AS_JSON, JSON.stringify(summary, null, 2) + "\n"); }
if (SHOW || !AS_JSON) for (const f of findings) console.log(`${f.severity.padEnd(4)} ${f.code.padEnd(28)} ${f.node_id}  期望 ${String(f.expected).slice(0, 40)} | 实际 ${String(f.actual).slice(0, 70)}`);
console.log(`台账 ${LEDGERS.length} 份 / 行 ${rowsTotal} / 通过 ${rowsOk} / 排除 ${excludedRows} / FAIL ${fails.length} / WARN ${warns.length}`);
console.log("JSON →", AS_JSON || "(未输出)");
process.exit(fails.length ? 1 : 0);
