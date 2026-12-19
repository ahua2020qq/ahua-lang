#!/usr/bin/env node
// AHUA ahuav：账本记录绑定层（C3 的一手实现：证据是否真的存在、有效、未伪造）
// 依据：schema/README.md 规则 13（三个摘要各自的覆盖范围）、规则 14（签名绑定与注册表口径）；
//       spec/0.2-draft.md:77（evidence_digest = payload_digest = SHA-256(JCS(evidence_payload))，签名对象是 record_digest）；
//       docs/decision-plan-v0.2.md:121（签名负载字段清单）与 D3（身份＝公钥指纹，每席一钥）。
// 链连续性、检查点包含关系、witness、新鲜度要整条链才判，留给步骤 3（ledger-view 门控）。
// 零依赖：只用 node:crypto 与本目录的 jcs.mjs。不导入 tools/ahuac 的任何代码。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { jcs } from "./jcs.mjs";

const shaHex = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
// 32 字节原始 Ed25519 公钥 → SPKI DER（SEC1 prefix + raw key）。keys.json 的 public_key 是原始 32 字节的 base64。
const SPKI_ED25519 = "302a300506032b6570032100";

export function fingerprintOf(publicKeyB64) {
  return shaHex(Buffer.from(publicKeyB64, "base64"));
}

export function verifyEd25519(publicKeyB64, message, signatureB64) {
  try {
    const der = SPKI_ED25519 + Buffer.from(publicKeyB64, "base64").toString("hex");
    const key = crypto.createPublicKey({ key: Buffer.from(der, "hex"), format: "der", type: "spki" });
    return crypto.verify(null, message, key, Buffer.from(signatureB64, "base64"));
  } catch { return false; }
}

export function payloadDigest(payload) { return shaHex(Buffer.from(jcs(payload), "utf8")); }
export function recordDigest(rec) {
  return shaHex(Buffer.from(jcs({
    ahua_ledger: rec.ahua_ledger, seq: rec.seq, prev_hash: rec.prev_hash,
    id: rec.id, kind: rec.kind, payload_digest: rec.payload_digest,
  }), "utf8"));
}
export function entryHash(rec) {
  const rest = {};
  for (const [k, v] of Object.entries(rec)) if (k !== "entry_hash") rest[k] = v;
  return shaHex(Buffer.from(jcs(rest), "utf8"));
}

function mk(code, at, node, expected, actual, hint) {
  return { code, severity: "error", kind: "hint", message: `${code} ${at}：${actual}`,
    node: node || null, path: at, expected, actual, hint, fixable: false,
    patch_template: null, privileged_action: null, verified_on: null };
}

export function loadKeys(file) {
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  return { algorithm: doc.algorithm, keys: doc.keys || {}, byId: new Map(Object.entries(doc.keys || {}).map(([fp, v]) => [fp, v])) };
}

// 一条记录能判的绑定：三个摘要自洽、签名对 record_digest 验过、注册表口径一致、具名 blob 重哈希相符。
// notes（可选）{attrMismatch:[]} 收「签名自报身份与注册表不符」：规则 14 的口径是「以注册表为准」，
// 没有为这种自报矛盾规定 error 码（E_LEDGER_KEY_UNREGISTERED 说的是密钥未登记），所以这里不 FAIL，
// 只让 CLI 在 stderr 如实声明并按注册表口径处理。examples/ledger-v0/ledger.valid-e1 正是这种样本。
export function checkLedgerRecord(rec, keys, blobs, notes) {
  const out = [];
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return out;
  const pd = payloadDigest(rec.payload);
  const rd = recordDigest(rec);
  const eh = entryHash(rec);
  // 摘要不符时后续验签必然失败，但那是同一条伪造的两面；只报最先坏的那一条，避免把一件事拆成三告。
  if (typeof rec.payload_digest !== "string" || rec.payload_digest !== pd) {
    out.push(mk("E_LEDGER_CHAIN_BROKEN", "/payload_digest", rec.id, pd, String(rec.payload_digest),
      "规则 13：payload_digest = SHA-256(JCS(payload))，改负载必须重算摘要"));
    return out;
  }
  if (typeof rec.record_digest !== "string" || rec.record_digest !== rd) {
    out.push(mk("E_LEDGER_CHAIN_BROKEN", "/record_digest", rec.id, rd, String(rec.record_digest),
      "规则 13：record_digest 只盖 {ahua_ledger, seq, prev_hash, id, kind, payload_digest} 六字段"));
    return out;
  }
  if (typeof rec.entry_hash !== "string" || rec.entry_hash !== eh) {
    out.push(mk("E_LEDGER_CHAIN_BROKEN", "/entry_hash", rec.id, eh, String(rec.entry_hash),
      "规则 13：entry_hash = SHA-256(JCS(去掉 entry_hash 的整条记录))，下一行的 prev_hash 等于它"));
  }
  const msg = Buffer.from(rd, "hex");
  const sigs = Array.isArray(rec.signatures) ? rec.signatures : [];
  if (!sigs.length) out.push(mk("E_LEDGER_SIGNATURE_INVALID", "/signatures", rec.id, "至少一条对 record_digest 的签名", "没有签名", "规则 14"));
  const signed = new Set();
  sigs.forEach((s, i) => {
    const at = "/signatures/" + i;
    if (!s || typeof s.key_fingerprint !== "string") { out.push(mk("E_LEDGER_KEY_UNREGISTERED", at, rec.id, "注册表里的密钥指纹", String(s && s.key_fingerprint), "规则 14")); return; }
    const reg = keys.byId.get(s.key_fingerprint);
    if (!reg) {
      out.push(mk("E_LEDGER_KEY_UNREGISTERED", at + "/key_fingerprint", rec.id, "密钥已在注册表登记", s.key_fingerprint + " 不在 " + Object.keys(keys.keys).length + " 把登记密钥里",
        "规则 14：身份只认注册表，未登记密钥的签名一律无效"));
      return;
    }
    // 注册表口径优先：自报的席位/角色与注册表不符，就是拿别的身份的名义呈现同一条签名（D3 每席一钥）。
    for (const f of ["signer_kind", "signer_id", "role"]) {
      if (s[f] !== undefined && s[f] !== reg[f]) {
        notes && notes.attrMismatch && notes.attrMismatch.push(`${at}/${f}: 自报 ${String(s[f])} / 注册表 ${reg[f]}`);
      }
    }
    if (fingerprintOf(reg.public_key) !== s.key_fingerprint) {
      out.push(mk("E_LEDGER_KEY_UNREGISTERED", at + "/key_fingerprint", rec.id, s.key_fingerprint,
        "注册表里该指纹的公钥重算指纹不符", "D3：身份＝公钥指纹，注册表本身被改过"));
      return;
    }
    if (!verifyEd25519(reg.public_key, msg, s.value)) {
      out.push(mk("E_LEDGER_SIGNATURE_INVALID", at + "/value", rec.id, "对 record_digest " + rd.slice(0, 12) + "… 的 Ed25519 验签通过", "验签失败",
        "规则 14：签名盖住行号、前驱、记录 id、种类与负载摘要，挪行或换负载必失效"));
      return;
    }
    signed.add(s.key_fingerprint);
  });
  const p = rec.payload || {};
  // 一条签名都没验过时不再追报「负载点名的签发人没签」：那是同一条伪造的第二面（与摘要不符同理，别把一件事拆成两告）。
  if (signed.size) {
    for (const f of ["issuer_key_fingerprint", "producer_key_fingerprint", "actor_key_fingerprint"]) {
      if (typeof p[f] === "string" && !signed.has(p[f])) {
        out.push(mk("E_LEDGER_SIGNATURE_INVALID", "/payload/" + f, rec.id, "该指纹出现在 signatures 里且验签通过", p[f] + " 没有对应有效签名",
          "规则 14：负载点名的签发人必须真的签了这条记录"));
      }
    }
  }
  if (rec.kind === "checkpoint" && p.issuer_key_fingerprint && keys.byId.has(p.issuer_key_fingerprint)) {
    const reg = keys.byId.get(p.issuer_key_fingerprint);
    if (reg.signer_kind !== "tool") {
      out.push(mk("E_LEDGER_CHECKPOINT_INVALID", "/payload/issuer_key_fingerprint", rec.id, "signer_kind = tool（账本工具密钥）",
        reg.signer_kind + "/" + reg.signer_id, "规则 17：只有注册登记的账本工具密钥签的检查点有效"));
    }
  }
  // 具名 blob 重哈希（规则 15：记录点名的环境清单、工具清单、原始日志、制品四个 blob 必须能按摘要取回并重算一致，
  // 取不回、对不上，或清单不是扁平对象，记录按 unresolved 处理，不能满足任何义务）。
  // 摘要口径分两类，一手依据：docs/ledger-view-spec.md:43（清单 = JCS 摘要）与 spec/canonicalization.md:143
  //（`blob_hash = SHA-256(制品的原始字节)`，raw_log/artifact 属制品类）。
  for (const [field, digest, caliber] of [
    ["environment_components", p.environment_components, "jcs"],
    ["tool_versions", p.tool_versions, "jcs"],
    ["raw_log_blob_hash", p.raw_log_blob_hash, "raw"],
    ["artifact_blob_hash", p.artifact_blob_hash, "raw"]]) {
    if (typeof digest !== "string") continue;
    const file = blobs && blobs.get(digest);
    if (/^0{64}$/.test(digest)) {
      out.push(mk("E_LEDGER_BLOB_UNRESOLVED", "/payload/" + field, rec.id, caliber === "jcs" ? "清单 blob 的 JCS 摘要" : "制品 blob 的原始字节摘要", "全零哨兵",
        "规则 15 / ledger-view §3：blob 摘要不能用 64 个 0 顶替，缺摘要按 unresolved fail-closed"));
      continue;
    }
    if (!file) {
      out.push(mk("E_LEDGER_BLOB_UNRESOLVED", "/payload/" + field, rec.id, digest.slice(0, 12) + "… 对应的 blob 文件", "没给 --blob 映射，取不回",
        "规则 15：具名 blob 必须按摘要取回并重算；不可评不是通过"));
      continue;
    }
    let buf;
    try { buf = fs.readFileSync(file); } catch (e) {
      out.push(mk("E_LEDGER_BLOB_UNRESOLVED", "/payload/" + field, rec.id, digest, path.basename(file) + " 读不到：" + e.message,
        "记录按摘要点名的 blob 必须取得到"));
      continue;
    }
    let got;
    if (caliber === "jcs") {
      let obj;
      try { obj = JSON.parse(buf.toString("utf8")); } catch (e) {
        out.push(mk("E_LEDGER_BLOB_UNRESOLVED", "/payload/" + field, rec.id, "可解析的 JSON 清单", "不是合法 JSON：" + e.message,
          "清单 blob 要能按 JCS 规范化后重算摘要"));
        continue;
      }
      const bad = flatManifestError(obj);
      if (bad) {
        out.push(mk("E_LEDGER_BLOB_UNRESOLVED", "/payload/" + field, rec.id, "字符串与整数构成的平坦对象", bad,
          "注册表 E_LEDGER_BLOB_UNRESOLVED 的口径：清单不是平坦对象即视为不可解析"));
        continue;
      }
      got = shaHex(Buffer.from(jcs(obj), "utf8"));
    } else got = shaHex(buf);
    if (got !== digest) {
      out.push(mk("E_LEDGER_BLOB_UNRESOLVED", "/payload/" + field, rec.id, digest, got,
        `规则：blob 按 ${caliber === "jcs" ? "JCS(清单)" : "原始字节"} 重算的摘要要等于记录里写的那个`));
    }
  }
  return out;
}

// 清单 blob 的形状（一手依据：diagnostics.json 里 E_LEDGER_BLOB_UNRESOLVED 的 "not a flat object of strings and integers"）
function flatManifestError(obj) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return "顶层不是对象";
  const keys = Object.keys(obj);
  if (!keys.length) return "空清单";
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string") continue;
    if (typeof v === "number" && Number.isInteger(v)) continue;
    return `${k} 的值不是字符串或整数`;
  }
  return null;
}

export const EVIDENCE_LAYER = { payloadDigest, recordDigest, entryHash, fingerprintOf, verifyEd25519, checkLedgerRecord, loadKeys };
export default EVIDENCE_LAYER;
