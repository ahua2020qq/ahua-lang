// AHUA ahuav：LedgerView 读取侧（步骤 3）
// 一手依据：schema/README.md 的读取方规则 22–26（逐条：view_digest 重算、export 的 attestation 三步、
// fixture 的三步外部绑定、证据行的包含/状态/身份/逐一哈希比较、展示行永不满足义务）、
// docs/ledger-view-spec.md v0.3.3 §1–§4（夹具/生产硬隔离、裸视图不作生产输入、错误码分工）、
// docs/ledger-view-spec.md:34（cubex m-8c99421d2a7a：v2 fixture 只接受 inclusion.checkpoint_hash === header.checkpoint_hash，
// 不得凭 seq 或视图自称接受祖先包含）、docs/ledger-view-field-conventions.md §2/§3/§6（执行记录形状、校验链、fixture 模式验证边界）、
// spec/canonicalization.md §6（contract_hash＝semantic_hash(目标的 contract 节点)、subject_semantic_hash＝semantic_hash(目标节点)）、
// tools/runner/README.md:38 与 src/report.ts:68（test_suite_hash＝图里 Obligation.test_suite.blob.blob_hash，runner 交付口径）、
// schema/diagnostics.json 的 E_LEDGER_VIEW_INVALID / E_LEDGER_CHECKPOINT_INVALID / E_EVIDENCE_REVOKED /
// E_SUBJECT_HASH_MISMATCH / E_EVIDENCE_STALE / E_EVIDENCE_MISSING 六条码释义。
// 夹具模式明确不做的四件事（PM 裁决，docs/ledger-view-field-conventions.md:57）：条目级 record_digest/Ed25519 验签、
// 密钥注册表解析、规则 15 的四个 blob 取回重算、seq ≤ 检查点 head_seq（v2 fixture 视图里没有 checkpoint 记录）。
// 这四支记 NOT_MEASURED，不算通过；也不得仅因缺 payload/blob 就报 E_LEDGER_BLOB_UNRESOLVED 或签名错误。
import crypto from "node:crypto";
import { jcs } from "./jcs.mjs";
import { GraphIndex } from "./hash.mjs";
import { fingerprintOf, verifyEd25519, checkLedgerRecord } from "./evidence.mjs";
import { withSuppress } from "./rules.mjs";

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const HEX64 = /^[0-9a-f]{64}$/;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export const VIEW_CODES = ["E_LEDGER_VIEW_INVALID", "E_LEDGER_CHECKPOINT_INVALID", "E_EVIDENCE_REVOKED",
  "E_SUBJECT_HASH_MISMATCH", "E_EVIDENCE_STALE", "E_TEST_SUITE_HASH_MISMATCH", "E_SELF_ASSERTED", "E_EVIDENCE_MISSING", "E_LEDGER_WITNESS_INVALID",
  "E_TEST_SUITE_AUTHOR_MISMATCH", "E_TEST_SUITE_SIGNATURE_INVALID", "E_QUORUM_INSUFFICIENT"];
// 夹具模式明确不判的四支（PM 裁决，docs/ledger-view-field-conventions.md §6）。名字与被跳过的注册表码一一对应，方便对账：
//   E_LEDGER_SIGNATURE_INVALID／E_LEDGER_KEY_UNREGISTERED：视图只投影绑定字段与签名者标识，不带原始 ledger payload 与签名原始字节，
//     record_digest 验签与注册表解析无从执行；
//   E_LEDGER_BLOB_UNRESOLVED：规则 15 的四个 blob 取回重算要 blob 本体，MANIFEST 只覆盖 graph/patch/ledger-view/expected；
//   dataset_hash 对照：ahuair 的 Obligation 只有 target/level/check/test_suite（schema/ahuair.schema.json#/$defs/obligation），
//     IR 里没有任何数据集引用可比，所以 E_EVIDENCE_STALE 的数据集那一支在读取侧判不到。
export const VIEW_NOT_MEASURED = ["E_LEDGER_SIGNATURE_INVALID", "E_LEDGER_KEY_UNREGISTERED", "E_LEDGER_BLOB_UNRESOLVED", "dataset_hash 对照"];
// inclusion.seq ≤ 检查点 head_seq 同样判不到：v2 夹具视图不带 checkpoint 记录，读不到 head_seq（cubex m-8c99421d2a7a）。
export const VIEW_SEQ_NOT_MEASURED = "inclusion.seq≤head_seq（v2 夹具视图没有 checkpoint 记录，读不到 head_seq）";
// T01 行（设计表 v2.3-r1 §3.1 归并表；PM m-7afdfed32d24「差异仅由 suite hash 引起时抑制 stale；T01 suppress 行保留」）：
// 套件那一支原先报 E_EVIDENCE_STALE，自 PM m-364d278a2750 第 3 条起由 E_TEST_SUITE_HASH_MISMATCH 单发（同一字段绝不双发）。
// 被顶掉的那个码照表写进诊断明细的 suppress 字段，不静默丢；契约 / 接口闭包的 stale 不受影响，照发自己的码。
const SUITE_STALE_HELD = [{ code: "E_EVIDENCE_STALE", field: "test_suite_hash",
  why: "套件那一支原先报 E_EVIDENCE_STALE，自 PM m-364d278a2750 第 3 条起由本码单发（同一字段绝不双发）" }];

function mk(code, path, node, expected, actual, hint) {
  return {
    code, severity: "error", kind: "hint",
    message: code + " " + path + "：" + actual,
    // ahuadiag 的 node 只能是 ULID 或 null（schema/ahuadiag.schema.json#/$defs/diagnostic.properties.node）；
    // 视图条目的 id 是 1–64 位任意字符串，不是节点 id，直接塞进去会让自产诊断件不合 schema。
    node: node && ULID.test(String(node)) ? String(node) : null, path, expected, actual, hint,
    fixable: false, patch_template: null, privileged_action: null, verified_on: null,
  };
}

// 视图摘要与导出签名的口径都写死在 docs/ledger-view-spec.md §2 与 schema/README.md 的视图段
export function viewDigest(view) {
  return sha(Buffer.from(jcs({
    view_format_version: view.view_format_version, view_kind: view.view_kind,
    checkpoint_hash: view.checkpoint_hash, entries: view.entries,
  }), "utf8"));
}
export function attestationMessage(view) {
  return sha(Buffer.from(jcs({
    view_format_version: view.view_format_version, checkpoint_hash: view.checkpoint_hash, view_digest: view.view_digest,
  }), "utf8"));
}

// 逐条证据行的接受判定。返回 {ok, at, hits, reason}：hits 是该行自己触发的诊断，reason 是它不计入门控的原因。
// 视图行必须与账本记录一致的那些字段（schema/ahualedger.schema.json 的 evidence_payload 与
// schema/ledger-view.schema.json 的 evidence_entry 的交集；state/inclusion 不在此列：状态由 transition 推导，包含关系由检查点给出）。
const BIND_FIELDS = ["obligation_id", "subject_semantic_hash", "contract_hash", "interface_closure_hash",
  "test_suite_hash", "dataset_hash", "environment_components", "tool_versions", "result",
  "raw_log_blob_hash", "artifact_blob_hash", "timestamp", "nonce", "schema_version", "level",
  "producer_key_fingerprint", "producer_role", "producer_seat"];

  // 不计入的分支标签（A1-r3-r1 §D2，PM m-39fb7b883563 第 4 项）：按义务分桶之后只按标签判，不读图层诊断，也不靠 hits 反推。
  //   view_code：这一行自己带了码，hits 已经进了 out；
  //   c2_covered：义务的目标节点不在图上，由 C2 出码（rules.mjs:84-85 登记 /target → :444 逐节点 checkRefs → :122）；
  //   missing_fallback：E2、等级不符、result 不是 pass 三支没有自己的码，由 E_EVIDENCE_MISSING 兜底（注册表 0.0.14-seed 释义）；
  //   state_not_counted：state 为 revoked / superseded 的历史证据行不计入，且不在逐行阶段发码；待门控层 checkMergeObligations 按义务判定——
  //     同义务只要存在 accepted 的 valid 证据就不发码；无 accepted 时由该分支保存的 stateHit 逐行发出 E_EVIDENCE_REVOKED（原 /entries/<i>/state 落点）。
  //   ignored：obligation_id 不是图上的义务，视图行零诊断、不进桶；Merge 点名了不存在的义务时由 C2 rules.mjs:101 出码。
  const reject = (branch, hits, reason, extra) => Object.assign({ ok: false, hits, reason, branch }, extra || {});
function judgeEntry(g, idx, e, at, byId, mode, headSeq, recById, o) {
  const hits = [];
  const obl = byId.get(e.obligation_id);
  const target = obl ? byId.get(obl.target) : null;
  // 归属节点：target_node_id 是可选的展示/索引字段（schema/README.md 视图段），其次落到义务点名的目标节点。
  // 视图条目自身的 id 是 1–64 位任意字符串，不是节点 ULID，落不进诊断件的 node 字段。
  const who = e.target_node_id || (obl && obl.target) || e.obligation_id || null;
  // cubex m-8c99421d2a7a：v2 fixture 视图没有 checkpoint 链，只接受与门控 checkpoint 同一条的证据
  if (!e.inclusion || e.inclusion.checkpoint_hash !== g.viewCheckpoint) {
    hits.push(mk("E_LEDGER_CHECKPOINT_INVALID", at + "/inclusion/checkpoint_hash", who,
      "inclusion.checkpoint_hash 等于视图头部的 checkpoint_hash（同一门控检查点）",
      "该条目写的是 " + String(e.inclusion && e.inclusion.checkpoint_hash).slice(0, 12) + "…，门控在 " + String(g.viewCheckpoint).slice(0, 12) + "…",
      mode === "fixture"
        ? "v2 夹具视图没有可验的祖先包含证明，按不可验证处理（不得凭 seq 接受）；要判祖先包含等 ahuad 导出 checkpoint_chain"
        : "证据必须包含于门控指定的检查点，不能用「最近检查点」替代（docs/ledger-view-spec.md §2 逐字）"));
    return reject("view_code", hits, "不在这个检查点上");
  }
  // 规则 25：inclusion.seq 不得晚于检查点的 head_seq。只有生产模式回链到已验签的 checkpoint 记录才读得到 head_seq；
  // 夹具模式没有 checkpoint 记录，这一支落进 VIEW_SEQ_NOT_MEASURED。
  if (typeof headSeq === "number" && e.inclusion.seq > headSeq) {
    hits.push(mk("E_LEDGER_VIEW_INVALID", at + "/inclusion/seq", who,
      "inclusion.seq ≤ 门控检查点覆盖的 head_seq＝" + headSeq,
      "该行自称排在 " + e.inclusion.seq + "，晚于检查点的头部",
      "规则 25：证据行晚于门控检查点就是还没被覆盖，不能算这份检查点上的证据"));
    return reject("view_code", hits, "行号晚于检查点头");
  }
  // 生产模式的第二道：这一行必须是账本里那条记录的投影。E_LEDGER_VIEW_INVALID 的释义逐字包含
  // "an evidence entry does not say what the ledger says at the checkpoint it names"。
  // 夹具模式没有 ledger payload（docs/ledger-view-field-conventions.md §6），这一支跳过 = NOT_MEASURED。
  if (recById) {
    const rec = recById.get(e.record_digest);
    if (!rec) {
      hits.push(mk("E_LEDGER_VIEW_INVALID", at + "/record_digest", who,
        "账本里有一条 record_digest＝" + String(e.record_digest).slice(0, 12) + "… 的记录，视图行是它的投影",
        "给的账本记录里没有这条 record_digest",
        "规则 23：视图是账本的投影，不是账本；无源行不能当证据"));
      return reject("view_code", hits, "视图行在账本里没有对应记录");
    }
    const p = rec.payload || {};
    const drift = BIND_FIELDS.filter((f) => p[f] !== undefined && e[f] !== undefined && p[f] !== e[f]);
    if (drift.length) {
      hits.push(mk("E_LEDGER_VIEW_INVALID", at + "/" + drift[0], who,
        "视图行的 " + drift.join(" / ") + " 与账本记录 " + rec.id + " 的负载逐一相符",
        "视图与账本不符：" + drift.join(" / "),
        "E_LEDGER_VIEW_INVALID 释义：证据行与检查点上的账本不符，整份视图拒绝"));
      return reject("view_code", hits, "视图行与账本记录不符");
    }
    // 生产模式的第三道（6c 与 ahuad 冒烟实测出的漏口）：视图行所引的那条账本记录本身要过 C3 的绑定判定。
    // 记录点名的四个 blob 取不回、重算不符，记录就是 unresolved，不能满足义务（schema/README.md 规则 15、
    // tools/ahuad/README.md「默认处置 9」：不给 blob 库时每条证据都报 unresolved，fail-closed）；
    // 记录的三摘要与签名同样要核（规则 13/14）。ahuad 的 verify-view 一向如此（tools/ahuad/cli.ts:406 把
    // checkBlobs 硬开成 true），本层原先只在 checkpoint / witness 两行上调它，证据行漏判＝fail-open。
    const recBad = checkLedgerRecord(rec, o.keys, o.blobs, { attrMismatch: [] }).filter((d) => d.severity === "error");
    if (recBad.length) {
      for (const d of recBad) {
        hits.push(mk(d.code, at + d.path, who, String(d.expected), String(d.actual),
          "视图行 " + at + " 引的账本记录 " + rec.id + " 本身不合：" + String(d.hint)));
      }
      return reject("view_code", hits, "视图行的账本记录本身不合（" + recBad[0].code + "）");
    }
  }
  if (e.state !== "valid") {
    return reject("state_not_counted", [], "状态 " + e.state, {
      stateHit: mk("E_EVIDENCE_REVOKED", at + "/state", who, "state 为 valid",
        "该证据在视图所述检查点上 state=" + String(e.state),
        "规则 25：revoked / superseded 不计入；被撤销的证据不能满足义务"),
    });
  }
  // M02（PM m-54ed3954cb04 第 2 条）：证据由它本该核验的那一方自证 → 永不计入。两个 IR 读得出的形态：
  // ① 生产密钥同时以 Builder 角色签了这条记录；② E0 行的 producer_role＝Builder（E1 行写不出 Builder，只能从签名侧判）。
  // 给了注册表（--keys）时以注册表里的密钥角色为准：视图自报的角色只是投影、可以写反，自报或注册表任一说是 Builder 就算
  //（PM m-260426c3817b 第 1 条）；没有注册表时只按视图自报判。判据不看 claimed_independent——
  // schema/ledger-view.schema.json 的该字段释义逐字 "Self-reported. Independence is derived from keys, seats and the runner trust domain; this field proves nothing."
  const regRole = (fp) => (o.keys && o.keys.byId && typeof fp === "string" ? (o.keys.byId.get(fp) || {}).role : undefined);
  const saysBuilder = (role, fp) => role === "Builder" || regRole(fp) === "Builder";
  const builderKeys = new Set((Array.isArray(e.signatures) ? e.signatures : []).filter((s) => s && saysBuilder(s.role, s.key_fingerprint)).map((s) => s.key_fingerprint));
  const bySig = builderKeys.has(e.producer_key_fingerprint), byRole = e.level === "E0" && saysBuilder(e.producer_role, e.producer_key_fingerprint);
  if (bySig || byRole) {
    const selfSaid = byRole && e.producer_role === "Builder"; hits.push(mk("E_SELF_ASSERTED", at + (selfSaid ? "/producer_role" : "/producer_key_fingerprint"), who,
      "出具证据的一方不得是证据所要核验的那一方（实现者不能自证自己的实现）",
      selfSaid ? "E0 行的 producer_role＝Builder：实现者自己出具的基础证据" : regRole(e.producer_key_fingerprint) === "Builder" ? "注册表里生产密钥 " + String(e.producer_key_fingerprint).slice(0, 12) +
        "… 的角色是 Builder（视图自报 producer_role＝" + String(e.producer_role) + "）：实现者自己出具的 evidence" : "生产密钥 " + String(e.producer_key_fingerprint).slice(0, 12) + "… 同时以 Builder 角色签了这条记录",
      "注册表 E_SELF_ASSERTED 逐字：Evidence for an obligation is asserted by the very party it is supposed to check. It never counts toward the obligation." +
        "（触发结构按 PM m-54ed3954cb04 第 2 条，不以 claimed_independent 为判据）"));
    return reject("view_code", hits, "证据由被核验方自证（E_SELF_ASSERTED）");
  }
  // M07（PM m-44430e0cf28d 最终裁定、m-1cbdd549829c 修正；设计表 v2.3-r1 §2 M07）：quorum 要的是相互独立的签名。只看本条证据行的 signatures[]，两种形态任一命中就不计入：
  // ① 一钥两角——同一 key_fingerprint 的签名自报了两个及以上不同的角色（rawRole：直接看 signatures[].role，不被注册表归一）；② 同一主体身兼 Builder 与 Verifier——同一个非空 signer_id 的有效角色（effRole）里有 Builder 也有 Verifier。
  // effRole：钥匙在注册表里登记了就只认注册表的角色——非空字符串才用，role 是 null / 缺失 / 空串 / 不是字符串都算解析不出（记 null），不回退自报；没给注册表或钥匙未登记才回退自报。
  // 解析不出角色的签名不进对应集合，同键同角色重复不算。排在 M02 之后：生产密钥自己以 Builder 签的行先由上面记 E_SELF_ASSERTED（单行先到先得，不双发）。
  const rawRole = (s) => (typeof s.role === "string" && s.role ? s.role : null);
  const regOf = (s) => (o.keys && o.keys.byId && typeof s.key_fingerprint === "string" ? o.keys.byId.get(s.key_fingerprint) : undefined);
  const effRole = (s) => { const r = regOf(s); return r === undefined ? rawRole(s) : typeof (r && r.role) === "string" && r.role ? r.role : null; };
  const rolesOfKey = new Map(), rolesOfSigner = new Map();
  for (const s of (Array.isArray(e.signatures) ? e.signatures : [])) {
    if (!s || typeof s !== "object") continue;
    const add = (map, k, role) => {
      if (role === null || typeof k !== "string" || !k) return;
      if (!map.has(k)) map.set(k, []);
      if (!map.get(k).some((x) => x.role === role)) map.get(k).push({ role, fp: s.key_fingerprint });
    };
    add(rolesOfKey, s.key_fingerprint, rawRole(s));
    add(rolesOfSigner, s.signer_id, effRole(s));
  }
  const faults = [];
  for (const [fp, list] of rolesOfKey) if (list.length >= 2) faults.push("密钥 " + String(fp).slice(0, 12) + "… 自报以 " + list.map((x) => x.role).join("、") + " 的角色签了这条记录");
  for (const [id, list] of rolesOfSigner) {
    const b = list.find((x) => x.role === "Builder"), v = list.find((x) => x.role === "Verifier");
    if (b && v) faults.push("主体 " + id + " 同时以 Builder（密钥 " + String(b.fp).slice(0, 12) + "…）与 Verifier（密钥 " + String(v.fp).slice(0, 12) + "…）出现");
  }
  if (faults.length) {
    hits.push(mk("E_QUORUM_INSUFFICIENT", at + "/signatures", who,
      "同一主体不得身兼 Builder 与 Verifier，同一把钥匙不得签两个角（quorum 要的是相互独立的签名）", faults.join("；"),
      "注册表 E_QUORUM_INSUFFICIENT 逐字：The merge lacks the signatures its risk tier requires, or one subject holds several roles: " +
        "Builder equals Verifier, or one key signs for two roles.（只按本条证据行的 signatures[] 判：一钥两角看签名自报的角色，身兼两角看有效角色——注册表优先、未登记才用自报；补丁步 replace_subgraph 那一支另见 rules.mjs）"));
    return reject("view_code", hits, "同一主体或同一密钥身兼多角（quorum 不足）");
  }
  if (!obl || obl.kind !== "Obligation") return reject("ignored", hits, "obligation_id 不在被验证的图上（该引用由 C2 出码）");
  if (!target) return reject("c2_covered", hits, "义务的目标节点不在图上（该引用由 C2 出码）");
  if (e.level === "E2") return reject("missing_fallback", hits, "E2 不得使义务变为 satisfied（规则 15/D3）");
  if (e.level !== obl.level) return reject("missing_fallback", hits, "等级 " + e.level + " 与义务的 " + obl.level + " 不符");
  // 规则 25 的逐一比较。四个哈希里读取侧判得到三个：subject / contract / interface closure，加义务快照里的 test_suite。
  // dataset_hash 判不到——ahuair 的 Obligation 没有数据集引用（schema/ahuair.schema.json#/$defs/obligation），见 VIEW_NOT_MEASURED。
  const sem = idx.semanticHash(obl.target);
  if (e.subject_semantic_hash !== sem) {
    hits.push(mk("E_SUBJECT_HASH_MISMATCH", at + "/subject_semantic_hash", who,
      "当前目标的 semantic_hash ＝ " + sem.slice(0, 12) + "…", e.subject_semantic_hash,
      "E_SUBJECT_HASH_MISMATCH 释义：证据绑的目标语义哈希与正在验证的这份不同＝旧证据配新代码"));
  }
  const stale = [];
  const contract = target.kind === "Transform" ? byId.get(target.contract) : null;
  if (contract && e.contract_hash !== idx.semanticHash(contract.id)) stale.push("contract_hash");
  // 只有目标带接口（Transform）时才比接口闭包哈希：没有接口就复算不出可比对象，别在坏引用上叠码。
  if (target.interface && e.interface_closure_hash !== idx.interfaceHash(obl.target)) stale.push("interface_closure_hash");
  const suiteHash = obl.test_suite && obl.test_suite.blob ? obl.test_suite.blob.blob_hash : null;
  // 套件哈希单独立码（PM m-364d278a2750 第 3 条）：注册表给这一支的释义比 E_EVIDENCE_STALE 更可操作——
  // 「交给 runner 的套件哈希不上冻结值，套件不执行」。同一个字段绝不双发：
  // test_suite_hash 只出 E_TEST_SUITE_HASH_MISMATCH，contract / interface closure 仍走 E_EVIDENCE_STALE。
  const suiteMismatch = suiteHash !== null && e.test_suite_hash !== suiteHash ? suiteHash : null;
  if (stale.length) {
    hits.push(mk("E_EVIDENCE_STALE", at + "/" + stale[0], who,
      "证据的 " + stale.join(" / ") + " 与当前目标及义务快照逐一相等",
      stale.join(" / ") + " 与当前图不符：证据过期，必须重跑",
      "E_EVIDENCE_STALE 释义：契约、测试套件、数据集或执行相关环境变了，证据就过期。" +
        "其中测试套件那一支自 PM m-364d278a2750 第 3 条起改由 E_TEST_SUITE_HASH_MISMATCH 单发，本码不再管它"));
  }
  if (suiteMismatch !== null) {
    hits.push(withSuppress(mk("E_TEST_SUITE_HASH_MISMATCH", at + "/test_suite_hash", who,
      "证据的 test_suite_hash ＝ 义务快照冻结的套件 blob " + suiteMismatch.slice(0, 12) + "…", e.test_suite_hash,
      "注册表 E_TEST_SUITE_HASH_MISMATCH 逐字：The test suite offered to the runner does not hash to the " +
        "frozen test_suite_hash. The suite is not executed.（套件由 Specifier 在 Builder 看到义务前冻结，" +
        "B15：runner 永不接受被测方交来的套件文件）"), SUITE_STALE_HELD));
  }
  if (hits.length) return reject("view_code", hits, "绑定哈希与当前图不符");
  // environment_components / tool_versions / 两个 blob 摘要：夹具模式只判「存在且非零」（schema 已保证），取回重算 NOT_MEASURED
  if (e.result !== "pass") return reject("missing_fallback", hits, "结果 " + e.result + "，不构成满足");
  if (!Array.isArray(e.signatures) || !e.signatures.some((s) => s && s.key_fingerprint === e.producer_key_fingerprint)) {
    hits.push(mk("E_LEDGER_VIEW_INVALID", at + "/signatures", who,
      "signatures 里带有 producer_key_fingerprint 那一把（规则 25）",
      "签名清单里没有生产者的那把指纹，身份无从落到注册表上",
      "视图整份拒绝：这一行不能算证据"));
    return reject("view_code", hits, "签名与生产者指纹不符");
  }
  return { ok: true, hits, reason: "", branch: "accepted" };
}

  // 门控：图上每个 Merge 的 requires.obligations 都要在视图里有一条被接受且匹配的证据。
  // E_EVIDENCE_MISSING 按义务判、四支写死（A1-r3-r1 §A.1，注册表 0.0.14-seed 释义）：
  //   1. 有被接受的行 → 不发；2. 零条点名 → 发；
  //   3. 有点名、都不计入，其中任一条的拒绝原因有自己的码 → 只发那些码，不发本码；
  //      - view_code 的码已由 judgeEntry 在逐行阶段送进 out；
  //      - state_not_counted（revoked/superseded 历史行）的码在此处按义务判定：该义务无 accepted 时，逐行发出保存的 stateHit（E_EVIDENCE_REVOKED，原 /entries/<i>/state 落点）；
  // 4. 有点名、都不计入，原因全都没有自己的码（E2 / 等级不符 / result 不是 pass）→ 发本码，不记 NOT_MEASURED，不零码通过。
  // 第 3 支按桶内的分支标签判，不读 C2 的诊断；c2_covered（义务的目标不在图上，C2 已出码）同样不发本码。
  function checkMergeObligations(out, g, byId, accepted, skipped) {
    const nodes = g.nodes;
    const emittedState = new Set(); // 同一义务被多个 Merge 点名时，状态拒绝行的 E_EVIDENCE_REVOKED 也只逐行发一次

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n || n.kind !== "Merge") continue;
      const req = (n.requires && n.requires.obligations) || [];
      req.forEach((oid, j) => {
        const obl = byId.get(oid);
        if (!obl || obl.kind !== "Obligation") return; // 引用不成立归 C2（rules.mjs:101）
        if (accepted.some((a) => a.obligation_id === oid)) return;
        const bucket = skipped.filter((s) => s.obligation_id === oid);
        const stateRows = bucket.filter((s) => s.branch === "state_not_counted" && s.stateHit);
        if (stateRows.length) {
          if (!emittedState.has(oid)) {
            for (const s of stateRows) out.push(s.stateHit);
            emittedState.add(oid);
          }
          return;
        }
        if (bucket.some((s) => s.branch === "view_code" || s.branch === "c2_covered")) return;
        const why = bucket.map((s) => s.reason);
        out.push(mk("E_EVIDENCE_MISSING", "/nodes/" + i + "/requires/obligations/" + j, n.id,
          "该义务在门控检查点上有一条被接受的有效证据（valid、同检查点、绑定哈希逐一相符、结果为 pass）",
          why.length ? "视图里点名该义务的 " + why.length + " 条证据全部不计入，而且不计入的原因都没有自己的码：" + why.join("；")
            : "视图里没有任何点名该义务的证据行",
          "注册表 0.0.14 释义：合并要求一个没有可计入证据的义务；点名了但不计入的行，原因有自己的码时只报那些码，不报本码"));
      });
    }
  }

  // suite-freeze 条目（T02 / T04，设计表 v2.3-r1 §2 与 §6②）：签名者里有 Builder → E_TEST_SUITE_AUTHOR_MISMATCH；
  // 条目的 test_suite_hash 与义务当前的套件哈希不同 → E_TEST_SUITE_SIGNATURE_INVALID。
  // 「修订套件须由非前作作者签署」这第三条单份视图判不了（读不到前作作者），本层不判，CLI 在 stderr 声明（PM m-4ae13582bd83）。
  function checkSuiteFreeze(out, byId, e, at) {
    const obl = byId.get(e.obligation_id);
    if (!obl || obl.kind !== "Obligation") return; // 与证据行同口径：点名的不是图上的义务，本条不进判定
    (e.signatures || []).forEach((s, j) => {
      if (!s || s.role !== "Builder") return;
      out.push(mk("E_TEST_SUITE_AUTHOR_MISMATCH", at + "/signatures/" + j + "/role", obl.id,
        "套件冻结记录的签名者里没有它所要核验的 Builder",
        "角色 Builder 的签名者 " + String(s.key_fingerprint).slice(0, 12) + "… 也签了这份套件冻结",
        "注册表逐字：The test suite was authored or modified by the Builder it is meant to check. The test author must differ from the Builder."));
    });
    const current = obl.test_suite && obl.test_suite.blob ? obl.test_suite.blob.blob_hash : null;
    if (current && e.test_suite_hash !== current) {
      out.push(mk("E_TEST_SUITE_SIGNATURE_INVALID", at + "/test_suite_hash", obl.id,
        "冻结记录的套件哈希等于义务当前的套件 blob " + current.slice(0, 12) + "…",
        "条目写的是 " + String(e.test_suite_hash).slice(0, 12) + "…，义务当前的套件已经不是这一份",
        "注册表逐字：A test suite was weakened but is still presented under its old signature. Revising an obligation's suite needs a non-author signature."));
    }
  }

  // 规则 26：展示行不参与门控。参加门控的声明条目只有 suite-freeze 与 state-transition 两类，且只由夹具视图携带；
  // v0 的 export 视图不带它们（docs/ledger-view-spec.md）。state-transition 的判定在 checkCounterexamplesFromView。
  function judgeDeclaration(view, byId, e, at, isFixture, out) {
    if (!e || (e.kind !== "suite-freeze" && e.kind !== "state-transition")) return;
    if (!isFixture) {
      out.push(mk("E_LEDGER_VIEW_INVALID", at + "/kind", null, "v0 的 export 视图只带 evidence 行",
        "export 视图带了 " + e.kind + " 条目", "docs/ledger-view-spec.md：suite-freeze 与 state-transition 由夹具视图声明，v0 的导出视图不带"));
      return;
    }
    if (e.inclusion.checkpoint_hash !== view.checkpoint_hash) {
      out.push(mk("E_LEDGER_CHECKPOINT_INVALID", at + "/inclusion/checkpoint_hash", null,
        "inclusion.checkpoint_hash 等于视图头部的 checkpoint_hash（同一门控检查点）",
        "该条目写的是 " + String(e.inclusion.checkpoint_hash).slice(0, 12) + "…，门控在 " + String(view.checkpoint_hash).slice(0, 12) + "…",
        "规则 25：不在门控检查点上的条目不能参与门控"));
    }
    if (e.kind === "suite-freeze") checkSuiteFreeze(out, byId, e, at);
  }

  // C4 的夹具模式（设计表 v2.3-r1 §3.2，PM m-18c5f250b4a5、m-9aedd449bed7）：不给 --ledger 时，反例的状态改由视图的
  // state-transition 条目判。逐个 Counterexample 节点：有条目且最新（inclusion.seq 最大，同号取靠后的）是 open / waived_by
  // → E_COUNTEREXAMPLE_OPEN；最新是 refuted_by → 闭合，不发码；一条条目都没有 → 不判（NOT_MEASURED，不算通过），不把数据缺失判成 reject。
  // 夹具模式只判到状态：refuted_by 所引反证的绑定与独立性（生产模式的 E_COUNTEREXAMPLE_FORGED_CLOSE / E_SELF_ASSERTED 两支）、
  // 以及 waiver 的有效性都不判，所以 waived_by 在这里按未闭合处理（waiver 不投影，视图核不了它）。
  export function checkCounterexamplesFromView(g, view) {
    const out = [];
    const rows = Array.isArray(view.entries) ? view.entries : [];
    const transitions = rows.map((e, i) => ({ e, i }))
      .filter(({ e }) => e && e.kind === "state-transition" && e.subject_kind === "counterexample"
        && e.inclusion && e.inclusion.checkpoint_hash === view.checkpoint_hash);
    const nodes = (g && g.nodes) || [];
    const known = new Set(nodes.filter((n) => n && n.kind === "Counterexample").map((n) => n.id));
    // 条目点名的反例不在图上：状态无所依附，同生产模式 rules.mjs:610-618 的处置。
    for (const { e, i } of transitions) {
      if (!known.has(e.subject_id)) {
        out.push(mk("E_GRAPH_REF_UNRESOLVED", "/entries/" + i + "/subject_id", null, "图里存在的 Counterexample 节点 id",
          "状态条目 " + e.id + " 的对象 " + e.subject_id + " 不在被验证的图里", "状态事件的对象必须落在当前图上，否则状态无所依附"));
      }
    }
    let judged = 0;
    let unjudged = 0;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n || n.kind !== "Counterexample") continue;
      const own = transitions.filter(({ e }) => e.subject_id === n.id)
        .sort((a, b) => a.e.inclusion.seq - b.e.inclusion.seq || a.i - b.i);
      if (!own.length) { unjudged++; continue; }
      judged++;
      const { e, i: at } = own[own.length - 1];
      if (e.to_state === "open" || e.to_state === "waived_by") {
        out.push(mk("E_COUNTEREXAMPLE_OPEN", "/nodes/" + i, n.id, "refuted_by",
          "视图里该反例的最新状态是 " + e.to_state + "（条目 " + e.id + " @ /entries/" + at + "）",
          "C4：未关闭反例不可 merge；open 与 waived 都不算闭合，先补反证或按策略走豁免"));
      }
    }
    return { diagnostics: out, judged, unjudged };
  }

// 视图读不进来或不合 schema 时，CLI 用这个出口出「整份拒绝」诊断（口径与 checkView 内的同一条码一致）。
export function viewRefusal(at, expected, actual, hint) {
  return mk("E_LEDGER_VIEW_INVALID", at, null, expected, actual, hint);
}

// o = {mode, viewFileSha, viewPath, manifest, manifestShaArg, runRecords, keys, records, blobs}
//   mode: "fixture"（给了 --fixture-mode）或 "export"（生产）；keys 是 loadKeys() 的返回，records 是 --ledger 读进来的账本记录。
export function checkView(g, view, o) {
  const out = [];
  if (!view || typeof view !== "object" || Array.isArray(view)) {
    return [viewRefusal("/", "一个合 ledger-view schema 的 JSON 对象", "读不到视图对象", "视图是门控输入，缺它不能判证据")];
  }
  const nodes = (g && g.nodes) || [];
  const byId = new Map(nodes.filter((n) => n && n.id).map((n) => [n.id, n]));
  const entries = Array.isArray(view.entries) ? view.entries : [];

  // 规则 22：view_digest 重算必须一致，否则整份视图拒绝
  if (!HEX64.test(String(view.view_digest)) || viewDigest(view) !== view.view_digest) {
    out.push(mk("E_LEDGER_VIEW_INVALID", "/view_digest", null,
      "SHA-256(JCS({view_format_version, view_kind, checkpoint_hash, entries})) 与所写一致",
      "重算得 " + viewDigest(view).slice(0, 12) + "…，文件里写的是 " + String(view.view_digest).slice(0, 12) + "…",
      "规则 22：摘要不自洽即整份拒绝，视图内容可能被动过"));
    return out;
  }

  const isFixture = view.view_kind === "fixture";
  if (isFixture && o.mode !== "fixture") {
    out.push(mk("E_LEDGER_VIEW_INVALID", "/view_kind", null,
      "生产输入必须 view_kind=export（或显式 --fixture-mode 才收 fixture 视图）",
      "这份视图 view_kind=fixture，但本次是生产模式",
      "docs/ledger-view-spec.md §1：夹具模式与生产模式硬隔离，不得凭口头声明「受控」就让同一入口收裸视图"));
    return out;
  }
  if (isFixture && o.mode === "fixture") {
    // 规则 24 的三步外部绑定：清单哈希、清单里的视图文件哈希、视图自身自洽（上一步已判）
    const missing = [];
    if (!o.manifest) missing.push("--fixture-manifest");
    if (!o.manifestShaArg) missing.push("--fixture-manifest-sha256");
    if (!Array.isArray(o.runRecords) || !o.runRecords.length) missing.push("--fixture-run-record");
    if (missing.length) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/fixture_binding", null,
        "夹具模式还要 " + missing.join(" / ") + "：清单路径、清单哈希、执行记录",
        "缺 " + missing.join(" / ") + "，无法把这份视图落到某一次受控执行上",
        "规则 24：视图自己不带清单哈希（会自引用），三样由调用参数从外部给出"));
      return out;
    }
    const line = o.runRecords.find((r) => r && r.mode === "fixture" && r.view_sha256 === o.viewFileSha);
    if (!line) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/fixture_run_record", null,
        "执行记录里有一行 mode=fixture 且 view_sha256 等于这份视图文件的实算 sha256",
        "执行记录里没有实算 " + o.viewFileSha.slice(0, 12) + "… 这一行（共 " + o.runRecords.length + " 行）",
        "docs/ledger-view-spec.md §1：输入须绑定 manifest 路径 + MANIFEST.sha256 + 执行记录"));
      return out;
    }
    if (!HEX64.test(String(line.manifest_sha256)) || line.manifest_sha256 !== o.manifestShaArg || (o.manifestFileSha && o.manifestFileSha !== line.manifest_sha256)) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/fixture_run_record/manifest_sha256", null,
        "清单文件实算 sha256 ＝ 执行记录的 manifest_sha256 ＝ 调用参数 --fixture-manifest-sha256",
        "三方对不上：实算 " + String(o.manifestFileSha || "无").slice(0, 12) + "…，记录 " + String(line.manifest_sha256).slice(0, 12)
          + "…，参数 " + String(o.manifestShaArg).slice(0, 12) + "…",
        "规则 24 第 1 步：清单哈希必须一致"));
      return out;
    }
    const files = o.manifest && o.manifest.files;
    const listed = files && (files[o.viewPath] || (o.viewPath && files[pathBase(o.viewPath)]));
    if (!listed || !listed.sha256 || listed.sha256 !== o.viewFileSha) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/fixture_manifest", null,
        "清单里 view_path 那条的 sha256 等于这份视图文件的实算 sha256",
        files ? "清单里没有这份视图的哈希，或哈希不是 " + o.viewFileSha.slice(0, 12) + "…" : "清单没有 files 映射，无法核对视图哈希",
        "规则 24 第 2 步：视图文件必须被该 MANIFEST 覆盖"));
      return out;
    }
  }
  let cpHeadSeq = null;
  if (!isFixture) {
    // 规则 23：export 视图的 attestation 三步（形状在 schema 已过，这里验的是密码学与信任）
    const a = view.attestation;
    if (!a || a.alg !== "ed25519" || !HEX64.test(String(a.key_fingerprint)) || !/^[0-9a-f]{128}$/.test(String(a.sig))) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/attestation", null, "export 视图带 ed25519 的 attestation（alg/key_fingerprint/sig 齐全）",
        a ? "attestation 字段不齐或编码不对（alg=" + String(a.alg) + "）" : "export 视图没有 attestation",
        "规则 23：导出视图必须带导出者签名"));
      return out;
    }
    const reg = o.keys && o.keys.byId ? o.keys.byId.get(a.key_fingerprint) : null;
    if (!reg) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/attestation/key_fingerprint", null,
        "key_fingerprint 解析到密钥注册表里的受信导出者",
        o.keys ? "注册表里没有指纹 " + a.key_fingerprint.slice(0, 12) + "… 的密钥" : "本次没给 --keys：导出者身份无从落到注册表上",
        "规则 23：指纹必须落到受信导出者，不接受自报"));
      return out;
    }
    // 注册表本身可能被换过公钥：身份＝公钥指纹（D3），所以先复算指纹再验签。
    if (typeof reg.public_key !== "string" || fingerprintOf(reg.public_key) !== a.key_fingerprint) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/attestation/key_fingerprint", null,
        "注册表里该指纹登记的公钥重算指纹等于 key_fingerprint 本身",
        a.key_fingerprint.slice(0, 12) + "… 登记的公钥重算出来不是这个值",
        "D3：身份＝公钥指纹。注册表被改过就整份视图拒绝，不用它对签名背书"));
      return out;
    }
    if (!verifyEd25519(reg.public_key, Buffer.from(attestationMessage(view), "hex"), Buffer.from(a.sig, "hex").toString("base64"))) {
      out.push(mk("E_LEDGER_VIEW_INVALID", "/attestation/sig", null,
        "Ed25519 签名对 SHA-256(JCS({view_format_version, checkpoint_hash, view_digest})) 的 32 原始字节验得过",
        "用注册表里这把公钥验不过这份 attestation.sig",
        "规则 23：任何一步失败都 fail-closed"));
      return out;
    }
    // 规则 23 第 3 步 + docs/ledger-view-spec.md §2：checkpoint_hash 必须回链到已验签的检查点，不得只接受字符串。
    const cps = (o.records || []).filter((r) => r && r.kind === "checkpoint" && r.entry_hash === view.checkpoint_hash);
    if (!cps.length) {
      out.push(mk("E_LEDGER_CHECKPOINT_INVALID", "/checkpoint_hash", null,
        "视图头部的 checkpoint_hash 等于本次账本输入里某条 checkpoint 记录的 entry_hash，且那条记录验签通过",
        (o.records || []).length
          ? "给的 " + o.records.length + " 条账本记录里没有 entry_hash＝" + String(view.checkpoint_hash).slice(0, 12) + "… 的 checkpoint"
          : "生产模式没给账本记录（--ledger），checkpoint_hash 无从回链",
        "规则 23：回链到已验签的检查点，含包含关系与链连续性验证；不得只接受字符串"));
      return out;
    }
    const bad = checkLedgerRecord(cps[0], o.keys, o.blobs, { attrMismatch: [] });
    if (bad.length) {
      out.push(mk("E_LEDGER_CHECKPOINT_INVALID", "/checkpoint_hash", cps[0].id,
        "回链到的那条 checkpoint 记录自身三个摘要自洽且签名验得过（规则 13/14）",
        "checkpoint " + cps[0].id + " 的记录级绑定不成立：" + bad[0].code + " @ " + bad[0].path,
        "规则 23：视图的可信建立在检查点已验签之上，坏检查点不能让整份视图过门"));
      return out;
    }
    cpHeadSeq = cps[0].payload && cps[0].payload.head_seq;
    // schema/ahualedger.schema.json 的 witness_payload 说明逐字："The checkpoint the gate is evaluated on must have a witness;
    // without one the gate fails closed"。E_LEDGER_WITNESS_INVALID 的注册释义同一条。「接受域清单」是策略（B13 pending），本层判不到的部分照实声明。
    const wit = (o.records || []).filter((r) => r && r.kind === "witness" && r.payload && r.payload.checkpoint_hash === view.checkpoint_hash);
    if (!wit.length) {
      out.push(mk("E_LEDGER_WITNESS_INVALID", "/checkpoint_hash", null,
        "门控检查点有一条 witness 记录点名（payload.checkpoint_hash 等于它）",
        "给的 " + (o.records || []).length + " 条账本记录里没有指向 " + String(view.checkpoint_hash).slice(0, 12) + "… 的见证",
        "单一哈希链只防得住朴素篡改；无第二信任域见证即 fail-closed（规则 23 的 checkpoint 回链）"));
      return out;
    }
    const w = wit[0].payload;
    const wbad = checkLedgerRecord(wit[0], o.keys, o.blobs, { attrMismatch: [] });
    if (w.checkpoint_id !== cps[0].id || w.checkpoint_seq !== cps[0].seq || wbad.length) {
      out.push(mk("E_LEDGER_WITNESS_INVALID", "/checkpoint_hash", wit[0].id,
        "见证点名的 checkpoint_id/checkpoint_seq 就是回链到的那条检查点记录，且见证记录自身绑定成立",
        wbad.length ? "见证记录自身绑定不成立：" + wbad[0].code + " @ " + wbad[0].path
          : "见证说的是 " + w.checkpoint_seq + "/" + String(w.checkpoint_id).slice(0, 8) + "…，回链到的检查点是 " + cps[0].seq + "/" + String(cps[0].id).slice(0, 8) + "…",
        "E_LEDGER_WITNESS_INVALID 释义：见证指向的不是这条链上的这个检查点"));
      return out;
    }
  }

  // 规则 25/26：逐条证据判定，展示行不参与门控
  let idx = null;
  try { idx = new GraphIndex(g); } catch { idx = null; }
  if (!idx) {
    out.push(mk("E_LEDGER_VIEW_INVALID", "/", null, "一张引用完整、可规范化的图", "图上有重复 id 或引用成环，无法为证据复算目标哈希",
      "不在坏图上推证据结论（同 C3/C4 的处置）"));
    return out;
  }
  const scoped = Object.assign({}, g, { viewCheckpoint: view.checkpoint_hash });
  const recById = isFixture ? null
    : new Map((o.records || []).filter((r) => r && r.kind === "evidence" && r.record_digest).map((r) => [r.record_digest, r]));
  const accepted = [];
  const skipped = [];
    entries.forEach((e, i) => {
      const at = "/entries/" + i;
      if (!e || e.kind !== "evidence") return; // 规则 26：展示行不参与门控
      const r = judgeEntry(scoped, idx, e, at, byId, o.mode, cpHeadSeq, recById, o);
      out.push(...r.hits);
      if (r.ok) accepted.push({ obligation_id: e.obligation_id, at, entry: e });
      // ignored（点名的不是图上的义务）的行不进桶：它不可能是任何 Merge 点名的义务，视图行本身零诊断。
      // state_not_counted 行把逐行诊断暂存到 stateHit，留给 checkMergeObligations 按义务决定是否发出。
      else if (r.branch !== "ignored") skipped.push({ obligation_id: e.obligation_id, at, reason: r.reason || "被拒", branch: r.branch, stateHit: r.stateHit || null });
    });
    entries.forEach((e, i) => judgeDeclaration(view, byId, e, "/entries/" + i, isFixture, out));
    checkMergeObligations(out, g, byId, accepted, skipped);
    return out;
}

function pathBase(p) { return String(p).split(/[\\/]/).pop(); }
export const VIEW_LAYER = { checkView, checkCounterexamplesFromView, viewDigest, attestationMessage, VIEW_CODES, VIEW_NOT_MEASURED };
export default VIEW_LAYER;
