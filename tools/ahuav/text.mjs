// AHUA ahuav：C8 文本 ↔ IR 投影器
// 一手依据：spec/grammar/ahua-0.1.pegjs（识别，下面的每个方法对应同名产生式）、spec/0.1-core.md §4（词法）、
//   §5（声明一览）、§6（接口/类型/效果）、§7（表达式）、§8（投影规则与名字绑定表），
//   schema/ahuair.schema.json（IR 字段口径）、schema/diagnostics.json（十一支 E_TEXT_* 码的释义逐条对齐）。
// 零依赖，不导入也不转写 tools/ahuac 的代码（PM m-6b19884e2eb4：不得复用 ahuac 代码；schema/README.md 规则 10）。
// 分工同 §3：文法管识别；文法管不到的四处——未知转义、`edge.to` 同名多候选、变换缺 capability、单写条目重复——
//   在解析层 fail-closed。IR 缺必填字段不是文本层的活（文本能读通而图不合法），交给 C1 的 schema 层与 C2 的规则层。
import { graphBase } from "./hash.mjs";

export const TEXT_CODES = [
  "E_TEXT_SYNTAX", "E_TEXT_UNSUPPORTED_VERSION", "E_TEXT_BAD_ESCAPE", "E_TEXT_DUPLICATE_ITEM",
  "E_TEXT_POLICY_COUNT", "E_TEXT_NAME_REDEFINED", "E_TEXT_NAME_AMBIGUOUS", "E_TEXT_MISSING_CAPABILITY",
  "E_TEXT_BINDING_MALFORMED", "E_TEXT_BINDING_MISMATCH", "E_TEXT_UNPROJECTABLE",
];

// §8 铸造规则（「未绑定的新 ULID 按名字首次出现的顺序铸造」）在本层的具体口径，写进夹具与 README：
// id = 26 位 Crockford base32，前 10 位固定 0000000000，后 16 位是大端 base32 的计数器；
// 0 号给图自身，其余按名字首次出现的顺序递增。绑定表里已有的键一律沿用，不重铸。
export const MINT_SCHEME = "ahua-mint-epoch-v0：计数器从 0 起，0 归图 id；铸造出来的槽位若已被绑定表占用就是 E_TEXT_BINDING_MISMATCH（不跳过、不复用）";

const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function mintId(n) {
  let x = BigInt(n);
  const out = new Array(16).fill("0");
  for (let i = 15; i >= 0 && x > 0n; i--) { out[i] = CROCK[Number(x & 31n)]; x >>= 5n; }
  if (x > 0n) throw new Error("mint 序号超出 16 位 Crockford 容量");
  return "0000000000" + out.join("");
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const IDCHAR = /[A-Za-z0-9_$]/;
const NAME_RE = /^[a-z][A-Za-z0-9_]*(\.[a-z][A-Za-z0-9_]*)*$/;
const KEY_RE = /^(Policy|Capability|Metric|Dataset|Intent|Contract|Hypothesis|Counterexample|Obligation|Transform|CandidateSet|Merge|Grant|\*)\|([a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)*)$/;
const WS_CHAR = /[\t\n\r\f\v \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]/;

export const KINDS = ["Policy", "Capability", "Metric", "Dataset", "Intent", "Contract", "Hypothesis",
  "Counterexample", "Obligation", "Transform", "CandidateSet", "Merge"];
export const NAMED_KINDS = ["Policy", "Capability", "Metric", "Dataset", "Intent", "Contract", "Transform"];
// IR 节点不带 name、名字只存在于绑定表的五种（§8 第 1 条）
export const NAMELESS_KINDS = KINDS.filter((k) => !NAMED_KINDS.includes(k));

export const EFFECTS = ["io", "fs_read", "fs_write", "net", "db", "gpu", "rand", "time", "secret_read",
  "secret_write", "unsafe", "eval", "dynamic_import", "native", "child_process", "worker", "proto_mutate"];
const RESOURCES = ["cpu_ms", "memory_bytes", "gpu_ms", "net_bytes", "fs_writes", "wall_ms", "cost_micros", "processes"];
const SINKS = ["io", "net", "db", "log", "artifact", "response"];
const CLASSIFICATIONS = ["public", "internal", "confidential", "secret"];
const MC = ["none_declared", "holm_bonferroni", "benjamini_hochberg"];
const CMP = ["<=", ">=", "!=", "==", "<", ">"];
const CMP_NAME = { "<": "lt", "<=": "le", ">": "gt", ">=": "ge", "==": "eq", "!=": "ne" };
const CMP_TEXT = { lt: "<", le: "<=", gt: ">", ge: ">=", eq: "==", ne: "!=" };
const FIVE_ESCAPES = { '"': '"', "\\": "\\", n: "\n", r: "\r", t: "\t" };

// §8 第 1 条引用位置允许种类表（spec/0.1-core.md:100–110）。edge.to 是唯一开放多种类的位置。
export const REF_KINDS = {
  "graph.policy": ["Policy"],
  "intent.accepts": ["Contract"],
  "contract.stat.metric": ["Metric"], "contract.stat.dataset": ["Dataset"],
  "hypothesis.falsifiable.metric": ["Metric"], "hypothesis.falsifiable.dataset": ["Dataset"],
  "hypothesis.tests": ["Obligation"], "hypothesis.counterexamples": ["Counterexample"],
  "counterexample.target": ["Transform"],
  "obligation.target": ["Transform"],
  "transform.contract": ["Contract"], "transform.capability": ["Capability"],
  "transform.depends": ["Transform"],
  "transform.calibration.dataset": ["Dataset"], "transform.calibration.metric": ["Metric"],
  "candidate_set.target": ["Transform"], "candidate_set.candidates": ["Transform"],
  "merge.targets": ["Transform"], "merge.obligations": ["Obligation"],
  "merge.counterexamples_closed": ["Counterexample"],
  "edge.from": ["Transform"], "edge.to": KINDS,
};

// 块内只能写一次的条目。可多次写的（capability 的 allow/deny/budget、contract 的 pre/post/stat/budget、
// intent 的 risk、transform 的 calibration、policy 的 grant）不在表里，落进 IR 的数组字段。
const SINGLE = {
  policy: ["license", "license_allowlist", "data", "human_review_floor", "note"],
  data: ["max_classification", "pii_allowed", "regions", "retention_days"],
  grant: ["sink", "purpose", "scope", "not_before", "valid_until", "note"],
  capability: ["note"], metric: ["unit", "higher_is_better", "description"],
  dataset: ["content", "license", "note"], intent: ["goal", "accepts", "note"], contract: ["note"],
  hypothesis: ["statement", "falsifiable", "tests", "counterexamples", "note"],
  falsifiable: ["metric", "dataset", "fail_if", "procedure"],
  counterexample: ["target", "case", "repro", "expected_violation", "note"],
  obligation: ["target", "level", "note"],
  transform: ["contract", "capability", "impl", "depends", "note"],
  calibration: ["site", "dataset", "metric", "max_error", "min_samples", "applicability", "valid_until"],
  candidate_set: ["target", "candidates", "selection_rule", "note"],
  selection_rule: ["rule", "confirm_set", "metric_version"],
  merge: ["targets", "obligations", "counterexamples_closed", "on_fail", "note"],
};

const mk = (code, path, node, expected, actual, hint) => ({
  code, severity: "error", kind: "hint",
  message: code + " " + (path || "/") + "：" + actual,
  node: node || null, path: path || null, expected, actual, hint,
  fixable: false, patch_template: null, privileged_action: null, verified_on: null,
});

class SyntaxStop extends Error {
  constructor(pos, expected) { super("syntax@" + pos); this.pos = pos; this.expected = expected; }
}

// ---------------------------------------------------------------- 绑定表（§8 第 1 条）

// 绑定表形状：{ graph: ULID, names: { "种类|名字": ULID } }（E_TEXT_BINDING_MALFORMED 释义逐字）。
// 违反形状 → E_TEXT_BINDING_MALFORMED；一个 ULID 属于两个名字、图 id 同时是某个名字 → E_TEXT_BINDING_MISMATCH。
export function checkBinding(raw) {
  const diags = [];
  const names = new Map();
  if (raw === undefined || raw === null) return { diags, graph: null, names };
  const malformed = (why) => diags.push(mk("E_TEXT_BINDING_MALFORMED", "/binding", null,
    "绑定表是一个对象：graph 字段是 ULID，names 字段是「种类|名字 → ULID」的对象", why,
    "spec/0.1-core.md §8：宁可重来，也不将就一张读不出名字的绑定表"));
  if (typeof raw !== "object" || Array.isArray(raw)) { malformed("收到 " + (Array.isArray(raw) ? "数组" : typeof raw)); return { diags, graph: null, names }; }
  const extra = Object.keys(raw).filter((k) => k !== "graph" && k !== "names");
  if (extra.length) malformed("多出字段 " + extra.join(", "));
  if (typeof raw.graph !== "string" || !ULID.test(raw.graph)) malformed("graph 字段" + (raw.graph === undefined ? "缺失" : "不是 26 位 ULID：" + String(raw.graph).slice(0, 40)));
  if (raw.names === undefined) malformed("names 字段缺失");
  else if (typeof raw.names !== "object" || raw.names === null || Array.isArray(raw.names)) malformed("names 不是对象");
  else for (const [k, v] of Object.entries(raw.names)) {
    if (!KEY_RE.test(k)) { malformed("键 " + JSON.stringify(k) + " 不是「种类|名字」"); continue; }
    if (typeof v !== "string" || !ULID.test(v)) { malformed("键 " + k + " 的值不是 ULID：" + String(v).slice(0, 40)); continue; }
    names.set(k, v);
  }
  const ids = new Map();
  for (const [k, v] of names) {
    const bad = (why) => diags.push(mk("E_TEXT_BINDING_MISMATCH", "/binding/names/" + k, v,
      "一个 ULID 只属于一个名字，且不等于图自身的 id", why, "改这张表再读：id 不复用是 §8 稳定性的一半"));
    if (raw.graph && v === raw.graph) bad(v + " 既是 graph 又是 " + k);
    const prev = ids.get(v);
    if (prev && prev !== k) bad(v + " 同时绑定 " + prev + " 与 " + k);
    if (!prev) ids.set(v, k);
  }
  return { diags, graph: typeof raw.graph === "string" ? raw.graph : null, names };
}

// ---------------------------------------------------------------- 文本 → IR

class Reader {
  constructor(src) {
    this.s = src; this.i = 0;
    this.diags = []; this.sites = []; this.decls = [];
    this.blockStack = [];
  }

  // ---- 词法基元（§4）：空白与注释可出现在任何两个记号之间，含每个闭合 `)`、`>`、`}` 之前 ----
  sp() {
    for (;;) {
      const c = this.s[this.i];
      if (c === " " || c === "\t" || c === "\r" || c === "\n") { this.i++; continue; }
      if (c === "/" && this.s[this.i + 1] === "/") { while (this.i < this.s.length && this.s[this.i] !== "\n") this.i++; continue; }
      if (c === "/" && this.s[this.i + 1] === "*") {
        const end = this.s.indexOf("*/", this.i + 2);
        if (end < 0) return; // 未闭合的块注释整体不算注释，停在原处由后续记号判定报语法错
        this.i = end + 2; continue;
      }
      return;
    }
  }
  fail(what) { throw new SyntaxStop(this.i, what); }
  eat(p) { this.sp(); if (!this.s.startsWith(p, this.i)) this.fail(JSON.stringify(p)); this.i += p.length; }
  isPunct(p) { this.sp(); return this.s.startsWith(p, this.i); }
  // 上下文关键字：词后必须不是 idchar。`license` 与 `license_allowlist`、`poly` 与 `{polyx}` 都靠这条分开。
  kwAt(w) { return this.s.startsWith(w, this.i) && !IDCHAR.test(this.s[this.i + w.length] || ""); }
  peekKw(w) { this.sp(); return this.kwAt(w); }
  eatKw(w) { this.sp(); if (!this.kwAt(w)) this.fail('"' + w + '"'); this.i += w.length; }
  wordAt() { let j = this.i; while (j < this.s.length && /[A-Za-z0-9_]/.test(this.s[j])) j++; return this.s.slice(this.i, j); }
  enumKw(list, what) {
    this.sp();
    for (const x of list) if (this.kwAt(x)) { this.i += x.length; return x; }
    return this.fail(what + "（" + list.join("|") + "）");
  }

  name() {
    this.sp(); const at = this.i;
    const m = /^[a-z][A-Za-z0-9_]*(\.[a-z][A-Za-z0-9_]*)*/.exec(this.s.slice(at, at + 400));
    if (!m) this.fail("name");
    this.i += m[0].length;
    return { value: m[0], at };
  }
  typeName() {
    this.sp(); const at = this.i;
    const m = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*/.exec(this.s.slice(at, at + 400));
    if (!m) this.fail("type_name");
    this.i += m[0].length;
    return { value: m[0], at };
  }
  ident() {
    this.sp(); const at = this.i;
    const m = /^[a-z][a-z0-9_]*/.exec(this.s.slice(at, at + 200));
    if (!m) this.fail("ident");
    this.i += m[0].length;
    return { value: m[0], at };
  }
  // extension id 有自己的词法：小写字母数字用单横杠连接，不带下划线、大写与点（对齐 schema 的 extensions[].id）
  extId() {
    this.sp(); const at = this.i;
    const m = /^[a-z0-9]+(-[a-z0-9]+)*/.exec(this.s.slice(at, at + 200));
    if (!m || IDCHAR.test(this.s[at + m[0].length] || "")) this.fail("extension_id");
    this.i += m[0].length;
    return { value: m[0], at };
  }
  string() {
    this.sp(); const at = this.i;
    this.eat('"');
    let out = "";
    for (;;) {
      if (this.i >= this.s.length) this.fail("字符串闭合");
      const c = this.s[this.i];
      if (c === '"') { this.i++; return { value: out, at }; }
      if (c === "\n" || c === "\r") this.fail("字符串闭合（字符串内不得有未转义的换行）");
      if (c === "\\") {
        const n = this.s[this.i + 1];
        if (Object.prototype.hasOwnProperty.call(FIVE_ESCAPES, n)) { out += FIVE_ESCAPES[n]; this.i += 2; continue; }
        // 五种之外的转义不是文本；offset 落在反斜杠上（E_TEXT_BAD_ESCAPE 释义）
        this.diags.push(mk("E_TEXT_BAD_ESCAPE", null, null,
          '反斜杠之后只能是 \\" \\\\ \\n \\r \\t 五种转义',
          "offset " + this.i + " 处是 " + JSON.stringify("\\" + (n === undefined ? "" : n)),
          "spec/0.1-core.md §4：未知转义一律非法"));
        if (n === undefined || n === "\n" || n === "\r") this.fail("字符串闭合");
        out += n; this.i += 2; continue;
      }
      out += c; this.i++;
    }
  }
  digitRun() { return this.digitsAt(this.i); }
  digitsAt(k) { let n = 0; while (k + n < this.s.length && this.s[k + n] >= "0" && this.s[k + n] <= "9") n++; return n; }
  integer() {
    this.sp(); const at = this.i; const n = this.digitRun();
    if (!n) this.fail("integer");
    this.i += n;
    return { value: Number(this.s.slice(at, this.i)), at };
  }
  number() {
    this.sp(); const at = this.i;
    let j = at;
    if (this.s[j] === "-") j++;
    let d = this.digitsAt(j);
    if (!d) { this.i = at; this.fail("number"); }
    j += d;
    if (this.s[j] === ".") {
      d = this.digitsAt(j + 1);
      if (!d) { this.i = at; this.fail("number 的小数部分"); }
      j += 1 + d;
    }
    this.i = j;
    return { value: Number(this.s.slice(at, j)), at };
  }
  // unit_interval = $([0-9]+ ("." [0-9]+)?) !idchar
  unitInterval() {
    this.sp(); const at = this.i;
    let j = at + this.digitsAt(at);
    if (j === at) this.fail("unit_interval");
    if (this.s[j] === ".") { const d = this.digitsAt(j + 1); if (!d) { this.i = at; this.fail("unit_interval 的小数部分"); } j += 1 + d; }
    if (IDCHAR.test(this.s[j] || "")) this.fail("unit_interval 之后的分隔");
    this.i = j;
    return { value: Number(this.s.slice(at, j)), at };
  }
  boolean() {
    this.sp();
    if (this.kwAt("true")) { this.i += 4; return true; }
    if (this.kwAt("false")) { this.i += 5; return false; }
    return this.fail("boolean");
  }
  date() {
    this.sp(); const at = this.i;
    const m = /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.exec(this.s.slice(at, at + 10));
    if (!m) this.fail("date YYYY-MM-DD");
    this.i += m[0].length;
    return { value: m[0], at };
  }
  semver() {
    this.sp(); const at = this.i;
    const m = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?/.exec(this.s.slice(at, at + 120));
    if (!m) this.fail("semver");
    this.i += m[0].length;
    return { value: m[0], at };
  }
  hex64() {
    this.sp(); const at = this.i;
    const m = /^sha256:[0-9a-f]{64}/.exec(this.s.slice(at, at + 71));
    if (!m) this.fail('"sha256:" 加 64 位小写十六进制');
    this.i += m[0].length;
    return { value: m[0].slice(7), at };
  }
  // url = $("https://" host ("/" url_char*)?)；url_char = !(";" url_end) [^空白]
  // 路径里可带 `;`，只有后接空白、`}` 或文件末尾的 `;` 才结束 URL（§4 与 PM 裁定 m-ef9e09441e85）
  url() {
    this.sp(); const at = this.i;
    if (!this.s.startsWith("https://", this.i)) this.fail('"https://"');
    let j = this.i + 8;
    const h = /^[A-Za-z0-9.-]+/.exec(this.s.slice(j, j + 254));
    if (!h) this.fail("URL 主机名");
    j += h[0].length;
    if (this.s[j] === "/") {
      j++;
      for (;;) {
        if (j >= this.s.length) break;
        const c = this.s[j];
        if (WS_CHAR.test(c)) break;
        if (c === ";" && (j + 1 >= this.s.length || this.s[j + 1] === "}" || WS_CHAR.test(this.s[j + 1]))) break;
        j++;
      }
    }
    const value = this.s.slice(at, j);
    this.i = j;
    return { value, at };
  }
  // blob = hex64 _ "size" !idchar _ integer (_ external)?
  blob() {
    const h = this.hex64();
    this.eatKw("size");
    const sz = this.integer();
    const out = { blob_hash: h.value, size: sz.value };
    if (this.peekKw("external")) { this.i += 8; out.external_url = this.url().value; }
    return out;
  }
  // 块内条目开头：命中就吃掉关键字；单写条目第二次出现出 E_TEXT_DUPLICATE_ITEM
  itemHead(block, word) {
    if (!this.peekKw(word)) return false;
    this.i += word.length;
    const seen = this.blockStack[this.blockStack.length - 1];
    if (seen && SINGLE[block] && SINGLE[block].includes(word)) {
      if (seen.has(word)) this.diags.push(mk("E_TEXT_DUPLICATE_ITEM", null, null,
        word + " 在 " + block + " 块里只能写一次", "offset " + this.i + " 处是第二次 " + word,
        "§8 一一对应：IR 字段只有一个值，删掉重复的一条或并成一条"));
      seen.add(word);
    }
    return true;
  }
  openBlock() { this.blockStack.push(new Set()); this.eat("{"); }
  closeBlock() { this.eat("}"); this.blockStack.pop(); }
  endItem() { this.eat(";"); }

  // ---- program / header（§3、§8 第 3 条末项）----
  program() {
    if (this.s.charCodeAt(0) === 0xFEFF) this.fail("文件头（BOM 不是空白，E_TEXT_SYNTAX 释义点名）");
    this.eatKw("ahua");
    const ver = this.version();
    this.eat(";");
    const out = { version: ver, items: [] };
    for (;;) {
      this.sp();
      if (this.i >= this.s.length) break;
      const it = this.item();
      if (it === null) this.fail("0.1 顶层声明之一：policy/capability/metric/dataset/intent/contract/hypothesis/counterexample/obligation/transform/candidate_set/merge/edge/extension");
      out.items.push(it);
    }
    return out;
  }
  // version = $(integer ("." integer)+ ("-" ident)?)
  version() {
    this.sp(); const at = this.i;
    let j = at;
    let d = this.digitsAt(j);
    if (!d) this.fail("版本号：整数.整数[-标识符]");
    j += d;
    let dots = 0;
    for (;;) {
      if (this.s[j] !== ".") break;
      d = this.digitsAt(j + 1);
      if (!d) break;
      j += 1 + d; dots++;
    }
    // 文法要求 ("." integer)+ 至少一段：`ahua 0;` 不是文本
    if (!dots) this.fail('版本号里的 "." 与后接整数');
    if (this.s[j] === "-") { const m = /^[a-z][a-z0-9_]*/.exec(this.s.slice(j + 1, j + 70)); if (m) j += 1 + m[0].length; }
    this.i = j;
    return this.s.slice(at, j);
  }

  item() {
    this.sp();
    const w = this.wordAt();
    switch (w) {
      case "policy": return this.decl("policy", "Policy", (n) => this.policyBody(n));
      case "capability": return this.decl("capability", "Capability", (n) => this.capabilityBody(n));
      case "metric": return this.decl("metric", "Metric", (n) => this.metricBody(n));
      case "dataset": return this.decl("dataset", "Dataset", (n) => this.datasetBody(n));
      case "intent": return this.decl("intent", "Intent", (n) => this.intentBody(n));
      case "contract": return this.ifaceDecl("contract", "Contract", (n) => this.contractBody(n));
      case "hypothesis": return this.decl("hypothesis", "Hypothesis", (n) => this.hypothesisBody(n));
      case "counterexample": return this.decl("counterexample", "Counterexample", (n) => this.counterexampleBody(n));
      case "obligation": return this.decl("obligation", "Obligation", (n) => this.obligationBody(n));
      case "transform": return this.ifaceDecl("transform", "Transform", (n) => this.transformBody(n));
      case "candidate_set": return this.decl("candidate_set", "CandidateSet", (n) => this.candidateBody(n));
      case "merge": return this.decl("merge", "Merge", (n) => this.mergeBody(n));
      case "edge": return this.edgeItem();
      case "extension": return this.extensionItem();
      default: return null;
    }
  }
  decl(kw, kind, body) {
    this.eatKw(kw);
    const nm = this.name();
    const node = { kind };
    this.openBlock();
    body(node);
    this.closeBlock();
    const d = { kind, name: nm.value, at: nm.at, node };
    this.decls.push(d);
    return d;
  }
  ifaceDecl(kw, kind, body) {
    this.eatKw(kw);
    const nm = this.name();
    const node = { kind, interface: null };
    node.interface = this.iface();
    this.openBlock();
    body(node);
    this.closeBlock();
    const d = { kind, name: nm.value, at: nm.at, node };
    this.decls.push(d);
    return d;
  }
  edgeItem() {
    this.eatKw("edge"); this.eatKw("from");
    const a = this.name(); this.eatKw("to");
    const b = this.name(); this.eatKw("kind");
    const kind = this.enumKw(["depends", "refines"], "边种类");
    this.endItem();
    return { kind: "edge", at: a.at, edge: { from: a.value, to: b.value, kind, fromAt: a.at, toAt: b.at } };
  }
  extensionItem() {
    this.eatKw("extension");
    const id = this.extId(); this.eatKw("version");
    const v = this.semver();
    this.endItem();
    return { kind: "extension", at: id.at, extension: { id: id.value, version: v.value } };
  }

  // ---- 块体 ----
  policyBody(n) {
    for (;;) {
      if (this.itemHead("policy", "license")) { n.license = this.string().value; this.endItem(); continue; }
      if (this.itemHead("policy", "license_allowlist")) { n.license_allowlist = this.strList(); this.endItem(); continue; }
      if (this.itemHead("policy", "data")) { n.data = this.dataBlock(); continue; }
      if (this.itemHead("policy", "human_review_floor")) { n.human_review_floor = this.enumKw(["mechanical_only", "warden_on_high_risk", "always"], "复审下限"); this.endItem(); continue; }
      if (this.itemHead("policy", "grant")) {
        const nm = this.name();
        const g = { grantName: nm.value, at: nm.at };
        this.blockStack.push(new Set()); this.eat("{");
        for (;;) {
          if (this.itemHead("grant", "sink")) { g.sink = this.enumKw(SINKS, "sink"); this.endItem(); continue; }
          if (this.itemHead("grant", "purpose")) { g.purpose = this.string().value; this.endItem(); continue; }
          if (this.itemHead("grant", "scope")) { g.scope = this.strList(); this.endItem(); continue; }
          if (this.itemHead("grant", "not_before")) { g.not_before = this.date().value; this.endItem(); continue; }
          if (this.itemHead("grant", "valid_until")) { g.valid_until = this.date().value; this.endItem(); continue; }
          if (this.itemHead("grant", "note")) { g.note = this.string().value; this.endItem(); continue; }
          if (this.isPunct("}")) break;
          this.fail("grant 块内条目");
        }
        this.closeBlock();
        (n.grants = n.grants || []).push(g); continue;
      }
      if (this.itemHead("policy", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("policy 块内条目");
    }
  }
  dataBlock() {
    const d = {};
    this.openBlock();
    for (;;) {
      if (this.itemHead("data", "max_classification")) { d.max_classification = this.enumKw(CLASSIFICATIONS, "分类等级"); this.endItem(); continue; }
      if (this.itemHead("data", "pii_allowed")) { d.pii_allowed = this.boolean(); this.endItem(); continue; }
      if (this.itemHead("data", "regions")) { d.regions = this.strList(); this.endItem(); continue; }
      if (this.itemHead("data", "retention_days")) { d.retention_days = this.integer().value; this.endItem(); continue; }
      if (this.isPunct("}")) break;
      this.fail("data 块内条目");
    }
    this.closeBlock();
    return d;
  }
  capabilityBody(n) {
    for (;;) {
      if (this.itemHead("capability", "allow")) { n.allow = this.grantList(); this.endItem(); continue; }
      if (this.itemHead("capability", "deny")) { n.deny = this.grantList(); this.endItem(); continue; }
      if (this.itemHead("capability", "budget")) { (n.budget = n.budget || []).push(this.budgetClause()); continue; }
      if (this.itemHead("capability", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("capability 块内条目");
    }
  }
  grantList() {
    const out = [];
    for (;;) {
      const effect = this.enumKw(EFFECTS, "效果名");
      const g = { effect };
      if (this.isPunct("(")) {
        this.i++;
        if (!this.isPunct(")")) { g.scope = []; for (;;) { g.scope.push(this.string().value); if (!this.isPunct(",")) break; this.i++; } }
        this.eat(")");
      }
      out.push(g);
      if (!this.isPunct(",")) return out;
      this.i++;
    }
  }
  budgetClause() {
    const resource = this.enumKw(RESOURCES, "预算资源");
    this.eat("<=");
    const limit = this.integer().value;
    const enforced = this.enumKw(["static", "runtime"], "enforced");
    this.eatKw("per");
    const scope = this.enumKw(["call", "suite", "day"], "预算范围");
    this.endItem();
    return { resource, limit, enforced, scope };
  }
  metricBody(n) {
    for (;;) {
      if (this.itemHead("metric", "unit")) { n.unit = this.string().value; this.endItem(); continue; }
      if (this.itemHead("metric", "higher_is_better")) { n.higher_is_better = this.boolean(); this.endItem(); continue; }
      if (this.itemHead("metric", "description")) { n.description = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("metric 块内条目（metric 块没有 note：IR 的 Metric 节点不带 note 字段）");
    }
  }
  datasetBody(n) {
    for (;;) {
      if (this.itemHead("dataset", "content")) { n.content = this.blob(); this.endItem(); continue; }
      if (this.itemHead("dataset", "license")) { n.license = this.string().value; this.endItem(); continue; }
      if (this.itemHead("dataset", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("dataset 块内条目");
    }
  }
  intentBody(n) {
    for (;;) {
      if (this.itemHead("intent", "goal")) { n.goal = this.string().value; this.endItem(); continue; }
      if (this.itemHead("intent", "accepts")) { n.accepts = this.refList("intent.accepts"); this.endItem(); continue; }
      if (this.itemHead("intent", "risk")) { (n.risks = n.risks || []).push(this.string().value); this.endItem(); continue; }
      if (this.itemHead("intent", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("intent 块内条目");
    }
  }
  contractBody(n) {
    for (;;) {
      if (this.itemHead("contract", "pre")) { (n.pre = n.pre || []).push(this.expr()); this.endItem(); continue; }
      if (this.itemHead("contract", "post")) { (n.post = n.post || []).push(this.expr()); this.endItem(); continue; }
      if (this.itemHead("contract", "stat")) { (n.stat = n.stat || []).push(this.statClause()); continue; }
      if (this.itemHead("contract", "budget")) { (n.budget = n.budget || []).push(this.budgetClause()); continue; }
      if (this.itemHead("contract", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("contract 块内条目");
    }
  }
  // stat M on D OP RHS … ／ stat M on D satisfies EXPR …（§8 第 3 条的补充映射）
  statClause() {
    const st = {};
    const m = this.name();
    this.refInto(st, "metric", "contract.stat.metric", m);
    this.eatKw("on");
    this.refIntoName(st, "dataset", "contract.stat.dataset");
    this.sp();
    const op = CMP.find((c) => this.s.startsWith(c, this.i));
    if (op) { this.i += op.length; st.threshold = { cmp: CMP_NAME[op], args: [{ ref: m.value }, this.expr()] }; }
    else { this.eatKw("satisfies"); st.threshold = this.expr(); }
    this.eatKw("at"); st.confidence_level = this.unitInterval().value;
    this.eatKw("with"); st.sample_size = this.integer().value; this.eatKw("samples");
    this.eatKw("by"); st.test_method = this.string().value;
    this.eatKw("mc"); st.multiple_comparison = this.enumKw(MC, "多重比较口径");
    this.eatKw("applies"); st.applicability = this.string().value;
    this.eatKw("until"); st.valid_until = this.date().value;
    this.endItem();
    return st;
  }
  hypothesisBody(n) {
    for (;;) {
      if (this.itemHead("hypothesis", "statement")) { n.statement = this.string().value; this.endItem(); continue; }
      if (this.itemHead("hypothesis", "falsifiable")) {
        const f = {};
        this.openBlock();
        for (;;) {
          if (this.itemHead("falsifiable", "metric")) { this.refIntoName(f, "metric", "hypothesis.falsifiable.metric"); this.endItem(); continue; }
          if (this.itemHead("falsifiable", "dataset")) { this.refIntoName(f, "dataset", "hypothesis.falsifiable.dataset"); this.endItem(); continue; }
          if (this.itemHead("falsifiable", "fail_if")) { f.fail_if = this.expr(); this.endItem(); continue; }
          if (this.itemHead("falsifiable", "procedure")) { f.procedure = this.blob(); this.endItem(); continue; }
          if (this.isPunct("}")) break;
          this.fail("falsifiable 块内条目");
        }
        this.closeBlock();
        n.falsifiable = f; continue;
      }
      if (this.itemHead("hypothesis", "tests")) { n.tests = this.refList("hypothesis.tests"); this.endItem(); continue; }
      if (this.itemHead("hypothesis", "counterexamples")) { n.counterexamples = this.refList("hypothesis.counterexamples"); this.endItem(); continue; }
      if (this.itemHead("hypothesis", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("hypothesis 块内条目");
    }
  }
  counterexampleBody(n) {
    for (;;) {
      if (this.itemHead("counterexample", "target")) { this.refIntoName(n, "target", "counterexample.target"); this.endItem(); continue; }
      if (this.itemHead("counterexample", "case")) { n.case = this.string().value; this.endItem(); continue; }
      if (this.itemHead("counterexample", "repro")) { n.repro = this.blob(); this.endItem(); continue; }
      if (this.itemHead("counterexample", "expected_violation")) { n.expected_violation = this.string().value; this.endItem(); continue; }
      if (this.itemHead("counterexample", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("counterexample 块内条目");
    }
  }
  obligationBody(n) {
    for (;;) {
      if (this.itemHead("obligation", "target")) { this.refIntoName(n, "target", "obligation.target"); this.endItem(); continue; }
      if (this.itemHead("obligation", "level")) {
        n.level = this.enumKw(["E0", "E1"], "证据等级（义务不得声明为 E2）");
        if (this.peekKw("check")) { this.i += 5; n.check = this.name().value; }
        else {
          this.eatKw("suite");
          const ts = { blob: this.blob() };
          this.eatKw("oracle"); ts.oracle = this.boolean();
          if (this.peekKw("mutation_score_min")) { this.i += 18; ts.mutation_score_min = this.unitInterval().value; }
          n.test_suite = ts;
        }
        this.endItem(); continue;
      }
      if (this.itemHead("obligation", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("obligation 块内条目");
    }
  }
  transformBody(n) {
    for (;;) {
      if (this.itemHead("transform", "contract")) { this.refIntoName(n, "contract", "transform.contract"); this.endItem(); continue; }
      if (this.itemHead("transform", "capability")) { this.refIntoName(n, "capability", "transform.capability"); this.endItem(); continue; }
      if (this.itemHead("transform", "impl")) {
        if (this.peekKw("none")) { this.i += 4; n.impl = null; }
        else {
          const blob = this.blob();
          this.eatKw("lang");
          const lang = this.enumKw(["typescript", "javascript"], "实现体语言");
          this.eatKw("entry");
          const entry = this.name().value;
          n.impl = { blob, lang, entry };
        }
        this.endItem(); continue;
      }
      if (this.itemHead("transform", "calibration")) { (n.calibration = n.calibration || []).push(this.calibrationBlock()); continue; }
      if (this.itemHead("transform", "depends")) { n.depends = this.refList("transform.depends"); this.endItem(); continue; }
      if (this.itemHead("transform", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("transform 块内条目");
    }
  }
  calibrationBlock() {
    const c = {};
    this.openBlock();
    for (;;) {
      if (this.itemHead("calibration", "site")) { c.site = this.name().value; this.endItem(); continue; }
      if (this.itemHead("calibration", "dataset")) { this.refIntoName(c, "dataset", "transform.calibration.dataset"); this.endItem(); continue; }
      if (this.itemHead("calibration", "metric")) { this.refIntoName(c, "metric", "transform.calibration.metric"); this.endItem(); continue; }
      if (this.itemHead("calibration", "max_error")) { c.max_error = this.unitInterval().value; this.endItem(); continue; }
      if (this.itemHead("calibration", "min_samples")) { c.min_samples = this.integer().value; this.endItem(); continue; }
      if (this.itemHead("calibration", "applicability")) { c.applicability = this.string().value; this.endItem(); continue; }
      if (this.itemHead("calibration", "valid_until")) { c.valid_until = this.date().value; this.endItem(); continue; }
      if (this.isPunct("}")) break;
      this.fail("calibration 块内条目");
    }
    this.closeBlock();
    return c;
  }
  candidateBody(n) {
    for (;;) {
      if (this.itemHead("candidate_set", "target")) { this.refIntoName(n, "target", "candidate_set.target"); this.endItem(); continue; }
      if (this.itemHead("candidate_set", "candidates")) { n.candidates = this.refList("candidate_set.candidates"); this.endItem(); continue; }
      if (this.itemHead("candidate_set", "selection_rule")) {
        const r = {};
        this.openBlock();
        for (;;) {
          if (this.itemHead("selection_rule", "rule")) { r.rule = this.string().value; this.endItem(); continue; }
          if (this.itemHead("selection_rule", "confirm_set")) { r.confirm_set = this.blob(); this.endItem(); continue; }
          if (this.itemHead("selection_rule", "metric_version")) { r.metric_version = this.semver().value; this.endItem(); continue; }
          if (this.isPunct("}")) break;
          this.fail("selection_rule 块内条目");
        }
        this.closeBlock();
        n.selection_rule = r; continue;
      }
      if (this.itemHead("candidate_set", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("candidate_set 块内条目");
    }
  }
  mergeBody(n) {
    for (;;) {
      if (this.itemHead("merge", "targets")) { n.targets = this.refList("merge.targets"); this.endItem(); continue; }
      if (this.itemHead("merge", "obligations")) { n.obligations = this.refList("merge.obligations"); this.endItem(); continue; }
      if (this.itemHead("merge", "counterexamples_closed")) { n.counterexamples_closed = this.refList("merge.counterexamples_closed"); this.endItem(); continue; }
      if (this.itemHead("merge", "on_fail")) { n.on_fail = this.enumKw(["reject", "hold"], "失败动作"); this.endItem(); continue; }
      if (this.itemHead("merge", "note")) { n.note = this.string().value; this.endItem(); continue; }
      if (this.isPunct("}")) return;
      this.fail("merge 块内条目");
    }
  }

  strList() {
    const out = [this.string().value];
    while (this.isPunct(",")) { this.i++; out.push(this.string().value); }
    return out;
  }
  // 标量引用位点：先落名字，解析完再由绑定表换成 ULID
  refInto(obj, key, pos, token) {
    obj[key] = token.value;
    this.sites.push({ pos, name: token.value, at: token.at, put: (v) => { obj[key] = v; } });
  }
  refIntoName(obj, key, pos) { const t = this.name(); this.refInto(obj, key, pos, t); return t.value; }
  refList(pos) {
    const out = [];
    for (;;) {
      const t = this.name(); const idx = out.length;
      this.sites.push({ pos, name: t.value, at: t.at, put: (v) => { out[idx] = v; } });
      out.push(t.value);
      if (!this.isPunct(",")) return out;
      this.i++;
    }
  }

  // ---- 接口、类型、效果（§6）----
  iface() {
    const it = { params: [] };
    this.sp();
    if (this.peekKw("type_params")) {
      this.i += 11;
      it.type_params = [];
      for (;;) { it.type_params.push(this.ident().value); if (!this.isPunct(",")) break; this.i++; }
    }
    this.eat("(");
    if (!this.isPunct(")")) for (;;) {
      const nm = this.ident(); this.eat(":");
      it.params.push({ name: nm.value, type: this.type() });
      if (!this.isPunct(",")) break;
      this.i++;
    }
    this.eat(")");
    this.eat("->");
    it.result = this.type();
    this.eatKw("effects");
    it.effects = this.effectSet();
    return it;
  }
  // effect_set = "{" (effect ("," effect)*)? "}" / "{" "poly" ident "}"
  // 两支都以 `{` 开头，靠词判断：词恰好是 poly 才走效果变量那一支（{polyx} 两支都不合）
  effectSet() {
    this.eat("{");
    this.sp();
    if (this.kwAt("poly")) {
      this.i += 4;
      const poly = this.ident().value;
      this.eat("}");
      return { poly };
    }
    const fixed = [];
    if (!this.isPunct("}")) for (;;) {
      fixed.push(this.enumKw(EFFECTS, "效果名（或 poly <变量>）"));
      if (!this.isPunct(",")) break;
      this.i++;
    }
    this.eat("}");
    return { fixed };
  }
  // fn 也是合法的 type_name，所以函数类型先试（文法注释点名的顺序）
  type() { this.sp(); return this.kwAt("fn") ? this.fnType() : this.typeRef(); }
  typeRef() {
    const nm = this.typeName();
    const out = { ty: "ref", name: nm.value };
    if (this.isPunct("<")) {
      this.i++;
      out.args = [];
      for (;;) { out.args.push(this.type()); if (!this.isPunct(",")) break; this.i++; }
      this.eat(">");
    }
    return out;
  }
  fnType() {
    this.eatKw("fn");
    const out = { ty: "fn", params: [] };
    this.eat("(");
    if (!this.isPunct(")")) for (;;) { out.params.push(this.type()); if (!this.isPunct(",")) break; this.i++; }
    this.eat(")");
    this.eat("->");
    out.result = this.type();
    this.eatKw("effects");
    out.effects = this.effectSet();
    return out;
  }

  // ---- 表达式（§7）----
  expr() { return this.orExpr(); }
  orExpr() {
    let a = this.andExpr();
    for (;;) {
      this.sp();
      if (this.kwAt("or")) this.i += 2;
      else if (this.s.startsWith("||", this.i)) this.i += 2;
      else return a;
      a = { bool: "or", args: [a, this.andExpr()] };
    }
  }
  andExpr() {
    let a = this.notExpr();
    for (;;) {
      this.sp();
      if (this.kwAt("and")) this.i += 3;
      else if (this.s.startsWith("&&", this.i)) this.i += 2;
      else return a;
      a = { bool: "and", args: [a, this.notExpr()] };
    }
  }
  notExpr() {
    this.sp();
    if (this.kwAt("not")) { this.i += 3; return { bool: "not", args: [this.notExpr()] }; }
    if (this.s[this.i] === "!" && this.s[this.i + 1] !== "=") { this.i++; return { bool: "not", args: [this.notExpr()] }; }
    return this.cmpExpr();
  }
  cmpExpr() {
    const a = this.atom();
    this.sp();
    const op = CMP.find((c) => this.s.startsWith(c, this.i));
    if (!op) return a;
    this.i += op.length;
    return { cmp: CMP_NAME[op], args: [a, this.atom()] };
  }
  atom() {
    this.sp();
    if (this.kwAt("all") || this.kwAt("exists")) {
      const quant = this.wordAt(); this.i += quant.length;
      const v = this.ident().value; this.eatKw("in"); const coll = this.name().value;
      this.eat("{"); const e = this.expr(); this.eat("}");
      return { quant, var: v, in: coll, expr: e };
    }
    // true/false 先于名字试：它们是字面量，不能被调用也不能带路径（§7）
    if (this.kwAt("true")) { this.i += 4; return { lit: true }; }
    if (this.kwAt("false")) { this.i += 5; return { lit: false }; }
    if (this.s[this.i] === "(") { this.i++; const e = this.expr(); this.eat(")"); return e; }
    if (/^[a-z]/.test(this.s[this.i] || "")) {
      const nm = this.name();
      if (this.isPunct("(")) {
        this.i++;
        const args = [];
        if (!this.isPunct(")")) for (;;) { args.push(this.expr()); if (!this.isPunct(",")) break; this.i++; }
        this.eat(")");
        return { call: nm.value, args };
      }
      return { ref: nm.value };
    }
    if (/^-?[0-9]/.test(this.s.slice(this.i, this.i + 2))) return { lit: this.number().value };
    if (this.s[this.i] === '"') return { lit: this.string().value };
    return this.fail("表达式（量词、字面量、调用、名字、数字、字符串或括号）");
  }
}

// 文本 → IR。binding 可省（全新表按 MINT_SCHEME 铸造）。diagnostics 非空时 ir 为 null（fail-closed）。
export function parseText(src, bindingRaw) {
  const r = new Reader(String(src));
  const failRead = (extra) => ({ diagnostics: [...r.diags, ...extra], ir: null, binding: null, unresolved: [] });
  let ast;
  try {
    ast = r.program();
  } catch (e) {
    if (e instanceof SyntaxStop) return failRead([mk("E_TEXT_SYNTAX", null, null,
      "0.1 文本，逐条合 spec/grammar/ahua-0.1.pegjs",
      "offset " + e.pos + " 处需要 " + e.expected, "对照 conformance/corpus/text/ 的样例改写；文法是唯一权威源")]);
    throw e;
  }
  // 语义段的诊断直接写进 r.diags：failRead 取的就是这份数组，另起数组会让语义码整批丢掉（漏诊＝fail-open）
  const diags = r.diags;
  if (ast.version !== "0.1") diags.push(mk("E_TEXT_UNSUPPORTED_VERSION", null, null,
    '文件头版本只能是 0.1（唯一映射到 IR 0.2 的文本版本）', "收到 ahua " + ast.version + ";",
    "§1：0.1、0.2、0.3 是三层，不是同一语言的三个版本"));

  // 声明槽（§8：同种类同名唯一）
  const slots = new Map();
  const firstAt = new Map();
  for (const d of ast.items) {
    if (d.kind === "edge" || d.kind === "extension") continue;
    if (!NAME_RE.test(d.name)) diags.push(mk("E_TEXT_SYNTAX", null, null, "name 是 [a-z][A-Za-z0-9_]*（可点分，每段小写开头）", JSON.stringify(d.name), "§4 词法"));
    const key = d.kind + "|" + d.name;
    if (slots.has(key)) diags.push(mk("E_TEXT_NAME_REDEFINED", null, null, "同一名字在同一允许种类内唯一",
      key + " 在 offset " + slots.get(key).at + " 与 " + d.at + " 各声明一次",
      "§8：不同种类可以同名（契约与变换同名是合法的），同种类不行"));
    else { slots.set(key, d); firstAt.set(key, d.at); }
    for (const g of (d.node.grants || [])) {
      const gk = "Grant|" + g.grantName;
      if (slots.has(gk)) diags.push(mk("E_TEXT_NAME_REDEFINED", null, null, "授权名字唯一", gk + " 在 offset " + slots.get(gk).at + " 与 " + g.at + " 各声明一次", "§8 第 1 条：Grant 用自己的种类槽"));
      else { slots.set(gk, { at: g.at, grant: g }); firstAt.set(gk, g.at); }
    }
  }
  const policyCount = ast.items.filter((d) => d.kind === "Policy").length;
  if (policyCount !== 1) diags.push(mk("E_TEXT_POLICY_COUNT", "/policy", null, "每个文件恰好一个 policy 声明",
    "收到 " + policyCount + " 个", "§5：policy 是图级的，多个不是一个图"));
  for (const d of ast.items) {
    if (d.kind === "Transform" && d.node.capability === undefined) diags.push(mk("E_TEXT_MISSING_CAPABILITY", null, null,
      "transform 块要有 capability <名字>;", "offset " + d.at + " 处的变换 " + d.name + " 没绑定 capability",
      "§6：未绑定 capability 的变换不合法，IR 的 Transform 必填该字段"));
  }

  const bind = checkBinding(bindingRaw);
  diags.push(...bind.diags);
  const names = new Map(bind.names);
  let graphId = bind.graph;

  // 引用解析（§8 第 1 条）：按位置的允许种类取候选。0 候选 → *|名字（unresolved，读不报错）；
  // edge.to 是唯一的多种类位置，多候选就不猜。
  const unresolved = [];
  const resolve = (pos, name, at, excludeKey) => {
    const hits = (REF_KINDS[pos] || []).map((k) => k + "|" + name).filter((k) => slots.has(k) && k !== excludeKey);
    if (hits.length === 1) return { key: hits[0] };
    if (hits.length > 1) {
      diags.push(mk("E_TEXT_NAME_AMBIGUOUS", null, null, "该引用位置只有一个候选",
        "offset " + at + " 处的名字 " + name + " 同时是 " + hits.map((h) => h.split("|")[0]).join(" 与 ") + " 的名字",
        "§8：edge.to 有两个以上候选即拒绝，不猜"));
      return { key: hits[0] };
    }
    return { key: "*|" + name };
  };
  for (const s of r.sites) { s.key = resolve(s.pos, s.name, s.at).key; if (!firstAt.has(s.key)) firstAt.set(s.key, s.at); }
  for (const d of ast.items) {
    if (d.kind !== "edge") continue;
    const fk = resolve("edge.from", d.edge.from, d.edge.fromAt).key;
    d.edge.fromKey = fk;
    if (!firstAt.has(fk)) firstAt.set(fk, d.edge.fromAt);
    // edge.to 端排除 from 已指的节点（§8:110 与 spec/0.1-core.md:254 的裁定：`from get_user to get_user`
    // 的 to 不取出发节点，落在同名的契约上）。排除后没有候选就按 §8:112 记 unresolved，由 C2 出码，
    // 文本层不再重复一套码。
    const tk = resolve("edge.to", d.edge.to, d.edge.toAt, fk).key;
    d.edge.toKey = tk;
    if (!firstAt.has(tk)) firstAt.set(tk, d.edge.toAt);
  }

  // 铸造：0 号给图，其余按首次出现顺序
  const taken = new Set(names.values());
  if (graphId) taken.add(graphId);
  let next = graphId ? 1 : 0;
  const mint = (key) => {
    if (names.has(key)) return names.get(key);
    const id = mintId(next);
    next++;
    // 注册表 E_TEXT_BINDING_MISMATCH 的第三支：a freshly minted id is already in the binding
    if (taken.has(id)) diags.push(mk("E_TEXT_BINDING_MISMATCH", "/binding/names/" + key, id,
      "新铸造的 id 不得已在绑定表里", key + " 要铸造到 " + id + "，该槽位已被别的名字占着",
      MINT_SCHEME + "；要么换一张不占这几号的绑定表，要么清掉那条绑定"));
    names.set(key, id); taken.add(id);
    return id;
  };
  if (!graphId) { graphId = mintId(0); taken.add(graphId); next = 1; }
  for (const [k] of [...firstAt.entries()].sort((a, b) => a[1] - b[1])) {
    const id = mint(k);
    if (k.startsWith("*|")) unresolved.push({ name: k.slice(2), key: k, id, at: firstAt.get(k) });
  }
  if (diags.length) return failRead([]);


  // ---- 出 IR（§8 第 2 条：每个 IR 字段恰有一种文本写法）----
  const idOf = (key) => names.get(key);
  for (const s of r.sites) s.put(idOf(s.key));
  const nodes = [];
  const nodeIndex = new Map();
  for (const d of ast.items) {
    if (d.kind === "edge" || d.kind === "extension") continue;
    const n = d.node;
    const out = { kind: d.kind, id: idOf(d.kind + "|" + d.name) };
    if (NAMED_KINDS.includes(d.kind)) out.name = d.name;
    if (d.kind === "Policy") {
      if (n.license !== undefined) out.license = n.license;
      if (n.license_allowlist !== undefined) out.license_allowlist = n.license_allowlist;
      if (n.data !== undefined) out.data = n.data;
      if (n.human_review_floor !== undefined) out.human_review_floor = n.human_review_floor;
      if (n.grants) out.declassify_grants = n.grants.map((g) => {
        const gg = { id: idOf("Grant|" + g.grantName) };
        for (const k of ["sink", "purpose", "scope", "not_before", "valid_until", "note"]) if (g[k] !== undefined) gg[k] = g[k];
        return gg;
      });
    } else if (d.kind === "Capability") {
      for (const k of ["allow", "deny", "budget"]) if (n[k] !== undefined) out[k] = n[k];
    } else if (d.kind === "Metric") {
      for (const k of ["unit", "higher_is_better", "description"]) if (n[k] !== undefined) out[k] = n[k];
    } else if (d.kind === "Dataset") {
      for (const k of ["content", "license"]) if (n[k] !== undefined) out[k] = n[k];
    } else if (d.kind === "Intent") {
      for (const k of ["goal", "accepts", "risks"]) if (n[k] !== undefined) out[k] = n[k];
    } else if (d.kind === "Contract" || d.kind === "Transform") {
      out.interface = n.interface;
      for (const k of ["pre", "post", "stat", "budget", "contract", "capability", "calibration", "depends"]) if (n[k] !== undefined) out[k] = n[k];
      if (d.kind === "Transform") out.impl = n.impl === undefined ? null : n.impl;
    } else {
      for (const k of ["statement", "falsifiable", "tests", "counterexamples", "target", "case", "repro",
        "expected_violation", "level", "check", "test_suite", "candidates", "selection_rule", "targets",
        "obligations", "counterexamples_closed", "on_fail"]) if (n[k] !== undefined) out[k] = n[k];
      if (d.kind === "Merge") {
        out.requires = {};
        if (n.obligations !== undefined) out.requires.obligations = n.obligations;
        if (n.counterexamples_closed !== undefined) out.requires.counterexamples_closed = n.counterexamples_closed;
        delete out.obligations; delete out.counterexamples_closed;
      }
    }
    if (n.note !== undefined) out.note = n.note;
    nodeIndex.set(out.id, nodes.length);
    nodes.push(out);
  }
  const edges = ast.items.filter((d) => d.kind === "edge").map((d) => ({ from: idOf(d.edge.fromKey), to: idOf(d.edge.toKey), kind: d.edge.kind }));
  const extensions = ast.items.filter((d) => d.kind === "extension").map((d) => ({ id: d.extension.id, version: d.extension.version }));
  const policyNode = nodes.find((x) => x.kind === "Policy");
  const ir = { ahua: "0.2", kind: "Graph", id: graphId, policy: policyNode ? policyNode.id : null, nodes };
  if (edges.length) ir.edges = edges;
  if (extensions.length) ir.extensions = extensions;
  const sorted = {};
  for (const k of [...names.keys()].sort()) sorted[k] = names.get(k);
  return { diagnostics: [], ir, binding: { graph: graphId, names: sorted }, unresolved };
}

// ---------------------------------------------------------------- IR → 文本（§8 第 2、4、6 条）

const IDENT_RE = /^[a-z][a-z0-9_]*$/;
const TYPE_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const EXT_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const UI_RE = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const NUM_RE = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const URL_RE = /^https:\/\/[A-Za-z0-9.-]+(\/[^"\\\s]*)?$/;
// 打印优先级：or < and < not < cmp < atom。cmp 的两个操作数在文法里必须是 atom（cmp = atom (op atom)?），
// 所以两侧都用 atom 档，非原子就加括号；and/or 的左子同档（左结合），右子高一档。
const LVL = { or: 1, and: 2, not: 3, cmp: 4, atom: 5 };
const TEXT_KIND = { Policy: "policy", Capability: "capability", Metric: "metric", Dataset: "dataset",
  Intent: "intent", Contract: "contract", Hypothesis: "hypothesis", Counterexample: "counterexample",
  Obligation: "obligation", Transform: "transform", CandidateSet: "candidate_set", Merge: "merge" };
// IR 里没有 note 字段的节点（Metric），文本块也不带 note
const NO_NOTE = new Set(["Metric"]);

function numberText(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  const t = String(v);
  return /e/i.test(t) ? null : t;
}

// 读回后两张图不同 → 投影器的缺陷。给出第一处差异的 JSON 指针（§8 第 6 条要求指出位置）。
function firstDiff(a, b, ptr) {
  if (a === b) return "";
  const ao = Array.isArray(a), bo = Array.isArray(b);
  if (ao || bo) {
    if (!ao || !bo || a.length !== b.length) return ptr;
    for (let i = 0; i < a.length; i++) { const p = firstDiff(a[i], b[i], ptr + "/" + i); if (p) return p; }
    return "";
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
      const p = firstDiff(a[k], b[k], ptr + "/" + k.replace(/~/g, "~0").replace(/\//g, "~1"));
      if (p) return p;
    }
    return "";
  }
  return ptr;
}

class Projector {
  constructor(ir, bindingRaw) {
    this.ir = ir;
    this.diags = [];
    this.out = [];
    const bind = checkBinding(bindingRaw);
    this.diags.push(...bind.diags);
    this.names = new Map(bind.names);
    this.inv = new Map();
    for (const [k, v] of bind.names) if (!this.inv.has(v)) this.inv.set(v, k);
    this.bindGraph = bind.graph;
  }
  up(ptr, node, expected, actual, hint) {
    if (this.diags.length >= 64) return;
    this.diags.push(mk("E_TEXT_UNPROJECTABLE", ptr, node, expected, actual,
      hint || "spec/0.1-core.md §8 第 6 条：写出来读不回同一张图的 IR 一律拒绝并给出 JSON 指针，不静默丢弃、不就地改字段"));
  }
  bad(code, ptr, node, expected, actual, hint) {
    if (this.diags.length >= 64) return;
    this.diags.push(mk(code, ptr, node, expected, actual, hint));
  }
  item(ind, s) { this.out.push("  ".repeat(ind) + s); }
  req(o, key, ptr, node) {
    if (!o || o[key] === undefined) {
      this.up(ptr + "/" + key, node, "schema/ahuair.schema.json 的必填字段 " + key,
        "IR 里没有 " + key + "，文本就没有对应的那一条",
        "图本身不合法是 C1 的活；投影器只拒写，不补默认值");
      return false;
    }
    return true;
  }
  // 0.1 文本写不出「字段在但值为空数组」——文法里每个列表产生式至少一项（name_list / string 列表 / effect_grant）。
  arr(v, ptr, node, what) {
    if (!Array.isArray(v)) { this.up(ptr, node, what + " 是数组", "收到 " + (v === null ? "null" : typeof v)); return null; }
    if (v.length === 0) {
      this.up(ptr, node, what + " 至少一项，或者整个字段不出现",
        what + " 是空数组：文本里没有「写了但一项都没有」的列表，读回来这个字段就不在了",
        "§8 第 2 条一一对应：要么给它一项，要么把这个字段从图里去掉（这是 C1/C6 的口径分歧，报 PM）");
      return null;
    }
    return v;
  }

  claim(kind, name, id, ptr) {
    if (!NAME_RE.test(name)) {
      this.up(ptr + "/name", id, "name 是 [a-z][A-Za-z0-9_]*（可点分，每段小写开头）", JSON.stringify(name), "§4 词法");
      return null;
    }
    const key = kind + "|" + name;
    const had = this.names.get(key);
    if (had !== undefined && had !== id) {
      this.bad("E_TEXT_BINDING_MISMATCH", "/binding/names/" + key, id, "同一「种类|名字」只对一个 id",
        key + " 在绑定表里是 " + had + "，图上的节点是 " + id,
        "§8 稳定性：改名是接口变更，按失效矩阵处理。要么改图，要么换绑定表，不能让文本单方面挑一个");
      return null;
    }
    const other = this.inv.get(id);
    if (other !== undefined && other !== key) {
      this.bad("E_TEXT_BINDING_MISMATCH", "/binding/names/" + key, id, "一个 ULID 只属于一个名字",
        id + " 已绑定 " + other + "，又要绑定 " + key, "同上：这是 E_TEXT_BINDING_MISMATCH 释义的第一支");
      return null;
    }
    this.names.set(key, id); this.inv.set(id, key);
    return name;
  }
  keyOf(id, ptr, node) {
    const key = this.inv.get(id);
    if (!key) {
      this.up(ptr, node, "绑定表里每个 id 都有一个「种类|名字」键",
        "id " + id + " 在绑定表里没有名字，写不成文本",
        "§8 第 1 条：Hypothesis、Counterexample、Obligation、CandidateSet、Merge 与 Grant 的名字不进 IR，投影回文本只能靠绑定表");
      return null;
    }
    return key;
  }
  nameOf(id, ptr, node) {
    const key = this.keyOf(id, ptr, node);
    return key === null ? null : key.slice(key.indexOf("|") + 1);
  }
  ref(id, pos, ptr, node) {
    const key = this.keyOf(id, ptr, node);
    if (key === null) return null;
    const kind = key.slice(0, key.indexOf("|"));
    const allow = REF_KINDS[pos] || [];
    if (kind !== "*" && !allow.includes(kind)) {
      this.up(ptr, node, allow.join(" / ") + " 才能出现在 " + pos,
        id + " 在绑定表里是 " + key + "，不属于该位置允许的任何种类",
        "§8 第 1 条引用位置的允许种类表。图层同一件事归 C2（E_GRAPH_REF_*）；文本层只能拒写，替 C2 兜住");
      return null;
    }
    return key.slice(key.indexOf("|") + 1);
  }
  nameToken(v, ptr, node) {
    if (typeof v !== "string" || !NAME_RE.test(v)) {
      this.up(ptr, node, "name（[a-z][A-Za-z0-9_]*，可点分）", JSON.stringify(v), "§4");
      return null;
    }
    return v;
  }
  identToken(v, ptr, node) {
    if (typeof v !== "string" || !IDENT_RE.test(v)) {
      this.up(ptr, node, "ident（[a-z][a-z0-9_]*）", JSON.stringify(v), "§4：类型参数与量词变量用它");
      return null;
    }
    return v;
  }
  str(v, ptr, node) {
    if (typeof v !== "string") { this.up(ptr, node, "字符串", "收到 " + typeof v, "§4"); return null; }
    let out = '"';
    for (const ch of v) {
      if (ch === '"' || ch === "\\") { out += "\\" + ch; continue; }
      if (ch === "\n") { out += "\\n"; continue; }
      if (ch === "\r") { out += "\\r"; continue; }
      if (ch === "\t") { out += "\\t"; continue; }
      const c = ch.codePointAt(0);
      if (c < 0x20) {
        this.up(ptr, node, "字符串里的控制字符要能用五种转义写出来（\\\\ \" \\n \\r \\t）",
          "值里有 U+" + c.toString(16).toUpperCase().padStart(4, "0"),
          "§4：转义集合恰有五种，其余字符不能出现在文本字符串里");
        return null;
      }
      out += ch;
    }
    return out + '"';
  }
  strs(v, ptr, node, what) {
    const a = this.arr(v, ptr, node, what);
    if (a === null) return null;
    const out = [];
    for (let i = 0; i < a.length; i++) {
      const s = this.str(a[i], ptr + "/" + i, node);
      if (s === null) return null;
      out.push(s);
    }
    return out.join(", ");
  }
  refs(list, pos, ptr, node) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const n = this.ref(list[i], pos, ptr + "/" + i, node);
      if (n === null) return null;
      out.push(n);
    }
    return out.join(", ");
  }
  num(v, ptr, node) {
    const t = numberText(v);
    if (t === null || !NUM_RE.test(t)) {
      this.up(ptr, node, "number 产生式的字面形状 -?integer(.integer)?（不带指数）",
        typeof v === "number" ? String(v) : "非数值 " + typeof v,
        "§4 数值；超出可写形状（如 1e21、NaN、Infinity）的数只能改图");
      return null;
    }
    return t;
  }
  int(v, ptr, node) {
    if (!Number.isInteger(v) || Math.abs(v) > 9007199254740991) {
      this.up(ptr, node, "integer（2^53 之内）", JSON.stringify(v), "schema/ahuair.schema.json 的 int / blob size 口径");
      return null;
    }
    return String(v);
  }
  ui(v, ptr, node) {
    const t = numberText(v);
    if (t === null || !UI_RE.test(t)) {
      this.up(ptr, node, "unit_interval 的字面形状 integer(.integer)?，非负（文法里没有负号）",
        typeof v === "number" ? String(v) : "非数值 " + typeof v,
        "schema/README 的非阻塞项（是否含端点）由账本侧判；文本层只管写不写得出来");
      return null;
    }
    return t;
  }
  date(v, ptr, node) {
    if (typeof v !== "string" || !DATE_RE.test(v)) {
      this.up(ptr, node, "date YYYY-MM-DD", JSON.stringify(v), "§4；日历合法性归验证器");
      return null;
    }
    return v;
  }
  enum(v, list, ptr, node, what) {
    if (!list.includes(v)) {
      this.up(ptr, node, what + "（" + list.join("|") + "）", JSON.stringify(v), "schema/ahuair.schema.json 的枚举");
      return false;
    }
    return true;
  }
  blobRef(b, ptr, node) {
    if (!b || typeof b !== "object" || Array.isArray(b)) {
      this.up(ptr, node, "blob_ref 对象（blob_hash、size、可选 external_url）", "收到 " + (Array.isArray(b) ? "数组" : typeof b), "§4 blob");
      return null;
    }
    if (typeof b.blob_hash !== "string" || !HEX64_RE.test(b.blob_hash)) {
      this.up(ptr + "/blob_hash", node, "sha256 是小写十六进制 64 位", JSON.stringify(b.blob_hash), "§4");
      return null;
    }
    if (!Number.isInteger(b.size) || b.size < 0 || b.size > 10485760) {
      this.up(ptr + "/size", node, "size 是 0 到 10485760 的整数（单 blob 上限 10 MiB）", JSON.stringify(b.size), "§4；更大需要 Warden 批准");
      return null;
    }
    let t = "sha256:" + b.blob_hash + " size " + b.size;
    if (b.external_url !== undefined) {
      const u = b.external_url;
      if (typeof u !== "string" || !URL_RE.test(u) || u.length > 2048 || /;$/.test(u)) {
        this.up(ptr + "/external_url", node, "https://host[/path]，且结尾不能是 ;（那是条目的结束符）",
          JSON.stringify(typeof u === "string" ? u.slice(0, 80) : u),
          "§4：URL 路径里可以带 ;，但紧跟空白、} 或文件末尾的 ; 属于条目结束符，这样写的 URL 读回来少了结尾");
        return null;
      }
      t += " external " + u;
    }
    return t;
  }
  noteItem(n, ptr) {
    if (n.note === undefined) return true;
    if (NO_NOTE.has(n.kind)) {
      this.up(ptr + "/note", n.id, n.kind + " 节点没有 note 字段（schema 关闭了额外属性，文本块里也没有这一条）",
        "IR 带了 note", "spec/grammar/ahua-0.1.pegjs 的 metric 产生式注释：IR 的 Metric 不带 note，文本块也不带");
      return false;
    }
    const s = this.str(n.note, ptr + "/note", n.id);
    if (s === null) return false;
    this.item(1, "note " + s + ";");
    return true;
  }

  // ---- 类型、效果、接口（§6）----
  type(t, ptr) {
    if (!t || typeof t !== "object" || Array.isArray(t)) {
      this.up(ptr, null, "type_expr：{ty:\"ref\",name,args?} 或 {ty:\"fn\",params,result,effects}", "收到 " + (Array.isArray(t) ? "数组" : typeof t));
      return null;
    }
    if (t.ty === "fn") {
      if (!Array.isArray(t.params) || t.result === undefined || t.effects === undefined) {
        this.up(ptr, null, "fn 类型带 params、result、effects", JSON.stringify(Object.keys(t)));
        return null;
      }
      const ps = [];
      for (let i = 0; i < t.params.length; i++) {
        const x = this.type(t.params[i], ptr + "/params/" + i);
        if (x === null) return null;
        ps.push(x);
      }
      const r = this.type(t.result, ptr + "/result"); if (r === null) return null;
      const e = this.effects(t.effects, ptr + "/effects"); if (e === null) return null;
      return "fn(" + ps.join(", ") + ") -> " + r + " effects " + e;
    }
    if (t.ty === "ref") {
      if (typeof t.name !== "string" || !TYPE_NAME_RE.test(t.name)) {
        this.up(ptr + "/name", null, "type_name（[A-Za-z][A-Za-z0-9_]*，可点分）", JSON.stringify(t.name), "§4");
        return null;
      }
      if (t.args === undefined) return t.name;
      const a = this.arr(t.args, ptr + "/args", null, "类型实参列表");
      if (a === null) return null;
      const ps = [];
      for (let i = 0; i < a.length; i++) {
        const x = this.type(a[i], ptr + "/args/" + i);
        if (x === null) return null;
        ps.push(x);
      }
      return t.name + "<" + ps.join(", ") + ">";
    }
    this.up(ptr + "/ty", null, 'ty 只能是 "ref" 或 "fn"', JSON.stringify(t.ty), "schema/ahuair.schema.json 的 type_expr oneOf");
    return null;
  }
  effects(e, ptr) {
    if (!e || typeof e !== "object" || Array.isArray(e)) {
      this.up(ptr, null, "effects：{fixed:[…]} 或 {poly:ident}", "收到 " + (Array.isArray(e) ? "数组" : typeof e));
      return null;
    }
    if (e.poly !== undefined) {
      if (e.fixed !== undefined) { this.up(ptr, null, "fixed 与 poly 二选一（效果集合两种写法）", "两个都在"); return null; }
      const v = this.identToken(e.poly, ptr + "/poly", null);
      return v === null ? null : "{poly " + v + "}";
    }
    if (e.fixed === undefined) { this.up(ptr, null, "effects 要有 fixed 或 poly", JSON.stringify(e)); return null; }
    if (!Array.isArray(e.fixed)) { this.up(ptr, null, "fixed 是数组", typeof e.fixed); return null; }
    for (let i = 0; i < e.fixed.length; i++) if (!this.enum(e.fixed[i], EFFECTS, ptr + "/fixed/" + i, null, "效果名")) return null;
    if (new Set(e.fixed).size !== e.fixed.length) { this.up(ptr + "/fixed", null, "fixed 唯一（schema uniqueItems）", "有重复效果名"); return null; }
    return "{" + e.fixed.join(", ") + "}";
  }
  iface(it, ptr) {
    if (!it || typeof it !== "object" || Array.isArray(it)) { this.up(ptr, null, "fn_interface 对象", typeof it); return null; }
    for (const k of ["params", "result", "effects"]) if (!this.req(it, k, ptr, null)) return null;
    let head = "";
    if (it.type_params !== undefined) {
      const a = this.arr(it.type_params, ptr + "/type_params", null, "type_params");
      if (a === null) return null;
      for (let i = 0; i < a.length; i++) if (this.identToken(a[i], ptr + "/type_params/" + i, null) === null) return null;
      head = "type_params " + a.join(", ") + " ";
    }
    if (!Array.isArray(it.params)) { this.up(ptr + "/params", null, "params 是数组", typeof it.params); return null; }
    const ps = [];
    for (let i = 0; i < it.params.length; i++) {
      const p = it.params[i]; const pp = ptr + "/params/" + i;
      if (!p || typeof p !== "object") { this.up(pp, null, "param 是 {name, type} 对象", typeof p); return null; }
      const nm = this.identToken(p.name, pp + "/name", null); if (nm === null) return null;
      const ty = this.type(p.type, pp + "/type"); if (ty === null) return null;
      ps.push(nm + ": " + ty);
    }
    const r = this.type(it.result, ptr + "/result"); if (r === null) return null;
    const e = this.effects(it.effects, ptr + "/effects"); if (e === null) return null;
    return head + "(" + ps.join(", ") + ") -> " + r + " effects " + e;
  }

  // ---- 表达式（§7）----
  exprText(e, ptr) { return this.sub(e, 1, ptr); }
  sub(e, min, ptr) {
    if (!e || typeof e !== "object" || Array.isArray(e)) {
      this.up(ptr, null, "expr 是对象（lit / ref / cmp / bool / quant / call 六支之一）", "收到 " + (Array.isArray(e) ? "数组" : typeof e));
      return null;
    }
    const disc = ["lit", "ref", "cmp", "bool", "quant", "call"].filter((k) => Object.prototype.hasOwnProperty.call(e, k));
    if (disc.length !== 1) {
      this.up(ptr, null, "expr 一支只带一个判别字段", "带的是 " + (disc.join(", ") || "无"),
        "schema/ahuair.schema.json 的 expr oneOf 六支");
      return null;
    }
    let t, p = LVL.atom;
    const k = disc[0];
    if (k === "lit") {
      const v = e.lit;
      if (typeof v === "boolean") t = String(v);
      else if (typeof v === "string") { const s = this.str(v, ptr + "/lit", null); if (s === null) return null; t = s; }
      else { const s = this.num(v, ptr + "/lit", null); if (s === null) return null; t = s; }
    } else if (k === "ref") {
      const nm = this.nameToken(e.ref, ptr + "/ref", null);
      if (nm === null) return null;
      if (nm === "true" || nm === "false") {
        this.up(ptr + "/ref", null, "true / false 是字面量，不能作为 ref 出现（文法先于名字试它们）", JSON.stringify(e.ref),
          "§7：要写布尔字面量就把它放进 lit");
        return null;
      }
      t = nm;
    } else if (k === "cmp") {
      if (!CMP_TEXT[e.cmp]) { this.up(ptr + "/cmp", null, "cmp 是 lt|le|gt|ge|eq|ne", JSON.stringify(e.cmp)); return null; }
      const a = this.arr(e.args, ptr + "/args", null, "cmp 的 args");
      if (a === null) return null;
      if (a.length !== 2) { this.up(ptr + "/args", null, "cmp 恰有两个操作数（schema minItems/maxItems 都是 2）", "收到 " + a.length + " 个"); return null; }
      p = LVL.cmp;
      const l = this.sub(a[0], LVL.atom, ptr + "/args/0"); if (l === null) return null;
      const r = this.sub(a[1], LVL.atom, ptr + "/args/1"); if (r === null) return null;
      t = l + " " + CMP_TEXT[e.cmp] + " " + r;
    } else if (k === "bool") {
      if (!["and", "or", "not"].includes(e.bool)) { this.up(ptr + "/bool", null, "bool 是 and|or|not", JSON.stringify(e.bool)); return null; }
      const a = this.arr(e.args, ptr + "/args", null, "bool 的 args");
      if (a === null) return null;
      if (e.bool === "not") {
        if (a.length !== 1) { this.up(ptr + "/args", null, "not 只有一个操作数", "收到 " + a.length + " 个"); return null; }
        const x = this.sub(a[0], LVL.not, ptr + "/args/0"); if (x === null) return null;
        p = LVL.not; t = "not " + x;
      } else {
        if (a.length !== 2) {
          this.up(ptr + "/args", null, "文本的二元 " + e.bool + "（a " + e.bool + " b）", "args 有 " + a.length + " 个",
            "§7 的 bool 是二元的：多元只能嵌套成二叉，文法里没有 n 元写法");
          return null;
        }
        p = e.bool === "and" ? LVL.and : LVL.or;
        const l = this.sub(a[0], p, ptr + "/args/0"); if (l === null) return null;
        const r = this.sub(a[1], p + 1, ptr + "/args/1"); if (r === null) return null;
        t = l + " " + e.bool + " " + r;
      }
    } else if (k === "quant") {
      if (!["all", "exists"].includes(e.quant)) { this.up(ptr + "/quant", null, "quant 是 all|exists", JSON.stringify(e.quant)); return null; }
      const v = this.identToken(e.var, ptr + "/var", null); if (v === null) return null;
      const coll = this.nameToken(e.in, ptr + "/in", null); if (coll === null) return null;
      const inner = this.sub(e.expr, 1, ptr + "/expr"); if (inner === null) return null;
      t = e.quant + " " + v + " in " + coll + " { " + inner + " }";
    } else {
      const nm = this.nameToken(e.call, ptr + "/call", null);
      if (nm === null) return null;
      if (nm === "true" || nm === "false") { this.up(ptr + "/call", null, "字面量不能被调用（true(x) 不是文本）", JSON.stringify(e.call), "§7"); return null; }
      if (!Array.isArray(e.args)) { this.up(ptr + "/args", null, "call 的 args 是数组（可为空）", typeof e.args); return null; }
      const ps = [];
      for (let i = 0; i < e.args.length; i++) {
        const x = this.sub(e.args[i], 1, ptr + "/args/" + i);
        if (x === null) return null;
        ps.push(x);
      }
      t = nm + "(" + ps.join(", ") + ")";
    }
    return p >= min ? t : "(" + t + ")";
  }
  budgetClause(b, ptr, node) {
    if (!b || typeof b !== "object") { this.up(ptr, node, "budget_clause 对象", typeof b); return false; }
    for (const k of ["resource", "limit", "enforced", "scope"]) if (!this.req(b, k, ptr, node)) return false;
    if (b.note !== undefined) {
      this.up(ptr + "/note", node, "budget 条款的 note 在 0.1 文本里没有写法", "IR 带了 note",
        "§8 第 6 条点名 stat 与 budget 条款的 note：投影器遇到即拒，不静默丢弃");
      return false;
    }
    if (!this.enum(b.resource, RESOURCES, ptr + "/resource", node, "预算资源")) return false;
    if (!this.enum(b.enforced, ["static", "runtime"], ptr + "/enforced", node, "enforced")) return false;
    if (!this.enum(b.scope, ["call", "suite", "day"], ptr + "/scope", node, "预算范围")) return false;
    const lim = this.int(b.limit, ptr + "/limit", node);
    if (lim === null || b.limit < 0) { if (b.limit < 0) this.up(ptr + "/limit", node, "limit 是非负整数", String(b.limit)); return false; }
    this.item(1, "budget " + b.resource + " <= " + lim + " " + b.enforced + " per " + b.scope + ";");
    return true;
  }
  statClause(st, ptr, node) {
    if (!st || typeof st !== "object") { this.up(ptr, node, "stat_clause 对象", typeof st); return false; }
    for (const k of ["metric", "dataset", "threshold", "confidence_level", "sample_size", "test_method",
      "multiple_comparison", "applicability", "valid_until"]) if (!this.req(st, k, ptr, node)) return false;
    if (st.note !== undefined) {
      this.up(ptr + "/note", node, "stat 条款的 note 在 0.1 文本里没有写法", "IR 带了 note",
        "§8 第 6 条原文点名的两支之一（stat 与 budget 条款的 note）");
      return false;
    }
    const m = this.ref(st.metric, "contract.stat.metric", ptr + "/metric", node); if (m === null) return false;
    const d = this.ref(st.dataset, "contract.stat.dataset", ptr + "/dataset", node); if (d === null) return false;
    let tail;
    const th = st.threshold;
    if (th && typeof th === "object" && th.cmp && Array.isArray(th.args) && th.args.length === 2 && th.args[0] && th.args[0].ref === m) {
      const rhs = this.exprText(th.args[1], ptr + "/threshold/args/1");
      if (rhs === null) return false;
      tail = CMP_TEXT[th.cmp] + " " + rhs;
    } else {
      const e = this.exprText(th, ptr + "/threshold");
      if (e === null) return false;
      tail = "satisfies " + e;
    }
    const cl = this.ui(st.confidence_level, ptr + "/confidence_level", node); if (cl === null) return false;
    const ss = this.int(st.sample_size, ptr + "/sample_size", node); if (ss === null) return false;
    if (st.sample_size < 1) { this.up(ptr + "/sample_size", node, "sample_size >= 1", String(st.sample_size)); return false; }
    const tm = this.str(st.test_method, ptr + "/test_method", node); if (tm === null) return false;
    if (!this.enum(st.multiple_comparison, MC, ptr + "/multiple_comparison", node, "多重比较口径")) return false;
    const ap = this.str(st.applicability, ptr + "/applicability", node); if (ap === null) return false;
    const vu = this.date(st.valid_until, ptr + "/valid_until", node); if (vu === null) return false;
    this.item(1, "stat " + m + " on " + d + " " + tail + " at " + cl + " with " + ss + " samples by " + tm +
      " mc " + st.multiple_comparison + " applies " + ap + " until " + vu + ";");
    return true;
  }

  // ---- 各声明的块体 ----
  bodyPolicy(n, ptr) {
    for (const k of ["license", "license_allowlist", "data", "human_review_floor"]) if (!this.req(n, k, ptr, n.id)) return;
    const l = this.str(n.license, ptr + "/license", n.id); if (l === null) return;
    this.item(1, "license " + l + ";");
    const la = this.strs(n.license_allowlist, ptr + "/license_allowlist", n.id, "license_allowlist");
    if (la === null) return;
    this.item(1, "license_allowlist " + la + ";");
    const d = n.data;
    if (!d || typeof d !== "object" || Array.isArray(d)) { this.up(ptr + "/data", n.id, "data 对象", typeof d); return; }
    for (const k of ["max_classification", "pii_allowed"]) if (!this.req(d, k, ptr + "/data", n.id)) return;
    if (!this.enum(d.max_classification, CLASSIFICATIONS, ptr + "/data/max_classification", n.id, "分类等级")) return;
    if (typeof d.pii_allowed !== "boolean") { this.up(ptr + "/data/pii_allowed", n.id, "boolean", JSON.stringify(d.pii_allowed)); return; }
    this.item(1, "data {");
    this.item(2, "max_classification " + d.max_classification + ";");
    this.item(2, "pii_allowed " + d.pii_allowed + ";");
    if (d.regions !== undefined) {
      const r = this.strs(d.regions, ptr + "/data/regions", n.id, "regions");
      if (r === null) return;
      this.item(2, "regions " + r + ";");
    }
    if (d.retention_days !== undefined) {
      const v = this.int(d.retention_days, ptr + "/data/retention_days", n.id);
      if (v === null) return;
      if (d.retention_days < 0) { this.up(ptr + "/data/retention_days", n.id, "retention_days >= 0", String(d.retention_days)); return; }
      this.item(2, "retention_days " + v + ";");
    }
    this.item(1, "}");
    if (!this.enum(n.human_review_floor, ["mechanical_only", "warden_on_high_risk", "always"], ptr + "/human_review_floor", n.id, "复审下限")) return;
    this.item(1, "human_review_floor " + n.human_review_floor + ";");
    if (n.declassify_grants !== undefined) {
      const gs = this.arr(n.declassify_grants, ptr + "/declassify_grants", n.id, "declassify_grants");
      if (gs === null) return;
      for (let i = 0; i < gs.length; i++) {
        const g = gs[i]; const gp = ptr + "/declassify_grants/" + i;
        if (!g || typeof g !== "object" || Array.isArray(g)) { this.up(gp, n.id, "grant 对象", typeof g); return; }
        for (const k of ["id", "sink", "purpose", "scope", "valid_until"]) if (!this.req(g, k, gp, n.id)) return;
        if (typeof g.id !== "string" || !ULID.test(g.id)) { this.up(gp + "/id", n.id, "grant id 是 ULID", JSON.stringify(g.id)); return; }
        const key = this.keyOf(g.id, gp + "/id", n.id);
        if (key === null) return;
        if (!key.startsWith("Grant|")) {
          this.up(gp + "/id", g.id, "授权 id 在绑定表里的键种类是 Grant", key + " 占了这个名字",
            "§8：授权用 Grant|名字 槽，不占节点槽");
          return;
        }
        if (!this.enum(g.sink, SINKS, gp + "/sink", g.id, "sink")) return;
        this.item(1, "grant " + key.slice(6) + " {");
        this.item(2, "sink " + g.sink + ";");
        const pu = this.str(g.purpose, gp + "/purpose", g.id); if (pu === null) return;
        this.item(2, "purpose " + pu + ";");
        const sc = this.strs(g.scope, gp + "/scope", g.id, "grant scope"); if (sc === null) return;
        this.item(2, "scope " + sc + ";");
        if (g.not_before !== undefined) {
          const v = this.date(g.not_before, gp + "/not_before", g.id); if (v === null) return;
          this.item(2, "not_before " + v + ";");
        }
        const vu = this.date(g.valid_until, gp + "/valid_until", g.id); if (vu === null) return;
        this.item(2, "valid_until " + vu + ";");
        if (g.note !== undefined) {
          const v = this.str(g.note, gp + "/note", g.id); if (v === null) return;
          this.item(2, "note " + v + ";");
        }
        this.item(1, "}");
      }
    }
    this.noteItem(n, ptr);
  }
  grantList(list, ptr, node, word) {
    const a = this.arr(list, ptr, node, word);
    if (a === null) return null;
    const out = [];
    for (let i = 0; i < a.length; i++) {
      const g = a[i]; const gp = ptr + "/" + i;
      if (!g || typeof g !== "object" || Array.isArray(g)) { this.up(gp, node, "effect_grant 对象", typeof g); return null; }
      if (!this.enum(g.effect, EFFECTS, gp + "/effect", node, "效果名")) return null;
      if (g.scope === undefined) { out.push(g.effect); continue; }
      // 文本里 effect() 读回来不带 scope，所以空数组写不出来
      const sc = this.strs(g.scope, gp + "/scope", node, "effect scope");
      if (sc === null) return null;
      out.push(g.effect + "(" + sc + ")");
    }
    return out.join(", ");
  }
  bodyCapability(n, ptr) {
    if (!this.req(n, "allow", ptr, n.id)) return;
    const al = this.grantList(n.allow, ptr + "/allow", n.id, "allow"); if (al === null) return;
    this.item(1, "allow " + al + ";");
    if (n.deny !== undefined) {
      const dn = this.grantList(n.deny, ptr + "/deny", n.id, "deny"); if (dn === null) return;
      this.item(1, "deny " + dn + ";");
    }
    if (n.budget !== undefined) {
      const a = this.arr(n.budget, ptr + "/budget", n.id, "budget"); if (a === null) return;
      for (let i = 0; i < a.length; i++) if (!this.budgetClause(a[i], ptr + "/budget/" + i, n.id)) return;
    }
    this.noteItem(n, ptr);
  }
  bodyMetric(n, ptr) {
    for (const k of ["unit", "higher_is_better"]) if (!this.req(n, k, ptr, n.id)) return;
    const u = this.str(n.unit, ptr + "/unit", n.id); if (u === null) return;
    this.item(1, "unit " + u + ";");
    if (typeof n.higher_is_better !== "boolean") { this.up(ptr + "/higher_is_better", n.id, "boolean", JSON.stringify(n.higher_is_better)); return; }
    this.item(1, "higher_is_better " + n.higher_is_better + ";");
    if (n.description !== undefined) {
      const s = this.str(n.description, ptr + "/description", n.id); if (s === null) return;
      this.item(1, "description " + s + ";");
    }
    this.noteItem(n, ptr);
  }
  bodyDataset(n, ptr) {
    for (const k of ["content", "license"]) if (!this.req(n, k, ptr, n.id)) return;
    const b = this.blobRef(n.content, ptr + "/content", n.id); if (b === null) return;
    this.item(1, "content " + b + ";");
    const l = this.str(n.license, ptr + "/license", n.id); if (l === null) return;
    this.item(1, "license " + l + ";");
    this.noteItem(n, ptr);
  }
  bodyIntent(n, ptr) {
    for (const k of ["goal", "accepts"]) if (!this.req(n, k, ptr, n.id)) return;
    const g = this.str(n.goal, ptr + "/goal", n.id); if (g === null) return;
    this.item(1, "goal " + g + ";");
    const acc = this.arr(n.accepts, ptr + "/accepts", n.id, "accepts"); if (acc === null) return;
    const names = this.refs(acc, "intent.accepts", ptr + "/accepts", n.id); if (names === null) return;
    this.item(1, "accepts " + names + ";");
    if (n.risks !== undefined) {
      const a = this.arr(n.risks, ptr + "/risks", n.id, "risks"); if (a === null) return;
      for (let i = 0; i < a.length; i++) {
        const s = this.str(a[i], ptr + "/risks/" + i, n.id); if (s === null) return;
        this.item(1, "risk " + s + ";");
      }
    }
    this.noteItem(n, ptr);
  }
  bodyContract(n, ptr) {
    for (const key of ["pre", "post"]) {
      if (n[key] === undefined) continue;
      const a = this.arr(n[key], ptr + "/" + key, n.id, key); if (a === null) return;
      for (let i = 0; i < a.length; i++) {
        const t = this.exprText(a[i], ptr + "/" + key + "/" + i);
        if (t === null) return;
        this.item(1, key + " " + t + ";");
      }
    }
    if (n.stat !== undefined) {
      const a = this.arr(n.stat, ptr + "/stat", n.id, "stat"); if (a === null) return;
      for (let i = 0; i < a.length; i++) if (!this.statClause(a[i], ptr + "/stat/" + i, n.id)) return;
    }
    if (n.budget !== undefined) {
      const a = this.arr(n.budget, ptr + "/budget", n.id, "budget"); if (a === null) return;
      for (let i = 0; i < a.length; i++) if (!this.budgetClause(a[i], ptr + "/budget/" + i, n.id)) return;
    }
    this.noteItem(n, ptr);
  }
  bodyTransform(n, ptr) {
    for (const k of ["contract", "capability", "impl"]) if (!this.req(n, k, ptr, n.id)) return;
    const c = this.ref(n.contract, "transform.contract", ptr + "/contract", n.id); if (c === null) return;
    this.item(1, "contract " + c + ";");
    if (n.capability === null) {
      this.up(ptr + "/capability", n.id, "capability 的名字（IR 的 Transform 必填 capability 字段）",
        "字段在但值是 null：文本里没有 capability null 这种写法",
        "§6：未绑定 capability 的变换不合法；读回时会撞 E_TEXT_MISSING_CAPABILITY");
      return;
    }
    const cp = this.ref(n.capability, "transform.capability", ptr + "/capability", n.id); if (cp === null) return;
    this.item(1, "capability " + cp + ";");
    if (n.impl === null) this.item(1, "impl none;");
    else {
      if (!n.impl || typeof n.impl !== "object" || Array.isArray(n.impl)) { this.up(ptr + "/impl", n.id, "impl 对象或 null", typeof n.impl); return; }
      const b = this.blobRef(n.impl.blob, ptr + "/impl/blob", n.id); if (b === null) return;
      if (!this.enum(n.impl.lang, ["typescript", "javascript"], ptr + "/impl/lang", n.id, "实现体语言")) return;
      const e = this.nameToken(n.impl.entry, ptr + "/impl/entry", n.id); if (e === null) return;
      this.item(1, "impl " + b + " lang " + n.impl.lang + " entry " + e + ";");
    }
    if (n.calibration !== undefined) {
      const a = this.arr(n.calibration, ptr + "/calibration", n.id, "calibration"); if (a === null) return;
      for (let i = 0; i < a.length; i++) {
        const c2 = a[i]; const cp2 = ptr + "/calibration/" + i;
        if (!c2 || typeof c2 !== "object" || Array.isArray(c2)) { this.up(cp2, n.id, "calibration_req 对象", typeof c2); return; }
        for (const k of ["site", "dataset", "metric", "max_error", "min_samples", "valid_until"]) if (!this.req(c2, k, cp2, n.id)) return;
        const site = this.nameToken(c2.site, cp2 + "/site", n.id); if (site === null) return;
        const ds = this.ref(c2.dataset, "transform.calibration.dataset", cp2 + "/dataset", n.id); if (ds === null) return;
        const mt = this.ref(c2.metric, "transform.calibration.metric", cp2 + "/metric", n.id); if (mt === null) return;
        const me = this.ui(c2.max_error, cp2 + "/max_error", n.id); if (me === null) return;
        const ms = this.int(c2.min_samples, cp2 + "/min_samples", n.id); if (ms === null) return;
        if (c2.min_samples < 1) { this.up(cp2 + "/min_samples", n.id, "min_samples >= 1", String(c2.min_samples)); return; }
        this.item(1, "calibration {");
        this.item(2, "site " + site + ";");
        this.item(2, "dataset " + ds + ";");
        this.item(2, "metric " + mt + ";");
        this.item(2, "max_error " + me + ";");
        this.item(2, "min_samples " + ms + ";");
        if (c2.applicability !== undefined) {
          const ap = this.str(c2.applicability, cp2 + "/applicability", n.id); if (ap === null) return;
          this.item(2, "applicability " + ap + ";");
        }
        const vu = this.date(c2.valid_until, cp2 + "/valid_until", n.id); if (vu === null) return;
        this.item(2, "valid_until " + vu + ";");
        this.item(1, "}");
      }
    }
    if (n.depends !== undefined) {
      const a = this.arr(n.depends, ptr + "/depends", n.id, "depends"); if (a === null) return;
      const names = this.refs(a, "transform.depends", ptr + "/depends", n.id); if (names === null) return;
      this.item(1, "depends " + names + ";");
    }
    this.noteItem(n, ptr);
  }
  bodyHypothesis(n, ptr) {
    for (const k of ["statement", "falsifiable"]) if (!this.req(n, k, ptr, n.id)) return;
    const s = this.str(n.statement, ptr + "/statement", n.id); if (s === null) return;
    this.item(1, "statement " + s + ";");
    const f = n.falsifiable;
    if (!f || typeof f !== "object" || Array.isArray(f)) { this.up(ptr + "/falsifiable", n.id, "falsifiable 对象", typeof f); return; }
    for (const k of ["metric", "dataset", "fail_if", "procedure"]) if (!this.req(f, k, ptr + "/falsifiable", n.id)) return;
    const mt = this.ref(f.metric, "hypothesis.falsifiable.metric", ptr + "/falsifiable/metric", n.id); if (mt === null) return;
    const ds = this.ref(f.dataset, "hypothesis.falsifiable.dataset", ptr + "/falsifiable/dataset", n.id); if (ds === null) return;
    const fi = this.exprText(f.fail_if, ptr + "/falsifiable/fail_if"); if (fi === null) return;
    const pr = this.blobRef(f.procedure, ptr + "/falsifiable/procedure", n.id); if (pr === null) return;
    this.item(1, "falsifiable {");
    this.item(2, "metric " + mt + ";");
    this.item(2, "dataset " + ds + ";");
    this.item(2, "fail_if " + fi + ";");
    this.item(2, "procedure " + pr + ";");
    this.item(1, "}");
    if (n.tests !== undefined) {
      const a = this.arr(n.tests, ptr + "/tests", n.id, "tests"); if (a === null) return;
      const names = this.refs(a, "hypothesis.tests", ptr + "/tests", n.id); if (names === null) return;
      this.item(1, "tests " + names + ";");
    }
    if (n.counterexamples !== undefined) {
      const a = this.arr(n.counterexamples, ptr + "/counterexamples", n.id, "counterexamples"); if (a === null) return;
      const names = this.refs(a, "hypothesis.counterexamples", ptr + "/counterexamples", n.id); if (names === null) return;
      this.item(1, "counterexamples " + names + ";");
    }
    this.noteItem(n, ptr);
  }
  bodyCounterexample(n, ptr) {
    for (const k of ["target", "case"]) if (!this.req(n, k, ptr, n.id)) return;
    const t = this.ref(n.target, "counterexample.target", ptr + "/target", n.id); if (t === null) return;
    this.item(1, "target " + t + ";");
    const c = this.str(n.case, ptr + "/case", n.id); if (c === null) return;
    this.item(1, "case " + c + ";");
    if (n.repro !== undefined) {
      const b = this.blobRef(n.repro, ptr + "/repro", n.id); if (b === null) return;
      this.item(1, "repro " + b + ";");
    }
    if (n.expected_violation !== undefined) {
      const v = this.str(n.expected_violation, ptr + "/expected_violation", n.id); if (v === null) return;
      this.item(1, "expected_violation " + v + ";");
    }
    this.noteItem(n, ptr);
  }
  bodyObligation(n, ptr) {
    for (const k of ["target", "level"]) if (!this.req(n, k, ptr, n.id)) return;
    const t = this.ref(n.target, "obligation.target", ptr + "/target", n.id); if (t === null) return;
    this.item(1, "target " + t + ";");
    if (n.level === "E0") {
      if (!this.req(n, "check", ptr, n.id)) return;
      if (n.test_suite !== undefined) { this.up(ptr + "/test_suite", n.id, "E0 只带 check（义务不可声明为 E2，也不混带 E1 的夹具）", "level E0 却有 test_suite"); return; }
      const c = this.nameToken(n.check, ptr + "/check", n.id); if (c === null) return;
      this.item(1, "level E0 check " + c + ";");
    } else if (n.level === "E1") {
      if (!this.req(n, "test_suite", ptr, n.id)) return;
      if (n.check !== undefined) { this.up(ptr + "/check", n.id, "E1 只带 suite（check 是 E0 专属，schema 的 oneOf）", "level E1 却有 check"); return; }
      const ts = n.test_suite;
      if (!ts || typeof ts !== "object" || Array.isArray(ts)) { this.up(ptr + "/test_suite", n.id, "test_suite 对象", typeof ts); return; }
      for (const k of ["blob", "oracle"]) if (!this.req(ts, k, ptr + "/test_suite", n.id)) return;
      const b = this.blobRef(ts.blob, ptr + "/test_suite/blob", n.id); if (b === null) return;
      if (typeof ts.oracle !== "boolean") { this.up(ptr + "/test_suite/oracle", n.id, "oracle 是 boolean", JSON.stringify(ts.oracle)); return; }
      let line = "level E1 suite " + b + " oracle " + ts.oracle;
      if (ts.mutation_score_min !== undefined) {
        const m = this.ui(ts.mutation_score_min, ptr + "/test_suite/mutation_score_min", n.id);
        if (m === null) return;
        line += " mutation_score_min " + m;
      }
      this.item(1, line + ";");
    } else {
      if (!this.enum(n.level, ["E0", "E1"], ptr + "/level", n.id, "义务的证据等级")) return;
    }
    this.noteItem(n, ptr);
  }
  bodyCandidateSet(n, ptr) {
    for (const k of ["target", "candidates", "selection_rule"]) if (!this.req(n, k, ptr, n.id)) return;
    const t = this.ref(n.target, "candidate_set.target", ptr + "/target", n.id); if (t === null) return;
    this.item(1, "target " + t + ";");
    const cs = this.arr(n.candidates, ptr + "/candidates", n.id, "candidates"); if (cs === null) return;
    const names = this.refs(cs, "candidate_set.candidates", ptr + "/candidates", n.id); if (names === null) return;
    this.item(1, "candidates " + names + ";");
    const r = n.selection_rule;
    if (!r || typeof r !== "object" || Array.isArray(r)) { this.up(ptr + "/selection_rule", n.id, "selection_rule 对象", typeof r); return; }
    for (const k of ["rule", "confirm_set", "metric_version"]) if (!this.req(r, k, ptr + "/selection_rule", n.id)) return;
    const ru = this.str(r.rule, ptr + "/selection_rule/rule", n.id); if (ru === null) return;
    const cf = this.blobRef(r.confirm_set, ptr + "/selection_rule/confirm_set", n.id); if (cf === null) return;
    if (typeof r.metric_version !== "string" || !SEMVER_RE.test(r.metric_version)) {
      this.up(ptr + "/selection_rule/metric_version", n.id, "semver", JSON.stringify(r.metric_version), "§5 candidate_set 的预注册口径");
      return;
    }
    this.item(1, "selection_rule {");
    this.item(2, "rule " + ru + ";");
    this.item(2, "confirm_set " + cf + ";");
    this.item(2, "metric_version " + r.metric_version + ";");
    this.item(1, "}");
    this.noteItem(n, ptr);
  }
  bodyMerge(n, ptr) {
    for (const k of ["targets", "requires", "on_fail"]) if (!this.req(n, k, ptr, n.id)) return;
    const tg = this.arr(n.targets, ptr + "/targets", n.id, "targets"); if (tg === null) return;
    const names = this.refs(tg, "merge.targets", ptr + "/targets", n.id); if (names === null) return;
    this.item(1, "targets " + names + ";");
    const rq = n.requires;
    if (!rq || typeof rq !== "object" || Array.isArray(rq)) { this.up(ptr + "/requires", n.id, "requires 对象", typeof rq); return; }
    if (!this.req(rq, "obligations", ptr + "/requires", n.id)) return;
    if (rq.obligations !== undefined && rq.obligations.length > 0) {
      const o = this.refs(rq.obligations, "merge.obligations", ptr + "/requires/obligations", n.id); if (o === null) return;
      this.item(1, "obligations " + o + ";");
    } else {
      this.up(ptr + "/requires/obligations", n.id, "obligations 至少一项（requires 必填它，文本又写不出空列表）", "空数组");
      return;
    }
    if (rq.counterexamples_closed !== undefined) {
      const c = this.arr(rq.counterexamples_closed, ptr + "/requires/counterexamples_closed", n.id, "counterexamples_closed");
      if (c === null) return;
      const names2 = this.refs(c, "merge.counterexamples_closed", ptr + "/requires/counterexamples_closed", n.id);
      if (names2 === null) return;
      this.item(1, "counterexamples_closed " + names2 + ";");
    }
    if (rq.note !== undefined) this.up(ptr + "/requires/note", n.id, "requires 只有 obligations 与 counterexamples_closed 两个字段", "多出 note");
    if (!this.enum(n.on_fail, ["reject", "hold"], ptr + "/on_fail", n.id, "失败动作")) return;
    this.item(1, "on_fail " + n.on_fail + ";");
    this.noteItem(n, ptr);
  }

  emitNode(nd, ptr) {
    if (!nd || typeof nd !== "object" || Array.isArray(nd)) { this.up(ptr, null, "节点是对象", Array.isArray(nd) ? "数组" : typeof nd); return; }
    const kw = TEXT_KIND[nd.kind];
    if (!kw) {
      this.up(ptr + "/kind", typeof nd.id === "string" ? nd.id : null, "0.1 文本只承载这 12 种节点",
        "收到 kind=" + JSON.stringify(nd.kind),
        "§10：0.3 节点（ExecutionGraph、Plan、BackendProfile、VerificationPolicy）当前只有 IR 形式，文本写法 deferred");
      return;
    }
    if (typeof nd.id !== "string" || !ULID.test(nd.id)) { this.up(ptr + "/id", null, "节点 id 是 26 位 ULID", JSON.stringify(nd.id)); return; }
    let name;
    if (NAMED_KINDS.includes(nd.kind)) {
      if (typeof nd.name !== "string") { this.up(ptr + "/name", nd.id, "IR 的 " + nd.kind + " 节点带 name（schema 必填）", JSON.stringify(nd.name)); return; }
      name = this.claim(nd.kind, nd.name, nd.id, ptr);
    } else {
      const key = this.keyOf(nd.id, ptr + "/id", nd.id);
      if (key === null) return;
      if (key.slice(0, key.indexOf("|")) !== nd.kind) {
        this.bad("E_TEXT_BINDING_MISMATCH", "/binding/names/" + key, nd.id, "绑定表键的种类等于节点种类",
          "节点是 " + nd.kind + "，绑定表却把 " + nd.id + " 记在 " + key, "§8：键是 种类|名字，种类写错就恢复不出名字");
        return;
      }
      name = key.slice(key.indexOf("|") + 1);
    }
    if (name === null) return;
    if (nd.kind === "Contract" || nd.kind === "Transform") {
      const it = this.iface(nd.interface, ptr + "/interface");
      if (it === null) return;
      this.out.push(kw + " " + name + " " + it);
    } else {
      if (nd.interface !== undefined) this.up(ptr + "/interface", nd.id, nd.kind + " 节点不带 interface", "带了 interface 字段");
      this.out.push(kw + " " + name);
    }
    this.out.push("{");
    const body = this["body" + nd.kind];
    if (typeof body !== "function") { this.up(ptr + "/kind", nd.id, "本层支持的节点种类", nd.kind); return; }
    body.call(this, nd, ptr);
    this.out.push("}");
    this.out.push("");
  }

  run() {
    const ir = this.ir;
    if (!ir || typeof ir !== "object" || Array.isArray(ir)) {
      this.up("/", null, "一个 0.2 图对象", "收到 " + (Array.isArray(ir) ? "数组" : typeof ir));
      return null;
    }
    if (ir.ahua !== "0.2") this.up("/ahua", null, 'IR 文档版本只能是 "0.2"（0.1 文本是 0.2 IR 的投影）', JSON.stringify(ir.ahua), "§1：0.1、0.2、0.3 是三层，不是同一语言的三个版本");
    if (ir.kind !== "Graph") this.up("/kind", null, '根 kind 是 "Graph"', JSON.stringify(ir.kind));
    if (ir.note !== undefined) this.up("/note", typeof ir.id === "string" ? ir.id : null, "图级 note 在 0.1 文本里没有写法", "IR 带了图级 note",
      "§8 第 6 条点名的三处之一（stat 条款、budget 条款、图级 note）");
    if (typeof ir.id !== "string" || !ULID.test(ir.id)) this.up("/id", null, "图 id 是 26 位 ULID", JSON.stringify(ir.id));
    else if (this.bindGraph && this.bindGraph !== ir.id) {
      this.up("/id", ir.id, "绑定表的 graph 字段就是这张图的 id", "绑定表写 " + this.bindGraph + "，图自身是 " + ir.id,
        "§8 第 1 条：图自身在绑定表里有一个 ULID（键 graph）");
    }
    if (!Array.isArray(ir.nodes)) { this.up("/nodes", null, "nodes 是数组", typeof ir.nodes); return null; }
    if (this.diags.length) return null;
    const policies = ir.nodes.filter((x) => x && x.kind === "Policy");
    if (policies.length !== 1) {
      this.bad("E_TEXT_POLICY_COUNT", "/policy", typeof ir.policy === "string" ? ir.policy : null,
        "每张图恰好一个 policy 节点", "图上有 " + policies.length + " 个 Policy 节点",
        "§5：policy 是图级的，多个不是一个图");
      return null;
    }
    if (ir.policy !== policies[0].id) {
      this.up("/policy", policies[0].id, "根 policy 字段就是那个 Policy 节点的 id（读回来时工具由图推出这个值）",
        "IR 写的是 " + JSON.stringify(ir.policy), "§8 第 2 条一一对应：文本里没有第二个出口");
      return null;
    }
    if (ir.policy !== undefined && ir.policy !== null) {
      const pk = this.keyOf(policies[0].id, "/policy", policies[0].id);
      if (pk === null) return null;
      if (!pk.startsWith("Policy|")) this.up("/policy", policies[0].id, "Policy 节点的名字键", pk + " 占了它的 id");
    }
    this.out.push("ahua 0.1;");
    this.out.push("");
    for (let i = 0; i < ir.nodes.length; i++) this.emitNode(ir.nodes[i], "/nodes/" + i);
    if (ir.edges !== undefined) {
      if (!Array.isArray(ir.edges)) this.up("/edges", null, "edges 是数组", typeof ir.edges);
      else for (let i = 0; i < ir.edges.length; i++) {
        const e = ir.edges[i]; const ptr = "/edges/" + i;
        if (!e || typeof e !== "object") { this.up(ptr, null, "边是 {from,to,kind}", typeof e); continue; }
        if (!this.enum(e.kind, ["depends", "refines"], ptr + "/kind", null, "边种类")) continue;
        if (e.from === e.to) {
          this.up(ptr + "/to", null, "edge.to 不得就是 from 端已指的节点", "from 与 to 同为 " + e.from,
            "§8 允许种类表末行：边不连接节点自身");
          continue;
        }
        const a = this.ref(e.from, "edge.from", ptr + "/from", null); if (a === null) continue;
        const b = this.ref(e.to, "edge.to", ptr + "/to", null); if (b === null) continue;
        this.out.push("edge from " + a + " to " + b + " kind " + e.kind + ";");
        this.out.push("");
      }
    }
    if (ir.extensions !== undefined) {
      if (!Array.isArray(ir.extensions)) this.up("/extensions", null, "extensions 是数组", typeof ir.extensions);
      else for (let i = 0; i < ir.extensions.length; i++) {
        const x = ir.extensions[i]; const ptr = "/extensions/" + i;
        if (!x || typeof x !== "object") { this.up(ptr, null, "扩展声明是 {id, version}", typeof x); continue; }
        if (typeof x.id !== "string" || !EXT_ID_RE.test(x.id)) { this.up(ptr + "/id", null, "extension_id（小写字母数字，单横杠连接）", JSON.stringify(x.id), "§4"); continue; }
        if (typeof x.version !== "string" || !SEMVER_RE.test(x.version)) { this.up(ptr + "/version", null, "semver", JSON.stringify(x.version)); continue; }
        this.out.push("extension " + x.id + " version " + x.version + ";");
        this.out.push("");
      }
    }
    if (this.diags.length) return null;
    const lines = this.out.join("\n").replace(/\n+$/, "");
    return lines + "\n";
  }

  bindingOut() {
    const names = {};
    for (const [k, v] of [...this.names.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) names[k] = v;
    return { graph: this.ir && typeof this.ir.id === "string" ? this.ir.id : this.bindGraph, names };
  }
}

// IR → 文本，并按 §8 第 4 条自己读回来对账（A5 单向可测：IR(T′) ≡ IR(T)，以规范化图根哈希比较）。
// 拒写一律 E_TEXT_UNPROJECTABLE 并给 JSON 指针；文本层不替 C1/C2 修图。
export function projectGraph(ir, bindingRaw) {
  const p = new Projector(ir, bindingRaw);
  if (p.diags.length) return { diagnostics: p.diags, text: null, binding: null };
  const text = p.run();
  if (text === null) return { diagnostics: p.diags, text: null, binding: null };
  const binding = p.bindingOut();
  const back = parseText(text, binding);
  if (back.diagnostics.length) {
    const d = back.diagnostics[0];
    return {
      diagnostics: [mk("E_TEXT_UNPROJECTABLE", d.path, d.node,
        "投影件读回来时不得先报错（§8.4：IR(T′) 必须等于 IR(T)）",
        "读回撞在 " + d.code + "：" + d.message,
        "这是投影器自身的缺陷（§8 第 6 条要求投影器读回文本再返回）。按 §12 的做法报给 PM，不在投影件里将就")],
      text: null, binding: null,
    };
  }
  let baseIn, baseOut;
  try { baseIn = graphBase(p.ir); baseOut = graphBase(back.ir); }
  catch (e) {
    return {
      diagnostics: [mk("E_TEXT_UNPROJECTABLE", "/", null, "原图要能算出规范化根哈希", "根哈希算不出来：" + e.message,
        "tools/ahuav/hash.mjs 的 graphBase：重复 id 与不合 §8.4 形状在这里出码")],
      text: null, binding: null,
    };
  }
  if (baseIn !== baseOut) {
    const ptr = firstDiff(p.ir, back.ir, "") || "/";
    return {
      diagnostics: [mk("E_TEXT_UNPROJECTABLE", ptr, null,
        "IR(T′) ≡ IR(T)（§8.4 以规范化图根哈希比较，不以文本字节比较）",
        "投影件读回来的图与原图不符：" + baseIn.slice(0, 12) + "… ≠ " + baseOut.slice(0, 12) + "…，第一处差异在 " + ptr,
        "投影器写不出这一支（对照 §8 第 3 条补充映射与 §5 声明一览）。报 PM，不改 IR 凑哈希")],
      text: null, binding: null,
    };
  }
  return { diagnostics: [], text, binding: back.binding, base: baseIn };
}
