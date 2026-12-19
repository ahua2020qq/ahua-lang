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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const V = path.join(ROOT, "conformance", "dev", "ahuav", "view");
const RECV = "conformance/dev/ahuav/view";
const BASE_GRAPH = "conformance/dev/ahuav/graph/graph.base.ahuair.json";

// 视图层的码（与 view.mjs 的 VIEW_CODES 同集合；这里独立写死，防止实现与测试同源）
const VIEW_CODES = ["E_LEDGER_VIEW_INVALID", "E_LEDGER_CHECKPOINT_INVALID", "E_EVIDENCE_REVOKED",
  "E_SUBJECT_HASH_MISMATCH", "E_EVIDENCE_STALE", "E_EVIDENCE_MISSING", "E_LEDGER_WITNESS_INVALID"];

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

// —— 8. 码表与归口：七个视图码都登记，ahuav 复用 ahuad 归口的两支走白名单 ——
{
  const x = cli(["codes"]);
  check("ahuav codes 门控退出码", x.exit, 0);
  check("codes 无缺口", /缺口 0 个/.test(x.stdout), true);
  check("codes 无归口不符", /归口不符 0 个/.test(x.stdout), true);
  // 41 → 52：C8 的文本层新增 11 支 E_TEXT_*（注册表 0.0.10-seed 已登记，归口 ahuac，走共用白名单）
  check("ahuav 本层用码 52 个", /本层用码 52 个/.test(x.stdout), true);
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

fs.rmSync(tmpRoot, { recursive: true, force: true });

const bad = results.filter((r) => !r.ok);
for (const r of bad) console.log("不一致 ✗ " + r.name + "\n  实际: " + r.got + "\n  期望: " + r.want);
console.log(`\n断言 ${results.length} 条，不一致 ${bad.length} 条`);
process.exit(bad.length ? 1 : 0);
