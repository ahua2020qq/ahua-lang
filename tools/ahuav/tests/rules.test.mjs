// AHUA ahuav：规则层三向自证（C2 引用完整性 / C6 回退链 / 效果层 host+capability / C01 网络等价通道 / 验证档 / 套件强度 / 补丁 F1+F2+切片闭合）
// 夹具在 conformance/dev/ahuav/（由 gen.mjs 生成，MANIFEST.json 记录每例期望的 error 码集合与退出码）。
// 三条都证：能抓错（79 例逐码相等）、不误抓（正例零诊断＋仓库合法图零诊断）、现件干净（每份诊断件独立复核 ahuadiag）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { GraphIndex, graphBase } from "../hash.mjs";
import { HOST_EFFECT_CODES, SUITE_MUTATION_FLOOR, isNetworkScope, mergeNonAtomic, parseSuppress, SUPPRESS_MARK, TRUSTED_SOURCE } from "../rules.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join("tools", "ahuav", "ahuav.mjs");
const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 150), want: String(want).slice(0, 150) });

function cli(args, cwd = ROOT) {
  const r = spawnSync(process.execPath, [path.join(cwd, CLI), ...args], { cwd, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
const errCodes = (e) => (e ? [...new Set(e.diagnostics.filter((d) => d.severity === "error").map((d) => d.code))].sort().join(",") : "无 stdout 件");
const RULE_CODES = new Set(["E_GRAPH_REF_UNRESOLVED", "E_GRAPH_DUPLICATE_NODE_ID", "E_PLAN_NO_FALLBACK",
  "E_FALLBACK_CHAIN_BROKEN", "E_FALLBACK_CYCLE", "E_PATCH_BASE_MISMATCH", "E_PATCH_PRECONDITION_INCOMPLETE",
  "E_PATCH_ROLE_FORBIDDEN", "E_PATCH_CONFLICT", "E_QUORUM_INSUFFICIENT", "E_PATCH_NON_ATOMIC", "E_CONTEXT_STALE", "E_UNDECLARED_SYMBOL", "E_EXTERNAL_UNTRUSTED", "E_CANDIDATE_CONTRACT", "E_CONTEXT_INCOMPLETE", ...HOST_EFFECT_CODES]);

const sreg = new Registry();
for (const n of ["ahuair", "ahuapatch", "ahuadiag", "ahuacontext", "ahualedger", "ledger-view"]) {
  sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));
}
function runCheck(c) {
  const args = ["check", "--doc", c.doc];
  if (c.doc === "ahuapatch") args.push("--graph", c.graph);
  // 带切片的补丁例（R08–R11）把清单记的切片经 --context 传进去。
  if (c.context) args.push("--context", c.context);
  args.push(c.file);
  return cli(args);
}

// —— 1. 能抓错：dev 夹具逐例对账（退出码 + error 码集合，顺序无关） ——
const dev = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "MANIFEST.json"), "utf8"));
check("dev 夹具用例数", dev.cases.length, 79);
check("dev 夹具基图根哈希与 graphBase() 实算一致",
  dev.base_graph_root_hash, graphBase(JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json"), "utf8"))));
// ran：逐例的本次结果留给第 12 节（P02 的 suppress 对账）复用，不重跑。
const ran = new Map();
for (const c of dev.cases) {
  const r = runCheck(c);
  ran.set(c.id, r);
  check(`${c.id} 退出码`, r.exit, c.expect_exit);
  check(`${c.id} error 码集`, errCodes(r.env), [...c.expect_codes].sort().join(","));
  check(`${c.id} 诊断件合 ahuadiag`, r.env ? validate(sreg, "urn:ahua:schema:ahuadiag:v0", r.env).valid : "无 stdout 件", true);
}

// —— 2. 不误抓：三个正例零诊断，仓库合法图零诊断，base 自动实算 ——
for (const id of ["graph.base", "patch.set-impl-builder", "patch.set-note-builder"]) {
  const r = runCheck(dev.cases.find((c) => c.id === id));
  check(`${id} 规则层零诊断`, r.env ? r.env.diagnostics.length : "无 stdout 件", 0);
  check(`${id} 退出码 0`, r.exit, 0);
}
const repoGraph = JSON.parse(fs.readFileSync(path.join(ROOT, "examples", "schema-v0", "graph.valid.ahuair.json"), "utf8"));
const repoRun = cli(["check", "--doc", "ahuair", "examples/schema-v0/graph.valid.ahuair.json"]);
check("仓库合法图 check 零诊断", repoRun.env ? repoRun.env.diagnostics.length : "无 stdout 件", 0);
check("仓库合法图 check 退出码 0", repoRun.exit, 0);
check("check --doc ahuair 的 base 自动等于 graphBase()", repoRun.env && repoRun.env.base, graphBase(repoGraph));

// —— 3. F2 的值口径：独立用 hash.mjs 复算，不经 CLI ——
const baseGraph = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json"), "utf8"));
const T = "01K8Z3Q9V2J5N7X4M6P8R0T206";
const idx = new GraphIndex(baseGraph);
const stale = runCheck(dev.cases.find((c) => c.id === "patch.stale-semantic"));
const staleDiag = stale.env.diagnostics.find((d) => d.code === "E_PATCH_CONFLICT");
check("stale-semantic 的期望值＝图实算 semantic_hash", staleDiag && staleDiag.expected, idx.semanticHash(T));
check("stale-semantic 的实际值＝补丁里写的假哈希", staleDiag && staleDiag.actual, "f".repeat(64));
check("stale-semantic 定位到节点与指针", staleDiag && [staleDiag.node, staleDiag.path].join("@"),
  T + "@/ops/0/expect/semantic_hash");
const okImpl = runCheck(dev.cases.find((c) => c.id === "patch.set-impl-builder"));
const okOp = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "patch", "patch.set-impl-builder.ahuapatch.json"), "utf8")).ops[0];
check("正例的 expect 两值＝图实算值（不是占位符）",
  [okOp.expect.semantic_hash, okOp.expect.interface_closure_hash].join(","),
  [idx.semanticHash(T), idx.interfaceHash(T)].join(","));
check("正例 expect 里没有任何占位哈希", /1{64}|2{64}|3{64}/.test(JSON.stringify(okOp.expect)), false);

// —— 4. 特权动作诊断的形状：privileged_action 带请求复核载荷，且 fixable 恒 false ——
const review = runCheck(dev.cases.find((c) => c.id === "patch.replace-subgraph-review"));
const pa = review.env.diagnostics.find((d) => d.code === "E_QUORUM_INSUFFICIENT");
check("privileged_action 的 kind", pa && pa.kind, "privileged_action");
check("privileged_action.action", pa && pa.privileged_action.action, "request_review");
check("privileged_action.target＝被移除节点", pa && pa.privileged_action.target, T);
check("privileged_action.requires_roles", pa && JSON.stringify(pa.privileged_action.requires_roles), '["Verifier"]');
check("privileged_action 的 fixable 为 false", pa && pa.fixable, false);
check("privileged_action 不带 patch_template/verified_on", pa && (pa.patch_template === null && pa.verified_on === null), true);
check("规则层的 node 字段一律用 id 或 null，不用行号",
  review.env.diagnostics.every((d) => d.node === null || /^[0-9A-HJKMNP-TV-Z]{26}$/.test(d.node) || /^01K8Z3Q9V2J5N7X4M6P8R0/.test(String(d.node))), true);

// —— 5. 形状不过就不跑规则层（不在坏图上推引用） ——
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-rules-"));
const broken = structuredClone(baseGraph);
delete broken.nodes.find((n) => n.id === T).interface;
const brokenPath = path.join(tmp, "shape-broken.ahuair.json");
fs.writeFileSync(brokenPath, JSON.stringify(broken, null, 2), "utf8");
const br = cli(["check", "--doc", "ahuair", brokenPath]);
check("形状不过的图退出码 1", br.exit, 1);
check("形状不过的图只出 schema 码", errCodes(br.env).split(",").filter((c) => RULE_CODES.has(c)).join(","), "");
// 仓库自己的向量也把「非基线计划无回退」放在 C1：规则层不重复出码
const nbf = cli(["check", "--doc", "ahuair", "examples/schema-v0/graph.invalid-nonbaseline-without-fallback.ahuair.json"]);
check("仓库 nonbaseline-without-fallback 例在 C1 就被拦（规则层零码）",
  errCodes(nbf.env).split(",").filter((c) => RULE_CODES.has(c)).join(","), "");

// —— 6. 环境错误与门禁 ——
const noGraph = cli(["check", "--doc", "ahuapatch", "conformance/dev/ahuav/patch/patch.set-impl-builder.ahuapatch.json"]);
check("check --doc ahuapatch 缺 --graph 是 exit 2", noGraph.exit, 2);
check("缺 --graph 时不出诊断件", noGraph.stdout, "");
const badBaseGraph = cli(["check", "--doc", "ahuapatch", "--graph", "examples/schema-v0/graph.invalid-fact-field.ahuair.json",
  "conformance/dev/ahuav/patch/patch.set-impl-builder.ahuapatch.json"]);
check("基图不合 schema 时 exit 2（不在坏基图上验证补丁）", badBaseGraph.exit, 2);
const codes = cli(["codes"]);
check("codes 对账退出码", codes.exit, 0);
check("codes 报零缺口零归口不符", /缺口 0 个.*归口不符 0 个/.test(codes.stdout), true);
// 白名单从 C3/C4 的 16 码涨到步骤 3 的 19 码、再到 C8 的 30 码：ahuav 在门控侧复用注册表归口 ahuad 的
// E_LEDGER_VIEW_INVALID / E_EVIDENCE_REVOKED / E_LEDGER_WITNESS_INVALID 三支（释义原文就写了 "ahuav reports it at the gate"），
// 在文本侧复用注册表归口 ahuac 的 11 支 E_TEXT_*（PM m-6b19884e2eb4 要求 ahuav 独立实现、不得复用 tools/ahuac 代码，
// 而 schema/README.md 规则 1 又要求码必须来自注册表，所以 ahuav 发同一批已登记码）。
// 归口改判仍待 PM/ahuad/ahuac 裁决，所以进的是「待改归口」白名单而不是静默借用。
check("codes 列出共用白名单待改归口 30 码（含 C3/C4 借用的 ahuad 账本码）",
  /共用白名单待改归口 30 个[^\n]*E_LEDGER_CHAIN_BROKEN→ahuad[^\n]*E_LEDGER_BLOB_UNRESOLVED→ahuad[^\n]*E_LEDGER_WAIVER_FORBIDDEN→ahuad/.test(codes.stdout), true);
check("步骤 3 借用的三支视图码也在待改归口名单里（不是静默借用）",
  /共用白名单待改归口[^\n]*E_LEDGER_VIEW_INVALID→ahuad[^\n]*E_EVIDENCE_REVOKED→ahuad[^\n]*E_LEDGER_WITNESS_INVALID→ahuad/.test(codes.stdout), true);
check("C8 借用的 11 支 E_TEXT_* 全在待改归口名单里（归口待 ahuac/PM 裁决）",
  ["E_TEXT_SYNTAX", "E_TEXT_UNSUPPORTED_VERSION", "E_TEXT_BAD_ESCAPE", "E_TEXT_DUPLICATE_ITEM", "E_TEXT_POLICY_COUNT",
    "E_TEXT_NAME_REDEFINED", "E_TEXT_NAME_AMBIGUOUS", "E_TEXT_MISSING_CAPABILITY", "E_TEXT_BINDING_MALFORMED",
    "E_TEXT_BINDING_MISMATCH", "E_TEXT_UNPROJECTABLE"].every((c) => new RegExp("共用白名单待改归口[^\\n]*" + c + "→ahuac").test(codes.stdout)), true);
const unionNote = cli(["check", "--doc", "ahuair", "conformance/dev/ahuav/graph/graph.dangling-edge.ahuair.json"]);
check("发出共用白名单码时 stderr 记 registry_owner_union（不当作已裁决）",
  /registry_owner_union: E_GRAPH_REF_UNRESOLVED（owner=ahuac/.test(unionNote.stderr), true);
check("共用白名单不拦退出码", unionNote.exit, 1);

// —— 7. 仓库补丁向量的已知缺陷如实钉住：examples 的 patch.base 与 graph 不配对 ——
const repoPatch = cli(["check", "--doc", "ahuapatch", "--graph", "examples/schema-v0/graph.valid.ahuair.json",
  "examples/schema-v0/patch.valid-set-impl.ahuapatch.json"]);
check("仓库 patch.valid-set-impl 报 base 不符（examples 未把 base 与图配对）",
  errCodes(repoPatch.env).split(",").includes("E_PATCH_BASE_MISMATCH"), true);

// —— 8. 效果层：Transform interface.effects.fixed 越出绑定 Capability 的 allow−deny（PM m-364d278a2750 第 1 条） ——
const effCase = (name) => runCheck(dev.cases.find((c) => c.id === name));
const effDiag = (name) => { const r = effCase(name); return { r, d: r.env && r.env.diagnostics.find((x) => HOST_EFFECT_CODES.includes(x.code)) }; };
// 节点下标现场取值，不写死
const tIndex = baseGraph.nodes.findIndex((n) => n.id === T);
for (const [name, code, actual] of [
  ["graph.effect-host-eval", "E_HOST_EVAL", "allow 未授予 eval（能力是默认拒绝）"],
  ["graph.effect-net-denied", "E_CAPABILITY_NET", "allow 未授予 net，且 deny 明写拒绝该效果"],
  ["graph.effect-deny-wins", "E_HOST_EVAL", "allow 授了 eval，但被 deny 压过（deny 永远赢过 allow）"],
]) {
  const { r, d } = effDiag(name);
  check(`${name} 只出这一支效果码`, errCodes(r.env), code);
  check(`${name} 退出码`, r.exit, 1);
  check(`${name} 的定位＝被改的那一项效果`, d && d.path, `/nodes/${tIndex}/interface/effects/fixed/2`);
  check(`${name} 的 node＝T206`, d && d.node, T);
  check(`${name} 的 expected 写了允许条件`, d && /要在绑定能力 cap\.api 的 allow 里，且不在 deny 里/.test(d.expected), true);
  check(`${name} 的 actual 区分默认拒绝 / deny 压过`, d && d.actual, actual);
  check(`${name} 的 hint 引规则 2 与默认拒绝口径`, d && /schema\/README\.md:98 规则 2[^\n]*Empty = deny everything \(default deny, D4\)/.test(d.hint), true);
}
const gpu = effCase("graph.effect-granted-gpu");
check("allow 补授 gpu 后声明 gpu 不再抓（不误抓）", gpu.env.diagnostics.length, 0);
check("allow 补授 gpu 的正例退出码 0", gpu.exit, 0);
const polyU = effCase("graph.effect-poly-unmeasured");
check("poly 效果集本层不出码", polyU.env.diagnostics.length, 0);
check("poly 效果集在 stderr 声明不可评", /效果层未判完——1 个 Transform 的 effects 是 poly[^\n]*NOT_MEASURED，不算通过/.test(polyU.stderr), true);
const unm = effCase("graph.effect-unmapped-channel");
check("越权效果落在无码的那十种上不出码（不猜码）", unm.env.diagnostics.length, 0);
check("无码通道在 stderr 声明不可评", /效果层未判完——0 个 Transform 的 effects 是 poly[^\n]*1 个越权效果注册表里没有对应码[^\n]*E_CAPABILITY_NET_ALIAS[^\n]*NOT_MEASURED，不算通过/.test(unm.stderr), true);
check("正例图不会被效果层的不可评声明误报", /效果层未判完/.test(effCase("graph.base").stderr), false);
// 能力引用本身不成立时是 C2 的活：效果层不在坏引用上推结论
const dangling = effCase("graph.dangling-capability");
check("capability 悬空时效果层闭嘴（只在 C2 出引用码）",
  errCodes(dangling.env).split(",").filter((c) => HOST_EFFECT_CODES.includes(c)).join(","), "");
check("effect enum 的 16 种里有码的正好是这 7 支", HOST_EFFECT_CODES.length, 7);

// —— 8b. C01：E_CAPABILITY_NET_ALIAS（PM m-54ed3954cb04 第 1 条 + zcode m-313da46f646c 的 scope 形态） ——
{
  // 两种收敛形态在测试侧按 PM 信里的原文重写一遍，防实现自行放宽正则（零 schema 改动的那条约束）。
  const NET_FORM_TEST = [/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/.*)?$/, /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$/];
  const accepts = (s) => NET_FORM_TEST.some((re) => re.test(s));
  for (const s of ["https://api.example.com:8443/v1", "db.internal:5432", "api.internal", "users.orders", "key:value", "/var/tmp", "users"]) {
    check(`scope 形态「${s}」的判定与 PM 给的收敛式一致`, isNetworkScope(s), accepts(s));
  }
  check("裸主机名不算网络形态", isNetworkScope("api.internal"), false);
  check("点分资源名不算网络形态", isNetworkScope("users.orders"), false);
  const capIdx = baseGraph.nodes.findIndex((n) => n.kind === "Capability");
  const capId = baseGraph.nodes[capIdx].id;
  for (const [name, at] of [["graph.net-alias-hostport", "/allow/0/scope/0"], ["graph.net-alias-url", "/allow/1/scope/1"]]) {
    const r = effCase(name);
    const d = r.env.diagnostics.find((x) => x.code === "E_CAPABILITY_NET_ALIAS");
    check(`${name} 只出 E_CAPABILITY_NET_ALIAS`, errCodes(r.env), "E_CAPABILITY_NET_ALIAS");
    check(`${name} 退出码`, r.exit, 1);
    check(`${name} 的定位＝命中网络形态的那条 scope`, d && d.path, `/nodes/${capIdx}${at}`);
    check(`${name} 的 node＝cap.api`, d && d.node, capId);
    check(`${name} 的 expected 写明三个前提`, d && /deny 了 net 的能力/.test(d.expected) && /网络端点形态/.test(d.expected), true);
    check(`${name} 的 hint 引 PM 信源`, d && /m-54ed3954cb04/.test(d.hint) && /m-313da46f646c/.test(d.hint), true);
  }
  // 不误抓 ①：scope 全是非网络形态；②：能力没有 deny net（规则前提不成立）
  for (const name of ["graph.net-alias-plain-scope", "graph.net-alias-no-deny"]) {
    const r = effCase(name);
    check(`${name} 规则层零诊断（不误抓）`, r.env.diagnostics.length, 0);
    check(`${name} 退出码 0`, r.exit, 0);
  }
  check("基图不被 C01 误报", /E_CAPABILITY_NET_ALIAS/.test(errCodes(effCase("graph.base").env)), false);
  // 不可评声明的口径随本轮改动：别名一支已落判，剩下的只是 io/db 越权本身无码
  check("效果层 stderr 写明网络等价通道已落判", /网络等价通道已按 E_CAPABILITY_NET_ALIAS 落判/.test(unm.stderr), true);
}

// —— 8c. C2 → C6 的 /fallback 种类移交（PM m-f74639fc57e5 第 6 条：回退目标缺失或非 Plan 都由 C6 单发一条码） ——
{
  const fbCases = ["graph.fallback-not-plan", "graph.fallback-missing", "graph.fallback-orphan-plan"];
  for (const name of fbCases) {
    const c = dev.cases.find((x) => x.id === name);
    const r = runCheck(c);
    check(`${name} 只出 E_FALLBACK_CHAIN_BROKEN（C2 不再叠引用码）`, errCodes(r.env), "E_FALLBACK_CHAIN_BROKEN");
    check(`${name} 退出码`, r.exit, 1);
    const g = JSON.parse(fs.readFileSync(path.join(ROOT, c.file), "utf8"));
    const d = r.env.diagnostics[0];
    const at = Number(d.path.split("/")[2]);
    check(`${name} 的定位＝断链那条计划自己的 /fallback`, d.path, `/nodes/${at}/fallback`);
    check(`${name} 的 node＝该计划`, d.node, g.nodes[at].id);
    check(`${name} 的 actual 说清是种类不符还是节点缺失`,
      /是 \w+ 节点|在图里没有对应节点/.test(d.actual), true);
  }
  // 反向钉：把 fallback 改回图内的一个 Plan，同一份夹具的 E_FALLBACK_CHAIN_BROKEN 必须消失。
  const c = dev.cases.find((x) => x.id === "graph.fallback-not-plan");
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, c.file), "utf8"));
  const broken = g.nodes.findIndex((n) => n.kind === "Plan" && n.fallback && !g.nodes.some((x) => x.id === n.fallback && x.kind === "Plan"));
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json"), "utf8"));
  const planIds = base.nodes.filter((n) => n.kind === "Plan").map((n) => n.id);
  g.nodes[broken].fallback = planIds.find((x) => x !== g.nodes[broken].id);
  const fixed = path.join(tmp, "fallback-fixed.ahuair.json");
  fs.writeFileSync(fixed, JSON.stringify(g, null, 2), "utf8");
  const fr = cli(["check", "--doc", "ahuair", fixed]);
  check("改回合法回退目标后 /fallback 一支码都不出（反向钉）", errCodes(fr.env), "");
  check("反向钉的退出码 0", fr.exit, 0);
  // 只移交 fallback：Plan 的其余引用位置仍在 C2 的种类表里。
  check("Plan.backend 的种类不符仍归 C2",
    errCodes(runCheck(dev.cases.find((x) => x.id === "graph.wrong-kind-plan-backend")).env), "E_GRAPH_REF_UNRESOLVED");
}

// —— 9. 验证档：VerificationPolicy tier=not_independently_verifiable（PM m-364d278a2750 第 2 条第一支） ——
{
  const unv = runCheck(dev.cases.find((c) => c.id === "graph.verify-unverifiable"));
  const d = unv.env.diagnostics[0];
  check("verify-unverifiable 只出 E_QUANTUM_UNVERIFIED", errCodes(unv.env), "E_QUANTUM_UNVERIFIED");
  check("verify-unverifiable 退出码", unv.exit, 1);
  // 落点与节点 id 都从夹具现取，不抄生成器里的常量
  const vpFile = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.verify-unverifiable.ahuair.json"), "utf8"));
  const vpNode = vpFile.nodes.find((n) => n.kind === "VerificationPolicy");
  check("verify-unverifiable 定位在 tier 字段上", d && d.path, `/nodes/${vpFile.nodes.indexOf(vpNode)}/tier`);
  check("verify-unverifiable 的 node＝那个 VerificationPolicy 节点", d && d.node, vpNode && vpNode.id);
  check("verify-unverifiable 的 actual 抄明是四档里哪一档", d && /tier=not_independently_verifiable/.test(d.actual), true);
  check("verify-unverifiable 的 hint 引 schema 与 D8 逐字",
    d && /schema\/ahuair\.schema\.json:1403[^\n]*decision-plan-v0\.2\.md:182/.test(d.hint), true);
  const good = runCheck(dev.cases.find((c) => c.id === "graph.verify-classical"));
  check("classical_efficient 档零诊断（不误抓）", good.env.diagnostics.length, 0);
  check("classical_efficient 档退出码 0", good.exit, 0);
  // 第二支未判的声明：计数与基图里近似/非经典后端数现场对账
  const qBackends = baseGraph.nodes.filter((n) => n.kind === "BackendProfile" && (n.approximate === true || !["cpu", "gpu"].includes(n.class))).length;
  check("基图确实带近似/非经典后端（否则本节的声明钉是空转）", qBackends, 1);
  check("stderr 按实算数声明第二支未判", new RegExp(`图上有 ${qBackends} 个近似或非经典类 BackendProfile[\\s\\S]{0,80}E_QUANTUM_UNVERIFIED 的第二支[\\s\\S]{0,80}v3 设计表[\\s\\S]{0,40}NOT_MEASURED，不算通过`).test(unv.stderr), true);
  // 反向钉：没有这类后端的图（仓库合法图）不报这支声明——证明它是条件触发不是固定台词
  check("无近似后端的图不报第二支声明", /E_QUANTUM_UNVERIFIED 的第二支/.test(repoRun.stderr), false);
}

// —— 10. 补丁读侧：closure_complete=false 换成在册码（PM m-364d278a2750 第 4 条） ——
{
  const inc = runCheck(dev.cases.find((c) => c.id === "patch.context-incomplete"));
  check("context-incomplete 只出 E_CONTEXT_INCOMPLETE", errCodes(inc.env), "E_CONTEXT_INCOMPLETE");
  check("context-incomplete 的 schema 形状码被顶替而不是叠加",
    inc.env.diagnostics.some((d) => d.code === "E_SCHEMA_MALFORMED"), false);
  check("context-incomplete 退出码", inc.exit, 1);
  const d = inc.env.diagnostics[0];
  check("context-incomplete 落点在闭包字段上", d && d.path, "/context_slice/closure_complete");
  check("context-incomplete 的 hint 引 D7 与注册表原文",
    d && /decision-plan-v0\.2\.md:174/.test(d.hint) && /must not be applied/.test(d.hint), true);
  const both = runCheck(dev.cases.find((c) => c.id === "patch.context-incomplete-plus-stale"));
  check("切片不完整＋前置哈希过期：两条各报各的", errCodes(both.env), "E_CONTEXT_INCOMPLETE,E_PATCH_CONFLICT");
  const note = runCheck(dev.cases.find((c) => c.id === "patch.set-note-builder"));
  check("closure_complete=true 的同位置补丁不发此码（反证不是恒真）",
    note.env.diagnostics.some((x) => x.code === "E_CONTEXT_INCOMPLETE"), false);
  const c1 = cli(["c1", "--doc", "ahuapatch", "conformance/dev/ahuav/patch/patch.context-incomplete.ahuapatch.json"]);
  check("c1 纯形状层不动：仍按 const 违规发 E_SCHEMA_MALFORMED",
    errCodes(c1.env), "E_SCHEMA_MALFORMED");
}

// —— 11. 套件强度：E1 义务 oracle=false 且变异分下限低于阈值（PM m-364d278a2750 第 3 条） ——
{
  const weak = runCheck(dev.cases.find((c) => c.id === "graph.suite-weak"));
  const d = weak.env.diagnostics[0];
  const suiteCase = (name) => runCheck(dev.cases.find((c) => c.id === name));
  check("suite-weak 只出 E_TEST_SUITE_WEAK", errCodes(weak.env), "E_TEST_SUITE_WEAK");
  check("suite-weak 退出码", weak.exit, 1);
  check("suite-weak 落点在变异分下限字段上", d && /\/test_suite\/mutation_score_min$/.test(d.path), true);
  check("suite-weak 的 node＝被改的 E1 义务", d && d.node, "01K8Z3Q9V2J5N7X4M6P8R0V008");
  check("阈值＝PM 指令给的 0.60", SUITE_MUTATION_FLOOR, 0.6);
  check("hint 把阈值出处写成 PM 指令而不是 spec 常量", d && /PM m-364d278a2750 第 3 条/.test(d.hint) && /待 v3 设计表定档/.test(d.hint), true);
  check("suite-weak-floor（下限本身＝0.60）零诊断（不误抓）", suiteCase("graph.suite-weak-floor").env.diagnostics.length, 0);
  check("suite-oracle-true（有隐藏 oracle）零诊断", suiteCase("graph.suite-oracle-true").env.diagnostics.length, 0);
  check("stderr 声明「高风险 0.70」分档未判", /E_TEST_SUITE_WEAK 只按 0\.6 下限判[^\n]*高风险 0\.70[^\n]*NOT_MEASURED，不算通过/.test(weak.stderr), true);
  check("oracle=true 的基图不报这支分档声明（不误报）", /E_TEST_SUITE_WEAK 只按/.test(effCase("graph.base").stderr), false);
}

// —— 12. P02：多操作补丁的原子性（设计表 v2.3-r1 §3.1 归并表第 1 行；注册表 0.0.14-seed 的 E_PATCH_NON_ATOMIC 释义） ——
{
  const caseOf = (name) => ran.get(name);
  const only = (r) => r.env.diagnostics.filter((d) => d.code === "E_PATCH_NON_ATOMIC");
  const one = caseOf("patch.non-atomic-one-fails");
  check("non-atomic-one-fails：error 码集只有 E_PATCH_NON_ATOMIC（op 级码被压下）", errCodes(one.env), "E_PATCH_NON_ATOMIC");
  check("non-atomic-one-fails：诊断件里只有这一条（不留 info/warning 的副本）", one.env.diagnostics.length, 1);
  check("non-atomic-one-fails：退出码 1", one.exit, 1);
  const d1 = only(one)[0];
  check("non-atomic 的落点在 /ops（整份补丁的操作集），node 为 null", d1 && d1.path + "@" + d1.node, "/ops@null");
  check("non-atomic 的 kind=hint、fixable=false、不带 patch_template", d1 && d1.kind + "/" + d1.fixable + "/" + d1.patch_template, "hint/false/null");
  const s1 = parseSuppress(d1);
  check("suppress 里留了被压下的那一条：E_GRAPH_REF_UNRESOLVED @ /ops/1/node", JSON.stringify(s1 && s1.map((s) => s.code + "@" + s.path)), '["E_GRAPH_REF_UNRESOLVED@/ops/1/node"]');
  check("suppress 条目固定键 code/severity/kind/path/node", s1 && Object.keys(s1[0]).sort().join(","), "code,kind,node,path,severity");
  check("suppress 条目的 severity/kind 是它原本的 error/hint", s1 && s1[0].severity + "/" + s1[0].kind, "error/hint");
  const onePatch = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "patch", "patch.non-atomic-one-fails.ahuapatch.json"), "utf8"));
  check("suppress 条目的 node＝补丁里写的那个目标 id", s1 && s1[0].node, onePatch.ops[1].node);
  check("actual 的末尾就是 suppress 字段本身（parseSuppress 读的是整个尾段）", d1 && d1.actual.endsWith(SUPPRESS_MARK + JSON.stringify(s1)), true);
  const both = caseOf("patch.non-atomic-both-fail");
  const s2 = parseSuppress(only(both)[0]);
  check("non-atomic-both-fail：两条 op 级码都进 suppress，顺序按操作次序", s2 && s2.map((s) => s.path + "=" + s.code).join(","),
    "/ops/0/node=E_GRAPH_REF_UNRESOLVED,/ops/1/expect/semantic_hash=E_PATCH_CONFLICT");
  check("non-atomic-both-fail：error 码集仍只有本码", errCodes(both.env), "E_PATCH_NON_ATOMIC");
  check("actual 开头点名失败的是第几个操作、共几条、各码几条",
    /^补丁有 2 个操作，第 1、2 个过不了自己的检查；整份补丁不会应用，本轮只发本码。被压下的 2 条 op 级诊断（E_GRAPH_REF_UNRESOLVED×1、E_PATCH_CONFLICT×1）：suppress=\[/.test(only(both)[0].actual), true);
  check("expected 写的是整份应用的条件", only(both)[0].expected, "补丁整份应用或整份不应用：两个及以上操作的补丁里，每个操作都过得了自己的检查");
  check("hint 引 spec §5 并说明 suppress 的位置", /spec\/0\.2-draft\.md §5/.test(only(both)[0].hint) && /actual 末尾的 suppress 字段/.test(only(both)[0].hint), true);
  const rev = caseOf("patch.non-atomic-review-held");
  const s3 = parseSuppress(only(rev)[0]);
  check("privileged_action 的 op 级诊断同样被压下，动作载荷随条目留痕", s3 && JSON.stringify(s3[0]),
    JSON.stringify({ code: "E_QUORUM_INSUFFICIENT", severity: "error", kind: "privileged_action", path: "/ops/0/remove/0", node: T,
      action: "request_review", target: T, requires_roles: ["Verifier"] }));
  check("non-atomic-review-held：error 码集只有本码", errCodes(rev.env), "E_PATCH_NON_ATOMIC");
  const wb = caseOf("patch.non-atomic-wrong-base");
  check("补丁级的码（/base）不是 op 级码，不压：与本码并列", errCodes(wb.env), "E_PATCH_BASE_MISMATCH,E_PATCH_NON_ATOMIC");
  check("wrong-base 里被压下的只有 op 级那一条", parseSuppress(only(wb)[0]).map((s) => s.code).join(","), "E_GRAPH_REF_UNRESOLVED");
  check("wrong-base 的 E_PATCH_BASE_MISMATCH 本身不带 suppress", parseSuppress(wb.env.diagnostics.find((d) => d.code === "E_PATCH_BASE_MISMATCH")), null);
  // 护栏：单操作补丁不走归并（失败的操作仍发自己的码）；多操作全过不发本码
  for (const [name, codes] of [["patch.target-absent", "E_GRAPH_REF_UNRESOLVED"], ["patch.stale-root", "E_PATCH_CONFLICT,E_QUORUM_INSUFFICIENT"],
    ["patch.replace-subgraph-review", "E_QUORUM_INSUFFICIENT"], ["patch.undeclared-temp", "E_GRAPH_REF_UNRESOLVED"]]) {
    const r = caseOf(name);
    check(`单操作补丁 ${name} 不出 E_PATCH_NON_ATOMIC，仍发自己的码`, errCodes(r.env), codes);
    check(`单操作补丁 ${name} 没有任何 suppress`, r.env.diagnostics.some((d) => parseSuppress(d)), false);
  }
  const multi = caseOf("patch.multi-op-ok");
  check("两个操作都过得了检查：零诊断（不误抓）", multi.env.diagnostics.length, 0);
  check("patch.multi-op-ok 退出码 0", multi.exit, 0);
  const dup = caseOf("patch.dup-temp");
  check("dup-temp（原期望 E_GRAPH_REF_UNRESOLVED）归并为 E_PATCH_NON_ATOMIC", errCodes(dup.env), "E_PATCH_NON_ATOMIC");
  check("dup-temp 的 suppress 留着 /ops/1/temp 那一条", parseSuppress(only(dup)[0]).map((s) => s.code + "@" + s.path).join(","), "E_GRAPH_REF_UNRESOLVED@/ops/1/temp");
  // 上限：actual / message 都是 $defs.text（≤2000）。操作数很多时末项点名条数与全部码，码集仍完整。
  const many = structuredClone(onePatch);
  many.ops = [many.ops[0]].concat(Array.from({ length: 60 }, () => structuredClone(many.ops[1])));
  const manyPath = path.join(tmp, "non-atomic-many.ahuapatch.json");
  fs.writeFileSync(manyPath, JSON.stringify(many, null, 2), "utf8");
  const mr = cli(["check", "--doc", "ahuapatch", "--graph", "conformance/dev/ahuav/graph/graph.base.ahuair.json", manyPath]);
  const md = only(mr)[0];
  const ms = parseSuppress(md);
  check("61 个操作里 60 个失败：仍只有 E_PATCH_NON_ATOMIC 一条诊断", mr.env.diagnostics.length + "/" + errCodes(mr.env), "1/E_PATCH_NON_ATOMIC");
  check("长清单时 actual 与 message 都不超 2000", md && Math.max([...md.actual].length, [...md.message].length) <= 2000, true);
  check("长清单时 suppress 末项点名截断：omitted + 已列条数 = 60", ms && ms[ms.length - 1].truncated === true && ms[ms.length - 1].omitted + ms.length - 1, 60);
  check("长清单时已列条数在 1 到 60 之间（确实装了一部分）", ms && ms.length - 1 >= 1 && ms.length - 1 < 60, true);
  check("长清单时末项列出全部被省略的码", ms && ms[ms.length - 1].codes.join(","), "E_GRAPH_REF_UNRESOLVED×" + (ms ? ms[ms.length - 1].omitted : "?"));
  check("长清单的 actual 开头报对操作数与失败数", md && /^补丁有 61 个操作，其中 60 个/.test(md.actual), true);
  check("长清单的诊断件仍合 ahuadiag", validate(sreg, "urn:ahua:schema:ahuadiag:v0", mr.env).valid, true);
  check("长清单退出码 1", mr.exit, 1);
  // 函数级：单操作、多操作无 op 级诊断时原样返回；补丁级诊断不进 suppress
  const single = mergeNonAtomic({ ops: [{}] }, [{ code: "E_X", path: "/ops/0/a" }]);
  check("mergeNonAtomic：单操作补丁原样返回", single.length + "/" + single[0].code, "1/E_X");
  const none = mergeNonAtomic({ ops: [{}, {}] }, [{ code: "E_PATCH_BASE_MISMATCH", path: "/base" }]);
  check("mergeNonAtomic：多操作但没有 op 级诊断时原样返回", none.length + "/" + none[0].code, "1/E_PATCH_BASE_MISMATCH");
  check("parseSuppress：没有 suppress 字段返回 null", parseSuppress({ actual: "abc" }), null);
  check("parseSuppress：损坏的 JSON 返回 null（不抛）", parseSuppress({ actual: "x suppress=[not json" }), null);
  // A1（b850f448…）：E_EVIDENCE_MISSING 不是被抑制码，规范实现直接不发——任何 dev 例的 suppress 里都不该有它
  check("全部 dev 例的 suppress 里没有 E_EVIDENCE_MISSING",
    [...ran.values()].filter((r) => r.env && r.env.diagnostics.some((d) => (parseSuppress(d) || []).some((s) => s.code === "E_EVIDENCE_MISSING"))).length, 0);
  check("suppress 里出现的码都不在同一个诊断件的 error 码集里（只发主码）",
    [...ran.values()].filter((r) => r.env && r.env.diagnostics.some((d) => (parseSuppress(d) || []).some((s) => s.code && errCodes(r.env).split(",").includes(s.code)))).length, 0);
}

// —— 13. R08–R11：补丁所依据的上下文切片（--context；PM m-a8745e26dc6b 第 2 项） ——
{
  const caseOf = (name) => ran.get(name);
  const one = (name, code) => { const d = caseOf(name).env.diagnostics.find((x) => x.code === code); return d || {}; };
  const ctxCases = dev.cases.filter((x) => x.context);
  check("带切片的 dev 例数", ctxCases.length, 16);
  for (const c of ctxCases) check(c.id + " 的切片本身合 ahuacontext schema", cli(["c1", "--doc", "ahuacontext", c.context]).exit, 0);
  for (const name of ["patch.context-ok", "patch.context-ok-registry", "patch.context-ok-declared", "patch.context-excluded-unreferenced",
    "patch.context-excluded-other-reason", "patch.context-unreferenced-untrusted"]) {
    const r = caseOf(name);
    check(name + "：规则层零诊断（不误抓）", r.env.diagnostics.length, 0);
    check(name + "：退出码 0", r.exit, 0);
  }
  const flag = one("patch.context-incomplete-flag", "E_CONTEXT_INCOMPLETE");
  check("R08 closure_complete=false：只出 E_CONTEXT_INCOMPLETE", errCodes(caseOf("patch.context-incomplete-flag").env), "E_CONTEXT_INCOMPLETE");
  check("R08 closure_complete=false：落点在切片上", flag.path, "/context/closure_complete");
  check("R08 closure_complete=false：actual 点出补丁自报的是 true", /补丁自报 true/.test(flag.actual), true);
  const excl = one("patch.context-excluded-referenced", "E_CONTEXT_INCOMPLETE");
  check("R08 excluded(truncated) 且被引用：只出 E_CONTEXT_INCOMPLETE", errCodes(caseOf("patch.context-excluded-referenced").env), "E_CONTEXT_INCOMPLETE");
  check("R08 excluded 且被引用：落点在那一项 excluded 上", excl.path, "/context/excluded/0");
  check("R08 excluded 且被引用：actual 写明 ref 与 reason", /excluded\[0\] 把 external_helper 记为 truncated/.test(excl.actual), true);
  const stale = one("patch.context-stale-base", "E_CONTEXT_STALE");
  check("R09 切片 base ≠ 基图根哈希：只出 E_CONTEXT_STALE", errCodes(caseOf("patch.context-stale-base").env), "E_CONTEXT_STALE");
  check("R09：落点 /context/base", stale.path, "/context/base");
  check("R09：expected 是基图实算的根哈希、actual 是切片自报的", stale.expected + "|" + stale.actual,
    "切片的 base 等于目标图的规范化根哈希 " + graphBase(baseGraph) + "|" + "f".repeat(64));
  const undec = one("patch.context-undeclared-entry", "E_UNDECLARED_SYMBOL");
  check("R10 未声明符号：只出 E_UNDECLARED_SYMBOL", errCodes(caseOf("patch.context-undeclared-entry").env), "E_UNDECLARED_SYMBOL");
  check("R10：落点在引用它的那个操作的 impl/entry，node＝该操作的目标", undec.path + "@" + undec.node, "/ops/0/impl/entry@" + T);
  check("R10：actual 点名那个符号", /external_helper 既不是任何 Transform 的 impl\.entry，也不在切片的 externals 里/.test(undec.actual), true);
  for (const name of ["patch.context-untrusted-builder", "patch.context-untrusted-false", "patch.context-untrusted-bad-source", "patch.context-untrusted-other"]) {
    const d = one(name, "E_EXTERNAL_UNTRUSTED");
    check(name + "：只出 E_EXTERNAL_UNTRUSTED", errCodes(caseOf(name).env), "E_EXTERNAL_UNTRUSTED");
    check(name + "：落点 /ops/0/impl/entry", d.path, "/ops/0/impl/entry");
    check(name + "：expected 写明可信的两个条件", /trusted=true/.test(d.expected) && /trusted-by:\(warden\|registry\):<64 位十六进制摘要>/.test(d.expected), true);
  }
  check("R11 trusted=false：actual 报 false 与 source", one("patch.context-untrusted-false", "E_EXTERNAL_UNTRUSTED").actual,
    "切片 externals[0]：trusted=false，source=trusted-by:warden:" + "a".repeat(64));
  check("R11 source 写错：actual 报 true 与那个 source", one("patch.context-untrusted-bad-source", "E_EXTERNAL_UNTRUSTED").actual,
    "切片 externals[0]：trusted=true，source=trusted-by:warden:not-a-sha256");
  const SOURCES = ["trusted-by:warden:" + "a".repeat(64), "trusted-by:registry:" + "b".repeat(64), "trusted-by:builder:" + "c".repeat(64),
    "trusted-by:warden:not-a-sha256", "npm:external_helper@1.0.0", "trusted-by:warden:" + "A".repeat(64), "xtrusted-by:warden:" + "a".repeat(64) + "x",
    "trusted-by:warden:" + "a".repeat(63)];
  check("R11 的可信写法（测试侧按 PM 原文独立写一遍正则）", SOURCES.map((s) => /^trusted-by:(warden|registry):[0-9a-f]{64}$/.test(s)).join(","),
    "true,true,false,false,false,false,false,false");
  check("实现用的是同一个正则", SOURCES.map((s) => TRUSTED_SOURCE.test(s)).join(","), "true,true,false,false,false,false,false,false");
  // PM m-1e501742acb1 第 2 条（qoder 复核 R-1）：多操作补丁里 R10 / R11 是 op 级码，按 P02 归并，两条码按操作次序进 suppress（盘上夹具钉）
  const na = caseOf("patch.context-non-atomic-undeclared-untrusted");
  const naDiag = na.env.diagnostics;
  check("多操作 + R10 + R11：只出一条 E_PATCH_NON_ATOMIC，落点 /ops", naDiag.length + "|" + naDiag[0].code + "@" + naDiag[0].path, "1|E_PATCH_NON_ATOMIC@/ops");
  check("suppress 里两条码按操作次序：R10 在 /ops/0，R11 在 /ops/1", JSON.stringify(parseSuppress(naDiag[0]).map((s) => s.code + "@" + s.path)),
    '["E_UNDECLARED_SYMBOL@/ops/0/impl/entry","E_EXTERNAL_UNTRUSTED@/ops/1/impl/entry"]');
  // PM m-1e501742acb1 第 3 条（qoder 复核 R-2）：「被引用」取较宽定义——补丁 ops ∪ 切片 nodes 的字符串叶；只被切片节点引用的同样算
  const srCase = dev.cases.find((c) => c.id === "patch.context-excluded-slice-referenced");
  const srCtx = JSON.parse(fs.readFileSync(path.join(ROOT, srCase.context), "utf8"));
  const srPatch = JSON.parse(fs.readFileSync(path.join(ROOT, srCase.file), "utf8"));
  const leafSet = (v, acc = new Set()) => { if (typeof v === "string") acc.add(v); else if (v && typeof v === "object") for (const x of Object.values(v)) leafSet(x, acc); return acc; };
  const srRef = srCtx.excluded[0].ref;
  check("R-2 向量成立：excluded.ref 在切片节点里、不在补丁操作里", leafSet(srCtx.nodes).has(srRef) + "/" + leafSet(srPatch.ops).has(srRef), "true/false");
  check("仅切片节点引用 excluded 的那一项：只出 E_CONTEXT_INCOMPLETE", errCodes(caseOf(srCase.id).env), "E_CONTEXT_INCOMPLETE");
  check("落点仍在那一项 excluded 上，actual 点名它被引用", one(srCase.id, "E_CONTEXT_INCOMPLETE").path + "|" + /补丁的操作或切片的节点引用了它/.test(one(srCase.id, "E_CONTEXT_INCOMPLETE").actual),
    "/context/excluded/0|true");
  // stderr：给了 --context 才声明 repo_hash 对照不了；不给就不说
  check("给了 --context：stderr 声明 repo_hash 无从对照（NOT_MEASURED，不算通过）", /切片的 repo_hash 无从对照[\s\S]*NOT_MEASURED，不算通过/.test(caseOf("patch.context-ok").stderr), true);
  check("不给 --context：不出现这条声明", /repo_hash/.test(caseOf("patch.set-impl-builder").stderr), false);
  // 没给 --context 时四支都不判：同一份补丁（引用未声明符号）零诊断
  const undecPatch = dev.cases.find((c) => c.id === "patch.context-undeclared-entry");
  const noCtx = cli(["check", "--doc", "ahuapatch", "--graph", undecPatch.graph, undecPatch.file]);
  check("同一份引用未声明符号的补丁，不给 --context 时零诊断（四支是显式开关）", noCtx.env.diagnostics.length + "/" + noCtx.exit, "0/0");
  // 用法与环境错误一律 exit 2：--context 配别的 --doc、切片不合 schema、补丁不是从这份切片派生的
  check("--context 配 check --doc ahuair → exit 2",
    cli(["check", "--doc", "ahuair", "conformance/dev/ahuav/graph/graph.base.ahuair.json", "--context", undecPatch.context]).exit, 2);
  check("--context 配 c1 → exit 2", cli(["c1", "--doc", "ahuapatch", undecPatch.file, "--context", undecPatch.context]).exit, 2);
  const badCtx = JSON.parse(fs.readFileSync(path.join(ROOT, undecPatch.context), "utf8"));
  badCtx.closure_complete = "yes";
  const badCtxPath = path.join(tmp, "context-bad.ahuacontext.json");
  fs.writeFileSync(badCtxPath, JSON.stringify(badCtx, null, 2), "utf8");
  const badRun = cli(["check", "--doc", "ahuapatch", "--graph", undecPatch.graph, undecPatch.file, "--context", badCtxPath]);
  check("切片不合 ahuacontext schema → exit 2，不出诊断件", badRun.exit + "/" + badRun.stdout, "2/");
  check("exit 2 的 stderr 说清拒绝在哪", /切片不合 ahuacontext schema/.test(badRun.stderr), true);
  // R11 的「缺失」：externals 条目少写 source / trusted，在 C1 就被 ahuacontext schema 拦下（三项都是 required），到不了规则层
  const okCtxCase = dev.cases.find((c) => c.id === "patch.context-ok");
  const bareCtx = JSON.parse(fs.readFileSync(path.join(ROOT, okCtxCase.context), "utf8"));
  bareCtx.externals = [{ symbol: "external_helper" }];
  const bareCtxPath = path.join(tmp, "context-bare-external.ahuacontext.json");
  fs.writeFileSync(bareCtxPath, JSON.stringify(bareCtx, null, 2), "utf8");
  const bareRun = cli(["check", "--doc", "ahuapatch", "--graph", okCtxCase.graph, okCtxCase.file, "--context", bareCtxPath]);
  check("R11 的「缺失」：externals 条目少写 source / trusted → C1 拦下，exit 2（到不了规则层）", bareRun.exit, 2);
  check("少写字段时 stderr 同样说清是切片不合 schema", /切片不合 ahuacontext schema/.test(bareRun.stderr), true);
  const otherSlice = JSON.parse(fs.readFileSync(path.join(ROOT, undecPatch.context), "utf8"));
  otherSlice.slice_digest = "9".repeat(64);
  const otherSlicePath = path.join(tmp, "context-other-slice.ahuacontext.json");
  fs.writeFileSync(otherSlicePath, JSON.stringify(otherSlice, null, 2), "utf8");
  const otherRun = cli(["check", "--doc", "ahuapatch", "--graph", undecPatch.graph, undecPatch.file, "--context", otherSlicePath]);
  check("补丁的 slice_digest 与切片不同 → exit 2（调用方给错了切片）", otherRun.exit, 2);
  check("slice_digest 不符的 stderr 说明拒绝的原因", /补丁不是从这份切片派生的/.test(otherRun.stderr), true);
  // 与 P02 的衔接：R10 / R11 落在 /ops/<i>/… 上，是多操作补丁里的 op 级诊断；R08 / R09 落在 /context/… 上，不归并
  const opOf = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "patch", file), "utf8")).ops[0];
  const twoOps = JSON.parse(fs.readFileSync(path.join(ROOT, undecPatch.file), "utf8"));
  twoOps.ops.push(opOf("patch.set-note-builder.ahuapatch.json"));
  const twoOpsPath = path.join(tmp, "context-two-ops.ahuapatch.json");
  fs.writeFileSync(twoOpsPath, JSON.stringify(twoOps, null, 2), "utf8");
  const two = cli(["check", "--doc", "ahuapatch", "--graph", undecPatch.graph, twoOpsPath, "--context", undecPatch.context]);
  check("两个操作里一个引用未声明符号：归并为 E_PATCH_NON_ATOMIC，R10 进 suppress",
    errCodes(two.env) + "|" + JSON.stringify((parseSuppress(two.env.diagnostics[0]) || []).map((s) => s.code)), 'E_PATCH_NON_ATOMIC|["E_UNDECLARED_SYMBOL"]');
  const staleCtx = dev.cases.find((c) => c.id === "patch.context-stale-base");
  const staleTwo = JSON.parse(fs.readFileSync(path.join(ROOT, staleCtx.file), "utf8"));
  // 追加的那个操作把入口换成基图声明的（生成器里 target-absent 写的 get_user 不是基图声明的入口，会多出一条 R10）。
  const absent = opOf("patch.target-absent.ahuapatch.json");
  absent.impl = { ...absent.impl, entry: baseGraph.nodes.find((n) => n.id === T).impl.entry };
  staleTwo.ops.push(absent);
  const staleTwoPath = path.join(tmp, "context-stale-two-ops.ahuapatch.json");
  fs.writeFileSync(staleTwoPath, JSON.stringify(staleTwo, null, 2), "utf8");
  const st = cli(["check", "--doc", "ahuapatch", "--graph", staleCtx.graph, staleTwoPath, "--context", staleCtx.context]);
  check("切片过期 + 多操作里一个失败：E_CONTEXT_STALE 在切片上照发，op 级的归并成本码", errCodes(st.env), "E_CONTEXT_STALE,E_PATCH_NON_ATOMIC");
  check("E_CONTEXT_STALE 那条不带 suppress", parseSuppress(st.env.diagnostics.find((d) => d.code === "E_CONTEXT_STALE")), null);
  check("那一条 E_PATCH_NON_ATOMIC 压下的是 E_GRAPH_REF_UNRESOLVED", JSON.stringify((parseSuppress(st.env.diagnostics.find((d) => d.code === "E_PATCH_NON_ATOMIC")) || []).map((s) => s.code)),
    '["E_GRAPH_REF_UNRESOLVED"]');
}

const bad = results.filter((r) => !r.ok);
for (const r of bad) console.log(`不一致 ${r.name}: got=${r.got} want=${r.want}`);
console.log(`规则层对账 ${results.length} 条，不一致 ${bad.length} 条`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(bad.length ? 1 : 0);
