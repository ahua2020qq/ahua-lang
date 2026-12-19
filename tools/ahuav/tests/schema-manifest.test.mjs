// AHUA ahuav：C1 对账——零依赖校验器对 examples/schema-v0 与 examples/ledger-v0 两份 MANIFEST 逐例同结论。
// 只读用例文件，不写 conformance/，不导入 tools/ahuac 的任何代码。
// 退出码：0 全对，1 有不一致，2 输入缺失或本层内部错误（环境错，不当门控结论）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Registry, validate, isUnknownFieldKeyword } from "../schema.mjs";
import { parseStrictBytes } from "../json-strict.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const results = [];
const esc = (s) => String(s).slice(0, 120).replace(/["\\\r\t]/g, (c) => ({ '"': '\\"', "\\": "\\\\", "\r": "\\r", "\t": "\\t" }[c]));
const check = (name, got, want) => results.push({ name, ok: got === want, got: esc(got), want: esc(want) });

const URN = (n) => `urn:ahua:schema:${n}:v0`;
const SCHEMA_FILES = ["ahuair", "ahuapatch", "ahuadiag", "ahuacontext", "ahualedger", "ledger-view"];

const reg = new Registry();
const readBuf = (rel) => {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) { console.error(`缺少文件: ${rel}`); process.exit(2); }
  return fs.readFileSync(p);
};
for (const n of SCHEMA_FILES) {
  const doc = parseStrictBytes(readBuf(path.join("schema", `${n}.schema.json`)));
  if (doc.$id !== URN(n)) { console.error(`${n}.schema.json 的 $id 不是 ${URN(n)}：${doc.$id}`); process.exit(2); }
  reg.add(doc);
}

function runSample(dir, spec, file) {
  const target = /^[a-z]+$/.test(spec) ? URN(spec) : spec;
  const data = (() => {
    const buf = readBuf(path.join(dir, file));
    try { return { strict: "ok", value: parseStrictBytes(buf) }; }
    catch (e) { return { strict: e.code || "E_STRICT", value: JSON.parse(buf.toString("utf8")) }; }
  })();
  let r;
  try { r = validate(reg, target, data.value); }
  catch (e) { return { verdict: "INTERNAL", errors: [{ path: "", keyword: "internal", message: e.message }], strict: data.strict }; }
  return { verdict: r.valid ? "valid" : "invalid", errors: r.errors, strict: data.strict };
}

const tables = [];
// 逐例首因（keyword@实例路径）钉子。右列是从 MANIFEST note + schema 定义读出来的应然位置，
// 不是把校验器当前输出抄回来：例 graph.invalid-fact-field 的 note 是 "status is a ledger fact, not an IR field"，
// 字段写在 nodes[2].status 上，ahuair 的 $defs.node 只有 unevaluatedProperties:false 会抓它，所以钉 unevaluatedProperties@/nodes/2/status。
// 判别字段对不上时 node_core 的 oneOf 全分支失败，首因只能是 oneOf@/nodes/N，深层原因由 message 转述。
const CAUSE = {
  "graph.invalid-fact-field.ahuair.json": "unevaluatedProperties@/nodes/2/status",
  "graph.invalid-evidence-node.ahuair.json": "oneOf@/nodes/1",
  "graph.invalid-self-reported-provenance.ahuair.json": "unevaluatedProperties@/nodes/2/role",
  "graph.invalid-lowercase-ulid.ahuair.json": "pattern@/nodes/1/id",
  "graph.invalid-type-path.ahuair.json": "oneOf@/nodes/2",
  "graph.invalid-blob-over-limit.ahuair.json": "oneOf@/nodes/2",
  "graph.invalid-e1-without-oracle-or-mutation.ahuair.json": "oneOf@/nodes/1",
  "graph.invalid-string-constraint.ahuair.json": "oneOf@/nodes/1",
  "graph.invalid-baseline-with-fallback.ahuair.json": "oneOf@/nodes/4",
  "graph.invalid-nonbaseline-without-fallback.ahuair.json": "oneOf@/nodes/4",
  "patch.invalid-governance-op.ahuapatch.json": "oneOf@/ops/0",
  "patch.invalid-incomplete-closure.ahuapatch.json": "const@/context_slice/closure_complete",
  "patch.invalid-fact-in-new-node.ahuapatch.json": "oneOf@/ops/0",
  "patch.invalid-bad-base.ahuapatch.json": "pattern@/base",
  "diag.invalid-unverified-fix.ahuadiag.json": "type@/diagnostics/0/verified_on",
  "diag.invalid-lowercase-code.ahuadiag.json": "pattern@/diagnostics/0/code",
  "diag.invalid-hint-with-patch.ahuadiag.json": "type@/diagnostics/0/patch_template",
  "context.invalid-ledger-state-copied-to-node.ahuacontext.json": "unevaluatedProperties@/nodes/0/status",
  "context.invalid-unknown-field.ahuacontext.json": "additionalProperties@/instructions",
  "ledger.invalid-float-timestamp.ahualedger.json": "type@/payload/timestamp",
  "ledger.invalid-fact-field.ahualedger.json": "additionalProperties@/payload/status",
  "ledger.invalid-e1-zero-suite.ahualedger.json": "pattern@/payload/test_suite_hash",
  "ledger.invalid-e1-author.ahualedger.json": "enum@/payload/producer_role",
  "ledger.invalid-e2-no-provenance.ahualedger.json": "required@/payload/model",
  "ledger.invalid-provenance-partial.ahualedger.json": "dependentRequired@/payload/seed",
  "ledger.invalid-missing-record-digest.ahualedger.json": "required@/record_digest",
  "ledger.invalid-zero-record-digest.ahualedger.json": "pattern@/record_digest",
  "ledger.invalid-waiver-missing.ahualedger.json": "required@/payload/waiver",
  "ledger.invalid-exception-one-signature.ahualedger.json": "minItems@/signatures",
  "ledger.invalid-exception-no-human.ahualedger.json": "contains@/signatures",
  "ledger.invalid-cross-subject-state.ahualedger.json": "enum@/payload/to_state",
  "ledger.invalid-genesis-prev.ahualedger.json": "const@/prev_hash",
  "ledger.invalid-signature-length.ahualedger.json": "pattern@/signatures/0/value",
  "ledger.invalid-seat-without-role.ahualedger.json": "required@/signatures/0/role",
  "ledger.invalid-checkpoint-zero-head.ahualedger.json": "pattern@/payload/head_hash",
  "ledger.invalid-kind-mismatch.ahualedger.json": "required@/payload/head_seq",
  "ledger.invalid-rotate-without-replaces.ahualedger.json": "required@/payload/replaces",
  "ledger.invalid-revoke-without-reason-code.ahualedger.json": "required@/payload/reason_code",
  "manifest.invalid-nested.json": "type@/versions",
};
for (const dir of ["examples/schema-v0", "examples/ledger-v0"]) {
  const manifest = parseStrictBytes(readBuf(path.join(dir, "MANIFEST.json")));
  for (const s of manifest.samples) {
    const got = runSample(dir, s.schema, s.file);
    tables.push({ dir: path.basename(dir), file: s.file, schema: s.schema, expect: s.expect, got: got.verdict, strict: got.strict, first: got.errors[0] });
    check(`${path.basename(dir)}/${s.file} → ${s.expect}`, got.verdict, s.expect);
    if (s.expect === "invalid") {
      const want = CAUSE[s.file];
      check(`${s.file} 首因`, want === undefined ? "MANIFEST 新增负例，钉子表里没有条目" : `${got.errors[0] ? got.errors[0].keyword + "@" + got.errors[0].path : "无错误"}`, want);
    }
  }
}
check("MANIFEST 负例数与钉子表条目数一致", tables.filter((t) => t.expect === "invalid").length, Object.keys(CAUSE).length);
// 严格 JSON 层（规则 10）在真件上不该误伤：66 例样例文件必须全部能被严格识别器吃下。
check("全部样例都过严格 JSON 层", tables.filter((t) => t.strict !== "ok").map((t) => t.file + ":" + t.strict).join(","), "");

// 逐例明细（明细里带首个失败的 keyword 与实例路径，供诊断码归属用）
for (const t of tables) {
  const f = t.first || {};
  console.log(`${t.got === t.expect ? "OK  " : "FAIL"} ${t.dir}/${t.file} [${t.schema}] expect=${t.expect} got=${t.got} strict=${t.strict}` +
    (f.keyword ? ` 首因=${f.keyword}@${f.path || "/"}` : ""));
}

// —— 诊断码归属钉：这三例必须是"字段不在 schema 定义内"这一类，映射 E_UNKNOWN_FIELD ——
const byFile = new Map(tables.map((t) => [t.file, t]));
const unknownFieldCases = [
  ["context.invalid-unknown-field.ahuacontext.json", "ahuacontext 顶层多写字段"],
  ["graph.invalid-fact-field.ahuair.json", "节点上写 ledger 事实字段"],
  ["ledger.invalid-fact-field.ahualedger.json", "记录上写 state 事实字段"],
];
for (const [file, why] of unknownFieldCases) {
  const t = byFile.get(file);
  const kw = t && t.first && t.first.keyword;
  check(`${file} 属未知字段类（${why}）`, kw !== undefined && isUnknownFieldKeyword(kw) ? "unknown-field" : `other:${kw}`, "unknown-field");
}

// —— 校验器自身的三向自证：现件干净 + 能抓错 + 不误抓 ——
// 不误抓：把已知合法例的一个字符串字段改成同模式的其他取值，仍应判 valid。
const cleanGraph = parseStrictBytes(readBuf("examples/schema-v0/graph.valid.ahuair.json"));
const clone = (o) => JSON.parse(JSON.stringify(o));
{
  const g = clone(cleanGraph);
  if (g.nodes) for (const n of g.nodes) if (typeof n.name === "string") n.name = n.name + "2";
  if (g.edges) for (const e of g.edges) if (typeof e.kind === "string") e.kind = e.kind;
  check("不误抓：改名后的合法图仍 valid", validate(reg, URN("ahuair"), g).valid, true);
}
// 能抓错：合法图删掉一个必填字段必须 invalid；补一个未定义字段必须 invalid 且属未知字段类。
{
  const g = clone(cleanGraph);
  delete g.nodes[0].id;
  const r = validate(reg, URN("ahuair"), g);
  check("能抓错：节点删 id 后 invalid", r.valid, false);
  check("能抓错：缺字段的诊断 keyword 是 required", r.errors[0] ? r.errors[0].keyword : "无错误", "required");
}
{
  const g = clone(cleanGraph);
  g.nodes[0].not_a_field = 1;
  const r = validate(reg, URN("ahuair"), g);
  check("能抓错：节点补未知字段后 invalid", r.valid, false);
  check("能抓错：未知字段走 unevaluatedProperties", isUnknownFieldKeyword(r.errors[0] ? r.errors[0].keyword : ""), true);
}
{
  const g = clone(cleanGraph);
  g.extra_top = 1;
  const r = validate(reg, URN("ahuair"), g);
  check("能抓错：图顶层补未知字段后 invalid", r.valid, false);
}
// 布尔 schema、$defs 指针、跨文件 URN 引用都要真跑到（ledger 的 id 引用 ahuair 的 ulid）
{
  const rec = parseStrictBytes(readBuf("examples/ledger-v0/ledger.valid-e0.ahualedger.json"));
  const g = clone(rec);
  g.id = "0000000000000000000000000a";
  const r = validate(reg, URN("ahualedger"), g);
  check("跨文件 $ref 生效：ulid 出现小写即 invalid", r.valid, false);
  check("跨文件 $ref 的诊断路径落在 /id", r.errors.some((e) => e.path === "/id"), true);
}
// contains 真跑到：exception 只需一个人签，必须靠 contains 抓住（MANIFEST 已有该例）
{
  const rec = parseStrictBytes(readBuf("examples/ledger-v0/ledger.valid-transition-exception.ahualedger.json"));
  const one = clone(rec);
  one.signatures = one.signatures.filter((s) => s.signer_kind === "human").slice(0, 1);
  check("exception 只留一签 invalid（minItems 与 contains 同时不满足）", validate(reg, URN("ahualedger"), one).valid, false);
  const all = clone(rec);
  all.signatures = all.signatures.map((s) => ({ ...s, signer_kind: "tool" }));
  check("contains 生效：两签数量够但都不是 human，invalid", validate(reg, URN("ahualedger"), all).valid, false);
}
// —— 本层自带合成 schema 钉：MANIFEST 66 例钉不到的语义 ——
// 6 份 schema 里没有能让两个 oneOf 分支同时命中的输入，也没有非 BMP 字符串，items 族关键字（prefixItems、
// additionalItems、unevaluatedItems、propertyNames、contains 之外的 min/maxContains、uniqueItems 的部分形）
// 也大多未被使用。这些语义只能由合成 schema 钉住，否则删掉对应实现也不会被发现。
const threw = (fn) => { try { fn(); return false; } catch { return true; } };
{
  const r2 = new Registry();
  const V = (id, sch, data) => validate(r2, { $id: id, ...sch }, data);
  check("oneOf 严格：两分支同时命中判 invalid", V("dev:a", { oneOf: [{ type: "string" }, { minLength: 1 }] }, "abc").valid, false);
  check("oneOf 严格：恰好一分支命中判 valid", V("dev:b", { oneOf: [{ type: "string" }, { minLength: 1 }] }, 5).valid, true);
  const EMOJI2 = String.fromCodePoint(0x1f600) + String.fromCodePoint(0x1f600);
  const EMOJI1 = String.fromCodePoint(0x1f600);
  check("长度按码点计：两个码点满足 min=max=2", V("dev:c", { type: "string", minLength: 2, maxLength: 2 }, EMOJI2).valid, true);
  check("长度按码点计：单个码点不足 minLength 2", V("dev:d", { type: "string", minLength: 2 }, EMOJI1).valid, false);
  check("未实现的关键字不静默放行（format 直接抛）", threw(() => V("dev:e", { format: "date-time" }, "2026-01-01")), true);
  check("x- 前缀注解按惯例忽略", threw(() => V("dev:f", { "x-note": "annotation", type: "string" }, "s")), false);
  check("prefixItems + additionalItems:false 抓住多余元素", V("dev:g", { prefixItems: [{ type: "string" }], additionalItems: false }, ["a", "b"]).valid, false);
  check("prefixItems 命中的位置不误抓", V("dev:h", { prefixItems: [{ type: "string" }], additionalItems: false }, ["a"]).valid, true);
  check("unevaluatedItems 抓住未被覆盖的下标", V("dev:i", { prefixItems: [{ const: "a" }], unevaluatedItems: false }, ["a", "b"]).valid, false);
  check("contains 的匹配不算 unevaluatedItems 覆盖", V("dev:j", { contains: { const: "a" }, unevaluatedItems: false }, ["a"]).valid, false);
  check("propertyNames 约束键名", V("dev:k", { propertyNames: { maxLength: 2 } }, { abc: 1 }).valid, false);
  check("uniqueItems 抓重复元素", V("dev:l", { uniqueItems: true }, [1, 1]).valid, false);
  check("uniqueItems 不误抓不同元素", V("dev:m", { uniqueItems: true }, [1, "1"]).valid, true);
  check("minContains 抬高标准", V("dev:n", { contains: { const: "a" }, minContains: 2 }, ["a", "b"]).valid, false);
  check("maxContains 封顶", V("dev:o", { contains: { const: "a" }, maxContains: 1 }, ["a", "a"]).valid, false);
  check("dependentSchemas 生效", V("dev:p", { dependentSchemas: { a: { required: ["b"] } } }, { a: 1 }).valid, false);
  check("if/then 成立时执行 then", V("dev:q", { if: { properties: { a: { const: 1 } }, required: ["a"] }, then: { required: ["b"] } }, { a: 1 }).valid, false);
  check("if 不成立时执行 else", V("dev:r", { if: { properties: { a: { const: 1 } }, required: ["a"] }, else: { required: ["z"] } }, { a: 2 }).valid, false);
  check("not 生效", V("dev:s", { not: { type: "string" } }, "x").valid, false);
  check("multipleOf 生效", V("dev:t", { multipleOf: 3 }, 10).valid, false);
  check("exclusiveMaximum 严格小于", V("dev:u", { exclusiveMaximum: 5 }, 5).valid, false);
  check("maxProperties 生效", V("dev:v", { maxProperties: 1 }, { a: 1, b: 2 }).valid, false);
  check("布尔 schema false 恒拒", V("dev:w", { properties: { a: false } }, { a: 1 }).valid, false);
  check("patternProperties 命中的键算已评估", V("dev:x", { allOf: [{ patternProperties: { "^a": { type: "number" } } }], unevaluatedProperties: false }, { ab: 1 }).valid, true);
}
// 图引用族：$ref 到不存在的位置、$anchor 缺失都必须是内部错误而不是判 valid
{
  const r3 = new Registry();
  check("$ref 指向不存在的 $defs 位置时抛内部错误", threw(() => validate(r3, { $id: "dev:y", $ref: "#/$defs/nope" }, 1)), true);
  check("$ref 指向未加载的 URN 时抛内部错误", threw(() => validate(r3, { $id: "dev:z", $ref: "urn:ahua:schema:none:v0" }, 1)), true);
  check("$anchor 可被同文档引用", validate(r3, { $id: "dev:anch", $defs: { d: { $anchor: "hit", type: "string" } }, $ref: "#hit" }, "s").valid, true);
}

{
  const empty = new Registry();
  empty.add(parseStrictBytes(readBuf("schema/ahuapatch.schema.json")));
  let code = "no-throw";
  try { validate(empty, URN("ahuapatch"), { ahua_patch: "0", base: "0".repeat(64), ops: [] }); }
  catch (e) { code = /未加载的 schema/.test(e.message) ? "unloaded-ref" : "other:" + e.message.slice(0, 40); }
  check("未加载被引 schema 时抛内部错误而不是判 valid", code, "unloaded-ref");
}

const bad = results.filter((r) => !r.ok);
console.log("");
for (const r of bad) console.log(`不一致 ${r.name}: got=${r.got} want=${r.want}`);
console.log(`schema 对账 ${results.length} 条，不一致 ${bad.length} 条`);
process.exit(bad.length ? 1 : 0);
