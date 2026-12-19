// AHUA ahuav：C4（未关闭 counterexample 不可 merge）三向自证
// 判据来源（一手）：docs/decision-plan-v0.2.md:226（C4 定义）、schema/ahuair.schema.json 的 Counterexample 节点
// （"State ... is derived from the ledger (D5)" → 状态只认账本事件）、schema/ahualedger.schema.json 的
// $defs.state_counterexample / $defs.waiver / $defs.transition_payload、schema/README.md 规则 13/14/15（闭合事件与被引证据先要绑得住）、
// docs/decision-plan-v0.2.md:131（exception 双签：老板 + 人类 Warden）、schema/diagnostics.json 的码释义。
// 三向：能抓错（12 个失败场景逐个钉住码 + 路径 + 记录 id）、不误抓（3 个 sound 场景零诊断）、
//       现件干净（出件合 ahuadiag；夹具的三摘要与验签在本件用 node:crypto 独立再算一遍，证明夹具不是自证的说谎）。
// 夹具由 conformance/dev/ahuav/tools/gen-ledger.mjs 生成（dev 密钥，种子固定）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const L = path.join(ROOT, "conformance", "dev", "ahuav", "ledger");
const GRAPH = path.join("conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");
const CE = "01K8Z3Q9V2J5N7X4M6P8R0T208";

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const jcs = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(jcs).join(",") + "]"
  : "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
const payloadDigest = (p) => sha(Buffer.from(jcs(p), "utf8"));
const recordDigest = (r) => sha(Buffer.from(jcs({
  ahua_ledger: r.ahua_ledger, seq: r.seq, prev_hash: r.prev_hash, id: r.id, kind: r.kind, payload_digest: r.payload_digest,
}), "utf8"));
const entryHash = (r) => {
  const rest = {};
  for (const [k, v] of Object.entries(r)) if (k !== "entry_hash") rest[k] = v;
  return sha(Buffer.from(jcs(rest), "utf8"));
};
const pubOf = (b64) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(b64, "base64")]), format: "der", type: "spki" });
const verify = (b64, msgHex, sigB64) => crypto.verify(null, Buffer.from(msgHex, "hex"), pubOf(b64), Buffer.from(sigB64, "base64"));

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 170), want: String(want).slice(0, 170) });

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim() };
}
const casesMeta = JSON.parse(fs.readFileSync(path.join(L, "CASES.json"), "utf8"));
const blobArgs = [];
for (const [digest, file] of Object.entries(casesMeta.blobs)) blobArgs.push("--blob", `${digest}=${path.join("conformance", "dev", "ahuav", "ledger", file)}`);
const KEYS = path.join(L, "keys.json");
// dir=case 名 → --ledger <目录>；file=单文件模式；keys=false → 不给 --keys；blobs=false → 不给映射
function run(dir, o = {}) {
  const args = ["check", "--doc", "ahuair", GRAPH];
  if (dir) args.push("--ledger", o.file ? path.join(L, o.file) : path.join(L, dir));
  else if (o.ledger) args.push("--ledger", o.ledger);
  if (o.keys !== false) args.push("--keys", o.keys || KEYS);
  if (o.blobs !== false) args.push(...blobArgs);
  return cli(args);
}
const diags = (x, pre) => (x.env ? x.env.diagnostics.filter((d) => d.severity === "error" && (!pre || d.code.startsWith(pre))) : []);
const C4_PREFIXES = ["E_COUNTEREXAMPLE_", "E_SELF_", "E_LEDGER_WAIVER_", "E_GRAPH_"];
const c4Of = (x) => C4_PREFIXES.reduce((n, p) => n.concat(diags(x, p)), []);
const sreg = new Registry();
// ahuadiag 的 message/expected 等字段跨引 ahuair / ahuapatch 的 $defs，一起加载才能判形状
for (const n of ["ahuadiag", "ahuair", "ahuapatch"]) sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));

// —— 0. 场景夹具台账：CASES.json 与目录一致；四个具名 blob 按两种口径独立重算 ——
const dirsOnDisk = fs.readdirSync(L).filter((f) => /^case-/.test(f)).sort();
check("CASES.json 登记的场景 = 目录里的 case-*", Object.keys(casesMeta.cases).sort().join(","), dirsOnDisk.join(","));
check("场景数 15", dirsOnDisk.length, 15);
check("反例节点 id 与图里那一个对得上",
  JSON.parse(fs.readFileSync(path.join(ROOT, GRAPH), "utf8")).nodes.filter((n) => n.kind === "Counterexample").map((n) => n.id).join(","), CE);
const digestByFile = {};
for (const [d, f] of Object.entries(casesMeta.blobs)) digestByFile[f] = d;
check("清单 blob 按 JCS 口径重算 = 记录里写的摘要（docs/ledger-view-spec.md:43）",
  sha(Buffer.from(jcs(JSON.parse(fs.readFileSync(path.join(L, "blob.environment.json"), "utf8"))), "utf8")), digestByFile["blob.environment.json"]);
check("清单 tools 按 JCS 口径重算 = 记录里写的摘要",
  sha(Buffer.from(jcs(JSON.parse(fs.readFileSync(path.join(L, "blob.tools.json"), "utf8"))), "utf8")), digestByFile["blob.tools.json"]);
check("制品 rawlog 按原始字节口径重算 = 记录里写的摘要（spec/canonicalization.md:143）",
  sha(fs.readFileSync(path.join(L, "blob.rawlog.txt"))), digestByFile["blob.rawlog.txt"]);
check("制品 artifact 按原始字节口径重算 = 记录里写的摘要",
  sha(fs.readFileSync(path.join(L, "blob.artifact.bin"))), digestByFile["blob.artifact.bin"]);

// 字段→口径的映射钉子（spec/canonicalization.md §6 表末两行）：contract_hash 取「目标的契约节点」的语义哈希，
// interface_closure_hash 取「目标自己」的接口闭包哈希。哈希算法本身由 hash-vectors.test.mjs 对官方向量钉，
// 这里只钉「哪个字段用哪个口径」——写错一个字段这两条立刻断（曾经错过：contract_hash 误用 interfaceHash(目标)）。
{
  const { GraphIndex } = await import("../hash.mjs");
  const idx = new GraphIndex(JSON.parse(fs.readFileSync(path.join(ROOT, GRAPH), "utf8")));
  const CTR = "01K8Z3Q9V2J5N7X4M6P8R0T205";
  const TGT = "01K8Z3Q9V2J5N7X4M6P8R0T206";
  const ev = fs.readdirSync(L).filter((n) => /\.ahualedger\.json$/.test(n))
    .map((f) => JSON.parse(fs.readFileSync(path.join(L, f), "utf8")))
    .filter((r) => r.kind === "evidence" && r.payload && r.payload.contract_hash);
  check("证据记录里的 contract_hash = semantic_hash(契约节点)", ev.every((r) => r.payload.contract_hash === idx.semanticHash(CTR)), true);
  check("证据记录里的 interface_closure_hash = interface_closure_hash(目标节点)",
    ev.every((r) => r.payload.interface_closure_hash === idx.interfaceHash(TGT)), true);
  check("两种口径在基图上确实不同值（否则上面两条钉不出错）", idx.semanticHash(CTR) === idx.interfaceHash(TGT), false);
  check("contract_hash 不等于目标自己的语义哈希", ev.every((r) => r.payload.contract_hash !== idx.semanticHash(TGT)), true);
}

// —— 1. 夹具不自证：注册表指纹 = 公钥 32 原始字节的 SHA-256，签名验在 record_digest 上 ——
const reg = JSON.parse(fs.readFileSync(KEYS, "utf8"));
check("注册表 6 把 dev 密钥", Object.keys(reg.keys).length, 6);
check("老板按 examples/ledger-v0 口径登记（human/boss 无 role）",
  Object.values(reg.keys).filter((k) => k.signer_id === "boss").map((k) => `${k.signer_kind}/${k.role === undefined ? "无role" : k.role}`).join(","), "human/无role");
const pool = fs.readdirSync(L).filter((n) => /\.ahualedger\.json$/.test(n));
const FORGED = ["closed_bad", "ev_tampered"];
let digestBad = 0, sigBad = 0, forgedNotReally = 0;
for (const f of pool) {
  const r = JSON.parse(fs.readFileSync(path.join(L, f), "utf8"));
  const name = f.replace(/\.ahualedger\.json$/, "");
  if (payloadDigest(r.payload) !== r.payload_digest) digestBad++;
  if (FORGED.includes(name)) { if (recordDigest(r) === r.record_digest) forgedNotReally++; continue; }
  if (recordDigest(r) !== r.record_digest) digestBad++;
  if (entryHash(r) !== r.entry_hash) digestBad++;
  for (const s of r.signatures) {
    const k = reg.keys[s.key_fingerprint];
    if (!k || sha(Buffer.from(k.public_key, "base64")) !== s.key_fingerprint) { digestBad++; continue; }
    if (!verify(k.public_key, r.record_digest, s.value)) sigBad++;
  }
}
check(`${pool.length} 条夹具记录的三摘要与公钥指纹全部自洽（篡改件除外）`, digestBad, 0);
check("夹具签名对 record_digest 全部验得过", sigBad, 0);
check("closed_bad / ev_tampered 确实是篡改件（负例真构造出来了）", forgedNotReally, 0);

// —— 2. 逐场景对账：期望来自 CASES.json（手写的期望，不由被测实现算出），实际来自 CLI ——
const soundDirs = [];
for (const [dir, spec] of Object.entries(casesMeta.cases)) {
  const x = run(dir);
  check(`${dir} 退出码 ${spec.expect_exit}（${spec.note}）`, x.exit, spec.expect_exit);
  check(`${dir} 诊断码集合`, diags(x).map((d) => d.code).sort().join(","), spec.expect.map((e) => e.code).sort().join(","));
  check(`${dir} 诊断落点`, diags(x).map((d) => d.path).sort().join(","), spec.expect.map((e) => e.path).sort().join(","));
  check(`${dir} 诊断指到的记录`, diags(x).map((d) => d.node).sort().join(","), spec.expect.map((e) => e.node).sort().join(","));
  check(`${dir} 出件合 ahuadiag`, validate(sreg, "urn:ahua:schema:ahuadiag:v0", x.env).valid, true);
  if (!spec.expect.length) soundDirs.push(dir);
}
check("sound 场景 3 个", soundDirs.join(","), "case-refuted,case-waive-ok,case-waive-exc-ok");
check("失败场景 12 个", Object.values(casesMeta.cases).filter((s) => s.expect.length).length, 12);

const openDiag = diags(run("case-open"))[0];
check("open 诊断说清「没有状态事件按 open 处理」", /没有任何状态事件/.test(openDiag.message), true);
check("open 诊断的 expected 要求一条有效的闭合事件", /refuted_by\/waived_by 的有效事件/.test(openDiag.expected), true);
check("open 诊断的 hint 按 C4 口径挡住 merge", /C4：未关闭反例不可 merge$/.test(openDiag.hint), true);
const reopenDiag = diags(run("case-reopened"))[0];
check("翻回 open 的诊断说清最新状态", /账本最新状态仍是 open/.test(reopenDiag.message), true);
check("翻回 open 的 expected 要求 refuted_by 或 waived_by", /refuted_by 或 waived_by/.test(reopenDiag.expected), true);
check("翻回 open 的 hint 给出补反证或走豁免两条路", /先补反证或按策略走豁免/.test(reopenDiag.hint), true);
check("缺老板的豁免理由点名 boss", /没有登记为 boss/.test(diags(run("case-waive-exc-noboss"))[0].message), true);
check("过期豁免的理由点名到期日早于时间戳", /到期日早于记录时间戳/.test(diags(run("case-waive-expired"))[0].message), true);
check("无 Warden 的豁免理由点名签名密钥角色", /豁免没有 Warden 密钥的签名/.test(diags(run("case-waive-nowarden"))[0].message), true);
const selfDiag = diags(run("case-self"))[0];
check("自证诊断点名「同一把指纹既出证据又宣布反例被破」", /同一把指纹 .*既出证据又宣布反例被破/.test(selfDiag.message), true);
check("自证诊断的 expected 要求生产者与行为人不同密钥", /生产者与闭合事件的行为人不同/.test(selfDiag.expected), true);
check("篡改闭合件的诊断带上「绑定不成立」", /绑定不成立/.test(diags(run("case-closed-tampered"))[0].message), true);
check("引用 transition 的诊断说明 kind 不符", /kind=transition/.test(diags(run("case-misref"))[0].message), true);
check("悬空引用的诊断点名记录 id", /不在账本里/.test(diags(run("case-dangling"))[0].message), true);
check("图外主体的诊断点名 subject", /不在被验证的图里/.test(diags(run("case-subject-absent"))[0].message), true);

// —— 3. 不误抓：sound 场景连 C4 前缀的 warning 级条目都没有，且被引证据自身也过绑定层 ——
for (const dir of soundDirs) {
  check(`${dir} 无任何 C4 层诊断（含非 error 级）`, c4Of(run(dir)).length, 0);
  check(`${dir} 的 stderr 不出现「未判」提示`, /C4 反例闭合未判/.test(run(dir).stderr), false);
}
check("有效闭合的场景里被引证据本身也过绑定层（check --doc ahualedger 单看证据 exit 0）",
  cli(["check", "--doc", "ahualedger", "--keys", path.join("conformance", "dev", "ahuav", "ledger", "keys.json"), ...blobArgs,
    path.join("conformance", "dev", "ahuav", "ledger", "ev_indep.ahualedger.json")]).exit, 0);

// —— 4. 状态取 seq 最大的一条，不取目录读取顺序 ——
// 文件名刻意把最新事件（reopened, seq 11）排到最前、把旧事件（refuted, seq 4）排到最后：
// 若实现按读取顺序取「最后一条」，这里会得出「已闭合、exit 0」的错误放行。
const mix = path.join(L, "tmp-seq-order");
fs.rmSync(mix, { recursive: true, force: true });
fs.mkdirSync(mix, { recursive: true });
fs.copyFileSync(path.join(L, "reopened.ahualedger.json"), path.join(mix, "a-reopened.ahualedger.json"));
fs.copyFileSync(path.join(L, "ev_indep.ahualedger.json"), path.join(mix, "m-evidence.ahualedger.json"));
fs.copyFileSync(path.join(L, "refuted.ahualedger.json"), path.join(mix, "z-refuted.ahualedger.json"));
const mixOrder = fs.readdirSync(mix);
check("读取顺序的末尾是较旧的 refuted（按顺序取会误判为已闭合）", mixOrder[mixOrder.length - 1], "z-refuted.ahualedger.json");
check("读取顺序把最新事件 reopened 排在最前", mixOrder[0], "a-reopened.ahualedger.json");
const mixRun = cli(["check", "--doc", "ahuair", GRAPH, "--ledger", mix, "--keys", KEYS, ...blobArgs]);
fs.rmSync(mix, { recursive: true, force: true });
check("按 seq 判：最新事件 reopened 压过 refuted → 仍算未闭合", diags(mixRun, "E_COUNTEREXAMPLE_").map((d) => d.code).join(","), "E_COUNTEREXAMPLE_OPEN");
check("按 seq 判时退出码 1", mixRun.exit, 1);

// —— 5. 规则 15 与 C4 的接缝：blob 取不回时闭合不成立，而不是放行 ——
const noBlob = run("case-refuted", { blobs: false });
check("证据的 blob 取不回 → 闭合按伪造处理", diags(noBlob, "E_COUNTEREXAMPLE_").map((d) => d.code).join(","), "E_COUNTEREXAMPLE_FORGED_CLOSE");
check("blob 取不回时诊断落在被引记录上", diags(noBlob, "E_COUNTEREXAMPLE_")[0].path, "/payload/cites");
check("C4 只借绑定层判定，不重发账本层诊断码（诊断不重复计）", diags(noBlob, "E_LEDGER_BLOB_").length, 0);

// —— 6. 环境错与 fail-closed：判不了就说不判，不出通过 ——
const noKeys = run("case-refuted", { keys: false });
check("--ledger 缺 --keys → 退出 2", noKeys.exit, 2);
check("--ledger 缺 --keys 时 stderr 说明原因", /还要 --keys .*C4/.test(noKeys.stderr), true);
check("--ledger 缺 --keys 不出诊断件", noKeys.env, null);
const missing = run(null, { ledger: path.join(L, "case-does-not-exist") });
check("账本目录读不到 → 退出 2", missing.exit, 2);
check("账本目录读不到时点名路径", /账本 .* 读不到/.test(missing.stderr), true);
const single = run(null, { ledger: path.join(L, "case-refuted", "refuted.ahualedger.json") });
check("单文件 --ledger 只看得到那一条记录（被引证据不在场 → 悬空引用）",
  diags(single, "E_COUNTEREXAMPLE_").map((d) => d.code).join(","), "E_COUNTEREXAMPLE_FORGED_CLOSE");
const noLedger = cli(["check", "--doc", "ahuair", GRAPH, ...blobArgs]);
check("不给 --ledger 时退出码仍是基线 0", noLedger.exit, 0);
check("不给 --ledger 时 stderr 记明「C4 未判，不可评不算通过」", /C4 反例闭合未判（不可评，不算通过）/.test(noLedger.stderr), true);
check("不给 --ledger 时不产 C4 诊断", c4Of(noLedger).length, 0);
check("c1 子命令不跑规则层（C4 码不出现）",
  diags(cli(["c1", "--doc", "ahuair", GRAPH, "--ledger", path.join(L, "case-open"), "--keys", KEYS]), "E_COUNTEREXAMPLE_").length, 0);

const tmpBad = path.join(L, "tmp-bad-shape");
fs.mkdirSync(tmpBad, { recursive: true });
const rec = JSON.parse(fs.readFileSync(path.join(L, "waive_ok.ahualedger.json"), "utf8"));
delete rec.record_digest;
fs.writeFileSync(path.join(tmpBad, "no-digest.ahualedger.json"), JSON.stringify(rec));
const badRec = run(null, { ledger: tmpBad });
check("账本记录不合 ahualedger schema → 退出 2 并声明拒判", badRec.exit === 2 && /不合 ahualedger schema.*拒.*判 C4/s.test(badRec.stderr), true);
fs.rmSync(tmpBad, { recursive: true, force: true });
const tmpDup = path.join(L, "tmp-dup-key");
fs.mkdirSync(tmpDup, { recursive: true });
fs.writeFileSync(path.join(tmpDup, "dup.ahualedger.json"), '{"ahua_ledger":"0.2","ahua_ledger":"0.2"}');
const badJson = run(null, { ledger: path.join(tmpDup, "dup.ahualedger.json") });
check("账本记录不合严格 JSON → 退出 2", badJson.exit, 2);
check("账本记录不合严格 JSON 时点名重复键", /不合严格 JSON：重复的键 "ahua_ledger"/.test(badJson.stderr), true);
fs.rmSync(tmpDup, { recursive: true, force: true });
check("临时目录清理干净（不留夹具外的文件）",
  fs.readdirSync(L).filter((f) => /^tmp-/.test(f)).join(","), "");

let bad = 0;
for (const r of results) if (!r.ok) { bad++; console.log(`✗ ${r.name}\n    实际: ${r.got}\n    期望: ${r.want}`); }
console.log(`C4 断言 ${results.length} 条，不一致 ${bad} 条`);
process.exit(bad ? 1 : 0);
