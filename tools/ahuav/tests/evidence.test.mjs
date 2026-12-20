// AHUA ahuav：C3 账本记录绑定层三向自证
// 判据来源（一手）：schema/README.md 规则 13/14/15（三个摘要的覆盖范围、签名绑定、blob 可取回）、
// docs/ledger-view-spec.md:43（清单 = JCS 摘要）、spec/canonicalization.md:143（blob_hash = 制品原始字节）、
// examples/ledger-v0/MANIFEST.json 的 expect（schema 侧）与 binding（绑定侧）。
// 三向：能抓错（7 个 forged-* 逐个钉住码与路径）、不误抓（binding=sound 除取不回的 blob 外零诊断）、
//       现件干净（出件合 ahuadiag，三个摘要与验签用独立实现再算一遍）。
// 夹具矛盾照实钉住不放宽：MANIFEST 的三条 sound 证据样本按规则 15 全部 unresolved（见文末扫描断言）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { jcs } from "../jcs.mjs";
import { payloadDigest, recordDigest, entryHash, fingerprintOf, verifyEd25519, loadKeys } from "../evidence.mjs";

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join("tools", "ahuav", "ahuav.mjs");
const DIR = "examples/ledger-v0";
const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 150), want: String(want).slice(0, 150) });

function cli(args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, CLI), ...args], { cwd: ROOT, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim() };
}
const codes = (e, pre) => (e ? [...new Set(e.diagnostics.filter((d) => d.severity === "error" && (!pre || d.code.startsWith(pre))).map((d) => d.code))].sort() : []);
// 清单 blob 一律给出映射：一手口径 docs/ledger-view-spec.md:43 + canonicalization.md:143 规定
// environment_components / tool_versions 记的是「清单的 JCS 摘要」，仓库里就是这两个样本文件。
// 不给映射会让记录直接 fail-closed 成 E_LEDGER_BLOB_UNRESOLVED，把伪造码淹在噪音里。
const MANIFEST_BLOBS = { environment_components: "manifest.environment.sample.json", tool_versions: "manifest.tools.sample.json" };
function blobArgs(rec, extra = {}) {
  const args = [];
  const map = new Map();
  for (const [field, file] of Object.entries(MANIFEST_BLOBS)) {
    const d = rec.payload && rec.payload[field];
    if (typeof d === "string") map.set(d, path.join(DIR, extra[field] || file));
  }
  for (const [field, file] of Object.entries(extra)) {
    const d = rec.payload && rec.payload[field];
    if (typeof d === "string" && !map.has(d)) map.set(d, path.join(DIR, file));
  }
  for (const [d, f] of map) args.push("--blob", `${d}=${f}`);
  return args;
}

const sreg = new Registry();
for (const n of ["ahuair", "ahuapatch", "ahuadiag", "ahualedger", "ledger-view", "ahuacontext"]) {
  sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));
}
const man = JSON.parse(fs.readFileSync(path.join(ROOT, DIR, "MANIFEST.json"), "utf8"));
const samples = man.samples.filter((s) => /\.ahualedger\.json$/.test(s.file));
const onDisk = fs.readdirSync(path.join(ROOT, DIR)).filter((f) => /\.ahualedger\.json$/.test(f)).sort();
check("MANIFEST 登记的账本样本 = 目录里的 ahualedger 文件", samples.map((s) => s.file).sort().join(","), onDisk.join(","));
check("账本样本非空", samples.length > 0, true);

const BLOB = "E_LEDGER_BLOB_UNRESOLVED";
for (const s of samples) {
  const recPath = path.join(ROOT, DIR, s.file);
  const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
  const args = ["check", "--doc", "ahualedger", "--keys", path.join(DIR, "keys.json"), ...blobArgs(rec, s.blobs || {})];
  args.push(path.join(DIR, s.file));
  const r = cli(args);
  const led = codes(r.env, "E_LEDGER_");
  const shape = codes(r.env, "E_SCHEMA_").concat(codes(r.env, "E_UNKNOWN_"));
  check(`${s.file} 诊断件合 ahuadiag`, r.env ? validate(sreg, "urn:ahua:schema:ahuadiag:v0", r.env).valid : "无 stdout 件", true);
  if (s.expect === "invalid") {
    check(`${s.file} 形状不过 → exit 1`, r.exit, 1);
    check(`${s.file} 形状不过时不跑绑定层`, led.join(","), "");
    check(`${s.file} 出了 schema 码`, shape.length > 0, true);
    continue;
  }
  const forged = led.filter((c) => c !== BLOB).join(",");
  if (rec.kind === "evidence") {
    // 规则 15（schema/README.md:108）：记录点名的环境清单、工具清单、原始日志、制品四个 blob 都要按摘要取回并重算。
    // 清单两个有样本文件（本测试给了映射）；raw_log 与 artifact 在整个仓库里没有一件文件算得出那两个摘要
    //（扫 407 个文件，raw 与 JCS 两种口径都不符）→ 一律 unresolved，不许当作通过。
    // 摘要本身就不自洽的两条例外：绑定层在规则 13 处就停了，不再往下判 blob。
    const selfConsistent = payloadDigest(rec.payload) === rec.payload_digest && recordDigest(rec) === rec.record_digest;
    if (selfConsistent) {
      check(`${s.file} 取不回的两个 blob 记 unresolved`,
        r.env.diagnostics.filter((d) => d.code === BLOB).map((d) => d.path).sort().join(","),
        "/payload/artifact_blob_hash,/payload/raw_log_blob_hash");
    } else {
      check(`${s.file} 摘要先坏，绑定层在规则 13 处即停`, led.join(","), "E_LEDGER_CHAIN_BROKEN");
    }
  } else {
    check(`${s.file} 非证据记录不涉 blob 重哈希`, led.includes(BLOB), false);
  }
  if (s.binding === "broken") {
    check(`${s.file} 伪造必被抓（exit 1）`, r.exit, 1);
    check(`${s.file} 除 blob 取不回外还有绑定诊断`, forged.length > 0, true);
  } else {
    check(`${s.file} sound 侧除 blob 取不回外零诊断（不误抓）`, forged, "");
  }
}

// —— 逐个 forged 样本钉住具体码，防止"抓是抓了但抓错原因" ——
const one = (file, blobs = {}) => {
  const rec = JSON.parse(fs.readFileSync(path.join(ROOT, DIR, file), "utf8"));
  const args = ["check", "--doc", "ahualedger", "--keys", path.join(DIR, "keys.json"), ...blobArgs(rec, blobs), path.join(DIR, file)];
  return { rec, r: cli(args) };
};
// README 规则 14 原文：「签名盖住了行号、前驱、记录 id、种类与负载摘要，所以把一条合法记录挪到别的行、
// 别的前驱或别的 id 上，或者把它的签名挪到别的负载上，签名必然失效」。
// 所以这三类挪动在单条记录视角下抓出来的就是验签失败；链连续性（prev_hash 对不上、seq 跳号）要整条链才判，
// 属步骤 3，本层不该在这里发 E_LEDGER_CHAIN_BROKEN。
const pinned = (file, code, at) => {
  const ds = one(file).r.env.diagnostics.filter((d) => d.code !== BLOB);
  check(`${file} 抓的是 ${code}`, [...new Set(ds.map((d) => d.code))].sort().join(","), code);
  check(`${file} 首条诊断定位 ${at}`, ds[0] && ds[0].path, at);
  return ds;
};
for (const f of ["moved-seq", "moved-prev-hash", "moved-id", "swapped-payload", "tampered-signature"]) {
  pinned(`ledger.forged-${f}.ahualedger.json`, "E_LEDGER_SIGNATURE_INVALID", "/signatures/0/value");
}
// 改了字段却没重算摘要的，走规则 13：先坏先报，一条告就够，不叠第二面
for (const [f, at] of [["stale-record-digest", "/record_digest"], ["stale-payload-digest", "/payload_digest"]]) {
  const ds = pinned(`ledger.forged-${f}.ahualedger.json`, "E_LEDGER_CHAIN_BROKEN", at);
  check(`ledger.forged-${f} 只报最先坏的那一条`, ds.length, 1);
}

// —— 独立复核：绑定层的三个摘要公式与验签自己再算一遍（防 hash 层被改坏后自我印证） ——
const keys = loadKeys(path.join(ROOT, DIR, "keys.json"));
const e1 = JSON.parse(fs.readFileSync(path.join(ROOT, DIR, "ledger.valid-e1.ahualedger.json"), "utf8"));
check("payload_digest = SHA-256(JCS(payload))", payloadDigest(e1.payload), e1.payload_digest);
check("record_digest 只盖六字段", recordDigest(e1), e1.record_digest);
check("entry_hash = SHA-256(JCS(去掉 entry_hash 的整条))", entryHash(e1), e1.entry_hash);
check("对 record_digest 的 32 原始字节验签", verifyEd25519(keys.byId.get(e1.signatures[0].key_fingerprint).public_key, Buffer.from(e1.record_digest, "hex"), e1.signatures[0].value), true);
check("指纹 = 公钥 32 原始字节的 SHA-256（D3 身份口径）",
  fingerprintOf(keys.byId.get(e1.signatures[0].key_fingerprint).public_key), e1.signatures[0].key_fingerprint);
check("spec:0.2-draft.md:77 的口径：签名对象是 record_digest 而非 payload_digest",
  e1.signatures[0] && verifyEd25519(keys.byId.get(e1.signatures[0].key_fingerprint).public_key, Buffer.from(e1.payload_digest, "hex"), e1.signatures[0].value), false);

// —— 已知上游缺陷（照实钉住，不改例子迁就实现）——
// 规则 14（schema/README.md:107）：签名自报的 signer_kind/signer_id/role「以注册表为准」，但没给自报矛盾规定
// error 码（E_LEDGER_KEY_UNREGISTERED 说的是密钥未登记）。所以本层按注册表口径处理 + stderr 如实声明，不 FAIL。
const attr = one("ledger.valid-e1.ahualedger.json");
check("valid-e1 的自报身份与注册表不符写进 stderr（上游样本缺陷，不当作通过也不误判为伪造）",
  /signatures\/0\/signer_id: 自报 independent-runner \/ 注册表 zcode-next-coding-coder/.test(attr.r.stderr), true);
check("自报身份不符不发 E_LEDGER_KEY_UNREGISTERED（该码说的是密钥未登记）",
  attr.r.env.diagnostics.some((d) => d.code === "E_LEDGER_KEY_UNREGISTERED"), false);
check("同一把指纹在 keys.json 里登记为 Builder 席位", keys.byId.get(e1.signatures[0].key_fingerprint).role, "Builder");
check("keys.json 里 zcode 席位有两把密钥（D3 每席一钥待裁决）",
  Object.values(keys.keys).filter((k) => k.signer_id === "zcode-next-coding-coder").length, 2);
// 规则 15 与夹具的硬矛盾（一手核验）：证据记录点名的 raw_log_blob_hash / artifact_blob_hash，
// 全仓库（held-out 不在读取面，已排除）没有一件文件按原始字节或 JCS 口径算得出这两个摘要，
// 而 MANIFEST 把这三条记为 binding=sound。夹具不成立，不迁就夹具放宽本层。
const blobDigests = new Set([e1.payload.raw_log_blob_hash, e1.payload.artifact_blob_hash]);
let scanned = 0, blobHits = [];
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    if (f.isDirectory()) { if (!["node_modules", ".git", "held-out"].includes(f.name)) walk(path.join(d, f.name)); continue; }
    const p = path.join(d, f.name);
    let b; try { b = fs.readFileSync(p); } catch { continue; }
    scanned++;
    const raw = sha256(b);
    if (blobDigests.has(raw)) { blobHits.push(p + "#raw"); continue; }
    try { const j = sha256(Buffer.from(jcs(JSON.parse(b.toString("utf8"))), "utf8")); if (blobDigests.has(j)) blobHits.push(p + "#jcs"); } catch { /* 非 JSON 只比 raw */ }
  }
})(ROOT);
check(`扫过 ${scanned} 个文件，证据记录点名的两个 blob 摘要在仓库里取不回`, blobHits.length, 0);
check("三条 sound 证据样本按规则 15 全部 unresolved（夹具矛盾）",
  ["valid-e0", "valid-e1", "valid-e2"].map((n) => {
    const x = one(`ledger.${n}.ahualedger.json`);
    return n + "=" + x.r.exit + "/" + codes(x.r.env, "E_LEDGER_").join("+");
  }).join(","),
  "valid-e0=1/E_LEDGER_BLOB_UNRESOLVED,valid-e1=1/E_LEDGER_BLOB_UNRESOLVED,valid-e2=1/E_LEDGER_BLOB_UNRESOLVED");
// 仓库补丁例子的 base 是 ledger 里复用的 filler 摘要，不是任何图的根哈希
check("examples 的 patch.base 与 ledger 的 filler artifact_blob_hash 同值（向量弱点）",
  JSON.parse(fs.readFileSync(path.join(ROOT, "examples", "schema-v0", "patch.valid-set-impl.ahuapatch.json"), "utf8")).base,
  e1.payload.artifact_blob_hash);
// blob 映射给错文件时必须报重哈希不符，而不是沉默
const wrongBlob = one("ledger.valid-e1.ahualedger.json", { environment_components: "manifest.tools.sample.json" });
check("blob 重哈希不符被抓", codes(wrongBlob.r.env, "E_LEDGER_").includes("E_LEDGER_BLOB_UNRESOLVED"), true);

// —— --blobs <目录>（PM m-b1f2ac895820 的 blob 点名裁决：具名 blob 库按 <hash> 文件名解析，与 --blob 并存时逐条优先）——
{
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-blobs-"));
  const jcsBytes = (rel) => Buffer.from(jcs(JSON.parse(fs.readFileSync(path.join(ROOT, DIR, rel), "utf8"))), "utf8");
  const envDigest = e1.payload.environment_components, toolDigest = e1.payload.tool_versions;
  fs.writeFileSync(path.join(store, envDigest), jcsBytes(MANIFEST_BLOBS.environment_components));
  fs.writeFileSync(path.join(store, toolDigest), jcsBytes(MANIFEST_BLOBS.tool_versions));
  const recFile = path.join(DIR, "ledger.valid-e1.ahualedger.json");
  const led = ["check", "--doc", "ahualedger", "--keys", path.join(DIR, "keys.json")];
  const withDir = cli([...led, "--blobs", store, recFile]);
  const withEach = cli([...led, ...blobArgs(e1, {}), recFile]);
  check("--blobs 目录与 --blob 逐条判出的码集与退出码一致（两种点名口径相同）",
    codes(withDir.env, "E_LEDGER_").join("+") + "/" + withDir.exit,
    codes(withEach.env, "E_LEDGER_").join("+") + "/" + withEach.exit);
  // 不误抓：目录收下后，两个清单 blob 不再进 unresolved 的落点，只剩取不回的两个制品
  const dirPaths = (withDir.env.diagnostics || []).filter((d) => d.code === "E_LEDGER_BLOB_UNRESOLVED").map((d) => d.path).sort().join(",");
  check("--blobs 目录命中后 unresolved 只剩 raw_log 与 artifact 两个落点", dirPaths,
    "/payload/artifact_blob_hash,/payload/raw_log_blob_hash");
  fs.writeFileSync(path.join(store, "README.txt"), "blob 库里混放的非摘要文件");
  const junk = cli([...led, "--blobs", store, recFile]);
  check("目录里非摘要文件名被跳过并在 stderr 报数（不当成映射，也不当环境错）",
    /blob 库里有 1 个文件名不是 64 位十六进制摘要/.test(junk.stderr), true);
  // 优先级：目录里那份是对的，逐条点名指到错字节——必须按逐条那份判（不被目录静默救回）
  const decoy = path.join(store, "decoy-tools.json");
  fs.writeFileSync(decoy, "tampered tools manifest");
  const pri = cli([...led, "--blobs", store, "--blob", `${toolDigest}=${decoy}`, recFile]);
  check("同一摘要 --blob 逐条覆盖 --blobs 目录（错字节那份被采信即报 unresolved）",
    (pri.env.diagnostics || []).filter((d) => d.code === "E_LEDGER_BLOB_UNRESOLVED").map((d) => d.path).sort().join(","),
    "/payload/artifact_blob_hash,/payload/raw_log_blob_hash,/payload/tool_versions");
  check("逐条优先时环境清单那一支仍由目录命中（不误抓成整库失效）",
    (pri.env.diagnostics || []).some((d) => d.code === "E_LEDGER_BLOB_UNRESOLVED" && d.path === "/payload/environment_components"), false);
  fs.rmSync(path.join(store, "README.txt"));
  check("blob 库读不到是环境错（exit 2，不给通过也不给判定）",
    cli([...led, "--blobs", path.join(store, "no-such-dir"), recFile]).exit, 2);
  check("--blobs 少目录参数是 exit 2", cli([...led, "--blobs"]).exit, 2);
  fs.rmSync(store, { recursive: true, force: true });
}

// —— 环境错误：缺 --keys、keys 读不到、--blob 写法错 ——
check("check --doc ahualedger 缺 --keys 是 exit 2", cli(["check", "--doc", "ahualedger", path.join(DIR, "ledger.valid-e0.ahualedger.json")]).exit, 2);
check("keys.json 读不到是 exit 2", cli(["check", "--doc", "ahualedger", "--keys", "nope.json", path.join(DIR, "ledger.valid-e0.ahualedger.json")]).exit, 2);
check("--blob 少等号是 exit 2", cli(["check", "--doc", "ahualedger", "--keys", path.join(DIR, "keys.json"), "--blob", "abcdef", path.join(DIR, "ledger.valid-e0.ahualedger.json")]).exit, 2);
const c1Only = cli(["c1", "--doc", "ahualedger", path.join(DIR, "ledger.forged-moved-seq.ahualedger.json")]);
check("c1 子命令不跑绑定层（形状 valid 即 exit 0）", c1Only.exit, 0);

const bad = results.filter((x) => !x.ok);
for (const x of bad) console.log(`不一致 ${x.name}: got=${x.got} want=${x.want}`);
console.log(`C3 绑定层对账 ${results.length} 条，不一致 ${bad.length} 条`);
process.exit(bad.length ? 1 : 0);
