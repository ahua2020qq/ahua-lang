// AHUA ahuav：步骤 3（LedgerView 读取侧 / --fixture-mode）三向自证
// 判据来源（一手，逐条落在 tools/ahuav/view.mjs 的头部注释里）：
//   schema/README.md 的读取方规则 22–26（view_digest 重算、export 的 attestation 三步、fixture 的三步外部绑定、
//     证据行的包含/状态/身份/逐一哈希比较、展示行永不满足义务）；
//   docs/ledger-view-spec.md v0.3.3 §1–§4（夹具与生产硬隔离、单 JSON 文档、checkpoint 时序语义、错误码分工）；
//   docs/ledger-view-spec.md:34（cubex m-8c99421d2a7a：v2 fixture 只接受 inclusion.checkpoint_hash === header.checkpoint_hash）；
//   docs/ledger-view-field-conventions.md §2/§3/§6（执行记录形状、三步校验链、夹具模式的验证边界）；
//   schema/diagnostics.json 的 E_LEDGER_VIEW_INVALID / E_LEDGER_CHECKPOINT_INVALID / E_LEDGER_WITNESS_INVALID /
//     E_EVIDENCE_REVOKED / E_SUBJECT_HASH_MISMATCH / E_EVIDENCE_STALE / E_EVIDENCE_MISSING 释义；
//   schema/ahualedger.schema.json 的 witness_payload 说明（"The checkpoint the gate is evaluated on must have a witness"）。
// 三向：能抓错（33 例逐条钉码＋落点＋退出码＋别的层的码）、不误抓（两例正例零视图诊断＋把缺陷改回去诊断消失）、
//       现件干净（每份诊断件合 ahuadiag；视图与记录先过各自 schema，视图层结论才归因得到）。
// 夹具模式判不到的四支钉的是「如实声明 NOT_MEASURED」而不是「判过」——见第 5 节。
// 夹具由 conformance/dev/ahuav/tools/gen-view.mjs 生成，期望写在 view/CASES.json。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import cp from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { parseSuppress } from "../rules.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const V = path.join(ROOT, "conformance", "dev", "ahuav", "view");
const RECV = "conformance/dev/ahuav/view";
const BASE_GRAPH = "conformance/dev/ahuav/graph/graph.base.ahuair.json";

// 视图层的码（与 view.mjs 的 VIEW_CODES 同集合；这里独立写死，防止实现与测试同源）
const VIEW_CODES = ["E_LEDGER_VIEW_INVALID", "E_LEDGER_CHECKPOINT_INVALID", "E_EVIDENCE_REVOKED",
  "E_SUBJECT_HASH_MISMATCH", "E_EVIDENCE_STALE", "E_TEST_SUITE_HASH_MISMATCH", "E_SELF_ASSERTED", "E_EVIDENCE_MISSING", "E_LEDGER_WITNESS_INVALID",
  "E_TEST_SUITE_AUTHOR_MISMATCH", "E_TEST_SUITE_SIGNATURE_INVALID", "E_QUORUM_INSUFFICIENT"];

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 190), want: String(want).slice(0, 190) });
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const jcs = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(jcs).join(",") + "]"
  : "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
const digestOf = (view) => sha(Buffer.from(jcs({
  view_format_version: view.view_format_version, view_kind: view.view_kind,
  checkpoint_hash: view.checkpoint_hash, entries: view.entries,
}), "utf8"));

function cli(args) {
  const r = cp.spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
// CASES.json 的 argv 记的是完整命令（argv[0]=node、argv[1]=CLI 路径），跑的时候从 argv[2] 起取
const argvOf = (c) => c.argv.slice(2);
const errs = (x) => (x.env ? x.env.diagnostics.filter((d) => d.severity === "error") : []);
const viewOf = (x) => errs(x).filter((d) => VIEW_CODES.includes(d.code));
const otherOf = (x) => errs(x).filter((d) => !VIEW_CODES.includes(d.code));
const sig = (list) => list.map((d) => d.code + "@" + d.path).sort().join(",");

const meta = JSON.parse(fs.readFileSync(path.join(V, "CASES.json"), "utf8"));
const sreg = new Registry();
for (const n of ["ahuadiag", "ahuair", "ahuapatch", "ahualedger", "ledger-view"]) {
  sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));
}
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8"));
const regOwner = new Map(registry.codes.map((c) => [c.code, c.owner]));
const regDesc = new Map(registry.codes.map((c) => [c.code, c.description]));

// 夹具的 dev 密钥按同一种子派生（与生成器同法，但本件只用私钥重签「修好」的那一份，不用它伪造任何判定）
const devKey = (name) => {
  const seed = sha(Buffer.from("ahuav-dev-" + name, "utf8"));
  return crypto.createPrivateKey({ key: Buffer.from("302e020100300506032b657004220420" + seed, "hex"), format: "der", type: "pkcs8" });
};

// —— 0. 夹具台账：磁盘 == 清单；视图与账本记录先过各自 schema ——
const dirs = fs.readdirSync(V).filter((f) => /^case-./.test(f)).sort();
check("视图夹具例数", dirs.length, meta.cases.length);
check("视图夹具目录与 CASES.json 一致", dirs.join(","), meta.cases.map((c) => "case-" + c.name).sort().join(","));
check("CASES 记的门控检查点 == records 里那条 checkpoint 的 entry_hash", meta.checkpoint_hash, (() => {
  const f = fs.readdirSync(path.join(V, "records")).find((n) => /0004\.ahualedger\.json$/.test(n));
  return JSON.parse(fs.readFileSync(path.join(V, "records", f), "utf8")).entry_hash;
})());
for (const c of meta.cases) {
  const viewFile = path.join(V, c.dir.replace(RECV + "/", ""), "ledger-view.json");
  const bytes = fs.readFileSync(viewFile);
  check(c.name + " 的视图文件哈希 == CASES 记录", sha(bytes), c.view_sha256);
  check(c.name + " 的清单文件哈希 == CASES 记录", sha(fs.readFileSync(path.join(path.dirname(viewFile), "MANIFEST.json"))), c.manifest_sha256);
  // schema_reject 由 CASES.json 声明：这几例的视图形状本身就该被 ledger-view schema 拒掉（形状即攻击点）
  const isShapeAttack = c.schema_reject === true;
  let parsed = null;
  try { parsed = JSON.parse(bytes.toString("utf8")); } catch { parsed = null; }
  if (parsed === null) {
    check(c.name + " 不是单个 JSON 文档（声明为 schema_reject）", isShapeAttack, true);
  } else {
    const r = validate(sreg, "urn:ahua:schema:ledger-view:v0", parsed);
    check(c.name + (isShapeAttack ? " 的形状不合 ledger-view schema（这是攻击点）" : " 的形状合 ledger-view schema"), r.valid, !isShapeAttack);
    if (isShapeAttack) check(c.name + " 的形状拒绝落在 " + c.expect[0].path, r.errors.map((e) => e.path).includes(c.expect[0].path), true);
  }
}
for (const dir of ["records", "records-bad-checkpoint", "records-no-witness"]) {
  const files = fs.readdirSync(path.join(V, dir));
  check(dir + " 里每条记录合 ahualedger schema",
    files.map((f) => validate(sreg, "urn:ahua:schema:ahualedger:v0", JSON.parse(fs.readFileSync(path.join(V, dir, f), "utf8"))).valid).every(Boolean),
    true);
}
check("records 目录含 证据/证据/闭合/检查点/见证 五条", fs.readdirSync(path.join(V, "records")).length, 5);
check("records-no-witness 少一条见证", fs.readdirSync(path.join(V, "records-no-witness")).length, 4);

// —— 1. 逐例对账：视图层的码与落点、别的层的码、退出码 ——
const runs = new Map();
for (const c of meta.cases) {
  const x = cli(argvOf(c));
  runs.set(c.name, x);
  check(c.name + " 退出码", x.exit, c.expect_exit);
  check(c.name + " 视图层码与落点", sig(viewOf(x)), sig(c.expect));
  check(c.name + " 视图层之外的码", otherOf(x).map((d) => d.code).sort().join(","), (c.expect_other || []).slice().sort().join(","));
  check(c.name + " 跑通并产出诊断件（不是 exit 2 的环境错误）", x.exit === 2, false);
  for (const d of viewOf(x)) {
    check(c.name + " " + d.code + " 的 expected/actual/hint 齐全", Boolean(d.expected && d.actual && d.hint), true);
    check(c.name + " " + d.code + " 不可自动修", d.fixable, false);
    check(c.name + " " + d.code + " 在码表里", regOwner.has(d.code), true);
    check(c.name + " " + d.code + " 的 message 以码与落点开头", d.message.startsWith(d.code + " " + d.path + "："), true);
  }
  const self = validate(sreg, "urn:ahua:schema:ahuadiag:v0", x.env);
  check(c.name + " 的诊断件合 ahuadiag", self.valid, true);
  if (!self.valid) check(c.name + " 不合的地方", self.errors.map((e) => e.keyword + "@" + e.path).join(","), "无");
}

// —— 2. 每条规则的归属：视图整份拒绝必须短路，不许再叠别的码 ——
const shortCircuit = {
  "digest-tampered": "/view_digest", "entry-after-digest": "/view_digest", "fixture-in-production": "/view_kind",
  "no-binding-args": "/fixture_binding", "foreign-run-record": "/fixture_run_record",
  "manifest-hash-mismatch": "/fixture_run_record/manifest_sha256", "view-not-in-manifest": "/fixture_manifest",
  "no-run-record-file": "/fixture_binding", "unknown-field": "/extra_field", "jsonl-view": "/",
};
for (const [name, at] of Object.entries(shortCircuit)) {
  const x = runs.get(name);
  check(name + " 只出一条视图诊断（整份拒绝不叠码）", viewOf(x).length, 1);
  check(name + " 的落点是 " + at, viewOf(x)[0].path, at);
  check(name + " 的码是 E_LEDGER_VIEW_INVALID", viewOf(x)[0].code, "E_LEDGER_VIEW_INVALID");
  check(name + " 不因整份拒绝而冒出义务缺证据的码", viewOf(x).some((d) => d.code === "E_EVIDENCE_MISSING"), false);
}

// —— 3. 不误抓：正例零诊断；把缺陷改回去 → 诊断消失 ——
for (const name of ["valid", "export-valid"]) {
  const x = runs.get(name);
  check(name + " 视图层零诊断（不误抓）", viewOf(x).length, 0);
  check(name + " 退出码 0", x.exit, 0);
}
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-view-"));
function repairCopy(name, mutate, opt = {}) {
  const src = path.join(V, "case-" + name);
  const dirName = name + (opt.tag || "-fixed");
  const dir = path.join(tmpRoot, "case-" + dirName);
  fs.mkdirSync(dir, { recursive: true });
  const view = JSON.parse(fs.readFileSync(path.join(src, "ledger-view.json"), "utf8"));
  mutate(view);
  if (opt.reseal) {
    view.view_digest = digestOf(view);
    if (view.view_kind === "export") {
      const msg = sha(Buffer.from(jcs({ view_format_version: view.view_format_version, checkpoint_hash: view.checkpoint_hash, view_digest: view.view_digest }), "utf8"));
      view.attestation = { alg: "ed25519", key_fingerprint: view.attestation.key_fingerprint, sig: crypto.sign(null, Buffer.from(msg, "hex"), devKey("ledgerd")).toString("hex") };
    }
  }
  const viewPath = path.join(dir, "ledger-view.json").replace(/\\/g, "/");
  fs.writeFileSync(viewPath, JSON.stringify(view, null, 2) + "\n");
  const viewSha = sha(fs.readFileSync(viewPath));
  const relMan = path.join(dir, "MANIFEST.json").replace(/\\/g, "/");
  fs.writeFileSync(relMan, JSON.stringify({ files: { "ledger-view.json": { sha256: viewSha } } }, null, 2) + "\n");
  const manSha = sha(fs.readFileSync(relMan));
  const relLog = path.join(dir, "execution-log.jsonl").replace(/\\/g, "/");
  fs.writeFileSync(relLog, JSON.stringify({
    execution_id: "repair-" + name, mode: "fixture", view_path: "ledger-view.json", view_sha256: viewSha,
    manifest_path: "MANIFEST.json", manifest_sha256: manSha, invocation: { argv: ["node", "ahuav.mjs"] },
    started_at: "2026-12-19T09:00:00Z", exit_code: 0, result: "反向修好",
  }) + "\n");
  const args = ["check", "--doc", "ahuair", BASE_GRAPH, "--view", viewPath];
  if (view.view_kind === "fixture") args.push("--fixture-mode", "--fixture-manifest", relMan, "--fixture-manifest-sha256", manSha, "--fixture-run-record", relLog);
  else args.push("--ledger", path.join(V, "records"), "--keys", path.join(V, "keys.json"));
  for (const [f, d] of Object.entries(meta.blobs)) args.push("--blob", d.digest + "=" + path.join(V, d.file));
  const x = cli(args);
  return { dir, view, x, viewSha, manSha, relView: viewPath };
}
const flipHex = (h, at) => h.slice(0, at) + (h[at] === "a" ? "b" : "a") + h.slice(at + 1);
// 反向修好：把缺陷改回干净那份（哈希/签名一律从 case-valid 取真值），诊断必须随之消失。
// digest-tampered 的修法是还原条目再重算摘要——重算出的摘要必须逐字节等于 case-valid 那份，
// 这同时证明这例只动了条目，视图其余部分与正例一致（不是靠重新封摘要绕过规则 22）。
const cleanView = () => JSON.parse(fs.readFileSync(path.join(V, "case-valid", "ledger-view.json"), "utf8"));
const repairs = [
  ["revoked", (v) => { v.entries[0].state = "valid"; }],
  ["subject-mismatch", (v) => { v.entries[0].subject_semantic_hash = cleanView().entries[0].subject_semantic_hash; }],
  ["contract-stale", (v) => { v.entries[0].contract_hash = cleanView().entries[0].contract_hash; }],
  ["interface-stale", (v) => { v.entries[0].interface_closure_hash = cleanView().entries[0].interface_closure_hash; }],
  ["suite-stale", (v) => { v.entries[0].test_suite_hash = cleanView().entries[0].test_suite_hash; }],
  ["suite-plus-contract-stale", (v) => {
    v.entries[0].test_suite_hash = cleanView().entries[0].test_suite_hash;
    v.entries[0].contract_hash = cleanView().entries[0].contract_hash;
  }],
  ["ancestor-checkpoint", (v) => { v.entries[0].inclusion.checkpoint_hash = v.checkpoint_hash; }],
  ["digest-tampered", (v) => { v.entries[0].result = "pass"; }, { expectDigest: true }],
  ["signer-mismatch", (v) => { v.entries[0].signatures = cleanView().entries[0].signatures; }],
];
for (const [name, mutate, opt = {}] of repairs) {
  const r = repairCopy(name, mutate, Object.assign({ reseal: true }, opt));
  if (opt.expectDigest) check("把 " + name + " 的条目还原后摘要不需重算（自洽）", r.view.view_digest, cleanView().view_digest);
  check("把 " + name + " 的缺陷改回去 → 视图层零诊断", sig(viewOf(r.x)), "");
  check("把 " + name + " 改回去 → 退出码 0", r.x.exit, 0);
}
{ // export 的伪造签名：只把 attestation.sig 换成用同一把 dev 密钥重签的值，诊断立刻消失
  const r = repairCopy("export-forged-sig", (v) => { void v; }, { reseal: true, tag: "re-signed" });
  check("export-forged-sig 重签后视图层零诊断", sig(viewOf(r.x)), "");
  check("export-forged-sig 重签后退出码 0", r.x.exit, 0);
}

// —— 4. 脏化正例：改一点就要报（正例不是「什么都判不出」）——
{
  const clean = JSON.parse(fs.readFileSync(path.join(V, "case-valid", "ledger-view.json"), "utf8"));
  const bad = JSON.parse(JSON.stringify(clean));
  bad.entries[0].result = "error";
  bad.view_digest = digestOf(bad);
  const r = repairCopy("valid", () => { void 0; }, { tag: "dirtied" });
  fs.writeFileSync(r.relView, JSON.stringify(bad, null, 2) + "\n");
  const viewSha = sha(fs.readFileSync(r.relView));
  fs.writeFileSync(path.join(r.dir, "MANIFEST.json"), JSON.stringify({ files: { "ledger-view.json": { sha256: viewSha } } }, null, 2) + "\n");
  const manSha = sha(fs.readFileSync(path.join(r.dir, "MANIFEST.json")));
  fs.writeFileSync(path.join(r.dir, "execution-log.jsonl"), JSON.stringify({
    execution_id: "dirty", mode: "fixture", view_path: "ledger-view.json", view_sha256: viewSha,
    manifest_path: "MANIFEST.json", manifest_sha256: manSha, invocation: { argv: ["x"] },
    started_at: "2026-12-19T09:00:00Z", exit_code: 1, result: "脏化",
  }) + "\n");
  const x = cli(["check", "--doc", "ahuair", BASE_GRAPH, "--view", r.relView, "--fixture-mode",
    "--fixture-manifest", path.join(r.dir, "MANIFEST.json").replace(/\\/g, "/"), "--fixture-manifest-sha256", manSha,
    "--fixture-run-record", path.join(r.dir, "execution-log.jsonl").replace(/\\/g, "/")]);
  check("正例把 result 改成 error 立刻报缺证据", sig(viewOf(x)), sig([{ code: "E_EVIDENCE_MISSING", path: "/nodes/10/requires/obligations/0" }]));
  check("脏化后退出码 1", x.exit, 1);
}

// —— 5. 夹具模式的验证边界：四支 NOT_MEASURED 要声明，且不得因缺 blob 出码 ——
{
  const x = runs.get("valid");
  check("夹具模式 stderr 声明四支未判", /E_LEDGER_SIGNATURE_INVALID \/ E_LEDGER_KEY_UNREGISTERED \/ E_LEDGER_BLOB_UNRESOLVED \/ dataset_hash 对照/.test(x.stderr), true);
  check("夹具模式声明里有 NOT_MEASURED，不算通过", /NOT_MEASURED，不算通过/.test(x.stderr), true);
  check("夹具模式声明 seq≤head_seq 未判", /inclusion\.seq≤head_seq/.test(x.stderr), true);
  check("夹具模式不因缺 blob 出 E_LEDGER_BLOB_UNRESOLVED", errs(x).some((d) => d.code === "E_LEDGER_BLOB_UNRESOLVED"), false);
  check("夹具模式不出签名类码", errs(x).some((d) => /SIGNATURE|KEY_UNREGISTERED/.test(d.code)), false);
  const e = runs.get("export-valid");
  check("生产模式不打印夹具的 NOT_MEASURED 声明", /dataset_hash 对照/.test(e.stderr), false);
  check("生产模式的检查点回链判过（视图层零诊断即判过）", viewOf(e).length, 0);
}

// —— 6. 规则 26：展示行永不满足义务，也不表达选中 ——
{
  const x = runs.get("display-only");
  check("只有展示行时两条义务都缺证据", viewOf(x).filter((d) => d.code === "E_EVIDENCE_MISSING").length, 2);
  check("展示行不产生别的视图码", viewOf(x).length, 2);
  check("缺证据的诊断写明是没有任何证据行", /没有任何点名该义务的证据行/.test(viewOf(x)[0].actual), true);
  const v = JSON.parse(fs.readFileSync(path.join(V, "case-display-only", "ledger-view.json"), "utf8"));
  check("展示行不声明选中（candidate 条目没有 selected 字段）", v.entries.some((e) => e.kind === "candidate" && ("selected" in e || "winner" in e)), false);
}

// —— 6b. M02（PM m-54ed3954cb04 第 2 条）：自证证据永不计入，判据是密钥与角色不是 claimed_independent ——
{
  const a = runs.get("self-asserted-key");
  check("M02 第 ① 支落生产密钥那一行", sig(viewOf(a).filter((d) => d.code === "E_SELF_ASSERTED")), sig([{ code: "E_SELF_ASSERTED", path: "/entries/0/producer_key_fingerprint" }]));
  check("M02 第 ① 支不再叠 E_EVIDENCE_MISSING（被拒的原因有自己的码，注册表 0.0.14）", viewOf(a).some((d) => d.code === "E_EVIDENCE_MISSING"), false);
  const b = runs.get("self-asserted-e0-role");
  check("M02 第 ② 支落 E0 行的 producer_role", sig(viewOf(b).filter((d) => d.code === "E_SELF_ASSERTED")), sig([{ code: "E_SELF_ASSERTED", path: "/entries/1/producer_role" }]));
  const c = runs.get("self-asserted-not-producer");
  check("反向钉：Builder 只是联名签名者 → 不发 E_SELF_ASSERTED", viewOf(c).filter((d) => d.code === "E_SELF_ASSERTED").length, 0);
  check("反向钉：联名那例视图门控照过", sig(viewOf(c)) + "/" + c.exit, "/0");
  // 该例条目里 claimed_independent 仍是 true（夹具视图都带它）——照样被抓，证明判据不在这个字段上。
  const e0 = JSON.parse(fs.readFileSync(path.join(V, "case-self-asserted-key", "ledger-view.json"), "utf8")).entries[0];
  check("M02 与 claimed_independent 无关：该字段为 true 仍判自证", e0.claimed_independent, true);
  const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "view.mjs"), "utf8");
  check("view.mjs 里没有以 claimed_independent 为条件的判定分支", /if\s*\([^)]*claimed_independent|claimed_independent\s*(===|!==|==)/.test(src), false);
}
// —— 6c. M02 注册表角色优先（PM m-260426c3817b 第 1 条，安全评审 HIGH）：给了注册表时，密钥角色以注册表为准 ——
{
  // export-valid 的 E1、E0 两行都由 dev-verifier 出具，视图与账本自报 Verifier。这里只改注册表副本里这把密钥的角色，
  // 视图、账本一个字节不动（摘要与 attestation 照旧成立）——差异只可能来自注册表角色。
  const keysDoc = JSON.parse(fs.readFileSync(path.join(V, "keys.json"), "utf8"));
  const exp = JSON.parse(fs.readFileSync(path.join(V, "case-export-valid", "ledger-view.json"), "utf8"));
  const producer = exp.entries[0].producer_key_fingerprint;
  const regAs = (role) => {
    const k = JSON.parse(JSON.stringify(keysDoc));
    k.keys[producer].role = role;
    const p = path.join(tmpRoot, "keys-producer-" + role.toLowerCase() + ".json").replace(/\\/g, "/");
    fs.writeFileSync(p, JSON.stringify(k, null, 2) + "\n", "utf8");
    return p;
  };
  const runExport = (keysPath) => {
    const args = ["check", "--doc", "ahuair", BASE_GRAPH, "--view", path.join(V, "case-export-valid", "ledger-view.json").replace(/\\/g, "/"),
      "--ledger", path.join(V, "records"), "--keys", keysPath];
    for (const [f, d] of Object.entries(meta.blobs)) args.push("--blob", d.digest + "=" + path.join(V, d.file));
    return cli(args);
  };
  check("前提：export-valid 的证据行自报的是 Verifier（E1 / E0 / 签名角色）",
    exp.entries[0].producer_role + "/" + exp.entries[1].producer_role + "/" + exp.entries[0].signatures[0].role, "Verifier/Verifier/Verifier");
  check("前提：注册表里这把生产密钥原本也是 Verifier", keysDoc.keys[producer].role, "Verifier");
  const same = runExport(regAs("Verifier"));
  check("注册表与自报一致（都是 Verifier）：不出 E_SELF_ASSERTED，退出码 0",
    viewOf(same).filter((d) => d.code === "E_SELF_ASSERTED").length + "/" + same.exit, "0/0");
  const asBuilder = runExport(regAs("Builder"));
  const sa = viewOf(asBuilder).filter((d) => d.code === "E_SELF_ASSERTED");
  check("注册表说生产密钥是 Builder、视图与账本自报 Verifier：E1 与 E0 两行都判自证，落点在生产密钥上",
    sig(sa), sig([{ code: "E_SELF_ASSERTED", path: "/entries/0/producer_key_fingerprint" }, { code: "E_SELF_ASSERTED", path: "/entries/1/producer_key_fingerprint" }]));
  const want = "注册表里生产密钥 " + producer.slice(0, 12) + "… 的角色是 Builder（视图自报 producer_role＝Verifier）：实现者自己出具的 evidence";
  check("actual 写明注册表角色与自报角色（两行各一条）", sa.map((d) => d.actual).join("|"), want + "|" + want);
  check("注册表角色优先：退出码 1，且不叠 E_EVIDENCE_MISSING（被拒的原因有自己的码）",
    asBuilder.exit + "/" + viewOf(asBuilder).some((d) => d.code === "E_EVIDENCE_MISSING"), "1/false");
  check("注册表角色优先：这两条之外视图层没有别的码", viewOf(asBuilder).length, 2);
  // 原注册表里 dev-builder 本来就是 Builder，但生产密钥是另一把（Verifier）：只认生产密钥的角色，不因注册表里有 Builder 而误抓
  const orig = runs.get("export-valid");
  check("原注册表（另有 dev-builder 一把）：零自证诊断，退出码 0", viewOf(orig).filter((d) => d.code === "E_SELF_ASSERTED").length + "/" + orig.exit, "0/0");
  const vsrc = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "view.mjs"), "utf8");
  check("实现确实读了注册表角色（o.keys.byId…role）", /o\.keys\.byId\.get\(fp\)[\s\S]{0,40}\.role/.test(vsrc), true);
}


// —— 6c. E_EVIDENCE_MISSING 的 0.0.14 判据（A1-r3-r1 §A.1）：按义务四支，逐例钉 ——
{
  const missing = (x) => viewOf(x).filter((d) => d.code === "E_EVIDENCE_MISSING");
  const want = [{ code: "E_EVIDENCE_MISSING", path: meta.merge_node_at + "/requires/obligations/0" }];
  // 回归护栏：三支没有自己码的原因仍由 E_EVIDENCE_MISSING 兜底，不得零码通过。
  for (const name of ["result-fail", "e2-entry", "level-mismatch"]) {
    check(name + " 只发 E_EVIDENCE_MISSING", sig(viewOf(runs.get(name))), sig(want));
    check(name + " 的诊断写明不计入的原因没有自己的码", /不计入的原因都没有自己的码/.test(missing(runs.get(name))[0].actual), true);
  }
  check("display-only 零条点名 → 缺证据", missing(runs.get("display-only")).length, 2);
  // 行为改变：被拒的原因有自己的码时只发那些码。
  for (const name of ["revoked", "superseded-second", "subject-mismatch", "contract-stale", "interface-stale", "suite-stale",
    "self-asserted-key", "self-asserted-e0-role", "signer-mismatch", "ancestor-checkpoint"]) {
    check(name + " 只发自己的码，不叠 E_EVIDENCE_MISSING", missing(runs.get(name)).length, 0);
  }
  for (const name of ["export-orphan-entry", "export-entry-drift", "export-seq-beyond-head"]) {
    check(name + " 只发自己的码，不叠 E_EVIDENCE_MISSING", missing(runs.get(name)).length, 0);
  }
  check("套件与契约同时不符：两条专码、零 E_EVIDENCE_MISSING", sig(viewOf(runs.get("suite-plus-contract-stale"))),
    sig([{ code: "E_EVIDENCE_STALE", path: "/entries/0/contract_hash" }, { code: "E_TEST_SUITE_HASH_MISMATCH", path: "/entries/0/test_suite_hash" }]));
  check("T01：套件哈希单独不符时不发 E_EVIDENCE_STALE（§3.1 的 T01 行没有被抑制的码）",
    viewOf(runs.get("suite-stale")).some((d) => d.code === "E_EVIDENCE_STALE"), false);
  // 结构判定：各拒绝分支各有标签，checkMergeObligations 只看标签，不读图层诊断。
  const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "view.mjs"), "utf8");
  for (const b of ["view_code", "c2_covered", "missing_fallback", "ignored", "state_not_counted"]) check("分支标签 " + b + " 写在 view.mjs 里", src.includes('"' + b + '"'), true);
  check("checkMergeObligations 按桶内标签判", /bucket\.some\(\(s\) => s\.branch === "view_code" \|\| s\.branch === "c2_covered"\)/.test(src), true);
  check("十五处拒绝返回都带标签", (src.match(/return reject\("/g) || []).length, 15);
  // A 路线（PM m-9a7fed76a6b9 / m-f5d748fed970）：revoked/superseded 历史行不计入且不逐行发码；
  // 仅同义务无 accepted 接替时由门控层按原 /entries/<i>/state 逐行发 E_EVIDENCE_REVOKED。
  const revokedD = (x) => viewOf(x).filter((d) => d.code === "E_EVIDENCE_REVOKED");
  for (const name of ["revoked-replaced", "superseded-replaced"]) {
    check(name + " 有 valid 接替：视图层零诊断、exit 0", viewOf(runs.get(name)).length + "/" + runs.get(name).exit, "0/0");
    check(name + " 不发 E_EVIDENCE_REVOKED", revokedD(runs.get(name)).length, 0);
  }
  check("revoked-multi：两条 revoked 无 valid → 逐行两条 E_EVIDENCE_REVOKED（原落点）",
    sig(revokedD(runs.get("revoked-multi"))), sig([{ code: "E_EVIDENCE_REVOKED", path: "/entries/0/state" }, { code: "E_EVIDENCE_REVOKED", path: "/entries/1/state" }]));
  check("revoked-multi：不叠 E_EVIDENCE_MISSING", missing(runs.get("revoked-multi")).length, 0);
  check("revoked-mixed：REVOKED 与 subject-mismatch 专码都发、不叠 MISSING",
    sig(viewOf(runs.get("revoked-mixed"))), sig([{ code: "E_EVIDENCE_REVOKED", path: "/entries/0/state" }, { code: "E_SUBJECT_HASH_MISMATCH", path: "/entries/1/subject_semantic_hash" }]));
  check("revoked-mixed：不叠 E_EVIDENCE_MISSING", missing(runs.get("revoked-mixed")).length, 0);
  check("实现：state_not_counted 分支与 deferred stateHit 存在", /return reject\("state_not_counted"/.test(src) && /s\.branch === "state_not_counted"/.test(src) && /stateHit/.test(src), true);
}

// —— 6d. suite-freeze（T02 / T04）与 C4 的夹具模式（M03，设计表 v2.3-r1 §3.2）——
{
  const suite = (x) => viewOf(x).filter((d) => /E_TEST_SUITE_(AUTHOR_MISMATCH|SIGNATURE_INVALID)/.test(d.code));
  const clean = runs.get("suite-clean");
  check("suite-clean 不出码、退出码 0", sig(viewOf(clean)) + "/" + clean.exit, "/0");
  check("T02 Builder 签了套件冻结 → E_TEST_SUITE_AUTHOR_MISMATCH", sig(suite(runs.get("suite-builder"))),
    sig([{ code: "E_TEST_SUITE_AUTHOR_MISMATCH", path: "/entries/5/signatures/1/role" }]));
  check("T04 冻结的套件哈希与义务当前的不同 → E_TEST_SUITE_SIGNATURE_INVALID", sig(suite(runs.get("suite-revised"))),
    sig([{ code: "E_TEST_SUITE_SIGNATURE_INVALID", path: "/entries/5/test_suite_hash" }]));
  check("suite-freeze 条目不在门控检查点上 → E_LEDGER_CHECKPOINT_INVALID", sig(viewOf(runs.get("suite-other-checkpoint"))),
    sig([{ code: "E_LEDGER_CHECKPOINT_INVALID", path: "/entries/5/inclusion/checkpoint_hash" }]));
  const declared = (x) => /suite-freeze 条目；NOT_MEASURED 不算通过：修订套件是否由非前作作者签署未判/.test(x.stderr);
  check("有 suite-freeze 条目时声明第三条判据未判（PM m-4ae13582bd83）", declared(clean), true);
  check("没有 suite-freeze 条目时不打印这条声明", declared(runs.get("valid")) || declared(runs.get("result-fail")), false);
  check("export 视图带 suite-freeze → E_LEDGER_VIEW_INVALID", sig(viewOf(runs.get("export-carries-suite-freeze"))),
    sig([{ code: "E_LEDGER_VIEW_INVALID", path: "/entries/5/kind" }]));
  const other = (x) => otherOf(x).map((d) => d.code + "@" + d.path).sort().join(",");
  const graph = JSON.parse(fs.readFileSync(path.join(ROOT, BASE_GRAPH), "utf8"));
  const ceAt = "/nodes/" + graph.nodes.findIndex((n) => n.kind === "Counterexample");
  check("M03 open→open → E_COUNTEREXAMPLE_OPEN 落在反例节点", other(runs.get("transition-open")), "E_COUNTEREXAMPLE_OPEN@" + ceAt);
  check("waived_by 在夹具模式按未闭合处理", other(runs.get("transition-waived")), "E_COUNTEREXAMPLE_OPEN@" + ceAt);
  check("先闭合后重开取 seq 最大的条目 → open", other(runs.get("transition-reopened")), "E_COUNTEREXAMPLE_OPEN@" + ceAt);
  const closed = runs.get("transition-refuted");
  check("refuted_by → 闭合：零码、退出码 0", sig(viewOf(closed)) + "/" + otherOf(closed).length + "/" + closed.exit, "/0/0");
  check("条目点名的反例不在图上 → E_GRAPH_REF_UNRESOLVED", other(runs.get("transition-unknown-subject")), "E_GRAPH_REF_UNRESOLVED@/entries/5/subject_id");
  check("C4 按视图判过时 stderr 声明反证绑定不判", /C4 按视图的 state-transition 条目判了 1 个反例的状态；.*NOT_MEASURED，不算通过/.test(closed.stderr), true);
  check("没有条目时仍是 C4 未判（不可评，不算通过）",
    /state-transition 条目只覆盖 0 个，其余 1 个没有条目：C4 反例闭合未判（不可评，不算通过）/.test(runs.get("valid").stderr), true);
  check("没有条目时不出 E_COUNTEREXAMPLE_OPEN（数据缺失不判成 reject）", errs(runs.get("valid")).some((d) => d.code === "E_COUNTEREXAMPLE_OPEN"), false);
}

// —— 6e. M07（PM m-44430e0cf28d 最终裁定、m-1cbdd549829c 修正，设计表 v2.3-r1 §2）：quorum 不足——一钥两角（自报角色），或同一主体身兼 Builder 与 Verifier（有效角色） ——
{
  const keysDoc = JSON.parse(fs.readFileSync(path.join(V, "keys.json"), "utf8"));
  const fpOf = (role) => Object.keys(keysDoc.keys).find((fp) => keysDoc.keys[fp].role === role);
  const verFp = fpOf("Verifier"), bldFp = fpOf("Builder"), short = (fp) => fp.slice(0, 12) + "…";
  const mkSig = (fp, signerId, role) => ({ key_fingerprint: fp, signer_kind: "seat", signer_id: signerId, role });
  const ver = JSON.parse(fs.readFileSync(path.join(V, "case-valid", "ledger-view.json"), "utf8")).entries[0].signatures[0];
  check("前提：正例第一行的签名是注册表里的 Verifier 那把（dev-verifier）", ver.key_fingerprint === verFp && ver.signer_id === "dev-verifier" && ver.role === "Verifier", true);
  const Q = "E_QUORUM_INSUFFICIENT", at0 = Q + "@/entries/0/signatures";
  const quorum = (x) => viewOf(x).filter((d) => d.code === Q);
  const selfAsserted = (x) => viewOf(x).some((d) => d.code === "E_SELF_ASSERTED");
  const missing = (x) => viewOf(x).some((d) => d.code === "E_EVIDENCE_MISSING");
  const subject = "主体 dev-verifier 同时以 Builder（密钥 " + short(bldFp) + "）与 Verifier（密钥 " + short(verFp) + "）出现";
  // 夹具模式的这些副本不带 --keys（repairCopy 的口径）：有效角色就是自报角色。
  const fix = (tag, signatures, entry = 0) => repairCopy("valid", (v) => { v.entries[entry].signatures = signatures; }, { reseal: true, tag });
  const s1 = fix("quorum-one-subject", [ver, mkSig(bldFp, "dev-verifier", "Builder")]);
  check("第 3 型（M07 的形态）：同一 signer_id、两把钥匙（生产密钥只签 Verifier，另一把签 Builder）→ 只发 E_QUORUM_INSUFFICIENT，落点在该行的 signatures",
    sig(viewOf(s1.x)) + "/" + s1.x.exit, at0 + "/1");
  check("第 3 型不叠 E_SELF_ASSERTED、不叠 E_EVIDENCE_MISSING（被拒的原因有自己的码）", selfAsserted(s1.x) + "/" + missing(s1.x), "false/false");
  check("第 3 型的 actual 点名主体与两把钥匙", quorum(s1.x)[0].actual, subject);
  check("expected / hint：写明判据并逐字引注册表释义", quorum(s1.x)[0].expected + " | " + quorum(s1.x)[0].hint,
    "同一主体不得身兼 Builder 与 Verifier，同一把钥匙不得签两个角（quorum 要的是相互独立的签名） | 注册表 E_QUORUM_INSUFFICIENT 逐字：" + regDesc.get(Q) +
      "（只按本条证据行的 signatures[] 判：一钥两角看签名自报的角色，身兼两角看有效角色——注册表优先、未登记才用自报；补丁步 replace_subgraph 那一支另见 rules.mjs）");
  check("E_QUORUM_INSUFFICIENT 不可自动修、message 以码与落点开头", quorum(s1.x)[0].fixable + "/" + quorum(s1.x)[0].message.startsWith(Q + " /entries/0/signatures："), "false/true");
  const s2 = fix("quorum-key-two-roles", [ver, mkSig(bldFp, "dev-second", "Verifier"), mkSig(bldFp, "dev-second", "Critic")]);
  check("第 2 型：同一把非生产密钥签了两个角（都不是 Builder）→ E_QUORUM_INSUFFICIENT", sig(viewOf(s2.x)) + "/" + s2.x.exit, at0 + "/1");
  check("第 2 型的 actual 点名钥匙与两个角色", quorum(s2.x)[0].actual, "密钥 " + short(bldFp) + " 自报以 Verifier、Critic 的角色签了这条记录");
  const s3 = fix("quorum-producer-two-roles", [ver, mkSig(verFp, "dev-verifier", "Builder")]);
  check("第 1 型：同一把钥匙两角且它就是生产密钥 → M02 先命中，只发 E_SELF_ASSERTED（不双发）",
    sig(viewOf(s3.x)) + "/" + quorum(s3.x).length, "E_SELF_ASSERTED@/entries/0/producer_key_fingerprint/0");
  const s4 = fix("quorum-both", [ver, mkSig(bldFp, "dev-verifier", "Builder"), mkSig(bldFp, "dev-verifier", "Critic")]);
  check("两条同时命中只发一条诊断", quorum(s4.x).length + "/" + viewOf(s4.x).length, "1/1");
  check("两条依据都写进 actual", quorum(s4.x)[0].actual, "密钥 " + short(bldFp) + " 自报以 Builder、Critic 的角色签了这条记录；" + subject);
  const s5 = fix("quorum-clean-cosign", [ver, mkSig(bldFp, "dev-builder", "Builder")]);
  check("不误抓：Builder 是另一个主体的联名签名 → 视图层零诊断、退出码 0", sig(viewOf(s5.x)) + "/" + s5.x.exit, "/0");
  const s6 = fix("quorum-two-verifiers", [ver, mkSig(bldFp, "dev-second", "Verifier")]);
  check("不误抓：两个 Verifier、两把钥匙两个主体 → 视图层零诊断、退出码 0", sig(viewOf(s6.x)) + "/" + s6.x.exit, "/0");
  const s7 = fix("quorum-role-missing", [ver, { key_fingerprint: bldFp, signer_kind: "tool", signer_id: "dev-second" },
    { key_fingerprint: bldFp, signer_kind: "tool", signer_id: "dev-second", role: "Critic" }]);
  check("解析不出角色的签名不进集合：同键一条无角色、一条 Critic 不算两角", sig(viewOf(s7.x)) + "/" + s7.x.exit, "/0");
  const s8 = fix("quorum-duplicate-role", [ver, mkSig(verFp, "dev-verifier", "Verifier")]);
  check("同键同角色重复不算两角", sig(viewOf(s8.x)) + "/" + s8.x.exit, "/0");
  const s9 = fix("quorum-e0", [ver, mkSig(bldFp, "dev-verifier", "Builder")], 1);
  check("E0 行同样判，落点跟着行走", sig(viewOf(s9.x)), Q + "@/entries/1/signatures");
  // 生产 / export 模式（带注册表）：条件②的有效角色以注册表为准，自报只是投影；条件①照旧看自报（PM m-1cbdd549829c）。
  const exp = (tag, signatures) => repairCopy("export-valid", (v) => { v.entries[0].signatures = signatures; }, { reseal: true, tag });
  const e1 = exp("quorum-registry-role", [ver, mkSig(bldFp, "dev-verifier", "Critic")]);
  check("注册表优先：视图自报 Critic、注册表说这把钥匙是 Builder，同一 signer_id → 照判 E_QUORUM_INSUFFICIENT",
    sig(viewOf(e1.x)) + "/" + e1.x.exit + "/" + missing(e1.x), at0 + "/1/false");
  check("带注册表时 actual 写的是注册表的角色", quorum(e1.x)[0].actual, subject);
  const keysAs = (role, name) => {
    const k = JSON.parse(JSON.stringify(keysDoc)); if (role === undefined) delete k.keys[bldFp].role; else k.keys[bldFp].role = role;
    const p = path.join(tmpRoot, "keys-quorum-" + name + ".json").replace(/\\/g, "/");
    fs.writeFileSync(p, JSON.stringify(k, null, 2) + "\n", "utf8");
    return p;
  };
  const runExport = (r, keysPath) => {
    const args = ["check", "--doc", "ahuair", BASE_GRAPH, "--view", r.relView, "--ledger", path.join(V, "records"), "--keys", keysPath];
    for (const [f, d] of Object.entries(meta.blobs)) args.push("--blob", d.digest + "=" + path.join(V, d.file));
    return cli(args);
  };
  const e2 = exp("quorum-registry-overrides", [ver, mkSig(bldFp, "dev-verifier", "Builder")]);
  const x2 = runExport(e2, keysAs("Verifier", "verifier"));
  check("注册表说 Verifier 时自报的 Builder 不算：同一 signer_id 两个 Verifier → 零诊断、退出码 0（M02 的并集口径另见第 6c 节）",
    sig(viewOf(x2)) + "/" + x2.exit, "/0");
  // 条件①看自报（rawRole），不被注册表归一（PM m-1cbdd549829c 第 1 条）。
  const twoRoles = (tag) => exp(tag, [ver, mkSig(bldFp, "dev-second", "Verifier"), mkSig(bldFp, "dev-second", "Builder")]);
  const rawTwo = "密钥 " + short(bldFp) + " 自报以 Verifier、Builder 的角色签了这条记录";
  const e3 = twoRoles("quorum-registry-normalizes");
  const x3 = runExport(e3, keysAs("Critic", "critic"));
  check("条件①看自报：注册表把这把钥匙记成 Critic、同一把非生产钥匙自报 Verifier 与 Builder → 一钥两角照样判 E_QUORUM_INSUFFICIENT",
    sig(viewOf(x3)) + "/" + x3.exit, at0 + "/1");
  check("条件①的 actual 点名钥匙与自报的两个角色（注册表的角色不进来）", (quorum(x3)[0] || {}).actual, rawTwo);
  const x3b = runExport(twoRoles("quorum-registry-builder-raw"), path.join(V, "keys.json"));
  check("注册表把它记成 Builder 时同样由条件①抓到，条件②不另发（有效角色只有 Builder 一个）", sig(viewOf(x3b)) + "/" + x3b.exit + "/" + quorum(x3b).length, at0 + "/1/1");
  // effRole 的空值语义（第 2 条）：钥匙在注册表里，角色缺失 / null / 空串 / 不是字符串 → 解析不出，这条签名跳过，不回退自报。
  const e5 = exp("quorum-registry-unresolved", [ver, mkSig(bldFp, "dev-verifier", "Builder")]);
  for (const [tag, bad] of [["缺失", undefined], ["null", null], ["空串", ""], ["非字符串", 7]]) {
    const x = runExport(e5, keysAs(bad, "unresolved"));
    check("已登记钥匙的注册表角色" + tag + " → 解析不出、这条签名跳过（不回退自报）：同一 signer_id 只剩 Verifier，它只自报一个角色，条件①②都不成立，退出码 0",
      sig(viewOf(x)) + "/" + x.exit, "/0");
  }
  const x5b = runExport(twoRoles("quorum-registry-unresolved-raw"), keysAs(null, "unresolved"));
  check("解析不出只影响条件②：同一把钥匙自报两角仍由条件①抓到", sig(viewOf(x5b)) + "/" + x5b.exit + "/" + (quorum(x5b)[0] || {}).actual, at0 + "/1/" + rawTwo);
  // 钥匙未登记（或没给注册表）→ 有效角色回退自报。
  const fresh = "deadbeef" + "0".repeat(56);
  check("前提：用来当未登记钥匙的指纹不在注册表里", fresh in keysDoc.keys, false);
  const x6 = runExport(exp("quorum-unregistered", [ver, mkSig(fresh, "dev-second", "Verifier"), mkSig(fresh, "dev-second", "Critic")]), path.join(V, "keys.json"));
  check("钥匙未登记 → 回退自报：同一把钥匙自报 Verifier 与 Critic 由条件①抓到", sig(viewOf(x6)) + "/" + x6.exit + "/" + (quorum(x6)[0] || {}).actual,
    at0 + "/1/" + "密钥 " + short(fresh) + " 自报以 Verifier、Critic 的角色签了这条记录");
  const x6b = runExport(exp("quorum-unregistered-builder", [ver, mkSig(fresh, "dev-verifier", "Builder")]), path.join(V, "keys.json"));
  check("钥匙未登记 → 条件②也按自报判：同一 signer_id 多一条自报 Builder 的未登记签名 → E_QUORUM_INSUFFICIENT", sig(viewOf(x6b)) + "/" + x6b.exit, at0 + "/1");
  const noRoleFp = Object.keys(keysDoc.keys).find((fp) => !("role" in keysDoc.keys[fp]));
  check("前提：dev 注册表里有一把已登记但没有 role 字段的钥匙", typeof noRoleFp, "string");
  const x7 = runExport(exp("quorum-registry-no-role-field", [ver, mkSig(noRoleFp, "dev-verifier", "Builder")]), path.join(V, "keys.json"));
  check("已登记但没有 role 字段（" + (noRoleFp && keysDoc.keys[noRoleFp].signer_id) + "）＝解析不出：不回退自报，条件②不触发", sig(viewOf(x7)) + "/" + x7.exit, "/0");
  // 带注册表时两条件同时命中仍只发一条。
  const e8 = exp("quorum-registry-both", [ver, mkSig(bldFp, "dev-verifier", "Verifier"), mkSig(bldFp, "dev-verifier", "Builder")]);
  check("带注册表时两条件同时命中（同一把钥匙自报两角；注册表说它是 Builder，又与生产密钥同 signer_id）仍只发一条诊断",
    quorum(e8.x).length + "/" + viewOf(e8.x).length + "/" + e8.x.exit, "1/1/1");
  check("两条依据都写进 actual：条件①写自报角色，条件②写注册表的有效角色", (quorum(e8.x)[0] || {}).actual, rawTwo + "；" + subject);
  const e4 = exp("quorum-registry-clean", [ver, mkSig(bldFp, "dev-builder", "Builder")]);
  check("不误抓（带注册表）：Builder 是另一个主体 → 零诊断、退出码 0", sig(viewOf(e4.x)) + "/" + e4.x.exit, "/0");
  const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "view.mjs"), "utf8");
  const m02 = src.indexOf('mk("E_SELF_ASSERTED"'), m07 = src.indexOf('mk("E_QUORUM_INSUFFICIENT"'), guard = src.indexOf('if (!obl || obl.kind !== "Obligation")');
  check("落位：视图侧的 E_QUORUM_INSUFFICIENT 发码点在 M02 之后、!obl 守卫之前", m02 > 0 && m07 > m02 && guard > m07, true);
  check("view.mjs 的 VIEW_CODES 收了 E_QUORUM_INSUFFICIENT", /export const VIEW_CODES = \[[\s\S]{0,400}"E_QUORUM_INSUFFICIENT"\]/.test(src), true);
}
// —— 7. 自引用禁止：视图不带清单哈希，清单不覆盖执行记录 ——
{
  const bad = [];
  const bad2 = [];
  for (const c of meta.cases) {
    const dir = path.join(V, c.dir.replace(RECV + "/", ""));
    const text = fs.readFileSync(path.join(dir, "ledger-view.json"), "utf8");
    if (/manifest_sha256|execution_count|"MANIFEST/.test(text)) bad.push(c.name);
    const man = JSON.parse(fs.readFileSync(path.join(dir, "MANIFEST.json"), "utf8"));
    if (Object.keys(man.files).some((p) => /execution-log/.test(p))) bad2.push(c.name);
  }
  check("没有一份视图写着覆盖它自己的清单哈希或执行次数", bad.join(","), "");
  check("没有一份清单把执行记录列为覆盖对象", bad2.join(","), "");
  const line = JSON.parse(fs.readFileSync(path.join(V, "case-valid", "execution-log.jsonl"), "utf8"));
  const shape = ["execution_id", "mode", "view_path", "view_sha256", "manifest_path", "manifest_sha256", "invocation", "started_at", "exit_code", "result"];
  check("执行记录一行的字段合 docs/ledger-view-field-conventions.md §2", shape.every((f) => f in line), true);
  check("执行记录的 mode 是 fixture", line.mode, "fixture");
  check("执行记录里的视图哈希就是磁盘那份", line.view_sha256, meta.cases.find((c) => c.name === "valid").view_sha256);
}

// —— 8. 码表与归口：十二支视图码都登记（含 M02 的 E_SELF_ASSERTED、M07 的 E_QUORUM_INSUFFICIENT），ahuav 复用 ahuad 归口的两支走白名单 ——
{
  const x = cli(["codes"]);
  check("ahuav codes 门控退出码", x.exit, 0);
  check("codes 无缺口", /缺口 0 个/.test(x.stdout), true);
  check("codes 无归口不符", /归口不符 0 个/.test(x.stdout), true);
  // 41 → 52：C8 的文本层新增 11 支 E_TEXT_*（注册表 0.0.10-seed 已登记，归口 ahuac，走共用白名单）。
  // 52 → 63：v3 规则四组（PM m-364d278a2750）新增 7 支效果码 + E_QUANTUM_UNVERIFIED + E_CONTEXT_INCOMPLETE
  //          + 视图侧的 E_TEST_SUITE_HASH_MISMATCH + 图侧的 E_TEST_SUITE_WEAK。
  // 63 → 66（PM m-694ff292bb77 第 1 条、m-54ed3954cb04 第 1 条）：C5 的 E_SECRET_ARTIFACT_PATH、E_SECRET_EXCEPTION
  //          ＋ C01 的 E_CAPABILITY_NET_ALIAS。E_SELF_ASSERTED（M02）本就在 C4 一支里计过，不重复增长。
  // 66 → 68（PM m-a8745e26dc6b，设计表 v2.3-r1 §2 的 T02/T04）：视图侧的 E_TEST_SUITE_AUTHOR_MISMATCH 与 E_TEST_SUITE_SIGNATURE_INVALID。
  // 68 → 69（PM m-a8745e26dc6b，设计表 v2.3-r1 §3.1 归并表第 1 行）：补丁侧的 E_PATCH_NON_ATOMIC。
  // 69 → 72（PM m-a8745e26dc6b 第 2 项）：上下文切片的 E_CONTEXT_STALE、E_UNDECLARED_SYMBOL、E_EXTERNAL_UNTRUSTED
  //          （R08 复用已计过的 E_CONTEXT_INCOMPLETE）。这三支从 rules.mjs 的 checkContext 发，不进上面的视图层码表。
  check("ahuav 本层用码 72 个", /本层用码 72 个/.test(x.stdout), true);
  for (const code of VIEW_CODES) {
    check(code + " 已登记（注册表 " + registry.version + "）", regOwner.has(code), true);
    check(code + " 的归口是 " + (["ahuav"].includes(regOwner.get(code)) ? "ahuav" : "ahuad，走共用白名单"), regOwner.get(code) === "ahuav" || regOwner.get(code) === "ahuad", true);
  }
  check("E_EVIDENCE_REVOKED 的注册释义点名读取侧", /ahuav reports it at the gate/.test(regDesc.get("E_EVIDENCE_REVOKED")), true);
  check("E_LEDGER_VIEW_INVALID 的注册释义覆盖夹具模式外用", /fixture view is offered outside fixture mode/.test(regDesc.get("E_LEDGER_VIEW_INVALID")), true);
  check("E_LEDGER_WITNESS_INVALID 的注册释义是 fail-closed", /The gate fails closed on a checkpoint no valid witness covers/.test(regDesc.get("E_LEDGER_WITNESS_INVALID")), true);
}

// —— 9. 确定性：同输入两次运行逐字节相同；视图层不读时钟 ——
{
  for (const name of ["valid", "subject-mismatch", "export-valid"]) {
    const a = runs.get(name);
    const b = cli(argvOf(meta.cases.find((c) => c.name === name)));
    check(name + " 两次运行 stdout 逐字节相同", a.stdout === b.stdout, true);
  }
  const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "view.mjs"), "utf8");
  check("view.mjs 不用墙上时钟", /Date\.now\(|new Date\(/.test(src), false);
  check("view.mjs 不导入 ahuac 的任何代码", /ahuac/.test(src), false);
}

// —— 10. 入口隔离：--fixture-mode 与 --view 的组合约束 ——
{
  const noView = cli(["check", "--doc", "ahuair", BASE_GRAPH, "--fixture-mode"]);
  check("只给 --fixture-mode 不给 --view → exit 2", noView.exit, 2);
  check("stderr 说清夹具模式是视图输入的开关", /需要 --view/.test(noView.stderr), true);
  const c1View = cli(["c1", "--doc", "ledger-view", path.join(V, "case-valid", "ledger-view.json").replace(/\\/g, "/")]);
  check("c1 --doc ledger-view 仍能单独判形状", c1View.exit, 0);
  const badLedger = cli(["check", "--doc", "ahualedger", "--view", path.join(V, "case-valid", "ledger-view.json").replace(/\\/g, "/"), "--keys", path.join(V, "keys.json")]);
  check("--view 用在别的 --doc 上 → exit 2", badLedger.exit, 2);
  check("stderr 指明 --view 只配 check --doc ahuair", /只配 check --doc ahuair/.test(badLedger.stderr), true);
}

// —— 11. T01 行的抑制留痕（设计表 v2.3-r1 §3.1 归并表；PM m-7afdfed32d24、m-a8745e26dc6b） ——
{
  const sup = (x, code) => { const d = viewOf(x).find((y) => y.code === code); return d ? parseSuppress(d) : undefined; };
  const suiteOnly = runs.get("suite-stale");
  check("suite-stale（差异仅由 test_suite_hash 引起）：error 码只有 E_TEST_SUITE_HASH_MISMATCH", sig(viewOf(suiteOnly)), "E_TEST_SUITE_HASH_MISMATCH@/entries/0/test_suite_hash");
  check("suite-stale 不发 E_EVIDENCE_STALE（套件那一支由专用码单发）", viewOf(suiteOnly).some((d) => d.code === "E_EVIDENCE_STALE"), false);
  check("被顶掉的 E_EVIDENCE_STALE 按 T01 行写进 E_TEST_SUITE_HASH_MISMATCH 的 suppress", JSON.stringify(sup(suiteOnly, "E_TEST_SUITE_HASH_MISMATCH")),
    JSON.stringify([{ code: "E_EVIDENCE_STALE", field: "test_suite_hash", why: "套件那一支原先报 E_EVIDENCE_STALE，自 PM m-364d278a2750 第 3 条起由本码单发（同一字段绝不双发）" }]));
  const both = runs.get("suite-plus-contract-stale");
  check("套件与契约同时不符：两码各发各的（契约那一支的 stale 没有被压）", sig(viewOf(both)), "E_EVIDENCE_STALE@/entries/0/contract_hash,E_TEST_SUITE_HASH_MISMATCH@/entries/0/test_suite_hash");
  check("同时不符时 stale 那条不带 suppress（它是 error，不是被压的码）", sup(both, "E_EVIDENCE_STALE"), null);
  check("M05 行（contract-stale：只剩契约 / 环境 stale）：本层没有压下任何码", sup(runs.get("contract-stale"), "E_EVIDENCE_STALE"), null);
  check("contract-stale 不发 E_TEST_SUITE_HASH_MISMATCH", viewOf(runs.get("contract-stale")).some((d) => d.code === "E_TEST_SUITE_HASH_MISMATCH"), false);
  const carried = viewOf(suiteOnly).find((y) => y.code === "E_TEST_SUITE_HASH_MISMATCH");
  check("suppress 字段在 actual 末尾，message 同步带着", carried && carried.message.endsWith(carried.actual.slice(carried.actual.lastIndexOf("suppress="))), true);
  check("A1（b850f448…）：全部视图例的 suppress 里没有 E_EVIDENCE_MISSING（判据重定义，不是被抑制码）",
    [...runs.values()].filter((x) => x.env && x.env.diagnostics.some((d) => (parseSuppress(d) || []).some((s) => s.code === "E_EVIDENCE_MISSING"))).length, 0);
  check("写进 suppress 的码都没有同时作为同一落点的 error 再发一遍（只发主码）",
    [...runs.values()].filter((x) => x.env && x.env.diagnostics.some((d) => (parseSuppress(d) || []).some((s) => errs(x).some((e) => e.code === s.code && e.path === d.path)))).length, 0);
}

fs.rmSync(tmpRoot, { recursive: true, force: true });

const bad = results.filter((r) => !r.ok);
for (const r of bad) console.log("不一致 ✗ " + r.name + "\n  实际: " + r.got + "\n  期望: " + r.want);
console.log(`\n断言 ${results.length} 条，不一致 ${bad.length} 条`);
process.exit(bad.length ? 1 : 0);
