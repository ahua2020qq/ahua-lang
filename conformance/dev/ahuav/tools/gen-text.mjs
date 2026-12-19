#!/usr/bin/env node
// AHUA ahuav dev 夹具生成器（C8：0.1 文本 ↔ IR 0.2 双向投影 + A5 往返向量）
// 判据来源（一手）：
//   spec/0.1-core.md §1（文本是 IR 0.2 的投影）、§2（事实住账本，文本只带声明与接口）、
//   §5（policy 图级，每文件恰好一个）、§6（transform 必绑 capability）、§7（表达式与算符）、
//   §8 第 1 条（名字唯一、允许种类、未绑定按首次出现顺序铸造）、§8:109-112（edge.from=Transform、
//   edge.to=任意节点但不取 from 端已指节点、多候选即 E_TEXT_NAME_AMBIGUOUS、无候选记 unresolved）、
//   §8.4 A5 单向可测（IR(T′) ≡ IR(T)，比规范化根哈希不比字节）、§8.6（写不回去的一律 E_TEXT_UNPROJECTABLE 并给 JSON 指针）、
//   spec/0.1-core.md:254（`edge from get_user to get_user` 的 to 落在同名契约上——本件第 pb-self-edge-resolves 例钉住它），
//   spec/grammar/ahua-0.1.pegjs（每个列表产生式都要求 ≥1 项，所以「字段在但空数组」不是文本可表达的形状），
//   schema/diagnostics.json 的 11 支 E_TEXT_* 释义。
// 输入只用本席可读材料：conformance/corpus/text/（公开规范语料，MANIFEST 带每份输入的 sha256）与
// conformance/dev/ahuav/graph/graph.base.ahuair.json（取 0.3 节点种类当「文本写不出」的反例）。
// 不写 conformance/held-out，不导入 tools/ahuac 的任何代码（PM m-6b19884e2eb4 与 schema/README.md 规则 10）。
// 本件自带断言：期望（码＋JSON 指针）是手写的，跑出来不一致就直接非零退出，绝不把现件输出抄成期望。
// 用法：node conformance/dev/ahuav/tools/gen-text.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseText, projectGraph, MINT_SCHEME } from "../../../../tools/ahuav/text.mjs";
import { graphBase } from "../../../../tools/ahuav/hash.mjs";
import { checkGraph } from "../../../../tools/ahuav/rules.mjs";
import { Registry, validate } from "../../../../tools/ahuav/schema.mjs";
import { parseStrictBytes } from "../../../../tools/ahuav/json-strict.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..", "..");
const OUT = path.join(ROOT, "conformance", "dev", "ahuav", "text");
const CORPUS = path.join(ROOT, "conformance", "corpus", "text");
const GRAPH0 = path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");
const clone = (o) => structuredClone(o);
const sha = (s) => crypto.createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

const sreg = new Registry();
sreg.add(parseStrictBytes(fs.readFileSync(path.join(ROOT, "schema", "ahuair.schema.json"))));
const AIR = "urn:ahua:schema:ahuair:v0";
const schemaValid = (ir) => validate(sreg, AIR, ir).valid;

const corpusManifest = JSON.parse(fs.readFileSync(path.join(CORPUS, "MANIFEST.json"), "utf8"));
const corpusExpect = new Map(corpusManifest.samples.map((s) => [s.file, s]));
const readCorpus = (rel) => {
  const s = corpusExpect.get(rel);
  if (!s) throw new Error("公开语料清单里没有 " + rel);
  const text = fs.readFileSync(path.join(CORPUS, rel), "utf8");
  if (sha(text) !== s.sha256) throw new Error(rel + " 与 MANIFEST 公布的 sha256 不符（语料被改过，夹具不能照它出期望）");
  return text;
};

// 基准文本与它的 IR／绑定表（公开语料的 A5 向量，23 个节点、26 个绑定键）
const SRC = readCorpus("valid/all_declarations.ahua");
const B = parseText(SRC);
if (B.diagnostics.length) throw new Error("基准文本读不出干净 IR：" + B.diagnostics.map((d) => d.code).join(","));
const IR0 = clone(B.ir);
const BIND0 = clone(B.binding);
if (Object.keys(BIND0.names).length !== 26 || B.ir.nodes.length !== 23) throw new Error("基准图的节点数／绑定键数与既有口径不符，夹具得重导");

const CASES = {};
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const problems = [];
const sigOf = (list) => list.map((d) => d.code + "@" + (d.path === null ? "-" : d.path)).join(" ; ");
const dir = (slug) => "case-" + slug;
const put = (slug, file, content) => {
  const d = path.join(OUT, dir(slug));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, file), content);
  return dir(slug) + "/" + file;
};
const declsOf = (ir) => ir.nodes.filter((n) => n.name).map((n) => n.kind.toLowerCase() + " " + n.name);

function record(slug, entry, got, want) {
  const g = sigOf(got);
  const w = sigOf(want);
  if (g !== w) problems.push(slug + "：期望 " + w + "，实测 " + g);
  entry.recorded_diag_paths = got.map((d) => d.code + "@" + (d.path === null ? "-" : d.path));
  got.forEach((d, i) => { if (entry.expect[i]) entry.expect[i].recorded_actual = String(d.actual).slice(0, 120); });
  CASES[slug] = entry;
}

// —— 1. 往返向量（rt-）：文本 → IR → 文本 → IR 的规范化根哈希必须相同（§8.4 A5） ——
// also＝图本身没闭合带来的图层码（公开语料里有三份留了未声明的名字）：它不是文本层诊断，
// 但决定退出码，逐份钉住才不会把「图不全」误读成「文本不合文法」。
const RT = [
  ["all-declarations", "valid/all_declarations.ahua", "每种声明、每个条目各写一次；公开语料自带的 A5 向量",
    ["E_GRAPH_REF_UNRESOLVED", "E_GRAPH_REF_UNRESOLVED"]],
  ["blob-external", "valid/blob_external.ahua", "带 external URL 的 blob 引用，路径里有字母 s", []],
  ["delimiter-space", "valid/delimiter-space.ahua", "闭合 } 与 ) 之前的空白与注释", []],
  ["extension", "valid/extension.ahua", "extension id 的单横杠词法", ["E_GRAPH_REF_UNRESOLVED"]],
  ["function-type", "valid/function_type.ahua", "参数是函数类型（fn 同时是合法类型名）", []],
  ["operator-symbols", "valid/operator_symbols.ahua", "!a、a&&b、a||b 的符号算符", []],
  ["permission-api", "valid/permission_api.ahua", "spec/0.1-core.md 的唯一代码块，含 from get_user to get_user 那条边",
    ["E_GRAPH_REF_UNRESOLVED"]],
  ["string-escapes", "valid/string-escapes.ahua", "字符串的五种转义", []],
  ["url-semicolon", "valid/url-semicolon.ahua", "URL 路径里的分号不结束条目", []],
];
for (const [slug, rel, note, also] of RT) {
  const text = readCorpus(rel);
  const p = parseText(text);
  if (p.diagnostics.length) throw new Error("rt-" + slug + " 读不回干净 IR：" + sigOf(p.diagnostics));
  const q = projectGraph(p.ir, p.binding);
  if (q.diagnostics.length) throw new Error("rt-" + slug + " 投影失败：" + sigOf(q.diagnostics));
  if (q.base !== graphBase(p.ir)) throw new Error("rt-" + slug + " 投影后的根哈希与源图不符");
  const graphCodes = checkGraph(p.ir).filter((d) => d.severity === "error").map((d) => d.code).sort();
  if (graphCodes.join(",") !== [...also].sort().join(",")) throw new Error("rt-" + slug + " 的图层码与手写期望不符：实测 " + graphCodes.join(","));
  const input = put("rt-" + slug, "input.ahua", text);
  const projected = put("rt-" + slug, "projected.ahua", q.text);
  const binding = put("rt-" + slug, "binding.json", JSON.stringify(q.binding, null, 2) + "\n");
  CASES["rt-" + slug] = {
    kind: "roundtrip", note, corpus: "conformance/corpus/text/" + rel, corpus_sha256: corpusExpect.get(rel).sha256,
    files: { input, projected, binding }, nodes: p.ir.nodes.length, decls: declsOf(p.ir),
    expect_base: q.base, expect_projected_sha256: sha(q.text), expect: [], expect_other_codes: also,
    expect_exit: also.length ? 1 : 0,
  };
}

// —— 2. 投影反例（pj-）：图合 ahuair schema，但形状写不成 0.1 文本 ——
// 每例从基准 IR 变异而来，变异前先断言「变异后仍合 schema」——不然拒绝就归 C1 而不是文本层。
function pjCase(slug, note, mutate, want, opts = {}) {
  const ir = clone(IR0);
  const binding = clone(BIND0);
  mutate(ir, binding);
  if (!opts.schemaReject && !schemaValid(ir)) throw new Error("pj-" + slug + " 变异后的图不合 ahuair schema，反例失效（拒绝会归 C1）");
  if (opts.schemaReject && schemaValid(ir)) throw new Error("pj-" + slug + " 本想当 C1 反例，图却合 schema，用例失效");
  const p = projectGraph(ir, binding);
  const got = opts.schemaReject ? [] : p.diagnostics;
  const input = put("pj-" + slug, "input.ahuair.json", JSON.stringify(ir, null, 2) + "\n");
  // 绑定表一律落盘：无名字种类（Hypothesis 等）只能靠它得到名字，缺了它连正向例也推不出来
  const files = { input, binding: put("pj-" + slug, "binding.json", JSON.stringify(binding, null, 2) + "\n") };
  if (p.text !== null) files.projected = put("pj-" + slug, "projected.ahua", p.text);
  const entry = {
    kind: "project", note, files,
    schema_valid: schemaValid(ir),
    expect: want.map((w) => ({ ...w, recorded_actual: null })),
    expect_exit: want.length ? 1 : 0,
  };
  if (opts.schemaReject) {
    entry.expect_codes_prefix = ["E_SCHEMA_MALFORMED", "E_UNKNOWN_FIELD"];
    entry.expect_no_text_codes = true;
    entry.expect_exit = 1;
    entry.recorded_schema_codes = p.diagnostics.map((d) => d.code + "@" + d.path);
    CASES["pj-" + slug] = entry;
    return;
  }
  record("pj-" + slug, entry, got, want);
}

const N = (ir, i) => ir.nodes[i];
// 基准文本（公开语料的 all_declarations）本身留了一个未声明的名字 hash_password，
// 所以任何以它为 fix 件或输入的读例子，图层码恒为这两支：写在一处，免得逐例手抄错。
const SRC_FIX = ["E_GRAPH_REF_UNRESOLVED", "E_GRAPH_REF_UNRESOLVED"];
pjCase("graph-note", "IR 带了图级 note：0.1 文本没有图级说明的位置（§8.6 点名的三支之一）",
  (ir) => { ir.note = "图级说明"; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/note" }]);
pjCase("stat-note", "stat 条款的 note：文本的 stat 语句没有这个槽（§8.6）",
  (ir) => { N(ir, 9).stat[0].note = "x"; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/stat/0/note" }]);
pjCase("budget-note", "budget 条款的 note：同上",
  (ir) => { N(ir, 9).budget[0].note = "x"; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/budget/0/note" }]);
pjCase("allow-empty", "capability.allow 写成空数组：文法里列表产生式至少一项，读回来字段就没了",
  (ir) => { N(ir, 1).allow = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/1/allow" }]);
pjCase("regions-empty", "data.regions 空数组：同上",
  (ir) => { N(ir, 0).data.regions = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/0/data/regions" }]);
pjCase("declassify-grants-empty", "declassify_grants 空数组：同上",
  (ir) => { N(ir, 0).declassify_grants = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/0/declassify_grants" }]);
pjCase("scope-empty", "grant.scope 空数组：同上",
  (ir) => { N(ir, 1).scope = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/1/scope" }]);
pjCase("pre-empty", "contract.pre 空数组：文本里没有「写了但一项都没有」的 pre",
  (ir) => { N(ir, 9).pre = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/pre" }]);
pjCase("post-empty", "contract.post 空数组：同上",
  (ir) => { N(ir, 9).post = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/post" }]);
pjCase("stat-empty", "contract.stat 空数组：同上",
  (ir) => { N(ir, 9).stat = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/stat" }]);
pjCase("budget-empty", "contract.budget 空数组：同上",
  (ir) => { N(ir, 9).budget = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/budget" }]);
pjCase("type-params-empty", "interface.type_params 空数组：type_params 产生式至少一个名字",
  (ir) => { N(ir, 9).interface.type_params = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/interface/type_params" }]);
pjCase("type-ref-empty-args", "type_ref.args 空数组：Result<> 不合文法",
  (ir) => { N(ir, 9).interface.result = { ty: "ref", name: "X", args: [] }; },
  [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/interface/result/args" }]);
pjCase("edges-empty", "顶层 edges 写成空数组：文本省略边就没有 edges 字段，[] 与缺省在规范图里不是同一个值",
  (ir) => { ir.edges = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/edges" }]);
pjCase("extensions-empty", "顶层 extensions 空数组：同上",
  (ir) => { ir.extensions = []; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/extensions" }]);
pjCase("nameless-unbound", "无名字种类（Hypothesis）的 id 不在绑定表里：文本只能靠绑定表得到名字",
  (ir, bd) => { delete bd.names["Hypothesis|auth_within_budget"]; },
  [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/14/id" }]);
pjCase("binding-mismatch", "绑定表说 Metric|p95_latency_ms 是另一个 id：键对不上号，引用也就指不到名字",
  (ir, bd) => { bd.names["Metric|p95_latency_ms"] = "00000000000000000000000ZZ9"; },
  [{ code: "E_TEXT_BINDING_MISMATCH", path: "/binding/names/Metric|p95_latency_ms" },
    { code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/stat/0/metric" },
    { code: "E_TEXT_UNPROJECTABLE", path: "/nodes/14/falsifiable/metric" }]);
pjCase("one-ulid-two-names", "一个 ULID 绑两个名字：绑定表本身不自洽（§8 第 1 条）",
  (ir, bd) => { bd.names["Metric|order_accuracy"] = bd.names["Metric|p95_latency_ms"]; },
  [{ code: "E_TEXT_BINDING_MISMATCH", path: "/binding/names/Metric|p95_latency_ms" }]);
pjCase("binding-malformed", "键写成小写种类名：不是「种类|名字」的形状",
  (ir, bd) => { bd.names["metric|lower"] = "00000000000000000000000ZZ8"; },
  [{ code: "E_TEXT_BINDING_MALFORMED", path: "/binding" }]);
pjCase("depends-wrong-kind", "transform.depends 指向 Metric：§8 的允许种类是 Transform，投影器只认绑定表里的种类",
  (ir) => { N(ir, 11).depends = [N(ir, 3).id]; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/11/depends/0" }]);
pjCase("edge-self", "顶层边 from 与 to 同一个节点：§8:110 边不连接节点自身，文本没有这种写法",
  (ir) => { ir.edges[0].to = ir.edges[0].from; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/edges/0/to" }]);
pjCase("url-trailing-semicolon", "external URL 以分号结尾：文本里这个分号会结束条目，读回来的 URL 少一个字符",
  (ir) => { N(ir, 6).content.external_url = "https://datasets.example.org/orders/8123.jsonl;"; },
  [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/6/content/external_url" }]);
pjCase("exponent-literal", "字面量写成 1e-7：number 产生式没有指数形式，读回来是另一个数",
  (ir) => { N(ir, 9).pre[0] = { lit: 1e-7 }; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/pre/0/lit" }]);
pjCase("ref-true", "把 true 当名字引用：词法上 true/false 先于 name 匹配，读回来是字面量",
  (ir) => { N(ir, 9).pre[0] = { ref: "true" }; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/pre/0/ref" }]);
pjCase("nary-and", "and 带三个操作数：文法的 bool 产生式是左递归二元，读回来是嵌套的两个 and",
  (ir) => { N(ir, 9).pre[0] = { bool: "and", args: [{ ref: "a" }, { ref: "b" }, { ref: "c" }] }; },
  [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/9/pre/0/args" }]);
pjCase("policy-root-mismatch", "图根 policy 指向 Metric 节点：文本的 policy 声明只能有一个且就是图根（§5）",
  (ir) => { ir.policy = N(ir, 3).id; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/policy" }]);
pjCase("control-char", "unit 串里有 U+0001：五种转义之外的控制字符写不出可回读的字面量",
  (ir) => { N(ir, 3).unit = "ms\u0001"; }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/3/unit" }]);
pjCase("grant-id-not-grant", "declassify_grants 引用了 Policy 自己的 id：授权名走 Grant| 专用槽，种类要对得上",
  (ir) => { N(ir, 0).declassify_grants[0].id = ir.nodes[0].id; },
  [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/0/declassify_grants/0/id" }]);

// 0.3 才有的节点种类：0.1 文本没有对应声明（§10 推迟项），投影器必须拒绝而不是硬编一个关键字
const graph0 = JSON.parse(fs.readFileSync(GRAPH0, "utf8"));
for (const kind of ["BackendProfile", "ExecutionGraph"]) {
  const node = graph0.nodes.find((n) => n.kind === kind);
  if (!node) throw new Error("规则层基图里没有 " + kind + " 节点，反例失效");
  pjCase("node-03-" + kind.toLowerCase(), "图上多了一个 0.3 的 " + kind + " 节点：0.1 文本没有它的声明（§10）",
    (ir) => { ir.nodes.push(clone(node)); }, [{ code: "E_TEXT_UNPROJECTABLE", path: "/nodes/23/kind" }]);
}

// C1 先拦下的三支：形状都不合 ahuair，文本层不该重复出码（分层证据）
pjCase("c1-metric-note", "Metric 节点带 note：ahuair 的 metric 定义里没有这个字段，归 C1",
  (ir) => { N(ir, 3).note = "x"; }, [], { schemaReject: true });
pjCase("c1-negative-confidence", "stat.confidence_level 为负：unit_interval 的 schema 下界拦住，归 C1",
  (ir) => { N(ir, 9).stat[0].confidence_level = -0.5; }, [], { schemaReject: true });
pjCase("c1-capability-null", "transform.capability 写成 null：schema 的 oneOf 不含 null，归 C1",
  (ir) => { N(ir, 11).capability = null; }, [], { schemaReject: true });

// 投影正向（pj-pos-*）：这些形状看着像坑，其实文本写得出来，必须零诊断（不误抓）
pjCase("pos-impl-none", "impl=null：文本写 impl none;，读回来还是 null",
  (ir) => { N(ir, 11).impl = null; }, []);
pjCase("pos-effects-fixed-empty", "effects.fixed 为空数组：文本写 effects {}，与缺省不同但可回读",
  (ir) => { N(ir, 9).interface.effects = { fixed: [] }; }, []);
pjCase("pos-stat-satisfies-altref", "stat 的阈值引用别的名字：走 satisfies 支，不紧凑成 OP RHS",
  (ir) => { N(ir, 9).stat[1].threshold = { cmp: "le", args: [{ ref: "other_name" }, { lit: 1 }] }; }, []);
pjCase("pos-calibration-on-fast", "calibration 挂在没有实现的候选上：位置合法，合不合规矩归规则层",
  (ir) => { N(ir, 12).calibration = clone(N(ir, 11).calibration); }, []);
pjCase("pos-type-params-absent", "interface.type_params 缺省：不写 type_params 子句",
  (ir) => { delete N(ir, 9).interface.type_params; }, []);
pjCase("pos-trigger-absent", "transform.trigger_condition 缺省：没这条语句",
  (ir) => { delete N(ir, 11).trigger_condition; }, []);
pjCase("pos-blob-ref-absent", "dataset 只有 external_url 没有 blob 摘要：文本只写 external 支",
  (ir) => { delete N(ir, 6).content.blob_ref; }, []);
pjCase("pos-two-kinds-same-name", "契约与变换同名：edge from 变换 to 同名契约靠 from 端排除解析（spec/0.1-core.md:254）",
  (ir, bd) => {
    const c = clone(N(ir, 10)); c.id = "000000000000000000000000Z0"; c.name = "list_orders_impl";
    ir.nodes.push(c);
    ir.edges.push({ from: N(ir, 13).id, to: c.id, kind: "refines" });
    bd.names["Contract|list_orders_impl"] = c.id;
  }, []);

// —— 3. 读取反例（pb-）：公开语料的 13 个非法样例 + 本席为剩下几支码补的手写样例 ——
function pbCase(slug, note, opts) {
  const text = opts.corpus ? readCorpus(opts.corpus) : opts.text;
  const binding = opts.binding === "self" ? clone(BIND0) : opts.binding ? clone(opts.binding) : null;
  const p = parseText(text, binding);
  const files = {};
  files.input = put("pb-" + slug, "input.ahua", text);
  if (binding) files.binding = put("pb-" + slug, "binding.json", JSON.stringify(binding, null, 2) + "\n");
  let fixCodes = [];
  if (opts.fixText !== undefined) {
    files.fix = put("pb-" + slug, "fix.ahua", opts.fixText);
    const fp = parseText(opts.fixText);
    const fc = fp.ir ? checkGraph(fp.ir).filter((d) => d.severity === "error").map((d) => d.code).sort() : [];
    if (fp.diagnostics.length || fc.join(",") !== (opts.fixCodes || []).sort().join(",")) {
      throw new Error("pb-" + slug + " 的 fix 件不干净：" + sigOf(fp.diagnostics) + " / " + fc.join(","));
    }
    fixCodes = opts.fixCodes || [];
  }
  const want = opts.expect || [];
  const entry = {
    kind: "parse", note, corpus: opts.corpus ? "conformance/corpus/text/" + opts.corpus : null,
    corpus_sha256: opts.corpus ? corpusExpect.get(opts.corpus).sha256 : null,
    uses_binding: !!binding, files,
    expect: want.map((w) => ({ ...w, recorded_actual: null })),
    expect_other_codes: opts.also || [],
    expect_exit: want.length || (opts.also || []).length ? 1 : 0,
    fix_file: opts.fixText !== undefined ? dir("pb-" + slug) + "/fix.ahua" : null,
    fix_expect_codes: fixCodes,
    fix_binding: opts.fixBindingSelf ? put("pb-" + slug, "fix-binding.json", JSON.stringify(BIND0, null, 2) + "\n") : null,
  };
  if (opts.mint) entry.recorded_mint = opts.mint;
  record("pb-" + slug, entry, p.diagnostics, want);
  if (opts.also) {
    if (!p.ir) { problems.push("pb-" + slug + "：要判 " + opts.also.join(",") + " 却没拿到 IR"); return; }
    const other = checkGraph(p.ir).filter((d) => d.severity === "error").map((d) => d.code).sort();
    const want2 = [...opts.also].sort();
    if (other.join(",") !== want2.join(",")) problems.push("pb-" + slug + "：图层期望 " + want2.join(",") + "，实测 " + other.join(","));
  }
}

// 3.1 公开语料的 13 个非法样例：期望全部来自本层实测，逐条钉码与落点
const PB_CORPUS = [
  ["bad-version", '版本号产生式不收单段整数，先撞语法', "offset 5 "],
  ["boolean-called", "true(...) 不是合法调用：布尔字面量不能被当函数名", "offset 336 "],
  ["evidence-decl", "evidence 不是 0.1 的顶层声明（事实住账本，§2）", "offset 10 "],
  ["extension-dotted", "extension id 不能带点", "offset 24 "],
  ["extension-underscore", "extension id 不能带下划线", "offset 21 "],
  ["fact-field", "transform 块里没有 measured 这类事实字段（§2）", "offset 287 "],
  ["metric-note", "metric 块不收 note：三种能写说明的位置里没有它", "offset 390 "],
  ["missing-header", "文件头缺失", "offset 0 "],
  ["poly-runon", "effects {poly e} 后面连着写效果名", "offset 314 "],
  ["short-hash", "sha256: 后必须恰好 64 位小写十六进制", "offset 61 "],
  ["statement-body", "块内写语句体：0.1 的块只收条目", "offset 200 "],
  ["string-escape-unknown", "反斜杠之后只能是五种转义", "offset 443 "],
  ["unknown-item", "顶层出现未知声明", "offset 10 "],
];
for (const [slug, note, must] of PB_CORPUS) {
  const code = slug === "string-escape-unknown" ? "E_TEXT_BAD_ESCAPE" : "E_TEXT_SYNTAX";
  pbCase(slug, note + "（公开语料 invalid/" + slug + ".ahua）", {
    corpus: "invalid/" + slug + ".ahua", expect: [{ code, path: null, must_contain: must }],
  });
}

// 3.2 手写补充：语料没覆盖到的那几支 E_TEXT_*
pbCase("unsupported-version", "ahua 0.2; 合文法但不是 0.1（§1：0.1/0.2/0.3 是三层，不是同一语言的三个版本）", {
  text: SRC.replace("ahua 0.1;", "ahua 0.2;"),
  expect: [{ code: "E_TEXT_UNSUPPORTED_VERSION", path: null, must_contain: "收到 ahua 0.2;" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("version-two-digit", "ahua 0.10; 合文法但版本号不等于 0.1", {
  text: SRC.replace("ahua 0.1;", "ahua 0.10;"),
  expect: [{ code: "E_TEXT_UNSUPPORTED_VERSION", path: null, must_contain: "收到 ahua 0.10;" }],
});
pbCase("policy-zero", "删掉唯一的 policy 声明：每文件恰好一个（§5）", {
  text: SRC.slice(0, SRC.indexOf("policy team_default {")) + SRC.slice(SRC.indexOf("\ncapability cap_api {")),
  expect: [{ code: "E_TEXT_POLICY_COUNT", path: "/policy", must_contain: "收到 0 个" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("policy-two", "把 policy 块复制一份改名：两个图根＋两条 Grant 重名", {
  text: (() => {
    const a = SRC.indexOf("policy team_default {"), b = SRC.indexOf("\ncapability cap_api {");
    const block = SRC.slice(a, b);
    return SRC.slice(0, a) + block + block.replace("team_default", "team_second") + SRC.slice(b);
  })(),
  expect: [
    { code: "E_TEXT_NAME_REDEFINED", path: null, must_contain: "Grant|export_audit" },
    { code: "E_TEXT_NAME_REDEFINED", path: null, must_contain: "Grant|respond_client" },
    { code: "E_TEXT_POLICY_COUNT", path: "/policy", must_contain: "收到 2 个" },
  ],
});
pbCase("metric-redefined", "第二个 metric 用了同名 metric：同种类同名唯一（§8 第 1 条）", {
  text: SRC + '\nmetric p95_latency_ms { unit "ms"; higher_is_better false; }\n',
  expect: [{ code: "E_TEXT_NAME_REDEFINED", path: null, must_contain: "Metric|p95_latency_ms" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("grant-redefined", "第二个 grant 用了同名授权：Grant 用自己的种类槽", {
  text: SRC.replace("  grant respond_client {", "  grant export_audit {"),
  expect: [{ code: "E_TEXT_NAME_REDEFINED", path: null, must_contain: "Grant|export_audit" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("note-twice", "transform 块里 note 写两次：块内单写条目第二次出现即报错", {
  text: SRC.replace('  note "candidate one";\n', '  note "a";\n  note "b";\n'),
  expect: [{ code: "E_TEXT_DUPLICATE_ITEM", path: null, must_contain: "第二次 note" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("capability-missing", "transform 块没有 capability 条目（§6）", {
  text: SRC.replace("  capability cap_api;\n", ""),
  expect: [{ code: "E_TEXT_MISSING_CAPABILITY", path: null, must_contain: "没绑定 capability" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("name-uppercase", "metric 名大写开头：name 是 [a-z][A-Za-z0-9_]*", {
  text: SRC.replace("metric p95_latency_ms {", "metric P95lat {"),
  expect: [{ code: "E_TEXT_SYNTAX", path: null, must_contain: "需要 name" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
const TWIN = '\nmetric dup_name { unit "x"; higher_is_better false; }\n' +
  'dataset dup_name { content sha256:00000000000000000000000000000000000000000000000000000000000000aa size 3; license "CC0-1.0"; }\n';
pbCase("edge-to-ambiguous", "edge to 端的名字同时是 metric 与 dataset 的名字：多候选即拒绝，不猜（§8:112）", {
  text: SRC + TWIN + "edge from find_order_impl to dup_name kind refines;\n",
  expect: [{ code: "E_TEXT_NAME_AMBIGUOUS", path: null, must_contain: "同时是 Metric 与 Dataset" }],
  fixText: SRC, fixCodes: SRC_FIX,
});
pbCase("self-edge-resolves", "edge from get_user to get_user：to 端排除出发节点，落在同名契约上（spec/0.1-core.md:254）", {
  text: readCorpus("valid/permission_api.ahua"), expect: [],
});
pbCase("self-edge-single-candidate", "from 与 to 同名且该名字只有一种种类：to 端排除后无候选，记 unresolved 由 C2 出码", {
  text: SRC.replace("edge from find_order_impl to find_order kind refines;", "edge from find_order_impl to find_order_impl kind refines;"),
  expect: [], also: ["E_GRAPH_REF_UNRESOLVED", "E_GRAPH_REF_UNRESOLVED", "E_GRAPH_REF_UNRESOLVED"],
});
const COLL = clone(BIND0);
COLL.names["Metric|never_declared"] = COLL.names["Capability|cap_batch"];
delete COLL.names["Capability|cap_batch"];
pbCase("binding-mint-collision", "删掉一条绑定又把这个槽位给一个文本里不存在的名字：铸造撞槽，不跳过也不复用", {
  text: SRC, binding: COLL,
  expect: [{ code: "E_TEXT_BINDING_MISMATCH", path: "/binding/names/Capability|cap_batch", must_contain: "要铸造到" }],
  fixText: SRC, fixCodes: SRC_FIX, fixBindingSelf: true,
});
const DUPBIND = clone(BIND0); DUPBIND.names["Metric|other_name"] = DUPBIND.names["Metric|p95_latency_ms"];
pbCase("binding-ulid-twice", "绑定表里一个 ULID 同时是两个名字：读取侧就拒，不等投影", {
  text: SRC, binding: DUPBIND,
  expect: [{ code: "E_TEXT_BINDING_MISMATCH", path: "/binding/names/Metric|other_name", must_contain: "同时绑定" }],
  fixText: SRC, fixCodes: SRC_FIX, fixBindingSelf: true,
});
pbCase("binding-graph-not-ulid", "绑定表的 graph 字段不是 26 位 ULID", {
  text: SRC, binding: { graph: "nope", names: {} },
  expect: [{ code: "E_TEXT_BINDING_MALFORMED", path: "/binding", must_contain: "graph 字段不是 26 位 ULID" }],
  fixText: SRC, fixCodes: SRC_FIX, fixBindingSelf: true,
});
pbCase("binding-names-missing", "绑定表缺 names 字段", {
  text: SRC, binding: { graph: BIND0.graph },
  expect: [{ code: "E_TEXT_BINDING_MALFORMED", path: "/binding", must_contain: "names 字段缺失" }],
  fixText: SRC, fixCodes: SRC_FIX, fixBindingSelf: true,
});
pbCase("no-binding-mints", "不给绑定表：新 ULID 按名字首次出现的顺序铸造，未声明的名字进 *| 槽（§8 铸造口径）", {
  text: SRC, expect: [], also: ["E_GRAPH_REF_UNRESOLVED", "E_GRAPH_REF_UNRESOLVED"],
  mint: { graph: BIND0.graph, hash_password: BIND0.names["*|hash_password"], cap_api: BIND0.names["Capability|cap_api"] },
});
pbCase("with-binding", "给回投影出的绑定表：文本层零诊断，图仍未闭合（hash_password 没声明）", {
  text: SRC, binding: "self", expect: [],
  also: ["E_GRAPH_REF_UNRESOLVED", "E_GRAPH_REF_UNRESOLVED"],
});

// —— 落盘 ——
for (const [slug, c] of Object.entries(CASES)) {
  const src = c.files;
  for (const [role, rel] of Object.entries(src)) {
    const abs = path.join(OUT, rel);
    if (!fs.existsSync(abs)) throw new Error("用例 " + slug + " 的 " + role + " 文件没写出来：" + rel);
  }
}
const manifest = {
  ahuav_dev_fixture: "0.1",
  generated_by: "node conformance/dev/ahuav/tools/gen-text.mjs",
  caliber: "C8 文本层（0.1 文本 ↔ IR 0.2 双向投影）场景台账。三类用例：" +
    "rt-* 往返向量（公开语料 9 份合法文本，各带 input.ahua／projected.ahua／binding.json，钉规范化根哈希与投影件字节哈希，判据是 §8.4 的 IR(T′)≡IR(T)——比根哈希不比字节）；" +
    "pj-* 投影用例（input.ahuair.json 全部先过 ahuair schema，形状合法却写不成文本的才归文本层，钉 E_TEXT_UNPROJECTABLE 的 JSON 指针；" +
    "pj-c1-* 是反向着色的三支：形状就不合 schema，必须由 C1 出 E_SCHEMA_MALFORMED/E_UNKNOWN_FIELD 而文本层一支 E_TEXT_* 都不发，避免同一缺陷两套码）；" +
    "pb-* 读取用例（公开语料 13 个非法样例逐条钉码与 offset，加本席为 UNSUPPORTED_VERSION／POLICY_COUNT／NAME_REDEFINED／DUPLICATE_ITEM／NAME_AMBIGUOUS／MISSING_CAPABILITY／BINDING_* 补的手写样例）。" +
    "跑法：ahuav text roundtrip <input.ahua>、ahuav text project [--binding <binding.json>] <input.ahuair.json>、ahuav text parse [--binding <binding.json>] <input.ahua>；" +
    "--text-out/--binding-out 只落工件，stdout 永远只有一份合 ahuadiag 的诊断件。" +
    "expect 里的 code＋path 是手写期望（生成器现场断言，不一致就非零退出）；recorded_actual 是现场取值的 message 片段，只用来防漂移，不作为规则依据。" +
    "fix_file 是「把缺陷改回去」的反向钉：同一支码应当随之消失。" +
    "铸造口径 MINT_SCHEME 逐字写在 CASES.json 的 mint_scheme 字段里，pb-no-binding-mints 钉住铸造出来的槽位。" +
    "本件不导入 tools/ahuac 的任何代码（PM m-6b19884e2eb4、schema/README.md 规则 10）；11 支 E_TEXT_* 的注册表归口是 ahuac，" +
    "ahuav 发同一批码走的是共用白名单，归口改判待 PM 裁决。",
  grammar: "spec/grammar/ahua-0.1.pegjs",
  corpus_manifest: "conformance/corpus/text/MANIFEST.json",
  base_graph: "conformance/dev/ahuav/graph/graph.base.ahuair.json",
  base_text: "conformance/corpus/text/valid/all_declarations.ahua",
  base_text_sha256: corpusExpect.get("valid/all_declarations.ahua").sha256,
  mint_scheme: MINT_SCHEME,
  cases: CASES,
};
fs.writeFileSync(path.join(OUT, "CASES.json"), JSON.stringify(manifest, null, 2) + "\n");
if (problems.length) {
  console.error("生成中断，" + problems.length + " 条期望与实测不符：");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("写出 " + Object.keys(CASES).length + " 例 C8 文本层夹具到 conformance/dev/ahuav/text/（rt " +
  RT.length + "／pj " + Object.keys(CASES).filter((k) => k.startsWith("pj-")).length +
  "／pb " + Object.keys(CASES).filter((k) => k.startsWith("pb-")).length + "）");
