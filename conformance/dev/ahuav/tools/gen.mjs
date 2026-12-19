#!/usr/bin/env node
// AHUA ahuav dev 夹具生成器（C2 引用完整性 / C6 图级规则 / C7 候选集引用种类 / 补丁 F1+F2+目标存在性）
// 只读本席可读的材料：examples/schema-v0 的合法图与 schema/ 自身；产出落 conformance/dev/ahuav/。
// 不写 conformance/held-out，不导入 tools/ahuac 的代码。
// 用法：node conformance/dev/ahuav/tools/gen.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { graphBase, GraphIndex } from "../../../../tools/ahuav/hash.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..", "..");
const OUT = path.join(ROOT, "conformance", "dev", "ahuav");
const src = JSON.parse(fs.readFileSync(path.join(ROOT, "examples", "schema-v0", "graph.valid.ahuair.json"), "utf8"));
const clone = (o) => structuredClone(o);
const id = (n) => "01K8Z3Q9V2J5N7X4M6P8R0V" + String(n).padStart(3, "0");
const BAD = id(999);

// 基图 = 仓库合法例 + 一套 0.3 节点（后端画像、执行图、三条计划、两条义务、同契约的第二个实现、一个候选集）
const base = clone(src);
const T = "01K8Z3Q9V2J5N7X4M6P8R0T206";
const C = "01K8Z3Q9V2J5N7X4M6P8R0T205";
const M = "01K8Z3Q9V2J5N7X4M6P8R0T203";
const CAP = "01K8Z3Q9V2J5N7X4M6P8R0T202";
const DS = "01K8Z3Q9V2J5N7X4M6P8R0T204";
const MRG = "01K8Z3Q9V2J5N7X4M6P8R0T211";
// 反例与假设是仓库合法例里带来的 0.3 节点，§8 的种类收紧要在它们身上各出一例才判得动
const CX = "01K8Z3Q9V2J5N7X4M6P8R0T208";
const HYP = "01K8Z3Q9V2J5N7X4M6P8R0T207";
const EG = id(1), PB = id(2), PQ = id(3), PL = id(4), PN = id(5), PA = id(6), OB = id(7), OC = id(8), CS = id(9), IP = id(10);
// C7 的候选集要「多个候选」才判得动：同一契约下的第二个实现（spec/0.2-draft.md:107：同一变换的多个实现是多个 Transform 节点）。
// 确认集 blob 必须是图外另备的 held-out 内容（schema/ahuair.schema.json candidate_set.selection_rule.confirm_set
// 逐字 "Held-out confirmation set, separate from any development set"），不能拿图内 Dataset 的 blob 凑数。
const T2 = "01K8Z3Q9V2J5N7X4M6P8R0T212";
const sha = (s) => crypto.createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");
const t206 = src.nodes.find((n) => n.id === T);
const suite1 = clone(src.nodes.find((n) => n.kind === "Obligation" && n.level === "E1").test_suite);
base.nodes.push(
  { id: PB, kind: "BackendProfile", name: "cpu_classical", class: "cpu", deterministic: true, approximate: false },
  { id: PQ, kind: "BackendProfile", name: "quantum_sim", class: "quantum_sim", deterministic: false, approximate: true },
  { id: EG, kind: "ExecutionGraph", name: "main", objective: [{ metric: M, sense: "min" }],
    constraints: [{ cmp: "lt", args: [{ ref: "false_alarm" }, { lit: 0.02 }] }],
    nodes: [{ id: IP, op: "get_user", impls: [T, T2], ports: { in: ["ctx"], out: ["result"] }, effects: ["io", "db"] }],
    edges: [], plans: [PL, PN, PA], scheduler: { strategy: "static", seed: 20261219 } },
  { id: PL, kind: "Plan", graph: EG, backend: PB, is_classical_baseline: true, fallback: null,
    triggers: [{ on: "exec_failure" }], semantic_equivalence: "exact" },
  { id: PN, kind: "Plan", graph: EG, backend: PB, is_classical_baseline: false, fallback: PL,
    triggers: [{ on: "timeout" }], semantic_equivalence: "bounded_error", error_budget: { lit: 0.01 } },
  { id: PA, kind: "Plan", graph: EG, backend: PQ, is_classical_baseline: false, fallback: PN,
    triggers: [{ on: "verification_fail" }], semantic_equivalence: "bounded_error", error_budget: { lit: 0.05 } },
  { id: OB, kind: "Obligation", target: T, level: "E0", check: "capability_bound" },
  // obligation.target 的允许种类只有 Transform（spec/0.1-core.md:104）：早先这例指向契约 C，会让「零诊断正例」自己违 §8，已改指 T。
  { id: OC, kind: "Obligation", target: T, level: "E1", test_suite: suite1 },
  { id: T2, kind: "Transform", name: "get_user_cached", interface: clone(t206.interface), contract: C, capability: CAP,
    impl: { blob: { blob_hash: sha("ahuav-dev-impl-cached"), size: 141 }, lang: "typescript", entry: "getUserCached" },
    depends: [T], calibration: [] },
  { id: CS, kind: "CandidateSet", target: T, candidates: [T, T2],
    selection_rule: { rule: "先比 false_alarm，平票不得自动通过", confirm_set: { blob_hash: sha("ahuav-dev-heldout-confirmation-set"), size: 4096 }, metric_version: "1.0.0" } },
);

function mutate(fn) { const g = clone(base); fn(g); return g; }
function setNode(g, nid, rel, v) {
  const p = rel.split("/").filter((s) => s !== "");
  let c = g.nodes.find((x) => x.id === nid);
  for (let i = 0; i < p.length - 1; i++) c = Array.isArray(c) ? c[Number(p[i])] : c[p[i]];
  c[p[p.length - 1]] = v;
}

const graphCases = [
  ["graph.base", "规则层零诊断的正例（不误抓）", () => base, []],
  ["graph.dup-node-id", "两个节点同一个 id（规则 1）", () => mutate((g) => { g.nodes.push(clone(g.nodes.find((n) => n.id === T))); }), ["E_GRAPH_DUPLICATE_NODE_ID"]],
  ["graph.dangling-capability", "Transform.capability 指向不存在的节点", () => mutate((g) => setNode(g, T, "/capability", BAD)), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.wrong-kind-contract", "Transform.contract 指向 Obligation 而非 Contract", () => mutate((g) => setNode(g, T, "/contract", OB)), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.dangling-edge", "顶层 edges 端点指向不存在的节点", () => mutate((g) => { g.edges.push({ from: BAD, to: C, kind: "depends" }); }), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.dangling-stat", "Contract.stat 的 metric 悬空", () => mutate((g) => {
    setNode(g, C, "/stat", [{ metric: BAD, dataset: DS, threshold: { lit: 0.9 }, confidence_level: 0.95, sample_size: 400, test_method: "one_sided_exact_binomial", multiple_comparison: "holm_bonferroni", applicability: "prod", valid_until: "2027-01-01" }]);
  }), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.wrong-kind-merge-obligation", "Merge.requires.obligations 填了 Transform 的 id", () => mutate((g) => setNode(g, MRG, "/requires/obligations", [T])), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.wrong-kind-plan-backend", "Plan.backend 指向 Contract 而非 BackendProfile", () => mutate((g) => setNode(g, PL, "/backend", C)), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.dangling-inner-impl", "执行图内算子的 impls 指向不存在的节点", () => mutate((g) => setNode(g, EG, "/nodes/0/impls", [BAD])), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.dangling-port-edge", "执行图内连线指向图外 id（图内 id 与 IR id 是两套命名空间）", () => mutate((g) => {
    g.nodes.find((x) => x.id === EG).edges.push({ from: { node: IP, port: "result" }, to: { node: T, port: "ctx" }, kind: "data" });
  }), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.no-baseline", "执行图里一个 classical baseline 都没有", () => mutate((g) => {
    setNode(g, PL, "/is_classical_baseline", false); setNode(g, PL, "/fallback", PN); setNode(g, PL, "/error_budget", { lit: 0.02 });
  }), ["E_PLAN_NO_FALLBACK", "E_FALLBACK_CYCLE"]],
  ["graph.fallback-not-plan", "回退目标存在但是 Contract 不是 Plan（回退链断在种类上）", () => mutate((g) => setNode(g, PA, "/fallback", C)), ["E_GRAPH_REF_UNRESOLVED", "E_FALLBACK_CHAIN_BROKEN"]],
  ["graph.fallback-cycle", "两条非基线计划互相回退成环", () => mutate((g) => { setNode(g, PN, "/fallback", PA); setNode(g, PA, "/fallback", PN); }), ["E_FALLBACK_CYCLE"]],
  ["graph.fallback-missing", "回退目标不在图里（引用层＋C6 各出一条）", () => mutate((g) => setNode(g, PA, "/fallback", BAD)), ["E_FALLBACK_CHAIN_BROKEN", "E_GRAPH_REF_UNRESOLVED"]],
  ["graph.fallback-cross-graph", "回退链跨到另一个执行图", () => mutate((g) => {
    const EG2 = id(11);
    g.nodes.push({ id: EG2, kind: "ExecutionGraph", name: "other", objective: [{ metric: M, sense: "min" }], constraints: [],
      nodes: [{ id: id(12), op: "audit", impls: [T], ports: { in: ["ctx"], out: ["r"] }, effects: ["io"] }], edges: [], plans: [PL], scheduler: { strategy: "static" } });
    setNode(g, PA, "/fallback", PL); setNode(g, PN, "/graph", EG2);
  }), ["E_FALLBACK_CHAIN_BROKEN"]],
  // C7 的引用种类面（spec/0.1-core.md:104 §8 允许种类表）：候选集的目标与候选只能是 Transform，种类不符在 C2 就出码。
  ["graph.candidate-not-transform", "CandidateSet.candidates 填了 Plan 的 id（spec/0.1-core.md:104 只允许 Transform）", () => mutate((g) => setNode(g, CS, "/candidates/1", PN)), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.candidate-target-not-transform", "CandidateSet.target 填了 Contract 的 id", () => mutate((g) => setNode(g, CS, "/target", C)), ["E_GRAPH_REF_UNRESOLVED"]],
  // §8 允许种类表其余位置的收紧（spec/0.1-core.md:104/107/109/110）：这些位置原先只判「指得到节点」，现在连种类一起判。
  ["graph.obligation-target-contract", "Obligation.target 填了 Contract（§8:104 只允许 Transform）", () => mutate((g) => setNode(g, OC, "/target", C)), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.counterexample-target-contract", "Counterexample.target 填了 Contract（§8:104 只允许 Transform）", () => mutate((g) => setNode(g, CX, "/target", C)), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.merge-targets-contract", "Merge.targets 填了 Contract（§8:104 只允许 Transform）", () => mutate((g) => setNode(g, MRG, "/targets", [C])), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.hypothesis-tests-not-obligation", "Hypothesis.tests 填了 Transform（§8:107 只允许 Obligation）", () => mutate((g) => setNode(g, HYP, "/tests", [T])), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.depends-not-transform", "Transform.depends 填了 Contract（§8:104 只允许 Transform）", () => mutate((g) => setNode(g, T2, "/depends", [C])), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.edge-from-not-transform", "顶层 edge 的 from 端填 Contract（§8:109 只允许 Transform）", () => mutate((g) => { g.edges.push({ from: C, to: T, kind: "depends" }); }), ["E_GRAPH_REF_UNRESOLVED"]],
  ["graph.edge-self-connect", "顶层 edge 的 from 与 to 同为 Transform T206（§8:110 边不连接节点自身）", () => mutate((g) => { g.edges.push({ from: T, to: T, kind: "depends" }); }), ["E_GRAPH_REF_UNRESOLVED"]],
];

const OPS_EFFECT = {
  set_impl: "impl", set_note: "note", set_interface: "interface",
  add_dependency: "dependency", remove_dependency: "dependency",
  add_node: "structure", remove_node: "structure", replace_subgraph: "structure",
};
const BASE = graphBase(base);
// requires_roles 至少一项（ahuapatch schema 的 minItems 1）：按 README 规则 6 的权限分层给默认值。
const op = (o) => { const e = OPS_EFFECT[o.op]; return Object.assign({ effects: [e], requires_roles: e === "impl" || e === "note" ? ["Builder"] : ["Specifier"] }, o); };
const mk = (ops, role, over) => Object.assign({
  ahua_patch: "0.2", id: id(20), base: BASE,
  proposer: { actor: "a".repeat(64), role: role || "Specifier" },
  context_slice: { slice_digest: "4".repeat(64), closure_complete: true },
  ops: ops,
}, over || {});
const implOf = (lang) => ({ blob: clone(src.nodes.find((n) => n.kind === "Transform").impl.blob), lang, entry: "get_user" });
// interface 必须合 ahuair 的 fn_interface（params 元素是 name/type，result 是 type_expr），
// 所以从基图的 Transform 上取真件再改，不凭记忆造形状。
const srcIface = src.nodes.find((n) => n.kind === "Transform").interface;
const fnOf = (extraParams) => { const f = clone(srcIface); if (extraParams) f.params = f.params.concat(extraParams); return f; };
const tempOf = (t) => "$" + t;
const newTransform = (t) => {
  const n = clone(src.nodes.find((x) => x.kind === "Transform"));
  n.id = tempOf(t); n.name = "get_user_v2"; n.impl = implOf("typescript");
  return { temp: tempOf(t), node: n };
};
const IDX = new GraphIndex(base);
const full = { semantic_hash: IDX.semanticHash(T), interface_closure_hash: IDX.interfaceHash(T) };
const H = { semantic_hash: full.semantic_hash, interface_closure_hash: full.interface_closure_hash, root_hash: BASE };
const newOb = (t) => { const n = clone(base.nodes.find((x) => x.id === OB)); n.id = tempOf(t); return { temp: tempOf(t), node: n }; };

const patchCases = [
  ["patch.set-impl-builder", "Builder 改实现：允许，规则层零诊断", () => mk([op({ op: "set_impl", node: T, expect: full, impl: implOf("typescript") })], "Builder"), []],
  ["patch.set-note-builder", "Builder 改说明：前置哈希齐全，规则层零诊断（不误抓）", () => mk([op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "补一段说明" })], "Builder"), []],
  ["patch.builder-set-interface", "Builder 改接口：越权（规则 6）", () => mk([op({ op: "set_interface", node: T, expect: full, interface: fnOf([{ name: "ctx", type: { ty: "ref", name: "Ctx" } }]) })], "Builder"), ["E_PATCH_ROLE_FORBIDDEN"]],
  ["patch.effects-underreport", "set_interface 只自报 note 效果：漏报即绕权限（规则 11）", () => mk([op({ op: "set_interface", node: T, effects: ["note"], expect: full, interface: fnOf([]) })], "Specifier"), ["E_PATCH_ROLE_FORBIDDEN"]],
  ["patch.requires-roles-relax", "会签清单写 Builder 以放宽提议权限（规则 6）", () => mk([op({ op: "add_dependency", from: T, to: C, requires_roles: ["Builder"], expect: { interface_closure_hash: H.interface_closure_hash } })], "Specifier"), ["E_PATCH_ROLE_FORBIDDEN"]],
  ["patch.set-impl-missing-closure", "set_impl 少 interface_closure_hash（F2 缺字段）", () => mk([op({ op: "set_impl", node: T, expect: { semantic_hash: H.semantic_hash }, impl: implOf("typescript") })], "Builder"), ["E_PATCH_PRECONDITION_INCOMPLETE"]],
  ["patch.stale-semantic", "set_impl 的 semantic_hash 与当前图不符（F2 值不符＝并发冲突）", () => mk([op({ op: "set_impl", node: T, expect: { semantic_hash: "f".repeat(64), interface_closure_hash: H.interface_closure_hash }, impl: implOf("typescript") })], "Builder"), ["E_PATCH_CONFLICT"]],
  ["patch.stale-root", "replace_subgraph 的 root_hash 与基图不符，同时要两名 Verifier 签名", () => mk([op({ op: "replace_subgraph", remove: [T], add: [newTransform("t1")], expect: { root_hash: "e".repeat(64) } })], "Specifier"), ["E_PATCH_CONFLICT", "E_QUORUM_INSUFFICIENT"]],
  ["patch.target-absent", "补丁目标不在 base 图里（C2）", () => mk([op({ op: "set_impl", node: BAD, expect: full, impl: implOf("typescript") })], "Specifier"), ["E_GRAPH_REF_UNRESOLVED"]],
  ["patch.wrong-base", "base 不等于基图根哈希", () => mk([op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "说明" })], "Builder", { base: "f".repeat(64) }), ["E_PATCH_BASE_MISMATCH"]],
  ["patch.dup-temp", "同一补丁两个 add_node 用同一临时标签（规则 6）", () => mk([op({ op: "add_node", ...newOb("t1") }), op({ op: "add_node", ...newOb("t1") })], "Specifier"), ["E_GRAPH_REF_UNRESOLVED"]],
  ["patch.undeclared-temp", "remove_dependency 引用未声明的临时标签", () => mk([op({ op: "remove_dependency", from: T, to: tempOf("nope"), expect: { interface_closure_hash: H.interface_closure_hash } })], "Specifier"), ["E_GRAPH_REF_UNRESOLVED"]],
  ["patch.replace-subgraph-review", "前置哈希齐全的 replace_subgraph 仍要两名独立 Verifier（规则 6）", () => mk([op({ op: "replace_subgraph", remove: [T], add: [newTransform("t1")], expect: { root_hash: H.root_hash } })], "Specifier"), ["E_QUORUM_INSUFFICIENT"]],
  // dependency 类没有 node 字段：expect.interface_closure_hash 锚在 from 节点上（PM m-7dd02191162d 第 2 条）。
  // 「expect 缺 interface_closure_hash」这一支不在此立例：ahuapatch 的 $defs.expect 对 dependency 已写成必填，C1 就出 E_SCHEMA_MALFORMED，规则层不再重复出码。
  ["patch.add-dep-ok", "add_dependency 的闭包哈希取 from 节点当前值：规则层零诊断（不误抓）", () => mk([op({ op: "add_dependency", from: T, to: C, expect: { interface_closure_hash: IDX.interfaceHash(T) } })], "Specifier"), []],
  ["patch.add-dep-stale", "add_dependency 的闭包哈希与 from 节点当前值不符（F2 值不符＝并发冲突）", () => mk([op({ op: "add_dependency", from: T, to: C, expect: { interface_closure_hash: "d".repeat(64) } })], "Specifier"), ["E_PATCH_CONFLICT"]],
  ["patch.remove-dep-anchored-to-from", "remove_dependency 只锚 from：填 to 节点的闭包哈希同样按并发冲突拒", () => mk([op({ op: "remove_dependency", from: T, to: C, expect: { interface_closure_hash: IDX.interfaceHash(C) } })], "Specifier"), ["E_PATCH_CONFLICT"]],
];

fs.mkdirSync(path.join(OUT, "graph"), { recursive: true });
fs.mkdirSync(path.join(OUT, "patch"), { recursive: true });
const cases = [];
function dump(kind, name, note, make, expect) {
  const rel = "conformance/dev/ahuav/" + kind + "/" + name + "." + (kind === "graph" ? "ahuair" : "ahuapatch") + ".json";
  fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(make(), null, 2), "utf8");
  const c = { id: name, doc: kind === "graph" ? "ahuair" : "ahuapatch", file: rel, expect_codes: expect, expect_exit: expect.length ? 1 : 0, note };
  if (kind === "patch") c.graph = "conformance/dev/ahuav/graph/graph.base.ahuair.json";
  cases.push(c);
}
for (const [name, note, make, expect] of graphCases) dump("graph", name, note, make, expect);
for (const [name, note, make, expect] of patchCases) dump("patch", name, note, make, expect);

const manifest = {
  ahuav_dev_fixture: "0.1",
  generated_by: "node conformance/dev/ahuav/tools/gen.mjs",
  caliber: "期望＝ahuav check 的 error 级诊断码集合（排序去重、顺序无关）与退出码；空集合＝0，非空＝1。工具自身错误是 2，不算命中。"
    + "规则层只收 schema 表达不了的跨字段与跨节点判定：例如「非基线计划 fallback 为空」已由 ahuair 的 Plan 条件（is_classical_baseline:false ⇒ fallback 为 ulid）在 C1 拦下，规则层不再重复出码，故本集无该例。",
  base_graph_root_hash: BASE,
  cases: cases,
};
// 产物集必须等于清单集：删掉某例后磁盘上留着的旧件会让「磁盘 == 清单」这条钉子形同虚设，
// 也会让旧基图哈希混进被对账的夹具里。只删本生成器命名口径内的文件。
const keep = new Set(cases.map((c) => path.basename(c.file)));
const pruned = [];
for (const d of ["graph", "patch"]) {
  for (const f of fs.readdirSync(path.join(OUT, d))) {
    if (!/\.(ahuair|ahuapatch)\.json$/.test(f) || keep.has(f)) continue;
    fs.rmSync(path.join(OUT, d, f));
    pruned.push(d + "/" + f);
  }
}
if (pruned.length) console.log("清理清单外的旧夹具: " + pruned.join(", "));
fs.writeFileSync(path.join(OUT, "MANIFEST.json"), JSON.stringify(manifest, null, 2), "utf8");
console.log("写出 " + cases.length + " 例，基图根哈希 " + BASE);
