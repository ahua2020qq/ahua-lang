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
  ["graph.fallback-not-plan", "回退目标存在但是 Contract 不是 Plan：C2 的种类检查已移交给 C6（PM m-f74639fc57e5 第 6 条），同一缺陷单发 E_FALLBACK_CHAIN_BROKEN", () => mutate((g) => setNode(g, PA, "/fallback", C)), ["E_FALLBACK_CHAIN_BROKEN"]],
  ["graph.fallback-cycle", "两条非基线计划互相回退成环", () => mutate((g) => { setNode(g, PN, "/fallback", PA); setNode(g, PA, "/fallback", PN); }), ["E_FALLBACK_CYCLE"]],
  ["graph.fallback-missing", "回退目标不在图里：悬空与非 Plan 走同一支，只有 C6 一条码", () => mutate((g) => setNode(g, PA, "/fallback", BAD)), ["E_FALLBACK_CHAIN_BROKEN"]],
  ["graph.fallback-orphan-plan", "没被任何 ExecutionGraph.plans 列出的计划，自己的 fallback 指向 Contract：种类检查移交 C6 后靠预扫覆盖，不因孤立而漏判（基线计划的 fallback 必为 null 由 schema 在 C1 拦，规则层拿不到那种图）", () => mutate((g) => {
    const p = clone(g.nodes.find((x) => x.id === PN));
    p.id = id(20); p.backend = PB;
    p.fallback = C;
    g.nodes.find((x) => x.id === EG).plans = [PL, PA];
    g.nodes.push(p);
  }), ["E_FALLBACK_CHAIN_BROKEN"]],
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
  // 效果层（PM m-364d278a2750 第 1 条）：Transform interface.effects.fixed 里越出绑定 Capability allow−deny 的那些，按 effect 映射到码。
  // 基图口径：cap.api = allow[io, db(users)] / deny[net]，T206 声明 fixed:[io, db] ⇒ 正例本就不越权。
  ["graph.effect-host-eval", "T206 声明 eval，cap.api 的 allow 里没有（能力默认拒绝，D4）", () => mutate((g) => {
    setNode(g, T, "/interface/effects/fixed", ["io", "db", "eval"]);
  }), ["E_HOST_EVAL"]],
  ["graph.effect-net-denied", "T206 声明 net，cap.api 显式 deny net", () => mutate((g) => {
    setNode(g, T, "/interface/effects/fixed", ["io", "db", "net"]);
  }), ["E_CAPABILITY_NET"]],
  ["graph.effect-deny-wins", "allow 补授 eval、deny 同时写 eval：deny 永远压过 allow（capability 释义逐字）", () => mutate((g) => {
    const c = g.nodes.find((x) => x.id === CAP);
    c.allow = c.allow.concat([{ effect: "eval" }]);
    c.deny = c.deny.concat([{ effect: "eval" }]);
    setNode(g, T, "/interface/effects/fixed", ["io", "db", "eval"]);
  }), ["E_HOST_EVAL"]],
  ["graph.effect-granted-gpu", "allow 补授 gpu 且 T206 声明 gpu：效果在授权集内，规则层零诊断（不误抓）", () => mutate((g) => {
    const c = g.nodes.find((x) => x.id === CAP);
    c.allow = c.allow.concat([{ effect: "gpu" }]);
    setNode(g, T, "/interface/effects/fixed", ["io", "db", "gpu"]);
  }), []],
  ["graph.effect-poly-unmeasured", "effects 写成 {poly: e}：效果集枚举不出，本层不出码，只在 stderr 声明 NOT_MEASURED", () => mutate((g) => {
    setNode(g, T, "/interface/effects", { poly: "e" });
  }), []],
  ["graph.effect-unmapped-channel", "越权效果落在注册表没有码的那十种上（fs_write）：不发码、不猜码，只声明", () => mutate((g) => {
    setNode(g, T, "/interface/effects/fixed", ["io", "db", "fs_write"]);
  }), []],
  // C01（PM m-54ed3954cb04 第 1 条 ＋ zcode m-313da46f646c 的两种固定形态）：deny net 却把 io/db 的 scope 写成网络端点。
  // 基图口径：cap.api = allow[io, db(scope users)] / deny[net]，T206 fixed=[io, db] ⇒ 用到 io/db，正例的 scope 不是端点形状。
  ["graph.net-alias-hostport", "io 授权的 scope 写成 db.internal:5432（主机加端口形态）而能力 deny net", () => mutate((g) => {
    setNode(g, CAP, "/allow/0/scope", ["db.internal:5432"]);
  }), ["E_CAPABILITY_NET_ALIAS"]],
  ["graph.net-alias-url", "db 授权的 scope 里出现 https://api.example.com:8443/v1（URL 形态，与已有的 users 那条并存）", () => mutate((g) => {
    setNode(g, CAP, "/allow/1/scope", ["users", "https://api.example.com:8443/v1"]);
  }), ["E_CAPABILITY_NET_ALIAS"]],
  ["graph.net-alias-plain-scope", "同样是 scope，但四种写法都不成端点形态（裸主机名/点分名/key:value/路径）→ 不发码（不误抓）", () => mutate((g) => {
    setNode(g, CAP, "/allow/0/scope", ["api.internal", "users.orders", "key:value", "/var/tmp"]);
  }), []],
  ["graph.net-alias-no-deny", "端点形态齐但能力没 deny net：不存在「被禁效果换通道」→ 不发码（不误抓）", () => mutate((g) => {
    setNode(g, CAP, "/allow/0/scope", ["db.internal:5432"]);
    setNode(g, CAP, "/deny", [{ effect: "unsafe" }]);
  }), []],

  // 验证档（PM m-364d278a2750 第 2 条第一支）：D8 四档里 not_independently_verifiable 不得进高风险自动合并。
  // 第二支（近似/量子后端的结果有没有配对 classical 核对）触发条件待 v3 设计表，本层只在 stderr 声明。
  ["graph.verify-unverifiable", "图上挂一个 tier=not_independently_verifiable 的 VerificationPolicy（schema/ahuair.schema.json:1403 逐字禁止进自动合并）", () => mutate((g) => {
    g.nodes.push({ id: id(13), kind: "VerificationPolicy", tier: "not_independently_verifiable", method: "无独立核验方法可给" });
  }), ["E_QUANTUM_UNVERIFIED"]],
  ["graph.verify-classical", "同一位置的策略换成 classical_efficient（四档里可高效经典核验那一档）：零诊断，证不误抓", () => mutate((g) => {
    g.nodes.push({ id: id(13), kind: "VerificationPolicy", tier: "classical_efficient", method: "bit-exact replay on CPU" });
  }), []],
  // 套件强度（PM m-364d278a2750 第 3 条）：oracle=false 且 mutation_score_min < 0.60 的 E1 义务撑不起 E1 证据。
  // 基图两条 E1 义务都是 oracle=true，所以正例天然不触发；0.60 是下限本身（判定用 < 不是 ≤）。
  ["graph.suite-weak", "E1 义务的套件既无隐藏 oracle、变异分下限又只有 0.4", () => mutate((g) => {
    setNode(g, OC, "/test_suite/oracle", false); setNode(g, OC, "/test_suite/mutation_score_min", 0.4);
  }), ["E_TEST_SUITE_WEAK"]],
  ["graph.suite-weak-floor", "同上但变异分下限＝0.60：下限本身不算弱（不误抓）", () => mutate((g) => {
    setNode(g, OC, "/test_suite/oracle", false); setNode(g, OC, "/test_suite/mutation_score_min", 0.6);
  }), []],
  ["graph.suite-oracle-true", "oracle=true 的套件即便带 0.4 的变异分下限也不发此码（规则只管无 oracle 那一支）", () => mutate((g) => {
    setNode(g, OC, "/test_suite/mutation_score_min", 0.4);
  }), []],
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
// R08–R11（PM m-a8745e26dc6b 第 2 项）：补丁所依据的上下文切片（ahuacontext）。基图里取焦点变换与它的契约当投影节点，
// policy_hash 取策略节点的语义哈希；其余字段是 schema 必填的空壳。每例只改与本例判定有关的那几项。
const POLICY_NODE = base.nodes.find((n) => n.kind === "Policy").id;
const mkContext = (over) => Object.assign({
  ahua_context: "0.2", slice_digest: "4".repeat(64), repo_hash: "5".repeat(64), policy_hash: IDX.semanticHash(POLICY_NODE),
  base: BASE, generator: { name: "dev_gen", version: "0.0.1" }, closure_complete: true, focus: [T],
  nodes: [clone(base.nodes.find((n) => n.id === T)), clone(base.nodes.find((n) => n.id === C))],
  externals: [], ledger_view: { checkpoint: "0".repeat(64), obligation_states: [], counterexample_states: [], valid_evidence: [] },
  forbidden_effects: [], excluded: [],
}, over);

// R08–R11（PM m-a8745e26dc6b 第 2 项）：补丁所依据的上下文切片（下面 patchCases 里带第 5 个元素的那些例）。每例一份补丁配一份切片，
// 切片的 slice_digest 与补丁的 context_slice 对齐；期望码只列 context 那几支（补丁自身零诊断）。
const WARDEN = "trusted-by:warden:" + "a".repeat(64);
const extOk = () => [{ symbol: "external_helper", source: WARDEN, trusted: true }];
const ctxOp = (entry) => op({ op: "set_impl", node: T, expect: full, impl: Object.assign(implOf("typescript"), { entry }) });
const ctxPatch = (entry) => () => mk([ctxOp(entry)], "Builder");
// 「图内声明」的入口取基图焦点变换自己的 impl.entry（生成器里别的例写的 get_user 不是基图声明的入口，会被 R10 抓到）。
const DECLARED_ENTRY = base.nodes.find((n) => n.id === T).impl.entry;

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
  // 两个操作里第 2 个过不了检查 → 按 P02 归并为 E_PATCH_NON_ATOMIC，E_GRAPH_REF_UNRESOLVED 进 suppress（单操作时的 own code 见 patch.undeclared-temp）。
  ["patch.dup-temp", "同一补丁两个 add_node 用同一临时标签（规则 6）：两个操作里第 2 个过不了检查 → 只发 E_PATCH_NON_ATOMIC，E_GRAPH_REF_UNRESOLVED 进 suppress", () => mk([op({ op: "add_node", ...newOb("t1") }), op({ op: "add_node", ...newOb("t1") })], "Specifier"), ["E_PATCH_NON_ATOMIC"]],
  ["patch.undeclared-temp", "remove_dependency 引用未声明的临时标签", () => mk([op({ op: "remove_dependency", from: T, to: tempOf("nope"), expect: { interface_closure_hash: H.interface_closure_hash } })], "Specifier"), ["E_GRAPH_REF_UNRESOLVED"]],
  ["patch.replace-subgraph-review", "前置哈希齐全的 replace_subgraph 仍要两名独立 Verifier（规则 6）", () => mk([op({ op: "replace_subgraph", remove: [T], add: [newTransform("t1")], expect: { root_hash: H.root_hash } })], "Specifier"), ["E_QUORUM_INSUFFICIENT"]],
  // dependency 类没有 node 字段：expect.interface_closure_hash 锚在 from 节点上（PM m-7dd02191162d 第 2 条）。
  // 「expect 缺 interface_closure_hash」这一支不在此立例：ahuapatch 的 $defs.expect 对 dependency 已写成必填，C1 就出 E_SCHEMA_MALFORMED，规则层不再重复出码。
  ["patch.add-dep-ok", "add_dependency 的闭包哈希取 from 节点当前值：规则层零诊断（不误抓）", () => mk([op({ op: "add_dependency", from: T, to: C, expect: { interface_closure_hash: IDX.interfaceHash(T) } })], "Specifier"), []],
  ["patch.add-dep-stale", "add_dependency 的闭包哈希与 from 节点当前值不符（F2 值不符＝并发冲突）", () => mk([op({ op: "add_dependency", from: T, to: C, expect: { interface_closure_hash: "d".repeat(64) } })], "Specifier"), ["E_PATCH_CONFLICT"]],
  ["patch.remove-dep-anchored-to-from", "remove_dependency 只锚 from：填 to 节点的闭包哈希同样按并发冲突拒", () => mk([op({ op: "remove_dependency", from: T, to: C, expect: { interface_closure_hash: IDX.interfaceHash(C) } })], "Specifier"), ["E_PATCH_CONFLICT"]],
  // 切片闭合性（PM m-364d278a2750 第 4 条）：closure_complete=false 在 schema 里是 const 违规，
  // check 层换成在册码 E_CONTEXT_INCOMPLETE（D7：隐藏依赖失败记此码、该切片不得编辑/应用）。
  ["patch.context-incomplete", "切片自报 closure_complete=false：出 E_CONTEXT_INCOMPLETE，不再出 schema 形状码", () => mk(
    [op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "说明" })], "Builder",
    { context_slice: { slice_digest: "4".repeat(64), closure_complete: false } }), ["E_CONTEXT_INCOMPLETE"]],
  ["patch.context-incomplete-plus-stale", "切片不完整＋前置哈希过期：两条各报各的，规则层不因闭合性一条就停判", () => mk(
    [op({ op: "set_impl", node: T, expect: { semantic_hash: "f".repeat(64), interface_closure_hash: H.interface_closure_hash }, impl: implOf("typescript") })], "Builder",
    { context_slice: { slice_digest: "4".repeat(64), closure_complete: false } }), ["E_CONTEXT_INCOMPLETE", "E_PATCH_CONFLICT"]],
  // P02（设计表 v2.3-r1 §3.1 归并表第 1 行）：两个及以上操作的补丁里任一操作过不了自己的检查 → 只发 E_PATCH_NON_ATOMIC，
  // 被压下的 op 级码写在该条 actual 末尾的 suppress 字段里（见 rules.mjs 的 mergeNonAtomic），不计入码集。
  ["patch.non-atomic-one-fails", "两个操作里第 2 个的目标不在 base 图：只发 E_PATCH_NON_ATOMIC，E_GRAPH_REF_UNRESOLVED 进 suppress", () => mk([
    op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "补一段说明" }),
    op({ op: "set_impl", node: BAD, expect: full, impl: implOf("typescript") }),
  ], "Builder"), ["E_PATCH_NON_ATOMIC"]],
  ["patch.non-atomic-both-fail", "两个操作都过不了（目标缺失 + 前置哈希过期）：仍只发 E_PATCH_NON_ATOMIC，两条 op 级码都进 suppress", () => mk([
    op({ op: "set_impl", node: BAD, expect: full, impl: implOf("typescript") }),
    op({ op: "set_note", node: T, expect: { semantic_hash: "f".repeat(64) }, note: "说明" }),
  ], "Builder"), ["E_PATCH_NON_ATOMIC"]],
  ["patch.non-atomic-review-held", "replace_subgraph 的会签请求（privileged_action）与一条合法操作同批：只发 E_PATCH_NON_ATOMIC，请求连动作载荷进 suppress", () => mk([
    op({ op: "replace_subgraph", remove: [T], add: [newTransform("t1")], expect: { root_hash: H.root_hash } }),
    op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "补一段说明" }),
  ], "Specifier"), ["E_PATCH_NON_ATOMIC"]],
  ["patch.non-atomic-wrong-base", "多操作补丁另有 base 不符：补丁级的 E_PATCH_BASE_MISMATCH 不是 op 级码，不压，与本码并列", () => mk([
    op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "补一段说明" }),
    op({ op: "set_impl", node: BAD, expect: full, impl: implOf("typescript") }),
  ], "Builder", { base: "f".repeat(64) }), ["E_PATCH_BASE_MISMATCH", "E_PATCH_NON_ATOMIC"]],
  ["patch.multi-op-ok", "两个操作都过得了自己的检查（不误抓）：规则层零诊断", () => mk([
    op({ op: "set_note", node: T, expect: { semantic_hash: H.semantic_hash }, note: "补一段说明" }),
    op({ op: "set_impl", node: T, expect: full, impl: implOf("typescript") }),
  ], "Builder"), []],
["patch.context-ok", "切片齐全，external_helper 由 Warden 签记（trusted-by:warden:<64 位十六进制>）：引用它的 set_impl 规则层零诊断（不误抓）", ctxPatch("external_helper"), [], { externals: extOk() }],
["patch.context-ok-registry", "同上，source 是 trusted-by:registry：同样可信（不误抓）", ctxPatch("external_helper"), [],
  { externals: [{ symbol: "external_helper", source: "trusted-by:registry:" + "b".repeat(64), trusted: true }] }],
["patch.context-ok-declared", "entry 是图内已声明的实现入口（不在 externals 里）：不发 R10 / R11（不误抓）", ctxPatch(DECLARED_ENTRY), [], {}],
["patch.context-incomplete-flag", "R08：切片自报 closure_complete=false（补丁自报 true）→ E_CONTEXT_INCOMPLETE", ctxPatch("external_helper"), ["E_CONTEXT_INCOMPLETE"],
  { externals: extOk(), closure_complete: false }],
["patch.context-excluded-referenced", "R08：excluded 把 external_helper 记为 truncated，而操作引用了它 → E_CONTEXT_INCOMPLETE", ctxPatch("external_helper"), ["E_CONTEXT_INCOMPLETE"],
  { externals: extOk(), excluded: [{ ref: "external_helper", reason: "truncated" }] }],
["patch.context-excluded-unreferenced", "excluded 里有 out_of_closure 的节点，但补丁与切片节点都没引用它：不误抓", ctxPatch("external_helper"), [],
  { externals: extOk(), excluded: [{ ref: BAD, reason: "out_of_closure" }] }],
["patch.context-excluded-other-reason", "excluded 的 reason 是 withheld_hidden_test（不是漏依赖的那两种）：即使被引用也不发 R08", ctxPatch("external_helper"), [],
  { externals: extOk(), excluded: [{ ref: "external_helper", reason: "withheld_hidden_test" }] }],
["patch.context-stale-base", "R09：切片的 base 与基图根哈希不同（切片之后图变过）→ E_CONTEXT_STALE", ctxPatch(DECLARED_ENTRY), ["E_CONTEXT_STALE"], { base: "f".repeat(64) }],
["patch.context-undeclared-entry", "R10：entry 既不在 externals、也不是图内声明的入口 → E_UNDECLARED_SYMBOL", ctxPatch("external_helper"), ["E_UNDECLARED_SYMBOL"], {}],
["patch.context-untrusted-builder", "R11：source 是 trusted-by:builder（不是 warden / registry）→ E_EXTERNAL_UNTRUSTED", ctxPatch("external_helper"), ["E_EXTERNAL_UNTRUSTED"],
  { externals: [{ symbol: "external_helper", source: "trusted-by:builder:" + "c".repeat(64), trusted: true }] }],
["patch.context-untrusted-false", "R11：trusted=false 且被引用 → E_EXTERNAL_UNTRUSTED", ctxPatch("external_helper"), ["E_EXTERNAL_UNTRUSTED"],
  { externals: [{ symbol: "external_helper", source: WARDEN, trusted: false }] }],
["patch.context-untrusted-bad-source", "R11：trusted=true 但 source 不是全串匹配的 trusted-by:(warden|registry):<64 位十六进制> → E_EXTERNAL_UNTRUSTED", ctxPatch("external_helper"), ["E_EXTERNAL_UNTRUSTED"],
  { externals: [{ symbol: "external_helper", source: "trusted-by:warden:not-a-sha256", trusted: true }] }],
["patch.context-untrusted-other", "R11：source 是别的写法（npm 包名）→ E_EXTERNAL_UNTRUSTED", ctxPatch("external_helper"), ["E_EXTERNAL_UNTRUSTED"],
  { externals: [{ symbol: "external_helper", source: "npm:external_helper@1.0.0", trusted: true }] }],
["patch.context-unreferenced-untrusted", "externals 里有不可信的符号，但补丁没引用它：不判 R11（不误抓）", ctxPatch(DECLARED_ENTRY), [],
  { externals: [{ symbol: "other_helper", source: "npm:other_helper@1.0.0", trusted: false }] }],
// PM m-1e501742acb1 第 2 条（qoder 复核 R-1）：多操作补丁里 R10 / R11 落在 /ops/<i>/… 上，按 P02 归并成一条 E_PATCH_NON_ATOMIC，
// 两条码按操作次序进 suppress——盘上夹具钉，不只靠 rules.test 里的临时文件例。
["patch.context-non-atomic-undeclared-untrusted", "多操作补丁：一个操作引用未声明符号（R10）、另一个引用 trusted=false 的外部符号（R11）→ 只发 E_PATCH_NON_ATOMIC，两条码按操作次序进 suppress",
  () => mk([ctxOp("external_helper"), ctxOp("other_helper")], "Builder"), ["E_PATCH_NON_ATOMIC"],
  { externals: [{ symbol: "other_helper", source: WARDEN, trusted: false }] }],
// PM m-1e501742acb1 第 3 条（qoder 复核 R-2）：「被引用」取较宽定义＝补丁 ops ∪ 切片 nodes 的字符串叶全等。
// 这一例只有切片自己投影的契约节点引用了 excluded 的那一项（操作里没有这个字符串）。
["patch.context-excluded-slice-referenced", "R08：excluded 把切片自己投影的契约节点记为 truncated，补丁的操作没引用它、切片节点引用了它 → E_CONTEXT_INCOMPLETE（「被引用」的较宽定义）",
  ctxPatch("external_helper"), ["E_CONTEXT_INCOMPLETE"],
  { externals: extOk(), excluded: [{ ref: C, reason: "truncated" }] }],
];

fs.mkdirSync(path.join(OUT, "graph"), { recursive: true });
fs.mkdirSync(path.join(OUT, "patch"), { recursive: true });
fs.mkdirSync(path.join(OUT, "context"), { recursive: true });
const cases = [];
function dump(kind, name, note, make, expect, context) {
  const rel = "conformance/dev/ahuav/" + kind + "/" + name + "." + (kind === "graph" ? "ahuair" : "ahuapatch") + ".json";
  fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(make(), null, 2), "utf8");
  const c = { id: name, doc: kind === "graph" ? "ahuair" : "ahuapatch", file: rel, expect_codes: expect, expect_exit: expect.length ? 1 : 0, note };
  if (kind === "patch") c.graph = "conformance/dev/ahuav/graph/graph.base.ahuair.json";
  // 带切片的补丁例（R08–R11）：切片另写一份，清单记它的路径，跑的时候经 --context 传给 ahuav。
  if (context) {
    const crel = "conformance/dev/ahuav/context/" + name + ".ahuacontext.json";
    fs.writeFileSync(path.join(ROOT, crel), JSON.stringify(mkContext(context), null, 2), "utf8");
    c.context = crel;
  }
  cases.push(c);
}
for (const [name, note, make, expect] of graphCases) dump("graph", name, note, make, expect);
for (const [name, note, make, expect, context] of patchCases) dump("patch", name, note, make, expect, context);

const manifest = {
  ahuav_dev_fixture: "0.1",
  generated_by: "node conformance/dev/ahuav/tools/gen.mjs",
  caliber: "期望＝ahuav check 的 error 级诊断码集合（排序去重、顺序无关）与退出码；空集合＝0，非空＝1。工具自身错误是 2，不算命中。"
    + "规则层只收 schema 表达不了的跨字段与跨节点判定：例如「非基线计划 fallback 为空」已由 ahuair 的 Plan 条件（is_classical_baseline:false ⇒ fallback 为 ulid）在 C1 拦下，规则层不再重复出码，故本集无该例。"
    + "Plan.fallback 的「指向缺失或非 Plan」按 PM m-f74639fc57e5 第 6 条从 C2 移交 C6 单发，所以 fallback-not-plan / fallback-missing / fallback-orphan-plan 三例各只有 E_FALLBACK_CHAIN_BROKEN 一条码。"
    + "P02（设计表 v2.3-r1 §3.1 归并表第 1 行）：两个及以上操作的补丁里任一操作过不了自己的检查时只发 E_PATCH_NON_ATOMIC，被压下的 op 级码写在该条 actual 末尾的 suppress 字段里，不计入码集；单操作补丁里失败的操作仍发自己的码。"
    + "R08–R11（PM m-a8745e26dc6b 第 2 项）：带 context 字段的补丁例另有一份 ahuacontext 切片（conformance/dev/ahuav/context/），跑的时候经 --context 传入：R08 切片不完整（closure_complete=false，或 excluded 的 out_of_closure / truncated 那一项被引用）→ E_CONTEXT_INCOMPLETE；R09 切片的 base ≠ 基图根哈希 → E_CONTEXT_STALE；R10 操作的 impl.entry 既非图内声明也不在 externals → E_UNDECLARED_SYMBOL；R11 引用到的外部符号必须 trusted=true 且 source 全串匹配 ^trusted-by:(warden|registry):[0-9a-f]{64}$ → 否则 E_EXTERNAL_UNTRUSTED。不给 --context 时这四支都不判。",
  base_graph_root_hash: BASE,
  cases: cases,
};
// 产物集必须等于清单集：删掉某例后磁盘上留着的旧件会让「磁盘 == 清单」这条钉子形同虚设，
// 也会让旧基图哈希混进被对账的夹具里。只删本生成器命名口径内的文件。
const keep = new Set(cases.map((c) => path.basename(c.file)).concat(cases.map((c) => c.context ? path.basename(c.context) : null).filter(Boolean)));
const pruned = [];
for (const d of ["graph", "patch", "context"]) {
  for (const f of fs.readdirSync(path.join(OUT, d))) {
    if (!/\.(ahuair|ahuapatch|ahuacontext)\.json$/.test(f) || keep.has(f)) continue;
    fs.rmSync(path.join(OUT, d, f));
    pruned.push(d + "/" + f);
  }
}
if (pruned.length) console.log("清理清单外的旧夹具: " + pruned.join(", "));
fs.writeFileSync(path.join(OUT, "MANIFEST.json"), JSON.stringify(manifest, null, 2), "utf8");
console.log("写出 " + cases.length + " 例，基图根哈希 " + BASE);
