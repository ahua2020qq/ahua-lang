// AHUA ahuav：C5（secret<T> 污点流未脱敏跨界）三向自证
// 判据来源（一手）：docs/decision-plan-v0.2.md:138-141（污点格 public<internal<confidential<secret、
// 容器/元组/uncertain 含 secret 即提升、唯一出口 declassify(value, policy_id)、禁止跨界清单）、
// spec/0.1-core.md:73（secret<T> 是内置类型构造子）、schema/ahuair.schema.json 的 $defs.effect（io/net/db/fs_write…）
// 与 $defs.policy.declassify_grants（逐字 "effective only with a Warden signature in the ledger"）、
// schema/ahualedger.schema.json 的 $defs.transition_payload.cites、schema/diagnostics.json 的 7 个 E_SECRET_*。
// 本层按 sink 级代理判据把注册表的 7 类全部落码（PM m-694ff292bb77 第 1 条 / m-bb7ebc500f35 第 2 条）；
// 仍不可判的两件事一律 stderr 声明 NOT_MEASURED、不算通过：① E_SECRET_ARTIFACT_PATH / E_SECRET_EXCEPTION
// 在实现体里的「字面量形态」锚在 impl.blob 内（IR 只有内容引用，代理判据覆盖不到）；
// ② 错误通道包装名落在封闭白名单 {result 第二参, error, Error, exception, Exception} 之外（Either/Outcome/自定义）。
// 夹具由 conformance/dev/ahuav/tools/gen-secret.mjs 生成（dev 密钥，种子固定）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { SECRET_CODES, SECRET_IMPL_BODY_UNJUDGED, EXCEPTION_WRAPPERS, RESULT_WRAPPERS } from "../secret.mjs";
import { parseSuppress } from "../rules.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const S = path.join(ROOT, "conformance", "dev", "ahuav", "secret");
const L = path.join(ROOT, "conformance", "dev", "ahuav", "ledger");
const KEYS = path.join(L, "keys.json");

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const jcs = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(jcs).join(",") + "]"
  : "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
const recordDigest = (r) => sha(Buffer.from(jcs({
  ahua_ledger: r.ahua_ledger, seq: r.seq, prev_hash: r.prev_hash, id: r.id, kind: r.kind, payload_digest: r.payload_digest,
}), "utf8"));
const pubOf = (b64) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(b64, "base64")]), format: "der", type: "spki" });

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 170), want: String(want).slice(0, 170) });
function cli(args, cwd = ROOT) {
  const r = spawnSync(process.execPath, [cwd ? CLI : CLI, ...args], { cwd: cwd || ROOT, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");
const diags = (x) => (x.env ? x.env.diagnostics.filter((d) => d.severity === "error") : []);
const secretOf = (x) => diags(x).filter((d) => d.code.startsWith("E_SECRET_"));
const otherOf = (x) => diags(x).filter((d) => !d.code.startsWith("E_SECRET_"));
const sig = (x) => [...new Set(secretOf(x).map((d) => d.code + "@" + d.path))].sort().join(",");

const meta = JSON.parse(fs.readFileSync(path.join(S, "CASES.json"), "utf8"));
const blobArgs = [];
for (const [digest, file] of Object.entries(meta.blobs)) blobArgs.push("--blob", `${digest}=${rel(path.join(L, file))}`);
const sreg = new Registry();
for (const n of ["ahuadiag", "ahuair", "ahuapatch"]) sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));

function runGraph(graphFile, ledgerDir) {
  const args = ["check", "--doc", "ahuair", rel(path.join(S, graphFile))];
  if (ledgerDir) args.push("--ledger", rel(path.join(S, ledgerDir)), "--keys", rel(KEYS), ...blobArgs);
  return cli(args);
}

// —— 0. 夹具台账：CASES.json 与盘上一致；四个具名 blob 按两种口径独立重算 ——
const onDisk = fs.readdirSync(S).filter((f) => f.startsWith("graph.secret.")).sort();
check("C5 场景数 = 图文件数", Object.keys(meta.cases).length, onDisk.length);
check("C5 场景数（28 例 = 原 16 例 + S03/S04 新增 6 例 + Result 大写 1 例 + 六名大小写敏感与成功通道 5 例）", Object.keys(meta.cases).length, 28);
check("图文件全部在台账里", onDisk.filter((f) => !Object.values(meta.cases).some((c) => c.graph === f)).length, 0);
const ledDirs = fs.readdirSync(path.join(S, "ledger")).sort();
check("台账里的账本目录与盘上一致", ledDirs.join(","), Object.values(meta.cases).filter((c) => c.ledger).map((c) => path.basename(c.ledger)).sort().join(","));
const blobByDigest = Object.fromEntries(Object.entries(meta.blobs).map(([d, f]) => [f, d]));
check("清单 blob 按 JCS 口径重算 = 记录点名的摘要",
  sha(Buffer.from(jcs(JSON.parse(fs.readFileSync(path.join(L, "blob.environment.json"), "utf8"))), "utf8")), blobByDigest["blob.environment.json"]);
check("制品 blob 按原始字节口径重算 = 记录点名的摘要",
  sha(fs.readFileSync(path.join(L, "blob.artifact.bin"))), blobByDigest["blob.artifact.bin"]);
// 注册表口径：7 类全部按 sink 级代理判据落码（PM m-694ff292bb77 第 1 条），一支都不许悄悄丢
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8"));
const regSecret = reg.codes.filter((c) => c.code.startsWith("E_SECRET_")).map((c) => c.code).sort();
check("注册表里的 E_SECRET_* 共 7 码且归口 ahuav",
  reg.codes.filter((c) => c.code.startsWith("E_SECRET_")).every((c) => c.owner === "ahuav") && regSecret.length, 7);
check("本层落码的 E_SECRET_* 集合 = 注册表 7 类（不丢不造）", [...SECRET_CODES].sort().join(","), regSecret.join(","));
check("实现体字面量形态仍不可判的两支（stderr 声明用）", SECRET_IMPL_BODY_UNJUDGED.sort().join(","),
  "E_SECRET_ARTIFACT_PATH,E_SECRET_EXCEPTION");
// S04 的封闭白名单共六个名、大小写精确（PM m-bb7ebc500f35 定稿四个包装名 + PM m-91595039bf91 第 1 条补 result/Result
// + PM m-37963f9c9f90 第 2 条删小写比对）。这里独立写死，防实现自行扩集或改成不区分大小写。
check("结果通道集合＝{result, Result}（走第二参专用支）", [...RESULT_WRAPPERS].sort().join(","), "Result,result");
check("异常通道集合＝{error, Error, exception, Exception}", [...EXCEPTION_WRAPPERS].sort().join(","), "Error,Exception,error,exception");
check("判定层不做大小写折叠（secret.mjs 里没有 toLowerCase）", /toLowerCase/.test(fs.readFileSync(path.join(ROOT, "tools", "ahuav", "secret.mjs"), "utf8")), false);

// —— 1. 逐例：夹具本身合 schema（只犯 C5 的错），码集/落点/节点/message 必含片段按台账对账 ——
const emitted = new Set();
for (const [dir, spec] of Object.entries(meta.cases)) {
  const shape = cli(["c1", "--doc", "ahuair", rel(path.join(S, spec.graph))]);
  check(`${dir}：夹具本身合 schema（不靠形状错触发）`, shape.exit, 0);
  const x = runGraph(spec.graph, spec.ledger);
  for (const d of secretOf(x)) emitted.add(d.code);
  const want = spec.expect.map((e) => e.code + "@" + e.path).sort().join(",");
  check(`${dir}：secret 码 + 落点`, sig(x), want);
  check(`${dir}：退出码`, x.exit, spec.expect_exit);
  check(`${dir}：不夹带 C5 之外的规则层码`, otherOf(x).map((d) => d.code).join(","), "");
  check(`${dir}：诊断落点节点 id`, secretOf(x).map((d) => d.node).sort().join(","), spec.expect.map((e) => e.node).sort().join(","));
  check(`${dir}：出件合 ahuadiag`, x.env ? validate(sreg, "urn:ahua:schema:ahuadiag:v0", x.env).valid : "无 stdout 件", true);
  for (const e of spec.expect) {
    const hit = secretOf(x).find((d) => d.code === e.code && d.path === e.path);
    if (e.must_contain) check(`${dir}：${e.code} message 含「${e.must_contain}」`, hit && String(hit.message).includes(e.must_contain), true);
    check(`${dir}：${e.code} 带 hint`, hit && typeof hit.hint === "string" && hit.hint.length > 0, true);
    check(`${dir}：${e.code} 的 expected 非空`, hit && String(hit.expected).length > 10, true);
  }
}
check("注册表的 7 类在 28 例里都被实际抓到过（不是只挂在清单上）", [...emitted].sort().join(","), [...SECRET_CODES].sort().join(","));

// —— 2. 独立复核：正例靠得住（签名/摘要自己算一遍），伪造例真被改坏 ——
function readAuth(dir) {
  const f = path.join(S, "ledger", dir, "auth1.ahualedger.json");
  return JSON.parse(fs.readFileSync(f, "utf8"));
}
{
  const keys = JSON.parse(fs.readFileSync(KEYS, "utf8")).keys;
  const ok = readAuth("case-reveal-authorized");
  const wardenFp = Object.keys(keys).find((fp) => keys[fp].role === "Warden" && keys[fp].signer_id === "dev-warden");
  check("授权记录 cites = 策略里的 grant id",
    ok.payload.cites, JSON.parse(fs.readFileSync(path.join(S, meta.cases["case-reveal-authorized"].graph), "utf8"))
      .nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T201").declassify_grants[0].id);
  check("授权记录 payload_digest 独立重算一致", ok.payload_digest, sha(Buffer.from(jcs(ok.payload), "utf8")));
  check("授权记录 record_digest 独立重算一致（规则 13 六字段）", ok.record_digest, recordDigest(ok));
  check("授权记录由 Warden 那把密钥签过（对 record_digest 原文验签）",
    crypto.verify(null, Buffer.from(ok.record_digest, "hex"), pubOf(keys[wardenFp].public_key), Buffer.from(ok.signatures[0].value, "base64")), true);
  check("授权记录行为人指纹 = 签名密钥指纹", ok.payload.actor_key_fingerprint, ok.signatures[0].key_fingerprint);
  const forged = readAuth("case-reveal-forged-auth");
  check("伪造例的 record_digest 确实与六字段摘要不符（夹具真被改坏）", forged.record_digest === recordDigest(forged), false);
  check("伪造例的签名对不上被改后的 record_digest",
    crypto.verify(null, Buffer.from(forged.record_digest, "hex"), pubOf(keys[wardenFp].public_key), Buffer.from(forged.signatures[0].value, "base64")), false);
  const noWarden = readAuth("case-reveal-no-warden");
  const builderFp = Object.keys(keys).find((fp) => keys[fp].signer_id === "dev-builder");
  check("无 Warden 例的签名者是 Builder（注册表里 role≠Warden）", keys[noWarden.signatures[0].key_fingerprint].role, "Builder");
  check("无 Warden 例的签名本身成立（授权不成立只因角色不对）",
    crypto.verify(null, Buffer.from(noWarden.record_digest, "hex"), pubOf(keys[builderFp].public_key), Buffer.from(noWarden.signatures[0].value, "base64")), true);
}

// —— 3. S03/S04 的分工与不可判声明：专用码优先、互不顶掉、白名单外只声明不出码 ——
{
  const run = (dir) => runGraph(meta.cases[dir].graph, meta.cases[dir].ledger);
  const fsOnly = run("case-fs-write-sink");
  check("S03：fs_write 出口只发专用码", [...new Set(secretOf(fsOnly).map((d) => d.code))].join(","), "E_SECRET_ARTIFACT_PATH");
  check("S03 优先级：fs_write 不叠发格式串码", secretOf(fsOnly).some((d) => d.code === "E_SECRET_FORMAT_STRING"), false);
  const both = run("case-artifact-plus-format");
  check("两条码互不顶掉（io→格式串、fs_write→制品）",
    [...new Set(secretOf(both).map((d) => d.code))].sort().join(","), "E_SECRET_ARTIFACT_PATH,E_SECRET_FORMAT_STRING");
  const fmt = secretOf(both).find((d) => d.code === "E_SECRET_FORMAT_STRING");
  check("格式串那支的 message 只列 io 出口，不含 fs_write", /io/.test(fmt.message) && !/fs_write/.test(fmt.message), true);
  const art = secretOf(both).find((d) => d.code === "E_SECRET_ARTIFACT_PATH");
  check("制品码写明是 sink 级代理判据（PM m-bb7ebc500f35 第 2 条）", /sink 级代理判据/.test(art.message + art.hint), true);
  check("不误抓：fs_write 出口但没有 secret 进通道 → 零码", run("case-artifact-clean").exit, 0);
  const chan = run("case-exception-channel");
  check("S04 第一形态：result 第二类型参数（错误通道）含 secret",
    secretOf(chan).map((d) => d.code + "@" + d.path).join(","), "E_SECRET_EXCEPTION@/nodes/22/interface/result/args/1");
  const wrap = run("case-exception-wrapper");
  check("S04 第二形态：白名单内包装名按实参逐处出码", secretOf(wrap).length, 2);
  check("不误抓：secret 在 result 成功通道 → 零码", run("case-exception-ok").exit, 0);
  const unk = run("case-exception-unknown");
  check("白名单外（Either）不出码（不误造码）", secretOf(unk).length, 0);
  check("白名单外必须在 stderr 声明未判，不算通过",
    /封闭白名单[\s\S]*NOT_MEASURED，不算通过/.test(unk.stderr) && /图上有 (\d+) 处含 secret 的包装类型/.exec(unk.stderr)[1], "1");
  check("白名单外的例仍要合 schema（未判的是判定，不是形状）", cli(["c1", "--doc", "ahuair", rel(path.join(S, meta.cases["case-exception-unknown"].graph))]).exit, 0);
  // PM m-91595039bf91 第 1 条把大写 Result 也接进白名单（六个名、大小写自洽）：这一例钉写法不影响判定。
  const capCase = run("case-exception-result-cap");
  const capWant = meta.cases["case-exception-result-cap"].expect[0];
  check("S04 对大写 Result 的第二类型参数照样落码",
    secretOf(capCase).map((d) => d.code + "@" + d.path).join(","), capWant.code + "@" + capWant.path);
  check("Result 例的节点＝夹具声明的那个 Transform", secretOf(capCase)[0].node, capWant.node);
  check("Result 例的 message 写明是错误通道", new RegExp(capWant.must_contain).test(secretOf(capCase)[0].message), true);
  check("Result 在名单内，不触发白名单未判声明", /封闭白名单/.test(capCase.stderr), false);
  // PM m-37963f9c9f90 第 1 条：expected 按 s.code 分三支，E_SECRET_EXCEPTION 不再落到键位那句话上。
  const exp = (x, code) => { const d = secretOf(x).find((y) => y.code === code); return d && d.expected; };
  check("E_SECRET_EXCEPTION 的 expected 是错误通道那一支（与注册表释义同向）", /异常只带安全错误码/.test(exp(chan, "E_SECRET_EXCEPTION")), true);
  check("E_SECRET_EXCEPTION 的 expected 不再是键位那句", /键位/.test(exp(chan, "E_SECRET_EXCEPTION")), false);
  check("E_SECRET_EXCEPTION 的 expected 点出六个名与「第二类型参数」", /result\/Result 的第二类型参数/.test(exp(chan, "E_SECRET_EXCEPTION")) && /error\/Error\/exception\/Exception/.test(exp(chan, "E_SECRET_EXCEPTION")), true);
  check("E_SECRET_DISTRIBUTION 的 expected 保留原句", exp(run("case-distribution"), "E_SECRET_DISTRIBUTION"),
    "uncertain<…> 的类型参数不含 secret（要公布区间就把 secret 先按策略 declassify）");
  check("E_SECRET_CONTAINER_KEY 的 expected 保留原句", exp(run("case-container-key"), "E_SECRET_CONTAINER_KEY"),
    "容器/缓存/标签的键位不放 secret（键可被枚举、聚合、进指标）");
  // PM m-37963f9c9f90 第 2 条：六个名各立一例；大小写变体不进名单，只记 NOT_MEASURED。
  const rest = run("case-exception-wrapper-rest");
  check("Error 与 exception 两个名同样按错误通道落码（两条）", secretOf(rest).map((d) => d.code).join(","), "E_SECRET_EXCEPTION,E_SECRET_EXCEPTION");
  const SIX = ["case-exception-channel", "case-exception-result-cap", "case-exception-wrapper", "case-exception-wrapper-rest"];
  check("六个名都立了正例，且各例只出 E_SECRET_EXCEPTION", SIX.every((dir) => { const y = run(dir); return secretOf(y).length > 0 && secretOf(y).every((z) => z.code === "E_SECRET_EXCEPTION"); }), true);
  check("六个名的例都不触发白名单未判声明", SIX.every((dir) => !/封闭白名单/.test(run(dir).stderr)), true);
  const variant = run("case-exception-case-variant");
  check("大小写变体（eRRoR / RESULT / resulT）不出码（不猜码）", secretOf(variant).length, 0);
  check("大小写变体计入未判声明：3 处", /图上有 (\d+) 处含 secret 的包装类型/.exec(variant.stderr)[1], "3");
  check("大小写变体的声明收尾是不算通过", /封闭白名单[\s\S]*NOT_MEASURED，不算通过/.test(variant.stderr), true);
  check("大小写变体的声明写明六个名大小写精确", /六个名大小写精确/.test(variant.stderr), true);
  check("大小写变体的例仍合 schema（未判的是判定，不是形状）", cli(["c1", "--doc", "ahuair", rel(path.join(S, meta.cases["case-exception-case-variant"].graph))]).exit, 0);
  const oneArg = run("case-exception-result-one-arg");
  check("result 只有一个类型参数：不出码，记 1 处未判", secretOf(oneArg).length + "/" + /图上有 (\d+) 处含 secret 的包装类型/.exec(oneArg.stderr)[1], "0/1");
  // PM m-37963f9c9f90 第 3 条：result<secret<T>, E> 的成功通道不是异常泄漏，但 secret 没离开污点格——不被静默放过。
  const okRun = run("case-exception-ok");
  check("成功通道 result<secret<string>, string>：零诊断、退出 0、不记未判", okRun.exit + "/" + secretOf(okRun).length + "/" + /封闭白名单/.test(okRun.stderr), "0/0/false");
  const sink = run("case-exception-success-sink");
  check("成功通道的 secret 带出口效果时照样按出口规则判（E_SECRET_FORMAT_STRING）", secretOf(sink).map((d) => d.code).join(","), "E_SECRET_FORMAT_STRING");
  check("成功通道不发 E_SECRET_EXCEPTION", secretOf(sink).some((d) => d.code === "E_SECRET_EXCEPTION"), false);
  check("成功通道的 secret 例不记白名单未判", /封闭白名单/.test(sink.stderr), false);
  const reveal = run("case-exception-success-reveal");
  check("成功通道的 secret 要变成非 secret 仍须 declassify 授权（E_SECRET_REVEAL_UNSIGNED）", secretOf(reveal).map((d) => d.code).join(","), "E_SECRET_REVEAL_UNSIGNED");
  const x = run("case-format-string");
  check("图上带 secret 类型时 stderr 声明实现体未判", /NOT_MEASURED，不算通过/.test(x.stderr), true);
  check("声明点名实现体锚定的两支", SECRET_IMPL_BODY_UNJUDGED.every((c) => x.stderr.includes(c)), true);
  check("NOT_MEASURED 说明锚在实现体", /impl\.blob|实现体/.test(x.stderr), true);
  // 设计表 v2.3-r1 §3.1 归并表 S03 行与 §4「fs_write 专用码优先于 FORMAT_STRING」：被顶掉的那个码照表写进 suppress。
  const supOf = (run0, code) => { const d = secretOf(run0).find((y) => y.code === code); return d ? parseSuppress(d) : undefined; };
  check("S03 行：被 fs_write 专用码顶掉的 E_SECRET_FORMAT_STRING 写进 E_SECRET_ARTIFACT_PATH 的 suppress", JSON.stringify(supOf(fsOnly, "E_SECRET_ARTIFACT_PATH")),
    JSON.stringify([{ code: "E_SECRET_FORMAT_STRING", field: "fs_write", why: "fs_write 出口由专用码优先，不再走格式串那一支（io/log/net/db 出口的格式串码不受影响）" }]));
  check("io+fs_write 同开：io 那条格式串仍是 error，制品码上的 suppress 只管 fs_write 那一支",
    secretOf(both).some((d) => d.code === "E_SECRET_FORMAT_STRING") && supOf(both, "E_SECRET_ARTIFACT_PATH").length === 1, true);
  check("格式串码自己不带 suppress", supOf(both, "E_SECRET_FORMAT_STRING"), null);
  check("没有制品码的例不带 suppress", supOf(run("case-artifact-clean"), "E_SECRET_ARTIFACT_PATH"), undefined);
  const plain = runGraph("graph.secret.reveal-no-grant.ahuair.json", null);
  check("声明里的节点计数与图上带 secret 的接口数一致", /图上有 (\d+) 个节点/.exec(plain.stderr)[1], "1");
  const clean = cli(["check", "--doc", "ahuair", rel(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json"))]);
  // 基图自带一个 CandidateSet，stderr 里会有 C7 的未判声明；本条只钉 C5 那一支不越界误报。
  check("不含 secret 类型的图不报 C5 的 NOT_MEASURED（不误报边界）", /类型带 secret/.test(clean.stderr), false);
  check("不含 secret 类型的图不报白名单未判（不误报边界）", /封闭白名单/.test(clean.stderr), false);
  check("不含 secret 类型的图 C5 零诊断", clean.exit, 0);
}

// —— 4. 确定性：同一例两次跑逐字节相同；时间基准取自账本而非墙钟 ——
{
  const a = runGraph(meta.cases["case-reveal-authorized"].graph, meta.cases["case-reveal-authorized"].ledger);
  const b = runGraph(meta.cases["case-reveal-authorized"].graph, meta.cases["case-reveal-authorized"].ledger);
  check("正例两次跑 stdout 逐字节相同", a.stdout === b.stdout, true);
  const e1 = runGraph(meta.cases["case-reveal-expired"].graph, meta.cases["case-reveal-expired"].ledger);
  const e2 = runGraph(meta.cases["case-reveal-expired"].graph, meta.cases["case-reveal-expired"].ledger);
  check("过期例两次跑结论相同（不因跨过某天而翻号）", sig(e1) + "/" + e1.exit, sig(e2) + "/" + e2.exit);
  const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "secret.mjs"), "utf8");
  check("判定层不用墙钟（无 Date.now / new Date）", /Date\.now\(|new Date\(/.test(src), false);
  check("时间基准取账本记录时间戳", /payload\.timestamp/.test(src), true);
}

// —— 5. 变异自证：在正例上逐项破坏输入，码必须随之出现（证明判的是这些事实，不是常量）——
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-c5-"));
  const base = JSON.parse(fs.readFileSync(path.join(S, meta.cases["case-reveal-authorized"].graph), "utf8"));
  const authCase = meta.cases["case-reveal-authorized"];
  const mutate = (name, fn) => {
    const g = structuredClone(base);
    fn(g);
    const f = path.join(tmp, name + ".ahuair.json");
    fs.writeFileSync(f, JSON.stringify(g, null, 2) + "\n");
    return cli(["check", "--doc", "ahuair", rel(f), "--ledger", rel(path.join(S, authCase.ledger)), "--keys", rel(KEYS), ...blobArgs]);
  };
  check("正例本底零诊断", runGraph(authCase.graph, authCase.ledger).exit, 0);
  const noGrant = mutate("no-grant", (g) => { delete g.nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T201").declassify_grants; });
  check("删掉授权 → 出码", noGrant.exit + "/" + secretOf(noGrant).map((d) => d.code).join(","), "1/E_SECRET_REVEAL_UNSIGNED");
  const expired = mutate("expired-grant", (g) => { g.nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T201").declassify_grants[0].valid_until = "2020-01-01"; });
  check("授权改成已过期 → 出码且说明过期", expired.exit + "/" + /已过期/.test(secretOf(expired)[0].message), "1/true");
  const badSink = mutate("wrong-sink", (g) => { g.nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T201").declassify_grants[0].sink = "db"; });
  check("授权 sink 换成对不上的 → 出码", badSink.exit + "/" + secretOf(badSink).map((d) => d.code).join(","), "1/E_SECRET_REVEAL_UNSIGNED");
  // 把结果类型改回 secret：不再是降级（reveal），码应消失
  const keepSecret = mutate("still-secret", (g) => {
    g.nodes.find((n) => n.interface && n.interface.params && n.interface.params.some((p) => p.type.name === "secret")).interface.result = { ty: "ref", name: "secret", args: [{ ty: "ref", name: "string" }] };
  });
  check("结果仍是 secret（没降级）→ 不出 reveal 码", secretOf(keepSecret).map((d) => d.code).join(",") || "零", "零");
  // 账本侧的破坏：签名抹掉 / cites 指空，授权都不成立
  const ldir = path.join(tmp, "ledger-nosig");
  fs.mkdirSync(ldir, { recursive: true });
  const rec = readAuth("case-reveal-authorized");
  fs.writeFileSync(path.join(ldir, "ev_indep.ahualedger.json"), fs.readFileSync(path.join(L, "ev_indep.ahualedger.json")));
  fs.writeFileSync(path.join(ldir, "refuted.ahualedger.json"), fs.readFileSync(path.join(L, "refuted.ahualedger.json")));
  fs.writeFileSync(path.join(ldir, "auth1.ahualedger.json"), JSON.stringify({
    ...rec, signatures: rec.signatures.map((s) => ({ ...s, value: Buffer.alloc(64).toString("base64") })),
  }, null, 2) + "\n");
  const nosig = cli(["check", "--doc", "ahuair", rel(path.join(S, authCase.graph)), "--ledger", rel(ldir), "--keys", rel(KEYS), ...blobArgs]);
  check("授权记录的签名换成对不上的字节 → 出码", nosig.exit + "/" + /没有 Warden 签名且绑定成立/.test(secretOf(nosig).map((d) => d.message).join("|")), "1/true");
  const ldir2 = path.join(tmp, "ledger-badcite");
  fs.mkdirSync(ldir2, { recursive: true });
  for (const f of ["ev_indep", "refuted"]) fs.copyFileSync(path.join(L, f + ".ahualedger.json"), path.join(ldir2, f + ".ahualedger.json"));
  fs.writeFileSync(path.join(ldir2, "auth1.ahualedger.json"), JSON.stringify({ ...rec, payload: { ...rec.payload, cites: "01KGRANT" + "0".repeat(18) } }, null, 2) + "\n");
  const badcite = cli(["check", "--doc", "ahuair", rel(path.join(S, authCase.graph)), "--ledger", rel(ldir2), "--keys", rel(KEYS), ...blobArgs]);
  check("授权记录 cites 指向别的 id → 出码", badcite.exit, 1);
  check("cites 改坏后仍只出 reveal 一类码", [...new Set(secretOf(badcite).map((d) => d.code))].join(","), "E_SECRET_REVEAL_UNSIGNED");
  fs.rmSync(tmp, { recursive: true, force: true });
}

// —— 6. 环境口径：缺输入、坏输入一律 fail-closed，不静默当成通过 ——
{
  const spec = meta.cases["case-reveal-authorized"];
  const noKeys = cli(["check", "--doc", "ahuair", rel(path.join(S, spec.graph)), "--ledger", rel(path.join(S, spec.ledger))]);
  check("给了 --ledger 没给 --keys → exit 2", noKeys.exit, 2);
  check("exit 2 的 stderr 说清缺什么", /还要 --keys .*C5/.test(noKeys.stderr), true);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-c5-env-"));
  const emptyKeys = path.join(tmp, "keys.json");
  fs.writeFileSync(emptyKeys, JSON.stringify({ license: "Apache-2.0", algorithm: "ed25519", keys: {} }, null, 2) + "\n");
  const unknownKey = cli(["check", "--doc", "ahuair", rel(path.join(S, spec.graph)), "--ledger", rel(path.join(S, spec.ledger)), "--keys", rel(emptyKeys), ...blobArgs]);
  check("注册表里没有这把公钥时按授权不成立处理（不因未知密钥放行）", unknownKey.exit, 1);
  check("未知密钥时出的仍是 reveal 码", [...new Set(secretOf(unknownKey).map((d) => d.code))].join(","), "E_SECRET_REVEAL_UNSIGNED");
  // 形状不过 → 规则层不跑（不在坏图上推授权结论）
  const bad = JSON.parse(fs.readFileSync(path.join(S, spec.graph), "utf8"));
  bad.nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T201").declassify_grants[0].scope = [];
  const badFile = path.join(tmp, "empty-scope.ahuair.json");
  fs.writeFileSync(badFile, JSON.stringify(bad, null, 2) + "\n");
  const c1 = cli(["c1", "--doc", "ahuair", rel(badFile)]);
  check("scope 为空由 schema 层先抓（C1）", diags(c1).some((d) => d.code === "E_SCHEMA_MALFORMED"), true);
  const chk = cli(["check", "--doc", "ahuair", rel(badFile), "--ledger", rel(path.join(S, spec.ledger)), "--keys", rel(KEYS), ...blobArgs]);
  check("形状不过时 check 报 exit 1（坏图不算通过）", chk.exit, 1);
  check("形状不过时不发 C5 的码（不在坏图上推授权结论）", secretOf(chk).length, 0);
  check("形状不过时只出形状层的码", [...new Set(diags(chk).map((d) => d.code))].sort().join(","), "E_SCHEMA_MALFORMED,E_UNKNOWN_FIELD");
  const badUntil = JSON.parse(fs.readFileSync(path.join(S, spec.graph), "utf8"));
  badUntil.nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T201").declassify_grants[0].valid_until = "2077-1-1";
  fs.writeFileSync(path.join(tmp, "bad-date.ahuair.json"), JSON.stringify(badUntil, null, 2) + "\n");
  check("valid_until 非法日期同样由 C1 拦下", diags(cli(["c1", "--doc", "ahuair", rel(path.join(tmp, "bad-date.ahuair.json"))])).some((d) => d.code === "E_SCHEMA_MALFORMED"), true);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// —— 7. 分层：C1 单跑不发 secret 码；不给账本时 C4 的码也不发（未判 ≠ 出码）——
{
  const spec = meta.cases["case-reveal-no-grant"];
  const only = cli(["c1", "--doc", "ahuair", rel(path.join(S, spec.graph))]);
  check("c1 不发规则层的 secret 码", secretOf(only).length, 0);
  const noLedger = runGraph(spec.graph, null);
  check("不给 --ledger 时不发 C4 的码（未判交给 stderr 声明）", otherOf(noLedger).length, 0);
  check("不给 --ledger 时仍照判 IR 层的 secret 码", noLedger.exit, 1);
}

const bad = results.filter((x) => !x.ok);
for (const x of bad) console.log(`不一致 ${x.name}: got=${x.got} want=${x.want}`);
console.log(`C5 断言 ${results.length} 条，不一致 ${bad.length} 条`);
process.exit(bad.length ? 1 : 0);
