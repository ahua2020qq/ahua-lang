#!/usr/bin/env node
// AHUA ahuav dev 夹具生成器（C4 反例闭合：账本侧的签名事件）
// 与 gen.mjs 分开写，避免改动已对账的 31 例图/补丁夹具与它们的哈希。
// 密钥是本席自造的 dev 密钥（种子固定 → 可复现）；examples/ledger-v0 的私钥不在仓库里，不复用其签名。
// 记录结构照抄 schema/ahualedger.schema.json 的必填集与 examples/ledger-v0 的合法样本形状，
// 三个摘要与验签口径按 schema/README.md 规则 13/14；这里独立实现一遍摘要（不复用 tools/ahuav/evidence.mjs），
// 免得「生成用同一份代码 → 测试自证」。
// 用法：node conformance/dev/ahuav/tools/gen-ledger.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { GraphIndex } from "../../../../tools/ahuav/hash.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..", "..");
const OUT = path.join(ROOT, "conformance", "dev", "ahuav", "ledger");
const GRAPH = path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");
const CE = "01K8Z3Q9V2J5N7X4M6P8R0T208";
const TGT = "01K8Z3Q9V2J5N7X4M6P8R0T206";
// 目标的契约节点：contract_hash 按 spec/canonicalization.md §6 是 semantic_hash(目标的 contract 节点)，
// 不是目标自己的接口闭包哈希（interface_closure_hash 才是）。C4 不比对这两个字段，但夹具的口径不能错。
const CTR = "01K8Z3Q9V2J5N7X4M6P8R0T205";
const OBL = "01K8Z3Q9V2J5N7X4M6P8R0T209";
const ZERO = "0".repeat(64);
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const jcs = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(jcs).join(",") + "]"
  : "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
// 记录 id 由编号决定（cites 引用要靠它，必须先知道 id 再构造负载，不能事后回填——回填会让摘要与签名作废）
const rid = (n) => ("01KDEV" + String(n).padStart(20, "0")).slice(0, 26);

// —— dev 密钥：种子固定，重跑生成同一批指纹 ——
const PRIV_PREFIX = "302e020100300506032b657004220420";
function devKey(name) {
  const seed = sha(Buffer.from("ahuav-dev-" + name, "utf8"));
  const priv = crypto.createPrivateKey({ key: Buffer.from(PRIV_PREFIX + seed, "hex"), format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  const raw = spki.subarray(spki.length - 32);
  return { priv, fingerprint: sha(raw), public_key: raw.toString("base64") };
}
// role 一列照 examples/ledger-v0/keys.json 的口径：老板、工具、见证人席位没有七种角色之一（schema 里 role 可缺省）
const DEFS = [
  ["verifier", "seat", "dev-verifier", "Verifier"],
  ["warden", "seat", "dev-warden", "Warden"],
  ["builder", "seat", "dev-builder", "Builder"],
  ["boss", "human", "boss", null],
  ["humanwarden", "human", "human-warden", "Warden"],
  ["auditor", "human", "dev-auditor", "Critic"],
];
const K = {};
for (const [n, kind, id, role] of DEFS) K[n] = Object.assign(devKey(n), { signer_kind: kind, signer_id: id, role });

// —— 具名 blob：清单按 JCS 摘要，制品按原始字节（docs/ledger-view-spec.md:43、spec/canonicalization.md:143）——
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const environment = { os: "linux", runtime: "node", runtime_version: "24.18.0", cpu_count: 8 };
const tools = { ahuav: "0.0.1", runner: "dev" };
const rawlog = "dev run: 12 tests, 0 failures\n";
const artifact = "dev artifact bytes\n";
fs.writeFileSync(path.join(OUT, "blob.environment.json"), JSON.stringify(environment, null, 2) + "\n");
fs.writeFileSync(path.join(OUT, "blob.tools.json"), JSON.stringify(tools, null, 2) + "\n");
fs.writeFileSync(path.join(OUT, "blob.rawlog.txt"), rawlog);
fs.writeFileSync(path.join(OUT, "blob.artifact.bin"), artifact);
const BLOBS = {
  environment_components: sha(Buffer.from(jcs(environment), "utf8")),
  tool_versions: sha(Buffer.from(jcs(tools), "utf8")),
  raw_log_blob_hash: sha(Buffer.from(rawlog, "utf8")),
  artifact_blob_hash: sha(Buffer.from(artifact, "utf8")),
};
const BLOB_FILES = {
  environment_components: "blob.environment.json",
  tool_versions: "blob.tools.json",
  raw_log_blob_hash: "blob.rawlog.txt",
  artifact_blob_hash: "blob.artifact.bin",
};
// --blob 的键是记录里写明的摘要，值是可取回的文件
const BLOB_MAP = Object.fromEntries(Object.entries(BLOBS).map(([f, d]) => [d, BLOB_FILES[f]]));

const idx = new GraphIndex(JSON.parse(fs.readFileSync(GRAPH, "utf8")));
const TS = 1797672600000;
let seq = 0;
let prev = ZERO;
function signWith(rec, names) {
  const msg = Buffer.from(rec.record_digest, "hex");
  return names.map((n) => {
    const k = K[n];
    const sig = { algorithm: "ed25519", key_fingerprint: k.fingerprint, signer_kind: k.signer_kind, signer_id: k.signer_id };
    if (k.role) sig.role = k.role;
    sig.value = crypto.sign(null, msg, k.priv).toString("base64");
    return sig;
  });
}
function mkRecord(n, kind, payload, names, opts = {}) {
  const rec = {
    ahua_ledger: "0.2", seq: ++seq, prev_hash: opts.prev || prev, id: rid(n), kind, payload,
    payload_digest: sha(Buffer.from(jcs(payload), "utf8")),
  };
  rec.record_digest = sha(Buffer.from(jcs({
    ahua_ledger: rec.ahua_ledger, seq: rec.seq, prev_hash: rec.prev_hash, id: rec.id, kind: rec.kind, payload_digest: rec.payload_digest,
  }), "utf8"));
  rec.signatures = signWith(rec, names);
  const rest = {};
  for (const [k, v] of Object.entries(rec)) if (k !== "entry_hash") rest[k] = v;
  rec.entry_hash = sha(Buffer.from(jcs(rest), "utf8"));
  prev = rec.entry_hash;
  return rec;
}
// 篡改已签名记录的 record_digest：签名与三摘要立刻对不上（模拟伪造闭合，不重算签名）
function tamper(rec) {
  rec.record_digest = sha(Buffer.from("tampered:" + rec.id, "utf8"));
  return rec;
}
const evPayload = (producer) => ({
  level: "E0", schema_version: "0.2",
  subject_semantic_hash: idx.semanticHash(TGT), obligation_id: OBL,
  contract_hash: idx.semanticHash(CTR), interface_closure_hash: idx.interfaceHash(TGT),
  test_suite_hash: ZERO, dataset_hash: ZERO,
  environment_components: BLOBS.environment_components, tool_versions: BLOBS.tool_versions,
  result: "pass", raw_log_blob_hash: BLOBS.raw_log_blob_hash, artifact_blob_hash: BLOBS.artifact_blob_hash,
  timestamp: TS, nonce: "01010101010101010101010101010101",
  producer_key_fingerprint: K[producer].fingerprint, producer_role: K[producer].role, producer_seat: K[producer].signer_id,
});
const trPayload = (to, extra = {}, from = "open") => Object.assign({
  subject_kind: "counterexample", subject_id: CE, from_state: from, to_state: to,
  reason: "dev 夹具：反例状态事件", timestamp: TS, nonce: "02020202020202020202020202020202",
  actor_key_fingerprint: K.warden.fingerprint, actor_role: "Warden", actor_seat: "dev-warden",
}, extra);
const waiver = (cls, ttl, risk) => ({ class: cls, expires_at: TS + ttl, risk_register_digest: sha(Buffer.from(risk, "utf8")) });

const POOL = {
  // 反证证据：producer 与闭合事件行为人不同 → 独立
  ev_indep: mkRecord(11, "evidence", evPayload("verifier"), ["verifier"]),
  // producer 就是宣布闭合的那位 Warden → 自证自破
  ev_actor: mkRecord(12, "evidence", evPayload("warden"), ["warden"]),
  // 被引记录自身绑定不过（先签好再篡改 record_digest）
  ev_tampered: tamper(mkRecord(13, "evidence", evPayload("verifier"), ["verifier"])),
  refuted: mkRecord(21, "transition", trPayload("refuted_by", { cites: rid(11) }), ["warden"]),
  self: mkRecord(22, "transition", trPayload("refuted_by", { cites: rid(12) }), ["warden"]),
  nocite: mkRecord(23, "transition", trPayload("refuted_by"), ["warden"]),
  dangling: mkRecord(24, "transition", trPayload("refuted_by", { cites: rid(99) }), ["warden"]),
  closed_bad: tamper(mkRecord(25, "transition", trPayload("refuted_by", { cites: rid(11) }), ["warden"])),
  misref: mkRecord(26, "transition", trPayload("refuted_by", { cites: rid(21) }), ["warden"]),
  cite_tampered: mkRecord(27, "transition", trPayload("refuted_by", { cites: rid(13) }), ["warden"]),
  reopened: mkRecord(28, "transition", trPayload("open", { cites: rid(11) }, "refuted_by"), ["warden"]),
  subject_absent: mkRecord(29, "transition", Object.assign(trPayload("refuted_by", { cites: rid(11) }), { subject_id: rid(999) }), ["warden"]),
  waive_ok: mkRecord(31, "transition", trPayload("waived_by", { waiver: waiver("ordinary", 604800000, "risk-1") }), ["warden"]),
  waive_expired: mkRecord(32, "transition", trPayload("waived_by", { waiver: waiver("ordinary", -1, "risk-2") }), ["warden"]),
  waive_nowarden: mkRecord(33, "transition",
    Object.assign(trPayload("waived_by", { waiver: waiver("ordinary", 604800000, "risk-3") }), { actor_key_fingerprint: K.builder.fingerprint, actor_role: "Builder", actor_seat: "dev-builder" }),
    ["builder"]),
  waive_exc_noboss: mkRecord(34, "transition",
    Object.assign(trPayload("waived_by", { waiver: waiver("exception", 86400000, "risk-4") }), { actor_key_fingerprint: K.humanwarden.fingerprint, actor_role: "Warden", actor_seat: "human-warden" }),
    ["humanwarden", "auditor"]),
  waive_exc_ok: mkRecord(35, "transition",
    Object.assign(trPayload("waived_by", { waiver: waiver("exception", 86400000, "risk-5") }), { actor_key_fingerprint: K.humanwarden.fingerprint, actor_role: "Warden", actor_seat: "human-warden" }),
    ["humanwarden", "boss"]),
};

for (const [name, rec] of Object.entries(POOL)) {
  fs.writeFileSync(path.join(OUT, name + ".ahualedger.json"), JSON.stringify(rec, null, 2) + "\n");
}
fs.writeFileSync(path.join(OUT, "keys.json"), JSON.stringify({
  license: "Apache-2.0",
  note: "ahuav dev 夹具的公钥注册表。种子派生的 dev 密钥，只对夹具有效。",
  algorithm: "ed25519",
  keys: Object.fromEntries(Object.values(K).map((k) => [k.fingerprint, Object.assign(
    { signer_kind: k.signer_kind, signer_id: k.signer_id },
    k.role ? { role: k.role } : {},
    { public_key: k.public_key })])),
}, null, 2) + "\n");

// —— 每个场景一个目录：loadLedger 取目录里的 *.ahualedger.json ——
// expect 是这一席手写的期望（码 + 诊断落点 + 记录 id），ahuav 的实际输出由 c4.test.mjs 逐条对账；
// 期望不由被测实现算出，否则就成了自证。
const CASES = {
  "case-refuted": { records: ["ev_indep", "refuted"], expect: [], note: "独立反证（Verifier 出证据、Warden 闭合）→ 有效闭合，不误抓" },
  "case-open": { records: [], expect: [["E_COUNTEREXAMPLE_OPEN", "/nodes/7", CE]], note: "反例节点在账本里没有任何状态事件 → 按 open 处理" },
  "case-reopened": { records: ["ev_indep", "refuted", "reopened"], expect: [["E_COUNTEREXAMPLE_OPEN", "/nodes/7", CE]], note: "先 refuted_by 后又翻回 open：状态取 seq 最大的事件" },
  "case-self": { records: ["ev_actor", "self"], expect: [["E_SELF_ASSERTED", "/payload/actor_key_fingerprint", rid(22)]], note: "反证的生产者与宣布闭合的行为人同一把密钥（C3/D3 自证不计）" },
  "case-nocite": { records: ["ev_indep", "nocite"], expect: [["E_COUNTEREXAMPLE_FORGED_CLOSE", "/payload/cites", rid(23)]], note: "refuted_by 不引用任何证据" },
  "case-dangling": { records: ["ev_indep", "dangling"], expect: [["E_COUNTEREXAMPLE_FORGED_CLOSE", "/payload/cites", rid(24)]], note: "引用的记录 id 不在账本里" },
  "case-closed-tampered": { records: ["ev_indep", "closed_bad"], expect: [["E_COUNTEREXAMPLE_FORGED_CLOSE", "/", rid(25)]], note: "闭合事件自身的 record_digest 被篡改（规则 13/14 的签名先要验得过）" },
  "case-misref": { records: ["refuted", "misref"], expect: [["E_COUNTEREXAMPLE_FORGED_CLOSE", "/payload/cites", rid(26)]], note: "cites 指向另一条 transition 而不是证据记录" },
  "case-cite-tampered": { records: ["ev_tampered", "cite_tampered"], expect: [["E_COUNTEREXAMPLE_FORGED_CLOSE", "/payload/cites", rid(27)]], note: "被引证据自身绑定不过" },
  "case-subject-absent": { records: ["ev_indep", "refuted", "subject_absent"], expect: [["E_GRAPH_REF_UNRESOLVED", "/payload/subject_id", rid(29)]], note: "账本事件的对象不在被验证的图里，状态无所依附" },
  "case-waive-ok": { records: ["waive_ok"], expect: [], note: "ordinary 豁免：Warden 签名 + 到期日 + 风险台账摘要 → 按策略放行（是否属不可豁免清单由合并策略判）" },
  "case-waive-expired": { records: ["waive_expired"], expect: [["E_LEDGER_WAIVER_FORBIDDEN", "/payload/waiver", rid(32)]], note: "豁免到期日早于记录时间戳" },
  "case-waive-nowarden": { records: ["waive_nowarden"], expect: [["E_LEDGER_WAIVER_FORBIDDEN", "/payload/waiver", rid(33)]], note: "豁免只有 Builder 签名，没有 Warden" },
  "case-waive-exc-noboss": { records: ["waive_exc_noboss"], expect: [["E_LEDGER_WAIVER_FORBIDDEN", "/payload/waiver", rid(34)]], note: "exception 双签缺老板那把（两把人类密钥里有 Warden 无 boss）" },
  "case-waive-exc-ok": { records: ["waive_exc_ok"], expect: [], note: "exception 双签齐：人类 Warden + boss（注册表口径）" },
};
for (const [dir, spec] of Object.entries(CASES)) {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  for (const n of spec.records) fs.copyFileSync(path.join(OUT, n + ".ahualedger.json"), path.join(OUT, dir, n + ".ahualedger.json"));
  // 空场景靠 .gitkeep 占位，否则 git 不跟踪空目录，clone 出来这个负例就没了
  if (!spec.records.length) fs.writeFileSync(path.join(OUT, dir, ".gitkeep"), "空账本场景：C4 抓的就是「没有任何状态事件」\n");
}
fs.writeFileSync(path.join(OUT, "CASES.json"), JSON.stringify({
  caliber: "C4 反例闭合的场景台账。每个 case-* 目录是一组账本记录，配合 conformance/dev/ahuav/graph/graph.base.ahuair.json 用 " +
    "`ahuav check --doc ahuair --ledger <目录> --keys keys.json --blob <摘要>=<文件>` 跑；" +
    "expect 是本席手写的期望（码、诊断落点、记录 id），实际输出由 tools/ahuav/tests/c4.test.mjs 逐条对账。" +
    "keys.json 是 dev 密钥注册表（人类席位照 examples/ledger-v0 口径：boss 无 role）；blob.* 是记录点名的四个具名 blob" +
    "（清单按 JCS 摘要、制品按原始字节）。反例节点 " + CE + "：状态只在账本里（ahuair 的 Counterexample 节点不存状态）。",
  generated_by: "node conformance/dev/ahuav/tools/gen-ledger.mjs",
  counterexample_node: CE,
  blobs: BLOB_MAP,
  cases: Object.fromEntries(Object.entries(CASES).map(([d, s]) => [d, {
    dir: "conformance/dev/ahuav/ledger/" + d, records: s.records, note: s.note,
    expect: s.expect.map(([code, at, node]) => ({ code, path: at, node })),
    expect_exit: s.expect.length ? 1 : 0,
  }])),
}, null, 2) + "\n");
console.log(`dev 账本夹具生成完毕：${Object.keys(POOL).length} 条记录、${Object.keys(CASES).length} 个场景目录 → ${path.relative(ROOT, OUT)}`);
console.log("blob 摘要:", JSON.stringify(Object.fromEntries(Object.entries(BLOBS).map(([k, v]) => [k, v.slice(0, 12)]))));
console.log("记录 seq/id:", Object.values(POOL).map((r) => r.seq + ":" + r.kind + ":" + r.id).join(" "));
