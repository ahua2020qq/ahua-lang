// AHUA ahuav：规则层三向自证（C2 引用完整性 / C6 回退链 / 补丁 F1 角色与效果、F2 前置哈希）
// 夹具在 conformance/dev/ahuav/（由 gen.mjs 生成，MANIFEST.json 记录每例期望的 error 码集合与退出码）。
// 三条都证：能抓错（40 例逐码相等）、不误抓（正例零诊断＋仓库合法图零诊断）、现件干净（每份诊断件独立复核 ahuadiag）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { GraphIndex, graphBase } from "../hash.mjs";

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
  "E_PATCH_ROLE_FORBIDDEN", "E_PATCH_CONFLICT", "E_QUORUM_INSUFFICIENT", "E_CANDIDATE_CONTRACT"]);

const sreg = new Registry();
for (const n of ["ahuair", "ahuapatch", "ahuadiag", "ahuacontext", "ahualedger", "ledger-view"]) {
  sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));
}
function runCheck(c) {
  const args = ["check", "--doc", c.doc];
  if (c.doc === "ahuapatch") args.push("--graph", c.graph);
  args.push(c.file);
  return cli(args);
}

// —— 1. 能抓错：dev 夹具逐例对账（退出码 + error 码集合，顺序无关） ——
const dev = JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "MANIFEST.json"), "utf8"));
check("dev 夹具用例数", dev.cases.length, 40);
check("dev 夹具基图根哈希与 graphBase() 实算一致",
  dev.base_graph_root_hash, graphBase(JSON.parse(fs.readFileSync(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json"), "utf8"))));
for (const c of dev.cases) {
  const r = runCheck(c);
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

const bad = results.filter((r) => !r.ok);
for (const r of bad) console.log(`不一致 ${r.name}: got=${r.got} want=${r.want}`);
console.log(`规则层对账 ${results.length} 条，不一致 ${bad.length} 条`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(bad.length ? 1 : 0);
