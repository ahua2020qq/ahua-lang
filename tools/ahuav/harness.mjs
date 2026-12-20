#!/usr/bin/env node
// AHUA ahuav 通用受控 harness（PM m-05382678162d 第 6b 条）
// 只做一件事：把调用方点名的输入喂给 `tools/ahuav/ahuav.mjs`，逐步收诊断码集与退出码，
// 与调用方给的 expected 对账，出一份 JSON 报告。
// 本件不内置任何用例路径——所有路径来自命令行；尤其：**不内置也不推导 conformance 下任何冻结夹具的位置**，
// R1 的受控运行由 PM/guardian 在自己的调用参数里给路径（schema/README.md 规则 10、docs/heldout-freeze.md:43）。
// 夹具模式的执行记录由本件按 urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record 追加本轮结果（append-only，不覆盖）；
// 能通过 ahuav 的绑定靠的是调用方（冻结夹具时）已写在记录里的那一行，本件不自造那一行。
// 退出码：0 = 写了 expected 的步骤全对（没写 expected 的步骤只登记，verdict 记 "registered"，不算通过）；1 = 有不符；2 = 环境/用法错误。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const AHUAV = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const RECORD_FIELDS = ["execution_id", "mode", "view_path", "view_sha256", "manifest_path", "manifest_sha256", "invocation", "started_at", "exit_code", "result"];

const USAGE = `用法：node tools/ahuav/harness.mjs --case <标签或目录> [输入...] [选项]
输入（全部由调用方给，本件不猜路径）：
  --case <名称>          这轮叫什么，只进报告
  --graph <文件>         IR 图（ahuair），给了就跑 check --doc ahuair
  --patch <文件>         补丁（ahuapatch），须与 --graph 同给
  --context <文件>       补丁所依据的上下文切片（ahuacontext），随 --patch 那一步判 R08–R11；须与 --patch 同给
  --ledger <文件或目录>  账本输入（配 --keys 才判 C4）
  --keys <文件>          密钥注册表
  --text <文件>          0.1 文本，给了就跑 text roundtrip
  --binding <文件>       text 的名字绑定表
  --view <文件>          LedgerView，随 --graph 那次检查一起判
  --blob <摘要>=<文件>   具名 blob 映射（可重复）
夹具模式三件（给了 --fixture-mode 就三样齐，缺一样本件直接 exit 2）：
  --fixture-mode
  --fixture-manifest <文件>
  --fixture-manifest-sha256 <hex64>
  --fixture-run-record <文件>   执行记录（JSONL）：本件读它（里面得有冻结时那一条绑定行），跑完再按 \$defs/fixture_run_record 追加本轮结果一行，不覆盖
对账与出件：
  --expect <文件>        {"graph":{codes:[..],exit:n},"patch":{..},"text":{..}}；没写的步骤只登记不判定
  --out <文件>           报告另存一份（stdout 始终也印同样的 JSON）
  --quiet                stdout 只印一行摘要
  --allow-registry-gap   透传给 ahuav（开发用）
报告 JSON 里另有 not_measured 数组：本轮 ahuav stderr 的未判声明逐条进表（step/origin/text），外加两支层边界
固定声明（S03/S04 的宿主实现体字面量形态、S04 白名单外命名）。数组非空＝这轮没判完，不算通过；
带 --context 的那一轮，切片 repo_hash 的未判声明由 CLI stderr 原文进表（挂在 patch 步）；
给了 --patch 而没给 --context 时，R08–R11 整段没判、CLI 的 stderr 不出声明，本件在 patch 步挂一条固定声明（步级字段 not_measured_fixed）；
ahuadiag 诊断件本身不带这个字段（PM m-91595039bf91 第 2 条：不改 schema，未判在报告层可见）。`;

const argv = process.argv.slice(2);
const o = { case: "case", inputs: [], blobs: [], fixture: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const take = () => { if (i + 1 >= argv.length) die(`${a} 缺参数值`); return argv[++i]; };
  if (a === "--help") { console.log(USAGE); process.exit(0); }
  else if (a === "--case") o.case = take();
  else if (a === "--graph") o.graph = take();
  else if (a === "--patch") o.patch = take();
  else if (a === "--context") o.context = take();
  else if (a === "--ledger") o.ledger = take();
  else if (a === "--keys") o.keys = take();
  else if (a === "--text") o.text = take();
  else if (a === "--binding") o.binding = take();
  else if (a === "--view") o.view = take();
  else if (a === "--blob") o.blobs.push(take());
  else if (a === "--fixture-mode") o.fixture = true;
  else if (a === "--fixture-manifest") o.fixtureManifest = take();
  else if (a === "--fixture-manifest-sha256") o.fixtureManifestSha = take();
  else if (a === "--fixture-run-record") o.fixtureRunRecord = take();
  else if (a === "--expect") o.expect = take();
  else if (a === "--out") o.out = take();
  else if (a === "--quiet") o.quiet = true;
  else if (a === "--allow-registry-gap") o.allowGap = true;
  else die(`未知参数 ${a}（--help 看用法）`);
}
function die(msg) { console.error("harness: " + msg); process.exit(2); }
const abs = (p) => (p && !path.isAbsolute(p) ? path.join(ROOT, p) : p);

if (!o.graph && !o.text) die("至少要给 --graph 或 --text 之一，否则无事可做");
if (o.patch && !o.graph) die("--patch 必须与 --graph 同给（补丁要对基图判）");
if (o.context && !o.patch) die("--context 必须与 --patch 同给（切片是补丁所依据的上下文，单独给它无事可做）");
if (o.fixture) {
  for (const [k, v] of [["--fixture-manifest", o.fixtureManifest], ["--fixture-manifest-sha256", o.fixtureManifestSha], ["--fixture-run-record", o.fixtureRunRecord]]) {
    if (!v) die(`给了 --fixture-mode 就必须给 ${k}（缺一样就成了口头声明受控，docs/ledger-view-spec.md:9）`);
  }
  if (!/^[0-9a-f]{64}$/.test(o.fixtureManifestSha)) die("--fixture-manifest-sha256 不是 64 位小写十六进制");
  if (!o.view) die("--fixture-mode 只对 --view 那次检查有意义");
}

const sha256 = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
for (const [label, p] of [["graph", o.graph], ["patch", o.patch], ["context", o.context], ["text", o.text], ["view", o.view], ["keys", o.keys],
  ["binding", o.binding], ["expect", o.expect], ["fixture-manifest", o.fixtureManifest], ["fixture-run-record", o.fixtureRunRecord], ["ledger", o.ledger]]) {
  if (p && !fs.existsSync(abs(p))) die(`${label} 指向的文件不存在：${p}`);
}

let expected = null;
if (o.expect) {
  try { expected = JSON.parse(fs.readFileSync(abs(o.expect), "utf8")); } catch (e) { die(`expected 不是合法 JSON：${e.message}`); }
  for (const k of Object.keys(expected)) {
    if (!["graph", "patch", "text"].includes(k)) die(`expected 里只能有 graph/patch/text，收到 ${k}`);
    const v = expected[k];
    if (!Array.isArray(v.codes) || v.codes.some((c) => typeof c !== "string")) die(`expected.${k}.codes 必须是字符串数组`);
  }
}

// —— 夹具模式的执行记录：记录是「这一轮跑完的结果」，所以顺序是 校验参数 → 调 ahuav → 追加一行（append-only）——
// 本次调用要能被 ahuav 判过，靠的是调用方（PM/guardian 冻结夹具时）已经放在记录文件里的那一行；
// 本件不自造那一行——自造就成了「实现方自己签发受控声明」，正是 docs/ledger-view-spec.md:9 禁的口头声明。
if (o.fixture) {
  const manifestSha = sha256(abs(o.fixtureManifest));
  if (manifestSha !== o.fixtureManifestSha) {
    die(`清单实算 sha256 ${manifestSha} 与参数 ${o.fixtureManifestSha} 不符——参数与实盘不一致就不该继续判`);
  }
}

function runAhuav(args) {
  const r = spawnSync(process.execPath, [AHUAV, ...args], { cwd: ROOT, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { argv: ["node", "tools/ahuav/ahuav.mjs", ...args], exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
const codesOf = (x) => (x.env ? x.env.diagnostics.filter((d) => d.severity === "error").map((d) => d.code).sort() : []);
const dedup = (c) => [...new Set(c)];

// PM m-91595039bf91 第 2 条：不改 ahuadiag schema，未判的东西在报告这一层可见。
// 捕获口径＝ahuav 的 fail-closed 写法：每条未判声明都是 stderr 上以「不算通过」或「NOT_MEASURED」收尾/带出的独立一行，
// 非声明行（如 registry_owner_union 的归口提示）不进数组。
const isNotMeasured = (line) => /NOT_MEASURED|不算通过/.test(line);
const captureNotMeasured = (stderr) => (stderr || "").split("\n")
  .map((l) => l.trim()).filter((l) => l !== "" && isNotMeasured(l))
  .map((l) => l.replace(/^ahuav:\s*/, ""));
// 固定条目：本轮即便 CLI 没打出那两行（图上没有 secret、或没走 C5），层的边界也必须在报告里常驻声明。
// probe 命中 CLI 已声明的同一支就不再重复挂一条，避免一个边界在数组里出现两次。
// F-5（PM m-b5edab9b6695 第 2 条）：--context 是显式开关。给了 --patch 而没给 --context 时 R08–R11 整段没判，CLI 的 stderr 不出任何声明——
// 报告层补一条固定声明，免得一次忘了带 --context 的受控运行在报告里看起来干干净净。给了 --context 就不挂（CLI 自己的 repo_hash 声明顶上）。
const CONTEXT_NOT_MEASURED = "未给 --context：R08–R11 上下文切片未判（外部符号声明/信任未判）：NOT_MEASURED，不算通过";
const FIXED_NOT_MEASURED = [
  { probe: /E_SECRET_ARTIFACT_PATH/, text: "S03 E_SECRET_ARTIFACT_PATH：路径串里嵌密钥的实现体字面量形态锚在 impl.blob（IR 只有内容引用），sink 级代理判据覆盖不到：NOT_MEASURED，不算通过" },
  { probe: /E_SECRET_EXCEPTION/, text: "S04 E_SECRET_EXCEPTION：异常消息带密钥的实现体字面量形态同上；白名单（result/Result 第二参 + error/Error/exception/Exception，六个名大小写精确）外的包装名（含大小写变体）是不是错误通道 IR 读不出来，一律未判：NOT_MEASURED，不算通过" },
];

// 路径一律原样透传（ahuav 与本件同以仓库根为 cwd）：**不把相对路径转成绝对路径**——
// 夹具清单是按调用方给的那条路径字符串登记视图的（MANIFEST.files 的键），改了写法就等于换了绑定目标。
const steps = [];
const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
if (o.graph) {
  const a = ["check", "--doc", "ahuair"];
  if (o.ledger) a.push("--ledger", o.ledger);
  if (o.keys) a.push("--keys", o.keys);
  for (const b of o.blobs) a.push("--blob", b);
  if (o.view) a.push("--view", o.view);
  if (o.fixture) a.push("--fixture-mode", "--fixture-manifest", o.fixtureManifest, "--fixture-manifest-sha256", o.fixtureManifestSha, "--fixture-run-record", o.fixtureRunRecord);
  if (o.allowGap) a.push("--allow-registry-gap");
  a.push(o.graph);
  steps.push({ name: "graph", ...runAhuav(a) });
  if (o.patch) {
    const b = ["check", "--doc", "ahuapatch", "--graph", o.graph];
    if (o.keys) b.push("--keys", o.keys);
    if (o.allowGap) b.push("--allow-registry-gap");
    // R08–R11（PM m-d0858ea17065 第 1 条）：切片只配 ahuapatch 那一步，路径同样原样透传。
    if (o.context) b.push("--context", o.context);
    b.push(o.patch);
    steps.push({ name: "patch", ...runAhuav(b) });
  }
}
if (o.text) {
  const a = ["text", "roundtrip", o.text];
  if (o.binding) a.push("--binding", o.binding);
  if (o.allowGap) a.push("--allow-registry-gap");
  steps.push({ name: "text", ...runAhuav(a) });
}

const mismatches = [];
const unasserted = [];
for (const s of steps) {
  s.error_codes = dedup(codesOf(s));
  s.diagnostic_count = s.env ? s.env.diagnostics.length : null;
  s.base = s.env && s.env.base != null ? s.env.base : null;
  s.not_measured = captureNotMeasured(s.stderr);
  s.not_measured_fixed = []; // 本步挂的固定声明（不是 CLI 原文），顶层 not_measured 里以 origin=fixed 同步
  if (!s.env) mismatches.push(`${s.name}：ahuav 的 stdout 不是 JSON 诊断件（退出码 ${s.exit}）`);
  if (s.exit === 2) mismatches.push(`${s.name}：ahuav 报环境错（退出码 2），这轮不是证据`);
  const e = expected && expected[s.name];
  if (!e) { unasserted.push(s.name); continue; }
  if (s.error_codes.join(",") !== dedup(e.codes).join(",")) {
    mismatches.push(`${s.name}：码集期望 ${dedup(e.codes).join(",") || "（空）"}，实测 ${s.error_codes.join(",") || "（空）"}`);
  }
  if (e.exit !== undefined && s.exit !== e.exit) mismatches.push(`${s.name}：退出码期望 ${e.exit}，实测 ${s.exit}`);
}

// F-5：只认 patch 步——没有 --patch 就没有 R08–R11 可言；给了 --context 就交给 CLI 自己的声明。
const patchNoContext = steps.find((s) => s.name === "patch");
if (patchNoContext && !o.context) patchNoContext.not_measured_fixed.push(CONTEXT_NOT_MEASURED);

// 逐例可见：每条都带它出自哪个步骤（origin=cli_stderr 是本轮 CLI 真说的，fixed 是层边界常驻声明）。
const notMeasured = [];
for (const s of steps) for (const t of s.not_measured) notMeasured.push({ step: s.name, origin: "cli_stderr", text: t });
for (const s of steps) for (const t of s.not_measured_fixed) notMeasured.push({ step: s.name, origin: "fixed", text: t });
const fixedStep = steps.some((s) => s.name === "graph") ? "graph" : "layer";
for (const f of FIXED_NOT_MEASURED) {
  if (notMeasured.some((x) => f.probe.test(x.text))) continue;
  notMeasured.push({ step: fixedStep, origin: "fixed", text: f.text });
}

// 跑完才登记这一行：exit_code 与 result 是这一轮的真实结果（$defs/fixture_run_record 的语义），
// 追加不覆盖；记录文件本身不被任何 MANIFEST 覆盖（docs/ledger-view-field-conventions.md §2）。
let recordLine = null;
if (o.fixture) {
  const gs = steps.find((s) => s.name === "graph");
  recordLine = {
    execution_id: "harness-" + crypto.createHash("sha256").update([abs(o.view), sha256(abs(o.fixtureManifest)), startedAt, process.pid].join("|")).digest("hex").slice(0, 24),
    mode: "fixture",
    view_path: o.view, view_sha256: sha256(abs(o.view)),
    manifest_path: o.fixtureManifest, manifest_sha256: sha256(abs(o.fixtureManifest)),
    invocation: { argv: gs ? gs.argv : ["node", "tools/ahuav/ahuav.mjs"] },
    started_at: startedAt,
    exit_code: gs ? gs.exit : 2,
    result: gs ? (gs.error_codes.length ? "rejected: " + gs.error_codes.join(",") : "accepted: 视图层无 error 诊断") : "harness 未跑到图检查",
  };
  if (Object.keys(recordLine).join(",") !== RECORD_FIELDS.join(",")) die("内部错误：执行记录字段与 $defs/fixture_run_record 不符");
  fs.appendFileSync(abs(o.fixtureRunRecord), JSON.stringify(recordLine) + "\n", "utf8");
}

const report = {
  harness: "ahuav-harness/v1",
  case: o.case,
  caliber: "判等＝逐步 sorted-dedup 的 error 码集合 + 退出码；expected 没写的步骤只登记（verdict=registered，不等于通过）；ahuav 退出码 2 一律算本轮不成立；not_measured＝本轮 stderr 的未判声明＋层边界固定声明（逐条标 step/origin），有它就不算整轮判完",
  ahuav_codes: (() => { const c = runAhuav(["codes"]); return (c.stdout || c.stderr).split("\n")[0] || null; })(),
  inputs: { graph: o.graph || null, patch: o.patch || null, context: o.context || null, text: o.text || null, view: o.view || null, ledger: o.ledger || null, keys: o.keys || null, fixture_mode: o.fixture, expected: o.expect || null },
  fixture_record_line: recordLine,
  not_measured: notMeasured,
  steps: steps.map((s) => ({ name: s.name, argv: s.argv, exit: s.exit, error_codes: s.error_codes, diagnostic_count: s.diagnostic_count, base: s.base, not_measured: s.not_measured, not_measured_fixed: s.not_measured_fixed, stderr: s.stderr })),
  mismatches,
  unasserted_steps: unasserted,
  verdict: mismatches.length ? "fail" : (unasserted.length ? "registered" : "pass"),
};
const text = JSON.stringify(report, null, 2) + "\n";
if (o.out) fs.writeFileSync(abs(o.out), text, "utf8");
process.stdout.write(o.quiet
  ? `${report.verdict} ${o.case} 步骤 ${steps.length} 个（未判定 ${unasserted.length} 个），不一致 ${mismatches.length} 条，not_measured ${notMeasured.length} 条\n`
  : text);
process.exit(mismatches.length ? 1 : 0);
