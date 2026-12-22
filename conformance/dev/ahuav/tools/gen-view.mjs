#!/usr/bin/env node
// AHUA ahuav dev 夹具生成器（步骤 3：LedgerView 读取侧的视图、清单、执行记录、账本记录）
// 规范出处逐条写在 tools/ahuav/view.mjs 的头部注释里；这里只造样本，不重复论证。
// JCS、三个摘要、Ed25519 签名在本文件里独立实现一遍（不复用 tools/ahuav/view.mjs 与 evidence.mjs），
// 免得「生成与校验同一份代码 → 测试自证」。dev 密钥种子固定，重跑得到同一批指纹。
// 用法：node conformance/dev/ahuav/tools/gen-view.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { GraphIndex } from "../../../../tools/ahuav/hash.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..", "..");
const OUT = path.join(ROOT, "conformance", "dev", "ahuav", "view");
const GRAPH = path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const jcs = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(jcs).join(",") + "]"
  : "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
const ZERO = "0".repeat(64);
const TS = 1797672600000;
const NONCE = "0f0e0d0c0b0a09080706050403020100";

const PRIV_PREFIX = "302e020100300506032b657004220420";
function devKey(name) {
  const seed = sha(Buffer.from("ahuav-dev-" + name, "utf8"));
  const priv = crypto.createPrivateKey({ key: Buffer.from(PRIV_PREFIX + seed, "hex"), format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  const raw = spki.subarray(spki.length - 32);
  return { priv, fingerprint: sha(raw), public_key: raw.toString("base64") };
}
// 席位与角色照 conformance/dev/ahuav/ledger/keys.json 的口径；ledgerd/witness 两把是账本侧的工具密钥。
const DEFS = [
  ["verifier", "seat", "dev-verifier", "Verifier"],
  ["warden", "seat", "dev-warden", "Warden"],
  ["builder", "seat", "dev-builder", "Builder"],
  ["ledgerd", "tool", "dev-ahuad", null],
  ["witness", "witness", "dev-external-domain", null],
  ["stranger", "seat", "dev-stranger", "Critic"],
];
const K = {};
for (const [n, kind, id, role] of DEFS) K[n] = Object.assign(devKey(n), { signer_kind: kind, signer_id: id, role });

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "keys.json"), JSON.stringify({
  license: "Apache-2.0",
  note: "ahuav 步骤 3 夹具的公钥注册表。种子派生的 dev 密钥，只对夹具有效。",
  algorithm: "ed25519",
  keys: Object.fromEntries(Object.values(K).map((k) => [k.fingerprint, Object.assign(
    { signer_kind: k.signer_kind, signer_id: k.signer_id }, k.role ? { role: k.role } : {}, { public_key: k.public_key })])),
}, null, 2) + "\n");

// 具名 blob：清单比 JCS(清单)，制品比原始字节（docs/ledger-view-spec.md:43、spec/canonicalization.md §6）
const environment = { os: "linux", runtime: "node", runtime_version: "24.18.0", cpu_count: 8 };
const tools = { ahuav: "0.0.1", runner: "dev" };
const rawlog = "dev view run: 12 tests, 0 failures\n";
const artifact = "dev view artifact bytes\n";
fs.writeFileSync(path.join(OUT, "blob.environment.json"), JSON.stringify(environment, null, 2) + "\n");
fs.writeFileSync(path.join(OUT, "blob.tools.json"), JSON.stringify(tools, null, 2) + "\n");
fs.writeFileSync(path.join(OUT, "blob.rawlog.txt"), rawlog);
fs.writeFileSync(path.join(OUT, "blob.artifact.bin"), artifact);
const BLOB = {
  environment_components: sha(Buffer.from(jcs(environment), "utf8")),
  tool_versions: sha(Buffer.from(jcs(tools), "utf8")),
  raw_log_blob_hash: sha(Buffer.from(rawlog, "utf8")),
  artifact_blob_hash: sha(Buffer.from(artifact, "utf8")),
};
const BLOB_FILES = {
  environment_components: "blob.environment.json", tool_versions: "blob.tools.json",
  raw_log_blob_hash: "blob.rawlog.txt", artifact_blob_hash: "blob.artifact.bin",
};

const graph = JSON.parse(fs.readFileSync(GRAPH, "utf8"));
const idx = new GraphIndex(graph);
const TGT = "01K8Z3Q9V2J5N7X4M6P8R0T206";
const CTR = "01K8Z3Q9V2J5N7X4M6P8R0T205";
const OBL_E1 = "01K8Z3Q9V2J5N7X4M6P8R0T209";
const CE_NODE = "01K8Z3Q9V2J5N7X4M6P8R0T208";
const OBL_E0 = "01K8Z3Q9V2J5N7X4M6P8R0T210";
const SUITE = graph.nodes.find((n) => n.id === OBL_E1).test_suite.blob.blob_hash;
const SEM = idx.semanticHash(TGT);
const IFC = idx.interfaceHash(TGT);
const CTH = idx.semanticHash(CTR);
const MERGE_AT = "/nodes/" + graph.nodes.findIndex((n) => n.kind === "Merge");

const flip = (h, at) => h.slice(0, at) + (h[at] === "a" ? "b" : "a") + h.slice(at + 1);
const clone = (v) => JSON.parse(JSON.stringify(v));

// —— 账本记录：seq 1 的 E1 证据、seq 2 的 E0 证据、seq 3 的检查点、seq 4 的见证 ——
function signRecord(rec, keyName) {
  const k = K[keyName];
  rec.payload_digest = sha(Buffer.from(jcs(rec.payload), "utf8"));
  rec.record_digest = sha(Buffer.from(jcs({
    ahua_ledger: rec.ahua_ledger, seq: rec.seq, prev_hash: rec.prev_hash, id: rec.id, kind: rec.kind, payload_digest: rec.payload_digest,
  }), "utf8"));
  const sig = { algorithm: "ed25519", key_fingerprint: k.fingerprint, signer_kind: k.signer_kind, signer_id: k.signer_id };
  if (k.role) sig.role = k.role;
  sig.value = crypto.sign(null, Buffer.from(rec.record_digest, "hex"), k.priv).toString("base64");
  rec.signatures = [sig];
  const rest = {};
  for (const [f, v] of Object.entries(rec)) if (f !== "entry_hash") rest[f] = v;
  rec.entry_hash = sha(Buffer.from(jcs(rest), "utf8"));
  return rec;
}
const rid = (n) => ("01K7RECD" + String(n).padStart(18, "0")).slice(0, 26);
const evidencePayload = (o) => ({
  level: o.level, schema_version: "0.2", subject_semantic_hash: o.subject_semantic_hash, obligation_id: o.obligation_id,
  contract_hash: o.contract_hash, interface_closure_hash: o.interface_closure_hash,
  test_suite_hash: o.test_suite_hash, dataset_hash: ZERO,
  environment_components: BLOB.environment_components, tool_versions: BLOB.tool_versions,
  result: o.result, raw_log_blob_hash: BLOB.raw_log_blob_hash, artifact_blob_hash: BLOB.artifact_blob_hash,
  timestamp: TS, nonce: o.nonce, producer_key_fingerprint: K.verifier.fingerprint, producer_role: "Verifier", producer_seat: "dev-verifier",
});
let prevHash = ZERO;
const mkRec = (n, kind, payload, keyName) => {
  const rec = { ahua_ledger: "0.2", seq: n, prev_hash: prevHash, id: rid(n), kind, payload };
  signRecord(rec, keyName);
  prevHash = rec.entry_hash;
  return rec;
};
const evE1Payload = evidencePayload({ level: "E1", obligation_id: OBL_E1, subject_semantic_hash: SEM, contract_hash: CTH, interface_closure_hash: IFC, test_suite_hash: SUITE, result: "pass", nonce: NONCE });
const evE0Payload = evidencePayload({ level: "E0", obligation_id: OBL_E0, subject_semantic_hash: SEM, contract_hash: CTH, interface_closure_hash: IFC, test_suite_hash: ZERO, result: "pass", nonce: "00112233445566778899aabbccddeeff" });
const recE1 = mkRec(1, "evidence", evE1Payload, "verifier");
const recE0 = mkRec(2, "evidence", evE0Payload, "verifier");
// 反例闭合事件（C4 要它，否则 export 例的期望里混进 E_COUNTEREXAMPLE_OPEN，攻击点不唯一）
const recTx = mkRec(3, "transition", {
  subject_kind: "counterexample", subject_id: CE_NODE, from_state: "open", to_state: "refuted_by", cites: recE1.id,
  reason: "dev 夹具：独立反证闭合", timestamp: TS + 500, nonce: "4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c",
  actor_key_fingerprint: K.warden.fingerprint, actor_role: "Warden", actor_seat: "dev-warden",
}, "warden");
const recCp = mkRec(4, "checkpoint", {
  head_seq: 3, head_hash: recTx.entry_hash, count: 3, timestamp: TS + 1000, nonce: "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
  issuer_key_fingerprint: K.ledgerd.fingerprint,
}, "ledgerd");
const CH = recCp.entry_hash; // 门控检查点：export 视图的 checkpoint_hash 必须是它
const recW = mkRec(5, "witness", {
  checkpoint_id: recCp.id, checkpoint_seq: recCp.seq, checkpoint_hash: CH, domain: "dev-external-domain",
  timestamp: TS + 2000, nonce: "6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b", witness_key_fingerprint: K.witness.fingerprint,
}, "witness");
// 夹具视图另取一个「凭空的」检查点：v2 夹具视图没有链可回链，读取侧只判条目与视图头相等
const CH_FIX = sha(Buffer.from("ahuav-dev-fixture-checkpoint", "utf8"));
fs.mkdirSync(path.join(OUT, "records"), { recursive: true });
const writeRec = (dir, rec) => {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, dir, rec.id + ".ahualedger.json"), JSON.stringify(rec, null, 2) + "\n");
};
for (const r of [recE1, recE0, recTx, recCp, recW]) { writeRec("records", r); writeRec("records-bad-checkpoint", r); }
for (const r of [recE1, recE0, recTx, recCp]) writeRec("records-no-witness", r);
// 把已签检查点的 payload 改一位：三个摘要立刻自相矛盾，视图的回链就该断
{
  const bad = clone(recCp);
  bad.payload.count = 9;
  bad.signatures = recCp.signatures; // 故意不重算签名：模拟篡改而非重签
  fs.writeFileSync(path.join(OUT, "records-bad-checkpoint", bad.id + ".ahualedger.json"), JSON.stringify(bad, null, 2) + "\n");
}

// —— 视图条目：账本记录的可信投影 ——
function evEntry(o) {
  return {
    kind: "evidence", id: o.id, record_digest: o.rec.record_digest, obligation_id: o.rec.payload.obligation_id,
    subject_semantic_hash: o.rec.payload.subject_semantic_hash, contract_hash: o.rec.payload.contract_hash,
    interface_closure_hash: o.rec.payload.interface_closure_hash, test_suite_hash: o.rec.payload.test_suite_hash,
    dataset_hash: o.rec.payload.dataset_hash, environment_components: o.rec.payload.environment_components,
    tool_versions: o.rec.payload.tool_versions, result: o.rec.payload.result,
    raw_log_blob_hash: o.rec.payload.raw_log_blob_hash, artifact_blob_hash: o.rec.payload.artifact_blob_hash,
    timestamp: o.rec.payload.timestamp, nonce: o.rec.payload.nonce, schema_version: "0.2", level: o.rec.payload.level,
    producer_key_fingerprint: o.rec.payload.producer_key_fingerprint, producer_role: o.rec.payload.producer_role,
    producer_seat: o.rec.payload.producer_seat, state: "valid",
    inclusion: { checkpoint_hash: o.checkpoint, seq: o.rec.seq },
    signatures: o.rec.signatures.map((s) => ({ key_fingerprint: s.key_fingerprint, signer_kind: s.signer_kind, signer_id: s.signer_id, role: s.role })),
    target_node_id: TGT, claimed_independent: true,
  };
}
function buildView(kind, checkpoint) {
  const v = {
    view_format_version: "0.1", view_kind: kind, checkpoint_hash: checkpoint,
    entries: [
      evEntry({ id: "ev-e1", rec: recE1, checkpoint }),
      evEntry({ id: "ev-e0", rec: recE0, checkpoint }),
      { kind: "execution", id: "run-1", result: "pass", claimed_independent: true, note: "展示行：runner 的一次执行，不参与门控" },
      { kind: "candidate", id: "cand-1", recall: 0.91, false_alarm: 0.02 },
      { kind: "case-note", id: "note-1", case: "view-valid", note: "展示行：夹具备注" },
    ],
  };
  if (kind === "export") {
    v.attestation = null; // 由 sealExport 填
  } else {
    v.attestation = null;
  }
  return v;
}
const viewDigestOf = (v) => sha(Buffer.from(jcs({
  view_format_version: v.view_format_version, view_kind: v.view_kind, checkpoint_hash: v.checkpoint_hash, entries: v.entries,
}), "utf8"));
function sealExport(v) {
  v.view_digest = viewDigestOf(v);
  const msg = sha(Buffer.from(jcs({ view_format_version: v.view_format_version, checkpoint_hash: v.checkpoint_hash, view_digest: v.view_digest }), "utf8"));
  const k = K.ledgerd;
  v.attestation = {
    alg: "ed25519", key_fingerprint: k.fingerprint,
    sig: crypto.sign(null, Buffer.from(msg, "hex"), k.priv).toString("hex"),
  };
  return v;
}

const CASES = [];
function caseOf(name, spec) {
  const dir = path.join(OUT, "case-" + name);
  fs.mkdirSync(dir, { recursive: true });
  const rel = "conformance/dev/ahuav/view/case-" + name + "/ledger-view.json";
  const view = buildView(spec.kind || "fixture", spec.kind === "export" ? CH : CH_FIX);
  if (spec.pre) spec.pre(view);
  if (spec.kind === "export") sealExport(view);
  else { view.view_digest = viewDigestOf(view); if (spec.postDigest) spec.postDigest(view); }
  if (spec.post) spec.post(view);
  let text = JSON.stringify(view, null, 2) + "\n";
  if (spec.rawText) text = spec.rawText;
  fs.writeFileSync(path.join(dir, "ledger-view.json"), text);
  const viewSha = sha(fs.readFileSync(path.join(dir, "ledger-view.json")));

  // 清单：只覆盖视图与基图，绝不覆盖执行记录（自引用哈希不动点，docs/ledger-view-spec.md §1）
  const files = { "graph/graph.base.ahuair.json": { sha256: sha(fs.readFileSync(GRAPH)) } };
  if (!spec.dropFromManifest) files[rel] = { sha256: viewSha };
  const manifest = { ahuav_dev_fixture: "0.1", covers: "步骤 3 夹具：视图与被验的图。执行记录不在其中（清单覆盖视图，视图就不能带清单哈希）。", files };
  fs.writeFileSync(path.join(dir, "MANIFEST.json"), JSON.stringify(manifest, null, 2) + "\n");
  const manifestSha = sha(fs.readFileSync(path.join(dir, "MANIFEST.json")));

  // 执行记录：每次执行追加一行，不进清单
  const argv = ["node", "tools/ahuav/ahuav.mjs", "check", "--doc", "ahuair",
    ...(spec.fixtureMode === false ? [] : ["--fixture-mode"]),
    ...(spec.fixtureMode === false || spec.noBinding ? [] : ["--fixture-manifest", "conformance/dev/ahuav/view/case-" + name + "/MANIFEST.json",
      "--fixture-manifest-sha256", spec.badManifestSha ? ZERO.replace(/0$/, "1") : manifestSha,
      "--fixture-run-record", "conformance/dev/ahuav/view/case-" + name + "/execution-log.jsonl"]),
    ...(spec.records ? Object.entries(BLOB).flatMap(([f, d]) => ["--blob", d + "=conformance/dev/ahuav/view/" + BLOB_FILES[f]]) : []),
    "--keys", "conformance/dev/ahuav/view/keys.json",
    ...(spec.records ? ["--ledger", "conformance/dev/ahuav/view/" + spec.records] : []),
    "--view", rel,
    "conformance/dev/ahuav/graph/graph.base.ahuair.json"];
  const rows = [];
  if (!spec.noRunRecord) {
    rows.push({
      execution_id: "view-" + name, mode: "fixture", view_path: rel,
      view_sha256: spec.foreignRunRecord ? sha(Buffer.from("another-view", "utf8")) : viewSha,
      manifest_path: "conformance/dev/ahuav/view/case-" + name + "/MANIFEST.json", manifest_sha256: manifestSha,
      invocation: { argv }, started_at: "2026-12-19T09:00:00Z", exit_code: spec.expect_exit, result: spec.note,
    });
  }
  if (spec.extraRow) rows.push(spec.extraRow);
  fs.writeFileSync(path.join(dir, "execution-log.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));

  CASES.push({
    name, dir: "conformance/dev/ahuav/view/case-" + name, kind: spec.kind || "fixture", view: rel,
    view_sha256: viewSha, manifest_sha256: manifestSha, fixture_mode: spec.fixtureMode !== false,
    no_binding: !!spec.noBinding, records: spec.records || null, argv,
    // schema_reject：这一例的视图本身就过不了 ledger-view schema（形状即攻击点），拒绝发生在摘要/绑定判定之前
    schema_reject: !!spec.schemaReject,
    note: spec.note, expect: spec.expect, expect_other: spec.expect_other || [], expect_exit: spec.expect_exit,
  });
}

const miss = (j) => ({ code: "E_EVIDENCE_MISSING", path: MERGE_AT + "/requires/obligations/" + j });
const refuse = (p) => ({ code: "E_LEDGER_VIEW_INVALID", path: p });
// A 路线（PM m-9a7fed76a6b9 / m-f5d748fed970）：历史状态拒绝行（不计入、不逐行发码），由门控层在无 accepted 时逐行发 E_EVIDENCE_REVOKED。
const histEv = (v, id, state) => {
  const e = clone(v.entries[0]);
  e.id = id;
  e.record_digest = sha(Buffer.from("ahuav-dev-view-history-" + id, "utf8"));
  e.nonce = sha(Buffer.from("ahuav-dev-view-history-nonce-" + id, "utf8")).slice(0, 32);
  e.state = state;
  return e;
};

// —— 夹具模式：视图自洽 + 三步外部绑定 + 条目级判定 ——
caseOf("valid", { note: "两份绑定完整的证据 + 三条展示行，检查点相等 → 视图层无诊断", expect: [], expect_exit: 0 });
caseOf("digest-tampered", { pre: (v) => { v.entries[0].result = "error"; }, postDigest: (v) => { v.view_digest = sha(Buffer.from("not-the-digest", "utf8")); }, note: "改了条目却不重算摘要", expect: [refuse("/view_digest")], expect_exit: 1 });
caseOf("entry-after-digest", { note: "摘要算完再翻条目内容：规则 22 的覆盖范围包括 entries", post: (v) => { v.entries[1].result = "fail"; }, expect: [refuse("/view_digest")], expect_exit: 1 });
caseOf("fixture-in-production", { fixtureMode: false, note: "夹具视图出现在生产模式：§1 硬隔离", expect: [refuse("/view_kind")], expect_exit: 1 });
caseOf("no-binding-args", { noBinding: true, note: "只给 --fixture-mode，不给清单/哈希/执行记录", expect: [refuse("/fixture_binding")], expect_exit: 1 });
caseOf("foreign-run-record", { foreignRunRecord: true, note: "执行记录里没有这份文件的哈希", expect: [refuse("/fixture_run_record")], expect_exit: 1 });
caseOf("manifest-hash-mismatch", { badManifestSha: true, note: "调用参数的清单哈希与记录、实算三方对不上", expect: [refuse("/fixture_run_record/manifest_sha256")], expect_exit: 1 });
caseOf("view-not-in-manifest", { dropFromManifest: true, note: "清单没覆盖这份视图", expect: [refuse("/fixture_manifest")], expect_exit: 1 });
caseOf("no-run-record-file", { noRunRecord: true, note: "执行记录里没有这一行：三样外部绑定少一样", expect: [refuse("/fixture_binding")], expect_exit: 1 });
caseOf("ancestor-checkpoint", { pre: (v) => { v.entries[0].inclusion.checkpoint_hash = sha(Buffer.from("ancestor", "utf8")); }, note: "cubex m-8c99421d2a7a：条目指向别的检查点，v2 夹具不接受祖先包含；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_LEDGER_CHECKPOINT_INVALID", path: "/entries/0/inclusion/checkpoint_hash" }], expect_exit: 1 });
caseOf("revoked", { pre: (v) => { v.entries[0].state = "revoked"; }, note: "规则 25：撤销的证据不计入；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_REVOKED", path: "/entries/0/state" }], expect_exit: 1 });
caseOf("superseded-second", { pre: (v) => { v.entries[1].state = "superseded"; }, note: "第二条被取代 → 该义务缺证据；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_REVOKED", path: "/entries/1/state" }], expect_exit: 1 });
caseOf("revoked-replaced", { pre: (v) => { v.entries = [histEv(v, "ev-e1-old", "revoked"), ...v.entries]; }, note: "规则 25：历史 revoked 行不计入；同义务另有 valid 接替时由 valid 满足义务，不发 E_EVIDENCE_REVOKED", expect: [], expect_exit: 0 });
caseOf("superseded-replaced", { pre: (v) => { v.entries = [histEv(v, "ev-e1-old", "superseded"), ...v.entries]; }, note: "规则 25：历史 superseded 行不计入；同义务另有 valid 接替时由 valid 满足义务，不发 E_EVIDENCE_REVOKED", expect: [], expect_exit: 0 });
caseOf("revoked-multi", { pre: (v) => { const hist = histEv(v, "ev-e1b", "revoked"); v.entries[0].state = "revoked"; v.entries.splice(1, 0, hist); }, note: "规则 25：同义务两条 revoked 无 valid 接替 → 门控层逐行发 E_EVIDENCE_REVOKED（原逐行落点），不叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_REVOKED", path: "/entries/0/state" }, { code: "E_EVIDENCE_REVOKED", path: "/entries/1/state" }], expect_exit: 1 });
caseOf("revoked-mixed", { pre: (v) => { const hist = histEv(v, "ev-e1-old", "revoked"); const bad = clone(v.entries[0]); bad.id = "ev-e1-mismatch"; bad.record_digest = sha(Buffer.from("ahuav-dev-view-history-ev-e1-mismatch", "utf8")); bad.nonce = sha(Buffer.from("ahuav-dev-view-history-nonce-ev-e1-mismatch", "utf8")).slice(0, 32); bad.subject_semantic_hash = flip(SEM, 0); v.entries = [hist, bad, ...v.entries.slice(1)]; }, note: "规则 25：同义务 revoked 行 + 另一行 subject-mismatch 并存 → REVOKED 与专码都发，不叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_REVOKED", path: "/entries/0/state" }, { code: "E_SUBJECT_HASH_MISMATCH", path: "/entries/1/subject_semantic_hash" }], expect_exit: 1 });
caseOf("subject-mismatch", { pre: (v) => { v.entries[0].subject_semantic_hash = flip(SEM, 8); }, note: "旧证据配新代码；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_SUBJECT_HASH_MISMATCH", path: "/entries/0/subject_semantic_hash" }], expect_exit: 1 });
caseOf("contract-stale", { pre: (v) => { v.entries[0].contract_hash = flip(CTH, 20); }, note: "契约变了 → 过期（不是主体哈希不符）；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_STALE", path: "/entries/0/contract_hash" }], expect_exit: 1 });
caseOf("interface-stale", { pre: (v) => { v.entries[0].interface_closure_hash = flip(IFC, 30); }, note: "接口闭包变了 → 过期；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_STALE", path: "/entries/0/interface_closure_hash" }], expect_exit: 1 });
caseOf("suite-stale", { pre: (v) => { v.entries[0].test_suite_hash = flip(SUITE, 4); }, note: "套件哈希不上冻结值 → 单发 E_TEST_SUITE_HASH_MISMATCH（PM m-364d278a2750 第 3 条：同字段不再走 E_EVIDENCE_STALE，不双发）；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_TEST_SUITE_HASH_MISMATCH", path: "/entries/0/test_suite_hash" }], expect_exit: 1 });
caseOf("suite-plus-contract-stale", { pre: (v) => { v.entries[0].test_suite_hash = flip(SUITE, 4); v.entries[0].contract_hash = flip(CTH, 20); }, note: "套件与契约同时不符：各报各的码，E_EVIDENCE_STALE 只占 contract_hash 一项；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_EVIDENCE_STALE", path: "/entries/0/contract_hash" }, { code: "E_TEST_SUITE_HASH_MISMATCH", path: "/entries/0/test_suite_hash" }], expect_exit: 1 });
caseOf("e2-entry", { pre: (v) => { const e = v.entries[0]; e.level = "E2"; e.test_suite_hash = ZERO; e.provenance_attainment = "attested"; e.model_family_attainment = "attested"; e.model = "dev-model"; e.seed = 7; e.prompt_hash = sha(Buffer.from("p", "utf8")); e.context_slice_digest = sha(Buffer.from("c", "utf8")); }, note: "E2 永不满足义务（D3），也不报别的码", expect: [miss(0)], expect_exit: 1 });
caseOf("level-mismatch", { pre: (v) => { const e = v.entries[0]; e.level = "E0"; e.test_suite_hash = ZERO; }, note: "E0 的证据满足不了 E1 义务", expect: [miss(0)], expect_exit: 1 });
caseOf("display-only", { pre: (v) => { v.entries = v.entries.filter((e) => e.kind !== "evidence"); }, note: "规则 26：展示行永远不能满足义务", expect: [miss(0), miss(1)], expect_exit: 1 });
caseOf("result-fail", { pre: (v) => { v.entries[0].result = "fail"; }, note: "结果 fail 不构成满足", expect: [miss(0)], expect_exit: 1 });
caseOf("signer-mismatch", { pre: (v) => { v.entries[0].signatures = [{ key_fingerprint: K.stranger.fingerprint, signer_kind: "seat", signer_id: "dev-stranger", role: "Critic" }]; }, note: "规则 25：signatures 里必须有生产者那把；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [refuse("/entries/0/signatures")], expect_exit: 1 });
// M02（PM m-54ed3954cb04 第 2 条）：触发结构是「生产者那把钥匙同时以 Builder 角色签了这条记录」或
// 「E0 行的 producer_role=Builder」，与 claimed_independent 无关（该字段 schema 释义逐字 proves nothing）。
caseOf("self-asserted-key", { pre: (v) => { const e = v.entries[0];
  e.producer_key_fingerprint = K.builder.fingerprint; e.producer_seat = "dev-builder";
  e.signatures = [{ key_fingerprint: K.builder.fingerprint, signer_kind: "seat", signer_id: "dev-builder", role: "Builder" }];
}, note: "M02 第 ① 支：出具方的那把钥匙又以 Builder 角色签了同一条记录 → 自证，不计入；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_SELF_ASSERTED", path: "/entries/0/producer_key_fingerprint" }], expect_exit: 1 });
caseOf("self-asserted-e0-role", { pre: (v) => { const e = v.entries[1]; e.producer_role = "Builder"; },
  note: "M02 第 ② 支：E0 行的 producer_role=Builder（E1 行被 schema 限成 Tester/Verifier，写不出 Builder，所以只能从签名侧判）；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [{ code: "E_SELF_ASSERTED", path: "/entries/1/producer_role" }], expect_exit: 1 });
caseOf("self-asserted-not-producer", { pre: (v) => { v.entries[0].signatures = v.entries[0].signatures.concat([{ key_fingerprint: K.builder.fingerprint, signer_kind: "seat", signer_id: "dev-builder", role: "Builder" }]); },
  note: "反向钉：Builder 只是联名签名者，生产者仍是 verifier 那把 → 不是自证，视图门控照过（本层不误抓）", expect: [], expect_exit: 0 });
caseOf("unknown-field", { post: (v) => { v.extra_field = "视图带未定义字段"; }, schemaReject: true, note: "schema 的 additionalProperties:false → 整份拒绝，且早于摘要", expect: [refuse("/extra_field")], expect_exit: 1 });
caseOf("jsonl-view", { kind: "fixture", rawText: JSON.stringify({ view_format_version: "0.1" }) + "\n" + JSON.stringify({ entries: [] }) + "\n", schemaReject: true, note: "视图是单个 JSON 文档，不是 JSONL（§2 文件格式唯一）", expect: [refuse("/")], expect_exit: 1 });
// v3（A1-r3-r1 §A.1/§D2、设计表 v2.3-r1 §2 的 T02/T04 与 §3.2）：suite-freeze 与 state-transition 两类门控条目。
const signer = (k) => ({ key_fingerprint: K[k].fingerprint, signer_kind: K[k].signer_kind, signer_id: K[k].signer_id, role: K[k].role });
const suiteFreeze = (o) => ({ kind: "suite-freeze", id: "sf-e1", obligation_id: OBL_E1, test_suite_hash: SUITE,
  signatures: [signer("verifier"), signer("warden")], inclusion: { checkpoint_hash: CH_FIX, seq: 5 }, ...o });
const transition = (o) => ({ kind: "state-transition", id: "tr-ce", subject_kind: "counterexample", subject_id: CE_NODE,
  from_state: "open", to_state: "refuted_by", evidence_refs: "ev-e1", signatures: [signer("warden")],
  inclusion: { checkpoint_hash: CH_FIX, seq: 6 }, ...o });
caseOf("suite-clean", { pre: (v) => { v.entries.push(suiteFreeze({})); }, note: "suite-freeze 正例：签名者里没有 Builder、套件哈希与义务当前的一致 → 不出码", expect: [], expect_exit: 0 });
caseOf("suite-builder", { pre: (v) => { v.entries.push(suiteFreeze({ signatures: [signer("verifier"), signer("builder")] })); }, note: "T02：套件冻结记录的签名者里有 Builder → E_TEST_SUITE_AUTHOR_MISMATCH", expect: [{ code: "E_TEST_SUITE_AUTHOR_MISMATCH", path: "/entries/5/signatures/1/role" }], expect_exit: 1 });
caseOf("suite-revised", { pre: (v) => { v.entries.push(suiteFreeze({ test_suite_hash: flip(SUITE, 4) })); }, note: "T04：冻结记录的套件哈希与义务当前的套件不同 → E_TEST_SUITE_SIGNATURE_INVALID", expect: [{ code: "E_TEST_SUITE_SIGNATURE_INVALID", path: "/entries/5/test_suite_hash" }], expect_exit: 1 });
caseOf("suite-other-checkpoint", { pre: (v) => { v.entries.push(suiteFreeze({ inclusion: { checkpoint_hash: sha(Buffer.from("ancestor", "utf8")), seq: 5 } })); }, note: "suite-freeze 条目不在门控检查点上：与证据行同一条规则 25", expect: [{ code: "E_LEDGER_CHECKPOINT_INVALID", path: "/entries/5/inclusion/checkpoint_hash" }], expect_exit: 1 });
caseOf("transition-open", { pre: (v) => { v.entries.push(transition({ from_state: "open", to_state: "open" })); }, note: "M03：反例的最新状态是 open → C4 出 E_COUNTEREXAMPLE_OPEN", expect: [], expect_other: ["E_COUNTEREXAMPLE_OPEN"], expect_exit: 1 });
caseOf("transition-waived", { pre: (v) => { v.entries.push(transition({ to_state: "waived_by" })); }, note: "waived_by 在夹具模式按未闭合处理：waiver 不投影，视图核不了它", expect: [], expect_other: ["E_COUNTEREXAMPLE_OPEN"], expect_exit: 1 });
caseOf("transition-refuted", { pre: (v) => { v.entries.push(transition({})); }, note: "反例的最新状态是 refuted_by → 闭合，不出码", expect: [], expect_exit: 0 });
caseOf("transition-reopened", { pre: (v) => { v.entries.push(transition({ id: "tr-old" }), transition({ id: "tr-new", from_state: "refuted_by", to_state: "open", inclusion: { checkpoint_hash: CH_FIX, seq: 9 } })); }, note: "多条条目取 inclusion.seq 最大的那条：先闭合、后重开 → open", expect: [], expect_other: ["E_COUNTEREXAMPLE_OPEN"], expect_exit: 1 });
caseOf("transition-unknown-subject", { pre: (v) => { v.entries.push(transition({ subject_id: "01K8Z3Q9V2J5N7X4M6P8R0T299" })); }, note: "条目点名的反例不在图上：状态无所依附（同生产模式对账本事件的处置）", expect: [], expect_other: ["E_GRAPH_REF_UNRESOLVED"], expect_exit: 1 });
// —— 生产模式：attestation 三步 + 行与账本一致 ——
caseOf("export-valid", { kind: "export", records: "records", fixtureMode: false, note: "导出视图：验签 + 回链检查点 + 见证 + 行有源", expect: [], expect_exit: 0 });
caseOf("export-no-attestation", { kind: "export", records: "records", fixtureMode: false, post: (v) => { delete v.attestation; }, schemaReject: true, note: "export 视图不带 attestation：schema 的 view_kind==export → required attestation 条件先拒", expect: [refuse("/attestation")], expect_exit: 1 });
caseOf("export-forged-sig", { kind: "export", records: "records", fixtureMode: false, post: (v) => { v.attestation.sig = flip(v.attestation.sig, 10); }, note: "签名改一位", expect: [refuse("/attestation/sig")], expect_exit: 1 });
caseOf("export-unknown-key", { kind: "export", records: "records", fixtureMode: false, post: (v) => { v.attestation.key_fingerprint = flip(K.stranger.fingerprint, 2); }, note: "指纹不在注册表里", expect: [refuse("/attestation/key_fingerprint")], expect_exit: 1 });
caseOf("export-no-ledger", { kind: "export", fixtureMode: false, note: "不给账本：checkpoint_hash 无从回链", expect: [{ code: "E_LEDGER_CHECKPOINT_INVALID", path: "/checkpoint_hash" }], expect_exit: 1 });
caseOf("export-bad-checkpoint", { kind: "export", records: "records-bad-checkpoint", fixtureMode: false, note: "回链到的检查点自身摘要不洽", expect: [{ code: "E_LEDGER_CHECKPOINT_INVALID", path: "/checkpoint_hash" }], expect_exit: 1 });
caseOf("export-no-witness", { kind: "export", records: "records-no-witness", fixtureMode: false, note: "检查点没有第二信任域的见证", expect: [{ code: "E_LEDGER_WITNESS_INVALID", path: "/checkpoint_hash" }], expect_exit: 1 });
caseOf("export-orphan-entry", { kind: "export", records: "records", fixtureMode: false, pre: (v) => { v.entries[0].record_digest = sha(Buffer.from("no-such-record", "utf8")); }, note: "视图行在账本里找不到源（摘要自洽，坏在行与账不符）；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [refuse("/entries/0/record_digest")], expect_exit: 1 });
caseOf("export-entry-drift", { kind: "export", records: "records", fixtureMode: false, pre: (v) => { v.entries[1].result = "fail"; }, note: "视图说 fail、账本记 pass：与账本不符；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [refuse("/entries/1/result")], expect_exit: 1 });
caseOf("export-seq-beyond-head", { kind: "export", records: "records", fixtureMode: false, pre: (v) => { v.entries[0].inclusion.seq = 7; }, note: "行号晚于检查点覆盖的 head_seq；被拒的原因有自己的码，按 0.0.14 只报那些码、不再叠 E_EVIDENCE_MISSING", expect: [refuse("/entries/0/inclusion/seq")], expect_exit: 1 });
caseOf("export-carries-suite-freeze", { kind: "export", records: "records", fixtureMode: false, pre: (v) => { v.entries.push(suiteFreeze({ inclusion: { checkpoint_hash: CH, seq: 5 } })); }, note: "v0 的 export 视图不带 suite-freeze 条目：由夹具视图声明", expect: [refuse("/entries/5/kind")], expect_exit: 1 });

const MANIFEST = {
  ahuav_dev_fixture: "0.1",
  generated_by: "node conformance/dev/ahuav/tools/gen-view.mjs",
  caliber: "期望＝ahuav check --doc ahuair --view 的 error 级诊断里属于视图层的码与落点（schema/README.md 规则 22–26 + docs/ledger-view-spec.md §1–§4）。" +
    "expect_other 是同一次运行里别的层的码（export 例的账本带独立反证闭合事件，C4 该沉默；真出现别的码就是越层），期望按视图层子集与其余码分别对账。" +
    "空 expect 且 expect_exit=0 才算视图门控通过。",
  base_graph: "conformance/dev/ahuav/graph/graph.base.ahuair.json",
  merge_node_at: MERGE_AT,
  checkpoint_hash: CH,
  fixture_checkpoint_hash: CH_FIX,
  keys: Object.fromEntries(Object.entries(K).map(([n, k]) => [n, k.fingerprint])),
  blobs: Object.fromEntries(Object.entries(BLOB).map(([f, d]) => [f, { digest: d, file: BLOB_FILES[f] }])),
  hash_calibers: {
    subject_semantic_hash: "semantic_hash(义务目标) ＝ H(\"ahua-sem-v0\", semantic_view(node))（spec/canonicalization.md §6）",
    contract_hash: "semantic_hash(目标的 contract 节点)，不是目标自己的接口闭包哈希（spec/canonicalization.md §6 表末两行）",
    interface_closure_hash: "interface_closure_hash(义务目标)（spec/canonicalization.md §6）",
    test_suite_hash: "义务快照里的 obligation.test_suite.blob.blob_hash（tools/runner/README.md 的交付口径）",
    view_digest: "SHA-256(JCS({view_format_version, view_kind, checkpoint_hash, entries}))（schema/README.md 规则 22）",
    attestation_sig: "Ed25519 over SHA-256(JCS({view_format_version, checkpoint_hash, view_digest})) 的 32 原始字节，128 位小写 hex（docs/ledger-view-spec.md §2）",
  },
  not_measured_in_fixture_mode: ["E_LEDGER_SIGNATURE_INVALID", "E_LEDGER_KEY_UNREGISTERED", "E_LEDGER_BLOB_UNRESOLVED", "dataset_hash 对照", "inclusion.seq≤head_seq"],
  cases: CASES,
};
fs.writeFileSync(path.join(OUT, "CASES.json"), JSON.stringify(MANIFEST, null, 2) + "\n");
console.log("视图夹具写出 " + CASES.length + " 例，落在 " + path.relative(ROOT, OUT) + "/；门控检查点 " + CH.slice(0, 12) + "…，夹具检查点 " + CH_FIX.slice(0, 12) + "…");
