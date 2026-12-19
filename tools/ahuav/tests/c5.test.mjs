// AHUA ahuav：C5（secret<T> 污点流未脱敏跨界）三向自证
// 判据来源（一手）：docs/decision-plan-v0.2.md:138-141（污点格 public<internal<confidential<secret、
// 容器/元组/uncertain 含 secret 即提升、唯一出口 declassify(value, policy_id)、禁止跨界清单）、
// spec/0.1-core.md:73（secret<T> 是内置类型构造子）、schema/ahuair.schema.json 的 $defs.effect（io/net/db/fs_write…）
// 与 $defs.policy.declassify_grants（逐字 "effective only with a Warden signature in the ledger"）、
// schema/ahualedger.schema.json 的 $defs.transition_payload.cites、schema/diagnostics.json 的 7 个 E_SECRET_*。
// 本层只判 IR 上看得见的 5 类；另 2 类（artifact 路径 / 异常消息带密钥）锚在宿主实现体源码里 → 记 NOT_MEASURED，
// 不出码也不算通过（见第 3 节）。夹具由 conformance/dev/ahuav/tools/gen-secret.mjs 生成（dev 密钥，种子固定）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { SECRET_CODES, SECRET_NOT_MEASURED } from "../secret.mjs";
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
check("C5 场景数（本席设计的 16 例）", Object.keys(meta.cases).length, 16);
check("图文件全部在台账里", onDisk.filter((f) => !Object.values(meta.cases).some((c) => c.graph === f)).length, 0);
const ledDirs = fs.readdirSync(path.join(S, "ledger")).sort();
check("台账里的账本目录与盘上一致", ledDirs.join(","), Object.values(meta.cases).filter((c) => c.ledger).map((c) => path.basename(c.ledger)).sort().join(","));
const blobByDigest = Object.fromEntries(Object.entries(meta.blobs).map(([d, f]) => [f, d]));
check("清单 blob 按 JCS 口径重算 = 记录点名的摘要",
  sha(Buffer.from(jcs(JSON.parse(fs.readFileSync(path.join(L, "blob.environment.json"), "utf8"))), "utf8")), blobByDigest["blob.environment.json"]);
check("制品 blob 按原始字节口径重算 = 记录点名的摘要",
  sha(fs.readFileSync(path.join(L, "blob.artifact.bin"))), blobByDigest["blob.artifact.bin"]);
// 注册表口径：7 类里本层判 5 类、声明 2 类未判，二者并集必须正好等于注册表的 E_SECRET_*（不许悄悄丢一类）
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8"));
const regSecret = reg.codes.filter((c) => c.code.startsWith("E_SECRET_")).map((c) => c.code).sort();
check("注册表里的 E_SECRET_* 共 7 码且归口 ahuav",
  reg.codes.filter((c) => c.code.startsWith("E_SECRET_")).every((c) => c.owner === "ahuav") && regSecret.length, 7);
check("可判 5 类 ∪ 未判 2 类 = 注册表 7 类",
  [...SECRET_CODES, ...SECRET_NOT_MEASURED].sort().join(","), regSecret.join(","));
check("未判清单非空（不假装全判）", SECRET_NOT_MEASURED.length, 2);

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
check("声明可判的 5 类在 16 例里都被实际抓到过（不是只挂在清单上）", [...emitted].sort().join(","), [...SECRET_CODES].sort().join(","));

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

// —— 3. NOT_MEASURED 的两类：一次都不出码，且必须在 stderr 如实声明 ——
for (const [dir, spec] of Object.entries(meta.cases)) {
  const x = runGraph(spec.graph, spec.ledger);
  for (const c of SECRET_NOT_MEASURED) check(`${dir}：未判码 ${c} 不出现`, secretOf(x).some((d) => d.code === c), false);
}
{
  const x = runGraph(meta.cases["case-format-string"].graph, null);
  check("图上带 secret 类型时 stderr 声明 NOT_MEASURED", /NOT_MEASURED，不算通过/.test(x.stderr), true);
  check("NOT_MEASURED 点名两类未判 sink", SECRET_NOT_MEASURED.every((c) => x.stderr.includes(c)), true);
  check("NOT_MEASURED 说明锚在实现体", /impl\.blob|实现体/.test(x.stderr), true);
  const plain = runGraph("graph.secret.reveal-no-grant.ahuair.json", null);
  check("声明里的节点计数与图上带 secret 的接口数一致", /图上有 (\d+) 个节点/.exec(plain.stderr)[1], "1");
  const clean = cli(["check", "--doc", "ahuair", rel(path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json"))]);
  // 基图自带一个 CandidateSet，stderr 里会有 C7 的未判声明；本条只钉 C5 那一支不越界误报。
  check("不含 secret 类型的图不报 C5 的 NOT_MEASURED（不误报边界）", /类型带 secret/.test(clean.stderr), false);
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
