#!/usr/bin/env node
// AHUA ahuav dev 夹具生成器（C5：secret<T> 污点流在 IR 上可判的那部分）
// 输入只用本席可读材料：conformance/dev/ahuav/graph/graph.base.ahuair.json（gen.mjs 产的规则层零诊断正例）
// 与 conformance/dev/ahuav/ledger/ 里已签好的反例闭合记录、dev 密钥注册表。
// 不写 conformance/held-out，不导入 tools/ahuac 的代码。
// 账本记录这里只新造「授权引用」一条（transition/subject_kind=change，cites=declassify grant id），
// 三摘要与签名口径按 schema/README.md 规则 13/14 独立实现一遍（不复用 tools/ahuav/evidence.mjs，免得生成与被测同一份代码）。
// 密钥沿用 gen-ledger.mjs 的种子派生 dev 密钥，故 keys.json 直接复用，不必重生成。
// 用法：node conformance/dev/ahuav/tools/gen-secret.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..", "..");
const OUT = path.join(ROOT, "conformance", "dev", "ahuav", "secret");
const BASE = path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");
const LED = path.join(ROOT, "conformance", "dev", "ahuav", "ledger");
const POLICY = "01K8Z3Q9V2J5N7X4M6P8R0T201";
const CONTRACT = "01K8Z3Q9V2J5N7X4M6P8R0T205";
const SINK_CAP = "01K8Z3Q9V2J5N7X4M6P8R0T202"; // cap.api：allow io+db，deny net
const IMPL = JSON.parse(fs.readFileSync(BASE, "utf8")).nodes.find((n) => n.id === "01K8Z3Q9V2J5N7X4M6P8R0T206").impl;
// 闭合反例用的两条记录（evidence + refuted_by）从 ledger 夹具里取，避免两处各签一份对不上的账本。
// 读进来还为一件事：新签的授权记录 prev_hash 要接在最后一条的 entry_hash 上（schema 的 prev_hash 不许全零）。
const CLOSE = ["ev_indep", "refuted"].map((n) => ({ name: n, rec: JSON.parse(fs.readFileSync(path.join(LED, n + ".ahualedger.json"), "utf8")) }));

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const jcs = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(jcs).join(",") + "]"
  : "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
// 节点 id / 授权 id 都由编号决定（授权记录要 cites 它，必须先知道 id 再构造负载）
const nid = (n) => "01KSECR3" + String(n).padStart(18, "0");
const gid = (n) => "01KGRANT" + String(n).padStart(18, "0");

// —— dev 密钥：与 gen-ledger.mjs 同一种子派生口径，指纹才对得上 keys.json ——
const PRIV_PREFIX = "302e020100300506032b657004220420";
function devKey(name) {
  const seed = sha(Buffer.from("ahuav-dev-" + name, "utf8"));
  const priv = crypto.createPrivateKey({ key: Buffer.from(PRIV_PREFIX + seed, "hex"), format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  return { priv, fingerprint: sha(spki.subarray(spki.length - 32)) };
}
const K = { warden: devKey("warden"), builder: devKey("builder") };
const KEYS = JSON.parse(fs.readFileSync(LED + "/keys.json", "utf8"));
const seatOf = (fp) => KEYS.keys[fp] || {};

function mkAuthRec(grantId, sink, o) {
  const payload = {
    subject_kind: "change", subject_id: grantId, from_state: "PROPOSED", to_state: "REVIEWED",
    reason: "dev 夹具：把 sink=" + sink + " 的 declassify 授权记进账本",
    timestamp: o.timestamp, nonce: "03030303030303030303030303030303",
    actor_key_fingerprint: K[o.actor].fingerprint,
    actor_role: seatOf(K[o.actor].fingerprint).role || "Builder",
    actor_seat: seatOf(K[o.actor].fingerprint).signer_id || "dev-builder",
    cites: grantId,
  };
  const rec = { ahua_ledger: "0.2", seq: o.seq, prev_hash: o.prev, id: nid(o.seq - 100 + 900), kind: "transition", payload };
  rec.payload_digest = sha(Buffer.from(jcs(payload), "utf8"));
  rec.record_digest = sha(Buffer.from(jcs({
    ahua_ledger: rec.ahua_ledger, seq: rec.seq, prev_hash: rec.prev_hash, id: rec.id, kind: rec.kind, payload_digest: rec.payload_digest,
  }), "utf8"));
  rec.signatures = o.signers.map((k) => {
    const fp = K[k].fingerprint, seat = seatOf(fp);
    const sig = { algorithm: "ed25519", key_fingerprint: fp, signer_kind: seat.signer_kind || "seat", signer_id: seat.signer_id || "dev-" + k };
    if (seat.role) sig.role = seat.role;
    sig.value = crypto.sign(null, Buffer.from(rec.record_digest, "hex"), K[k].priv).toString("base64");
    return sig;
  });
  const rest = {};
  for (const [k, v] of Object.entries(rec)) if (k !== "entry_hash") rest[k] = v;
  rec.entry_hash = sha(Buffer.from(jcs(rest), "utf8"));
  return rec;
}

const ty = (name, ...args) => ({ ty: "ref", name, ...(args.length ? { args } : {}) });
const secret = (t) => ty("secret", typeof t === "string" ? ty(t) : t);
const grant = (n, sink, until, scope) => ({
  id: gid(n), sink, purpose: "dev 夹具：把该 sink 的 reveal 授权给这条策略", scope: scope || ["audit-log"], valid_until: until,
});

// 一个变换节点：fixed 是自带出口效果，cap 决定能力允许的副作用
function transform(id, name, params, result, fixed, cap, depends) {
  return {
    id, kind: "Transform", name,
    interface: { params: params.map((p) => ({ name: p[0], type: p[1] })), result, effects: { fixed: fixed || [] } },
    contract: CONTRACT, capability: cap, impl: structuredClone(IMPL), depends: depends || [], calibration: [],
  };
}
// 无出口效果的能力：让「纯计算」夹具不被 cap.api 的 io/db 牵连出出口判定
const PURE_CAP = { id: nid(0), kind: "Capability", name: "cap.compute", allow: [{ effect: "gpu" }], deny: [] };

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, "ledger"), { recursive: true });

const base = JSON.parse(fs.readFileSync(BASE, "utf8"));
const START = base.nodes.length;

// —— 场景表：每个 case 一份图 + 可选一组账本记录 ——
// add: 追加的节点；grants: 写进图根 Policy 的 declassify_grants；auth: 授权账本记录的参数（null=不造）
// expect: 本席手写的期望（诊断码 + 落点 + 节点 id），由 tools/ahuav/tests/c5.test.mjs 逐条对账
const CASES = {};
function caseOf(dir, note, { add = [], grants = null, auth = null, expect = [] }) {
  const g = structuredClone(base);
  if (grants) g.nodes.find((n) => n.id === POLICY).declassify_grants = grants;
  const idxOf = new Map();
  add.forEach((node, k) => { g.nodes.push(node); idxOf.set(node.id, START + k); });
  CASES[dir] = { note, graph: g, grants, auth, expect, idxOf };
}

// 1) 不误抓：原样透传 secret（进也 secret、出也 secret），且能力无出口效果
caseOf("case-passthrough", "secret<string> 进、secret<string> 出、无出口效果 → 不构成 reveal，也不是键位/分布", {
  add: [PURE_CAP, transform(nid(1), "wrap_token", [["tok", secret("string")]], secret("string"), [], nid(0))],
  expect: [],
});
// 2) 不误抓：污点格只从 secret 起算，confidential 走 io 出口不在本层判
caseOf("case-below-secret", "confidential<string> 进、string 出、带 io 出口：低于 secret 一档，C5 不抓（分级泄漏另有口径）", {
  add: [transform(nid(2), "conf_to_pub", [["c", ty("confidential", ty("string"))]], ty("string"), ["io"], SINK_CAP)],
  expect: [],
});
// 3) uncertain 的参数位含 secret → 分布参数已不是「只知道区间」
caseOf("case-distribution", "uncertain<float, secret<float>>：含即提升，抓 E_SECRET_DISTRIBUTION", {
  add: [PURE_CAP, transform(nid(3), "est_score", [["q", ty("uncertain", ty("float"), secret("float"))]], secret("string"), [], nid(0))],
  expect: [["E_SECRET_DISTRIBUTION", "/interface/params/0/type/args", nid(3)]],
});
// 4) 容器键位放 secret（键可被枚举、进指标标签）
caseOf("case-container-key", "Map<secret<string>, user>：键位泄漏，抓 E_SECRET_CONTAINER_KEY", {
  add: [PURE_CAP, transform(nid(4), "cache_by_key", [["m", ty("Map", secret("string"), ty("user"))]], secret("string"), [], nid(0))],
  expect: [["E_SECRET_CONTAINER_KEY", "/interface/params/0/type/args/0", nid(4)]],
});
// 5) 嵌套两处同时犯：uncertain 里再套键位容器 → 两条码，证明递归到位
caseOf("case-nested-both", "uncertain<float, Record<secret<string>, user>>：分布 + 键位两条", {
  add: [PURE_CAP, transform(nid(5), "nested", [["m", ty("uncertain", ty("float"), ty("Record", secret("string"), ty("user")))]], secret("string"), [], nid(0))],
  expect: [["E_SECRET_DISTRIBUTION", "/interface/params/0/type/args", nid(5)],
    ["E_SECRET_CONTAINER_KEY", "/interface/params/0/type/args/1/args/0", nid(5)]],
});
// 6) 派生不消污点：上游产出 secret，本变换无 secret 入参却有出口效果
caseOf("case-derived-emit", "fetch_creds 产出 secret，log_event 只 depends 它并持有 io 出口 → E_SECRET_DERIVED_EMIT", {
  add: [PURE_CAP,
    transform(nid(6), "fetch_creds", [["ctx", ty("context")]], secret("string"), [], nid(0)),
    transform(nid(7), "log_event", [["msg", ty("string")]], ty("string"), ["io"], SINK_CAP, [nid(6)])],
  expect: [["E_SECRET_DERIVED_EMIT", "/depends", nid(7)]],
});
// 7) secret 入参 + net 出口（格式串/网络行是最常见外流面）
caseOf("case-format-string", "secret<string> 入参且被允许 net 出口 → E_SECRET_FORMAT_STRING（结果仍是 secret，不叠加 reveal）", {
  add: [transform(nid(8), "render_line", [["tok", secret("string")]], secret("string"), ["net"], SINK_CAP)],
  expect: [["E_SECRET_FORMAT_STRING", "/interface/params", nid(8)]],
});
// 8) fs_write 也算出口（映射到 artifact sink）
caseOf("case-fs-write-sink", "fixed 里只有 fs_write：仍是出口，抓 E_SECRET_FORMAT_STRING", {
  add: [transform(nid(9), "dump", [["tok", secret("string")]], secret("string"), ["fs_write"], SINK_CAP)],
  expect: [["E_SECRET_FORMAT_STRING", "/interface/params", nid(9)]],
});
// 9) 隐式 reveal，策略里根本没有授权
caseOf("case-reveal-no-grant", "secret<string> 进、string 出，策略无 declassify_grants → E_SECRET_REVEAL_UNSIGNED", {
  add: [PURE_CAP, transform(nid(10), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  expect: [["E_SECRET_REVEAL_UNSIGNED", "/interface/result", nid(10), "策略里没有覆盖 sink"]],
});
// 10) 有授权但这次没给账本：签名与有效期均未判（不可评 ≠ 通过）
caseOf("case-reveal-grant-no-ledger", "授权存在但本次 --ledger 缺失：Warden 签名与有效期均未判，仍出码", {
  add: [PURE_CAP, transform(nid(11), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  grants: [grant(1, "response", "2027-06-30")],
  expect: [["E_SECRET_REVEAL_UNSIGNED", "/interface/result", nid(11), "本次没有账本可查"]],
});
// 11) 授权的 sink 与出口不匹配（io 出口配 db 授权）
// 两条码是有意的：secret 入参 + 出口效果本身就是格式串/日志外流面，未授权 reveal 是它的另一面，不合并成一条。
caseOf("case-reveal-sink-mismatch", "出口是 io、授权只覆盖 db → 既报格式串出口也报无授权 reveal", {
  add: [PURE_CAP, transform(nid(12), "to_file", [["tok", secret("string")]], ty("string"), ["io"], nid(0))],
  grants: [grant(2, "db", "2027-06-30")],
  expect: [["E_SECRET_FORMAT_STRING", "/interface/params", nid(12)],
    ["E_SECRET_REVEAL_UNSIGNED", "/interface/result", nid(12), "sink（io/log）"]],
});
// 12) 授权已过期（账本最新时间戳晚于 valid_until）
caseOf("case-reveal-expired", "授权 valid_until 早于账本时间 → 过期", {
  add: [PURE_CAP, transform(nid(13), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  grants: [grant(3, "response", "2026-12-01")],
  auth: { seq: 102, actor: "warden", signers: ["warden"], timestamp: 1797672600000 },
  expect: [["E_SECRET_REVEAL_UNSIGNED", "/interface/result", nid(13), "已过期"]],
});
// 13) 授权记录没有 Warden 签名（Builder 自签）
caseOf("case-reveal-no-warden", "授权记录只有 Builder 签名 → 授权不生效", {
  add: [PURE_CAP, transform(nid(14), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  grants: [grant(4, "response", "2027-06-30")],
  auth: { seq: 103, actor: "builder", signers: ["builder"], timestamp: 1797672600000 },
  expect: [["E_SECRET_REVEAL_UNSIGNED", "/interface/result", nid(14), "没有 Warden 签名"]],
});
// 14) 授权记录自身被篡改（record_digest 事后改掉 → 绑定不过，等同没签）
caseOf("case-reveal-forged-auth", "签名后改掉授权记录的 record_digest → 绑定不过，授权不算", {
  add: [PURE_CAP, transform(nid(15), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  grants: [grant(5, "response", "2077-01-01")],
  auth: { seq: 104, actor: "warden", signers: ["warden"], timestamp: 1797672600000, tamper: true },
  expect: [["E_SECRET_REVEAL_UNSIGNED", "/interface/result", nid(15), "没有 Warden 签名且绑定成立"]],
});
// 15) 多条授权覆盖同一 sink：前一条过期、后一条成立 → 不该误抓
caseOf("case-reveal-multi-grant", "两条 response 授权，第一条已过期第二条成立且 Warden 签过 → 放行", {
  add: [PURE_CAP, transform(nid(16), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  grants: [grant(6, "response", "2026-12-01"), grant(7, "response", "2077-01-01")],
  auth: { seq: 105, actor: "warden", signers: ["warden"], timestamp: 1797672600000 },
  expect: [],
});
// 16) 正例：授权齐全（有效期在未来 + Warden 签名 + 账本记录绑定成立），反例也已闭合
caseOf("case-reveal-authorized", "完整成立的一条 reveal 链：授权在策略里、Warden 在账本里签过、反例已闭合 → 零诊断，退出 0", {
  add: [PURE_CAP, transform(nid(17), "to_public", [["tok", secret("string")]], ty("string"), [], nid(0))],
  grants: [grant(8, "response", "2077-01-01", ["masked_last4"])],
  auth: { seq: 106, actor: "warden", signers: ["warden"], timestamp: 1797672600000 },
  expect: [],
});

// —— 落盘：图、账本目录、CASES.json ——
// 具名 blob 直接复用 ledger 夹具的四个文件（evidence 记录点名的就是那四条摘要）
const BLOB_MAP = JSON.parse(fs.readFileSync(path.join(LED, "CASES.json"), "utf8")).blobs;
const manifest = { caliber: "", generated_by: "conformance/dev/ahuav/tools/gen-secret.mjs", blobs: BLOB_MAP, keys: "conformance/dev/ahuav/ledger/keys.json", cases: {} };
for (const [dir, spec] of Object.entries(CASES)) {
  const gfile = "graph." + dir.replace(/^case-/, "secret.") + ".ahuair.json";
  fs.writeFileSync(path.join(OUT, gfile), JSON.stringify(spec.graph, null, 2) + "\n");
  const ldir = spec.auth ? "ledger/" + dir : null;
  if (spec.auth) {
    fs.mkdirSync(path.join(OUT, ldir), { recursive: true });
    // 反例闭合的两条记录复用 ledger 夹具（同一把 dev 密钥、同一批具名 blob），C4 侧才不会报无关诊断
    for (const { name, rec } of CLOSE) fs.writeFileSync(path.join(OUT, ldir, name + ".ahualedger.json"), JSON.stringify(rec, null, 2) + "\n");
    for (const [gi, gr] of spec.grants.entries()) {
      // 多授权场景只签「应当生效」的那条：未签的那条按实现口径即授权不成立
      if (gi + 1 !== spec.grants.length) continue;
      const rec = mkAuthRec(gr.id, gr.sink, { ...spec.auth, prev: CLOSE[CLOSE.length - 1].rec.entry_hash });
      if (spec.auth.tamper) rec.record_digest = sha(Buffer.from("tampered:" + rec.id, "utf8"));
      fs.writeFileSync(path.join(OUT, ldir, "auth" + (gi + 1) + ".ahualedger.json"), JSON.stringify(rec, null, 2) + "\n");
    }
  }
  manifest.cases[dir] = {
    graph: gfile, note: spec.note, ledger: ldir,
    expect: spec.expect.map(([code, rel, node, must]) => ({ code, path: "/nodes/" + spec.idxOf.get(node) + rel, node, must_contain: must || null })),
    expect_exit: spec.expect.length ? 1 : 0,
  };
}
manifest.caliber = "C5 secret<T> 污点流场景台账。每个 case 一份图（graph.secret.*.ahuair.json，基于 graph.base 加节点，schema 层全部合法）" +
  "，需要账本的 case 另有 ledger/<case>/（含 ledger 夹具里的 ev_indep+refuted 两条闭合记录，加上本器新签的授权引用记录 auth*.ahualedger.json）。" +
  "跑法：ahuav check --doc ahuair <图> [--ledger <目录>] --keys <keys.json> --blob <摘要>=<文件>…（blob 复用 ledger/ 的四个文件）。" +
  "expect 是本席手写的期望（码、落点、节点 id、message 必含片段），实际输出由 tools/ahuav/tests/c5.test.mjs 逐条对账。" +
  "边界：E_SECRET_ARTIFACT_PATH / E_SECRET_EXCEPTION 锚在宿主实现体源码里（IR 只有 impl.blob 内容引用），本层不判、只记 NOT_MEASURED；" +
  "declassify_grants 的 scope 为空、valid_until 非法这类形状问题由 schema 层（C1）先拦，规则层这两支不可达，故不在此造例。";
fs.writeFileSync(path.join(OUT, "CASES.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("写出 " + Object.keys(CASES).length + " 例 C5 夹具到 conformance/dev/ahuav/secret/");
