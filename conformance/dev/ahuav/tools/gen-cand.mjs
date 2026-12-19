#!/usr/bin/env node
// AHUA ahuav dev 夹具生成器（C7：多候选比较里 IR 判得出的那部分＝硬契约）
// 判据来源（一手）：schema/diagnostics.json 的 E_CANDIDATE_CONTRACT 释义逐字
// （"A candidate fails a hard contract and cannot be selected. When every candidate fails, all are rejected and no ranking applies."）、
// spec/0.2-draft.md:107（同一变换的多个实现是多个 Transform 节点，IR 里不选中）、
// spec/0.1-core.md:104（candidate_set.target / candidates 的允许种类是 Transform）、
// schema/ahuair.schema.json 的 candidate_set（selection_rule.confirm_set 逐字 "Held-out confirmation set, separate from any development set"、
// transform.impl 的 oneOf[.., null] 注释 "null = declared interface only, no candidate yet."）。
// 输入只用本席可读材料：conformance/dev/ahuav/graph/graph.base.ahuair.json（gen.mjs 产的规则层零诊断正例）。
// 不写 conformance/held-out，不导入 tools/ahuac 的代码。
// 用法：node conformance/dev/ahuav/tools/gen-cand.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..", "..");
const OUT = path.join(ROOT, "conformance", "dev", "ahuav", "cand");
const BASE = path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");
const clone = (o) => structuredClone(o);
const sha = (s) => crypto.createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

// 夹具用的新 id 都走同一编号口径（Crockford base32，无 I/L/O/U，过 ahuair 的 ulid 模式）
const cid = (n) => "01K7CAND" + String(n).padStart(18, "0");
const tid = (n) => "01K7TRAN" + String(n).padStart(18, "0");
const CSET = "01K8Z3Q9V2J5N7X4M6P8R0V009"; // 基图里那个候选集
const TARGET = "01K8Z3Q9V2J5N7X4M6P8R0T206"; // 被争议的变换（基图原有）
const CAND2 = "01K8Z3Q9V2J5N7X4M6P8R0T212"; // 同契约的第二实现（gen.mjs 已补）
const CONTRACT = "01K8Z3Q9V2J5N7X4M6P8R0T205";
const PLAN_N = "01K8Z3Q9V2J5N7X4M6P8R0V005";
const PLAN_A = "01K8Z3Q9V2J5N7X4M6P8R0V006";
const BAD = "01K8Z3Q9V2J5N7X4M6P8R0V999";

const base = JSON.parse(fs.readFileSync(BASE, "utf8"));
const START = base.nodes.length;
const devBlob = base.nodes.find((n) => n.kind === "Dataset").content.blob_hash;
const protoContract = base.nodes.find((n) => n.id === CONTRACT);
const protoImpl = base.nodes.find((n) => n.id === TARGET).impl;

function newContract(tag) {
  const c = clone(protoContract);
  c.id = cid(tag); c.name = "get_user_v2"; return c;
}
function newTransform(tag, name, contract, impl) {
  const t = clone(base.nodes.find((n) => n.id === TARGET));
  t.id = tid(tag); t.name = name; t.contract = contract; t.impl = impl === null ? null : clone(protoImpl);
  if (impl && impl.blob) t.impl = clone(impl);
  t.depends = [TARGET];
  return t;
}
const node = (g, id) => g.nodes.find((n) => n.id === id);

// —— 场景表：expect 是本席手写的期望（码 + 落点 + 节点 id + message 必含片段），由 c7.test.mjs 逐条对账 ——
// also＝本例里应当出现的非 C7 码（分层例靠 C2 出码），用来把「别的层也在报」与「C7 沉默」分开钉。
const CASES = {};
function caseOf(dir, note, mutate, expect, also) {
  const g = clone(base);
  const added = (mutate ? mutate(g) : []) || [];
  for (const n of added) g.nodes.push(n);
  const idxOf = new Map();
  added.forEach((n, k) => idxOf.set(n.id, START + k));
  idxOf.set(CSET, g.nodes.findIndex((n) => n.id === CSET));
  CASES[dir] = { note, graph: g, expect, also: also || [], idxOf, csAt: "/nodes/" + idxOf.get(CSET) };
}

// 1) 不误抓：同契约、都带实现体、确认集是图外 held-out blob → C7 零诊断
caseOf("case-sound", "基图原样：候选与目标同契约且各有实现体，确认集 blob 与图内数据集不同一份", () => [], []);

// 2) 一个候选绑了别的契约（新增一条真 Contract，让「种类对但契约不同」与「引用不成立」分得开）
caseOf("case-wrong-contract", "候选 get_user_cached 改绑另一条契约 → 不能被选中", (g) => {
  const c = newContract(1);
  node(g, CAND2).contract = c.id;
  return [c];
}, [{ code: "E_CANDIDATE_CONTRACT", rel: "/candidates/1", node: CSET, must: "绑的契约是" }]);

// 3) 只有接口声明、没有实现体（schema 逐字："null = declared interface only, no candidate yet."）
caseOf("case-no-impl", "候选 impl=null：还只是接口声明，算不上候选", (g) => {
  node(g, CAND2).impl = null;
}, [{ code: "E_CANDIDATE_CONTRACT", rel: "/candidates/1", node: CSET, must: "没有实现体" }]);

// 4) 一个候选两处不合格 → 一条诊断里说全，不拆成两条（同一缺陷一套码一次）
caseOf("case-two-defects-one-candidate", "同一候选既换契约又空实现：只出一条，message 里两件都写", (g) => {
  const c = newContract(2);
  const t = node(g, CAND2);
  t.contract = c.id; t.impl = null;
  return [c];
}, [{ code: "E_CANDIDATE_CONTRACT", rel: "/candidates/1", node: CSET, must: null, musts: ["绑的契约是", "没有实现体"] }]);

// 5) 整组不合格 → 逐条剔除 + 一条组级「全部拒绝，不排名」
caseOf("case-all-rejected", "两个候选都不合格（一个空实现、一个错契约）：三条诊断，末条是整组拒绝", (g) => {
  const c = newContract(3);
  node(g, CSET).candidates = [CAND2, tid(3)];
  node(g, CAND2).impl = null;
  return [c, newTransform(3, "get_user_async", c.id)];
}, [
  { code: "E_CANDIDATE_CONTRACT", rel: "/candidates/0", node: CSET, must: "没有实现体" },
  { code: "E_CANDIDATE_CONTRACT", rel: "/candidates/1", node: CSET, must: "绑的契约是" },
  { code: "E_CANDIDATE_CONTRACT", rel: "/candidates", node: CSET, must: "整组拒绝，不排名" },
]);

// 6) 确认集拿图内数据集凑数（开发集当 held-out 确认集用）
caseOf("case-confirm-set-is-dev-set", "confirm_set 的 blob 与图内数据集 requests.golden 同一份：比较证据无效", (g) => {
  node(g, CSET).selection_rule.confirm_set.blob_hash = devBlob;
}, [{ code: "E_CANDIDATE_CONTRACT", rel: "/selection_rule/confirm_set", node: CSET, must: "开发集当确认集用" }]);

// 7) 分层：候选里有一个 id 根本不在图里 → 归 C2（E_GRAPH_REF_UNRESOLVED），C7 不在坏引用上叠码
caseOf("case-dangling-candidate", "candidates 含悬空 id：只有 C2 出码，C7 沉默（剩下那一个候选合格，不算整组拒绝）", (g) => {
  node(g, CSET).candidates = [TARGET, BAD];
}, [], ["E_GRAPH_REF_UNRESOLVED"]);

// 8) 分层：目标自己绑的契约不成立 → 「候选与目标同契约」无从比，留给 C2
caseOf("case-target-contract-unresolved", "目标 Transform.contract 悬空：C2 出码，C7 不重复报候选不合格", (g) => {
  node(g, TARGET).contract = BAD;
}, [], ["E_GRAPH_REF_UNRESOLVED"]);

// 9) 分层＋§8 允许种类：候选填了 Plan → 种类问题归 C2，C7 不排名也不拒绝
caseOf("case-candidates-are-plans", "candidates 全是 Plan（spec/0.1-core.md:104 只允许 Transform）：C7 不参与，避免与 C2 出两套码", (g) => {
  node(g, CSET).candidates = [PLAN_N, PLAN_A];
}, [], ["E_GRAPH_REF_UNRESOLVED"]);

// 10) 明确判不出的那支：平票条款写在 selection_rule.rule 的自由文本里
caseOf("case-tie-clause-free-text", "rule 改成「平票自动取实现体最新的一个」：违反 C7 平票口径，但 IR 层读不出自由文本 → 零诊断", (g) => {
  node(g, CSET).selection_rule.rule = "平票时自动取 metric_version 最新的实现";
}, []);

// —— 落盘 ——
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const manifest = {
  ahuav_dev_fixture: "0.1",
  generated_by: "node conformance/dev/ahuav/tools/gen-cand.mjs",
  caliber: "C7 候选集硬契约场景台账。每 case 一份图（cand/graph.c7.*.ahuair.json，从 graph.base 变异而来，形状全部合 ahuair schema）。" +
    "跑法：ahuav check --doc ahuair <图>（C7 只读 IR，不需要账本）。expect 里 code=期望的 error 码，path=诊断落点（组级拒绝落在 /candidates，" +
    "逐条剔除落在 /candidates/<下标>，确认集污染落在 /selection_rule/confirm_set），node=候选集节点 id，must=message 必含片段。" +
    "判据一手：schema/diagnostics.json 的 E_CANDIDATE_CONTRACT 释义逐字、spec/0.2-draft.md:107、spec/0.1-core.md:104、" +
    "schema/ahuair.schema.json 的 transform.impl（null＝只有接口声明）与 candidate_set.selection_rule.confirm_set（held-out，与任何开发集分离）。" +
    "边界：比较维度与比较结果是账本事件（IR 里没有排名），「平票不得自动通过」写在 selection_rule.rule 的自由文本里，这两支本层不可判，" +
    "由 ahuav 在 stderr 记 NOT_MEASURED，不算通过；case-tie-clause-free-text 就是那条边界的反例（改了自由文本也不报）。" +
    "分层：候选 id 悬空、目标契约不成立、候选根本不是 Transform 三种情况都归 C2（E_GRAPH_REF_UNRESOLVED），C7 沉默，避免同一缺陷两套码。" +
    "expect_other_codes＝本例允许且必须出现的非 C7 码；整套 error 码集合按 expect ∪ expect_other_codes 对账，缺一多一都算不一致。",
  base_graph: "conformance/dev/ahuav/graph/graph.base.ahuair.json",
  dataset_blob_for_confirm_set: devBlob,
  cases: {},
};
for (const [dir, spec] of Object.entries(CASES)) {
  const gfile = "graph.c7." + dir.replace(/^case-/, "") + ".ahuair.json";
  fs.writeFileSync(path.join(OUT, gfile), JSON.stringify(spec.graph, null, 2) + "\n");
  manifest.cases[dir] = {
    graph: gfile, note: spec.note, candidate_set: CSET, cs_index: spec.idxOf.get(CSET),
    expect: spec.expect.map((e) => ({ code: e.code, path: spec.csAt + e.rel, node: e.node, must_contain: e.must, must_contain_all: e.musts || null })),
    expect_other_codes: spec.also,
    expect_exit: spec.expect.length || spec.also.length ? 1 : 0,
  };
}
fs.writeFileSync(path.join(OUT, "CASES.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("写出 " + Object.keys(CASES).length + " 例 C7 夹具到 conformance/dev/ahuav/cand/");
