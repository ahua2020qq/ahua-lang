#!/usr/bin/env node
// AHUA ahuav：C1 门控 CLI（schema 合法性 + 未知字段 fail-closed + 诊断码注册表对账）
// 零依赖，不导入 tools/ahuac 的任何代码。输出件必须符合 schema/ahuadiag.schema.json（本文件自校验后再打印）。
// 退出码：0 无 error 级诊断；1 有诊断（门禁不通过）；2 环境或本层内部错误（读不到文件、注册表有缺口且未开 dev 开关、
//   schema 引用解析不了、自产诊断件不合 schema）。2 不是"通过"，是"没测成"。
// 规则依据：schema/README.md「不由 schema 表达、须由验证器检查的规则」第 8、10 条；诊断码注册表一节；裁决 4、5。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Registry, validate, isUnknownFieldKeyword } from "./schema.mjs";
import { parseStrictBytes } from "./json-strict.mjs";
import { graphBase, blobHash } from "./hash.mjs";
import { checkGraph, checkPatch, mergeNonAtomic, checkContext, checkCounterexamples, HOST_EFFECT_CODES, effectGapCounts, EFFECT_ALIAS_NOTE, quantumGapCount, SUITE_MUTATION_FLOOR } from "./rules.mjs";
import { checkSecret, SECRET_CODES, SECRET_IMPL_BODY_UNJUDGED, secretExceptionGap, mentionsSecret } from "./secret.mjs";
import { checkLedgerRecord, loadKeys } from "./evidence.mjs";
import { checkView, checkCounterexamplesFromView, viewRefusal, VIEW_CODES, VIEW_NOT_MEASURED, VIEW_SEQ_NOT_MEASURED } from "./view.mjs";
import { parseText, projectGraph, TEXT_CODES } from "./text.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const TOOL = { name: "ahuav", version: "0.0.1" };
const DOC_IDS = {
  ahuair: "urn:ahua:schema:ahuair:v0",
  ahuapatch: "urn:ahua:schema:ahuapatch:v0",
  ahuadiag: "urn:ahua:schema:ahuadiag:v0",
  ahuacontext: "urn:ahua:schema:ahuacontext:v0",
  ahualedger: "urn:ahua:schema:ahualedger:v0",
  "ledger-view": "urn:ahua:schema:ledger-view:v0",
};
// 本层会发出的码。归口待 PM 确认（不自行改注册表）：
//   · E_GRAPH_REF_UNRESOLVED、E_GRAPH_DUPLICATE_NODE_ID 登记 owner 是 ahuac，但 README 规则 1 要求独立
//     验证器同样查引用完整性与 id 唯一；ahuav 用注册码而不是自造新码。
//   · E_JSON_*、E_INPUT_UNREADABLE 属严格 JSON 共用层，规则 10 要求 ahuav 自己实现并发同码。
// 这两类先进 OWNER_UNION 白名单（stderr 逐条列出 owner 现状，不当作已裁决）。
// 默认按启动对账 exit 2 + 缺口清单；--allow-registry-gap 才照发并在 stderr 记 registry_gap / registry_owner。
const OWN_CODES = [...new Set([
  "E_UNKNOWN_FIELD", "E_SCHEMA_MALFORMED", "E_INPUT_UNREADABLE", "E_JSON_MALFORMED", "E_JSON_INVALID_STRING",
  "E_JSON_DUPLICATE_KEY", "E_JSON_NON_NFC", "E_JSON_NUMBER_INVALID", "E_JSON_DEPTH_EXCEEDED", "E_JSON_UNSUPPORTED_VALUE",
  "E_GRAPH_REF_UNRESOLVED", "E_GRAPH_DUPLICATE_NODE_ID", "E_PLAN_NO_FALLBACK", "E_FALLBACK_CHAIN_BROKEN", "E_FALLBACK_CYCLE",
  "E_PATCH_BASE_MISMATCH", "E_PATCH_PRECONDITION_INCOMPLETE", "E_PATCH_ROLE_FORBIDDEN", "E_PATCH_CONFLICT", "E_QUORUM_INSUFFICIENT",
  // v3 P02：多操作补丁的原子性（设计表 v2.3-r1 §3.1 归并表第 1 行，见 rules.mjs 的 mergeNonAtomic）。
  "E_PATCH_NON_ATOMIC",
  // v3 R09–R11（PM m-a8745e26dc6b 第 2 项，见 rules.mjs 的 checkContext）：切片过期、未声明符号、外部符号不可信。
  // R08 复用下面「v3 补丁读侧」那一支里已有的 E_CONTEXT_INCOMPLETE。
  "E_CONTEXT_STALE", "E_UNDECLARED_SYMBOL", "E_EXTERNAL_UNTRUSTED",
  // v3 补丁读侧：切片闭包不完整（PM m-364d278a2750 第 4 条，见 rules.mjs 的 checkPatch）。
  "E_CONTEXT_INCOMPLETE",
  "E_LEDGER_CHAIN_BROKEN", "E_LEDGER_SIGNATURE_INVALID", "E_LEDGER_KEY_UNREGISTERED", "E_LEDGER_BLOB_UNRESOLVED", "E_LEDGER_CHECKPOINT_INVALID",
  // C4 的豁免核对要用账本侧的码（README 把它交给独立验证器复核，同样不另造新码）。
  "E_LEDGER_WAIVER_FORBIDDEN",
  // C4 反例闭合的码，注册表归口就是 ahuav。
  "E_COUNTEREXAMPLE_OPEN", "E_COUNTEREXAMPLE_FORGED_CLOSE", "E_SELF_ASSERTED",
  // C5 的 7 码本层全发得出（PM m-694ff292bb77/m-bb7ebc500f35 把 ARTIFACT_PATH 与 EXCEPTION 落成 sink 级代理判据）；
  // 实现体字面量形态仍未判完，见 secret.mjs 的 SECRET_IMPL_BODY_UNJUDGED。
  ...SECRET_CODES,
  // C7 多候选比较：注册表归口 ahuav，本层只发硬契约那一支（比较结果在账本侧，见 rules.mjs 的 checkCandidates）。
  "E_CANDIDATE_CONTRACT",
  // v3 效果层：Transform 的 fixed effect 超出绑定能力 allow−deny（PM m-364d278a2750 第 1 条，见 rules.mjs）。
  ...HOST_EFFECT_CODES,
  // C01：deny 了 net 的能力用 io/db 的 scope 写网络端点绕过去（PM m-54ed3954cb04 第 1 条，见 rules.mjs）。
  "E_CAPABILITY_NET_ALIAS",
  // v3 验证档：VerificationPolicy tier=not_independently_verifiable（PM m-364d278a2750 第 2 条第一支，见 rules.mjs）。
  "E_QUANTUM_UNVERIFIED",
  // v3 测试套件强度：E1 义务 oracle=false 且变异分下限低于 0.60（PM m-364d278a2750 第 3 条，见 rules.mjs）。
  "E_TEST_SUITE_WEAK",
  // 步骤 3：LedgerView 读取侧六码（schema/README.md 规则 22–26）。见 view.mjs。
  // 去重：E_LEDGER_CHECKPOINT_INVALID 在 C3 的账本码里已经列过一次，视图的包含关系复核复用同码。
  ...VIEW_CODES,
  // C8：文本 ↔ IR 投影层十一码（spec/0.1-core.md §8、§11；见 text.mjs）。
  ...TEXT_CODES,
])];
const OWNER_UNION = new Set([
  "E_GRAPH_REF_UNRESOLVED", "E_GRAPH_DUPLICATE_NODE_ID", "E_JSON_MALFORMED", "E_JSON_INVALID_STRING",
  "E_JSON_DUPLICATE_KEY", "E_JSON_NON_NFC", "E_JSON_NUMBER_INVALID", "E_JSON_DEPTH_EXCEEDED",
  "E_JSON_UNSUPPORTED_VALUE", "E_INPUT_UNREADABLE",
  // 单条记录的绑定（摘要自洽 + 验签 + 注册表口径 + 具名 blob 重哈希）是 C3 的内容，README 把它交给独立验证器；
  // 注册表里这些码 owner 是 ahuad（写入方），ahuav 复核时复用同码，归口待 PM 裁决。
  "E_LEDGER_CHAIN_BROKEN", "E_LEDGER_SIGNATURE_INVALID", "E_LEDGER_KEY_UNREGISTERED", "E_LEDGER_BLOB_UNRESOLVED", "E_LEDGER_CHECKPOINT_INVALID",
  "E_LEDGER_WAIVER_FORBIDDEN",
  // 视图整份拒绝与「被撤销的证据不能满足义务」这两条注册表里写的是 ahuad，但释义本身就点名了读取方：
  // E_EVIDENCE_REVOKED 逐字 "ahuav reports it at the gate"，E_LEDGER_VIEW_INVALID 的清单（digest 不自洽、
  // 夹具视图出现在夹具模式之外、证据行与检查点上的账本不符）只有独立验证器判得到。归口待 PM 裁决。
  "E_LEDGER_VIEW_INVALID", "E_EVIDENCE_REVOKED", "E_LEDGER_WITNESS_INVALID",
  // C8：十一支 E_TEXT_* 在注册表里 owner 全是 ahuac（参考解析器那边交付）。但 PM m-6b19884e2eb4 明确
  // 「不得复用 ahuac 代码」，schema/README.md 规则 1 又要求独立验证器自带一套，所以 ahuav 用自己的
  // text.mjs 发同一批码而不是自造新码。归口待 PM 裁决（同上面几类）。
  ...TEXT_CODES,
]);

const die = (msg, code = 2) => { console.error("ahuav: " + msg); process.exit(code); };

function loadRegistry() {
  const p = path.join(ROOT, "schema", "diagnostics.json");
  let doc;
  try { doc = parseStrictBytes(fs.readFileSync(p)); } catch (e) { die(`注册表 ${p} 读不到或不合严格 JSON：${e.message}`); }
  const owner = new Map();
  for (const c of doc.codes || []) owner.set(c.code, c.owner);
  return { version: doc.version, codes: new Set(owner.keys()), owner };
}

function loadSchemas(reg) {
  for (const [short, urn] of Object.entries(DOC_IDS)) {
    const p = path.join(ROOT, "schema", `${short}.schema.json`);
    let doc;
    try { doc = parseStrictBytes(fs.readFileSync(p)); } catch (e) { die(`schema ${p} 读不到或不合严格 JSON：${e.message}`); }
    if (doc.$id !== urn) die(`${p} 的 $id 是 ${doc.$id}，与 CLI 期望 ${urn} 不符`);
    reg.add(doc);
  }
}

// 一条 schema 错误 → 一条诊断。未知字段类归 E_UNKNOWN_FIELD，其余归 E_SCHEMA_MALFORMED（待入册）。
function toDiagnostic(e, graph) {
  const code = isUnknownFieldKeyword(e.keyword) ? "E_UNKNOWN_FIELD" : "E_SCHEMA_MALFORMED";
  const node = nodeOfPath(e.path, graph);
  return {
    code,
    severity: "error",
    kind: "hint",
    message: e.message,
    node,
    path: e.path || "/",
    expected: `schema 关键字 ${e.keyword} 所规定的形状`,
    actual: e.message,
    hint: "按 schema/README.md 的字段口径改写输入；未定义字段一律删除而不是改名保留",
    fixable: false,
    patch_template: null,
    privileged_action: null,
    verified_on: null,
  };
}

// 路径落在图节点里时把节点 ULID 填进诊断件的 node 字段（schema 要求用稳定 id + JSON 指针，不用行号）。
function nodeOfPath(p, graph) {
  if (!graph || !Array.isArray(graph.nodes)) return null;
  const m = /^\/nodes\/(\d+)/.exec(p);
  if (!m) return null;
  const n = graph.nodes[Number(m[1])];
  const id = n && typeof n.id === "string" ? n.id : null;
  return id && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(id) ? id : null;
}

function envelope(base, diagnostics) {
  return { ahua_diag: "0.2", tool: { ...TOOL }, base, diagnostics };
}

function report(codeReg, sreg, env, opts) {
  const self = validate(sreg, DOC_IDS.ahuadiag, env);
  if (!self.valid) die(`自产诊断件不合 ahuadiag schema（本层缺陷）：${self.errors.map((e) => e.keyword + "@" + e.path).join(", ")}`);
  const used = [...new Set(env.diagnostics.map((d) => d.code))].sort();
  const gap = used.filter((c) => !codeReg.codes.has(c));
  const ownerGap = used.filter((c) => codeReg.codes.has(c) && codeReg.owner.get(c) !== "ahuav" && !OWNER_UNION.has(c));
  const union = used.filter((c) => OWNER_UNION.has(c) && codeReg.owner.get(c) !== "ahuav");
  if ((gap.length || ownerGap.length) && !opts.allowGap) {
    if (gap.length) console.error(`ahuav: registry_gap ${gap.join(",")}（注册表 ${codeReg.version} 未登记）`);
    if (ownerGap.length) console.error(`ahuav: registry_owner ${ownerGap.map((c) => c + "→" + codeReg.owner.get(c)).join(",")}（本层不该发非 ahuav 归口的码）`);
    console.error("ahuav: 加 --allow-registry-gap 可在开发模式下照发");
    process.exit(2);
  }
  for (const g of gap) console.error(`ahuav: registry_gap: ${g}（已在诊断里发出，注册表 ${codeReg.version} 缺该码）`);
  for (const g of ownerGap) console.error(`ahuav: registry_owner: ${g}（owner=${codeReg.owner.get(g)}，本层已发出，归口待裁决）`);
  for (const g of union) console.error(`ahuav: registry_owner_union: ${g}（owner=${codeReg.owner.get(g)}，按 README 规则 1/10 共用，待 PM 改归口）`);
  console.log(JSON.stringify(env, null, 2));
  process.exit(env.diagnostics.some((d) => d.severity === "error") ? 1 : 0);
}

function main(argv) {
  const opts = { cmd: argv[0], mode: null, files: [], doc: null, base: null, graph: null, context: null, ledger: null, view: null, keys: null, blobs: new Map(), blobDirs: [], allowGap: false, fixtureMode: false, fixtureManifest: null, fixtureManifestSha: null, fixtureRunRecord: null, binding: null, bindingOut: null, textOut: null };
  if (argv[0] && !argv[0].startsWith("--")) argv = argv.slice(1); else opts.cmd = "c1";
  if (opts.cmd === "text") { opts.mode = argv[0]; argv = argv.slice(1); }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--doc") opts.doc = argv[++i];
    else if (a === "--base") opts.base = argv[++i];
    else if (a === "--graph") opts.graph = argv[++i];
    else if (a === "--context") opts.context = argv[++i];
    else if (a === "--keys") opts.keys = argv[++i];
    else if (a === "--ledger") opts.ledger = argv[++i];
    else if (a === "--view") opts.view = argv[++i];
    else if (a === "--binding") opts.binding = argv[++i];
    else if (a === "--binding-out") opts.bindingOut = argv[++i];
    else if (a === "--text-out") opts.textOut = argv[++i];
    else if (a === "--fixture-mode") opts.fixtureMode = true;
    else if (a === "--fixture-manifest") opts.fixtureManifest = argv[++i];
    else if (a === "--fixture-manifest-sha256") opts.fixtureManifestSha = argv[++i];
    else if (a === "--fixture-run-record") opts.fixtureRunRecord = argv[++i];
    else if (a === "--blob") {
      const v = argv[++i] || "";
      const eq = v.indexOf("=");
      if (eq < 1) die(`--blob 要写成 <摘要>=<文件>，收到 ${v}`);
      opts.blobs.set(v.slice(0, eq), v.slice(eq + 1));
    }
    else if (a === "--blobs") {
      const v = argv[i + 1];
      if (!v) die("--blobs 要接一个目录（具名 blob 库，文件名就是摘要）");
      i++; opts.blobDirs.push(v);
    }
    else if (a === "--allow-registry-gap") opts.allowGap = true;
    else if (a === "--help" || a === "-h") { console.log(HELP); process.exit(0); }
    else if (a.startsWith("--")) die(`未知选项 ${a}`);
    else opts.files.push(a);
  }
  // 具名 blob 的两种点名方式：--blobs <目录>（ahuad 的库形状，文件名＝64 位十六进制摘要）先铺底，
  // --blob <摘要>=<文件> 逐条覆盖在后——同一摘要以调用方逐条点名的那份为准。
  // 目录里不合摘要形状的文件名不计入库（blob 库混放别的东西是常态，不是环境错），但要在 stderr 报数。
  const fromDirs = new Map();
  let skipped = 0;
  for (const dir of opts.blobDirs) {
    let names;
    try { names = fs.readdirSync(path.resolve(dir)); } catch (e) { die(`blob 库 ${dir} 读不到：${e.message}`); }
    for (const f of names) {
      if (!/^[0-9a-f]{64}$/.test(f)) { skipped++; continue; }
      fromDirs.set(f, path.join(dir, f));
    }
  }
  if (skipped) console.error(`ahuav: blob 库里有 ${skipped} 个文件名不是 64 位十六进制摘要，未计入映射`);
  opts.blobs = new Map([...fromDirs, ...opts.blobs]);
  return opts;
}

const HELP = `用法：node tools/ahuav/ahuav.mjs c1 --doc <ahuair|ahuapatch|ahuadiag|ahuacontext|ahualedger|ledger-view> [选项] <文件...>
      node tools/ahuav/ahuav.mjs check --doc ahuair [--ledger <记录文件或目录> --keys <keys.json>] [--view <ledger-view.json> [--fixture-mode ...]] [选项] <图文件>
      node tools/ahuav/ahuav.mjs check --doc ahuapatch --graph <图文件> [--context <切片文件>] [选项] <补丁文件>
      node tools/ahuav/ahuav.mjs check --doc ahualedger --keys <keys.json> [--blob <摘要>=<文件>]... [选项] <记录文件...>
      node tools/ahuav/ahuav.mjs text <parse|project|roundtrip> [--binding <binding.json>] [--text-out <文件>] [--binding-out <文件>] [选项] <输入文件>
      node tools/ahuav/ahuav.mjs codes
命令：
  c1      只做 schema 校验（规则 1、8 的形状那一半），逐条发出诊断
  check   schema 校验 + 规则层：ahuair 跑 C2 引用完整性与 C6 图级规则，给了 --ledger 再跑 C4 反例闭合，给了 --view 再跑步骤 3 的证据门控；ahuapatch 跑补丁目标、F1 角色/效果、F2 前置哈希与原子性，给了 --context 再判上下文切片的 R08–R11；ahualedger 跑 C3 单条记录绑定（三个摘要自洽、对 record_digest 验签、注册表口径、具名 blob 重哈希）
  text    C8 文本层（tools/ahuav/text.mjs，不复用 ahuac 代码）：
            parse     .ahua → IR。文法识别 + 解析层四处 fail-closed（未知转义、edge.to 多候选、变换缺 capability、单写条目重复），
                      再过 ahuair schema 与 C2 引用完整性——§11「文法通过不等于合法」在这里判
            project   IR → .ahua。只在合 schema 的图上投影；IR 里写不成文本或写出来读不回同一图的字段一律 E_TEXT_UNPROJECTABLE 并给 JSON 指针
            roundtrip .ahua → IR → .ahua → IR，按 §8.4 比规范化图根哈希（不比文本字节）
  codes   打印本层用码与注册表的对账结果（缺口与归口清单，无缺口退出 0）
选项：
  --doc <名>              输入文档种类（必填，决定用哪份 schema 与 $id）
  --graph <文件>          check --doc ahuapatch 的基图，必填
  --context <文件>        check --doc ahuapatch 的上下文切片（ahuacontext），可选：判 R08 切片不完整、R09 切片过期、
                          R10 未声明符号、R11 外部符号不可信。切片的 repo_hash 对照不了仓库，stderr 声明 NOT_MEASURED
  --keys <文件>           密钥注册表（keys.json）：check --doc ahualedger 必填；check --doc ahuair --ledger 判 C4 时必填；--view 的 export 路径判 attestation 时必填
  --ledger <文件或目录>   check --doc ahuair 的账本输入（*.ahualedger.json），配 --keys 才能判 C4 反例闭合；不给则 C4 不判并在 stderr 声明
  --view <文件>           LedgerView 单 JSON 文档：门控检查点上的证据投影。视图自身不合严格 JSON 或不合 ledger-view schema → E_LEDGER_VIEW_INVALID 整份拒绝
  --fixture-mode          声明收受控夹具视图（view_kind=fixture）。视图不带清单哈希（会自引用），三样由外部给出：
  --fixture-manifest <文件>            MANIFEST.json 本体
  --fixture-manifest-sha256 <hex64>    该清单文件的哈希（与清单实算、执行记录三方比对）
  --fixture-run-record <文件>          harness 执行记录（JSONL，每行一个对象，不被 MANIFEST 覆盖）
  --blob <摘要>=<文件>    把记录点名的 blob 摘要映射到本地文件用于重哈希（可重复）。口径分两类：
                          清单（environment_components/tool_versions）比 JCS(清单)，制品（raw_log/artifact）比原始字节
  --blobs <目录>          具名 blob 库（可重复）：目录下文件名＝64 位十六进制摘要，整库计入映射。
                          与 --blob 并存时同一摘要以 --blob 逐条点名的那份为准；文件名不合摘要形状的跳过并在 stderr 报数
  --base <hex64|null>     诊断件绑定的图根哈希；合 schema 的 ahuair 输入自动实算，补丁默认取基图实算值
  --binding <文件>        名字 → ULID 绑定表（{"graph":ULID,"names":{"种类|名字":ULID}}），只给 text 用。
                          不给就按 MINT_SCHEME 铸造（0 号归图，其余按名字首次出现顺序）
  --text-out <文件>       text 的投影件写到这里（不给就不落盘：stdout 只放 ahuadiag 诊断件）
  --binding-out <文件>    text 投影后带出的绑定表（新名字已补进去），给向量生成用
  --allow-registry-gap    开发开关：本层用码未入册或归口不符时照发，stderr 记 registry_gap / registry_owner
退出码：0 通过 / 1 有 error 级诊断 / 2 环境或本层内部错误（含未开开关时的注册表缺口）`;

function runC1(opts) { runDoc(opts, false); }

function runCheck(opts) { runDoc(opts, true); }

// 账本侧的输入：文件或目录（目录取 *.ahualedger.json）。逐条走严格 JSON + ahualedger schema，
// 任一条不过就 exit 2——C4 的状态结论建立在账本可信之上，坏记录不能让规则层去猜。
function loadLedger(target, sreg) {
  const abs = path.resolve(target);
  let files;
  try { files = fs.statSync(abs).isDirectory() ? fs.readdirSync(abs).filter((f) => /\.ahualedger\.json$/.test(f)).map((f) => path.join(target, f)) : [target]; }
  catch (e) { die(`账本 ${target} 读不到：${e.message}`); }
  const recs = [];
  for (const f of files) {
    let bytes;
    try { bytes = fs.readFileSync(path.resolve(f)); } catch (e) { die(`账本记录 ${f} 读不到：${e.message}`); }
    let data;
    try { data = parseStrictBytes(bytes); } catch (e) { die(`账本记录 ${f} 不合严格 JSON：${e.message}`); }
    const r = validate(sreg, DOC_IDS.ahualedger, data);
    if (!r.valid) die(`账本记录 ${f} 不合 ahualedger schema（${r.errors.length} 条形状错），拒绝据此判 C4 闭合`);
    recs.push(data);
  }
  return recs;
}

// 视图是门控输入，不是本层的普通待验文件：读不进来（I/O）才是环境错误 exit 2，
// 不合严格 JSON / 不合 ledger-view schema / 摘要与签名不对，一律走 E_LEDGER_VIEW_INVALID 的「整份拒绝」，
// 让门控结论留在诊断件里（一手依据：schema/diagnostics.json 的 E_LEDGER_VIEW_INVALID 释义逐条列了这几种）。
function readJson(target, what) {
  let bytes;
  try { bytes = fs.readFileSync(path.resolve(target)); } catch (e) { die(`${what} ${target} 读不到：${e.message}`); }
  let data = null, jsonError = null;
  try { data = parseStrictBytes(bytes); } catch (e) { jsonError = e.message; }
  return { bytes, data, jsonError };
}

function loadViewInputs(opts, sreg) {
  const v = readJson(opts.view, "视图");
  if (v.jsonError) {
    return { refusals: [viewRefusal("/", "单个 JSON 文档，合严格 JSON 子集（不是 JSONL）", "严格 JSON 层拒绝：" + v.jsonError,
      "docs/ledger-view-spec.md §2：视图文件格式唯一，禁止同一入口接受两种二义格式")] };
  }
  const r = validate(sreg, DOC_IDS["ledger-view"], v.data);
  if (!r.valid) {
    return { refusals: r.errors.map((e) => viewRefusal(e.path || "/", `ledger-view schema 的 ${e.keyword} 形状`, e.message,
      "E_LEDGER_VIEW_INVALID 释义：视图不合 schema/ledger-view.schema.json 即整份拒绝")) };
  }
  const o = { view: v.data, viewFileSha: blobHash(v.bytes), viewPath: opts.view };
  if (opts.fixtureManifest) {
    const m = readJson(opts.fixtureManifest, "夹具清单");
    if (m.jsonError) {
      return { refusals: [viewRefusal("/fixture_manifest", "合严格 JSON 的清单文件", "清单读不进来：" + m.jsonError,
        "规则 24：清单哈希与内容三方核对的前提是清单本身可读")] };
    }
    o.manifest = m.data;
    o.manifestFileSha = blobHash(m.bytes);
  }
  if (opts.fixtureRunRecord) {
    let text;
    try { text = fs.readFileSync(path.resolve(opts.fixtureRunRecord), "utf8"); } catch (e) { die(`执行记录 ${opts.fixtureRunRecord} 读不到：${e.message}`); }
    const rows = [];
    const bad = [];
    text.split("\n").map((s) => s.trim()).filter(Boolean).forEach((s, i) => {
      try { rows.push(parseStrictBytes(Buffer.from(s, "utf8"))); } catch (e) { bad.push("第 " + (i + 1) + " 行：" + e.message); }
    });
    if (bad.length) {
      return { refusals: [viewRefusal("/fixture_run_record", "每一行都是合严格 JSON 的对象", "执行记录" + bad[0],
        "docs/ledger-view-field-conventions.md §2：执行记录是 JSONL，每次执行追加一行，不覆盖")] };
    }
    o.runRecords = rows;
  }
  o.manifestShaArg = opts.fixtureManifestSha;
  return o;
}

function runDoc(opts, withRules) {
  const reg = loadRegistry();
  if (!DOC_IDS[opts.doc]) die(`--doc 需要是 ${Object.keys(DOC_IDS).join("|")} 之一，收到 ${String(opts.doc)}`);
  if (opts.view && (!withRules || opts.doc !== "ahuair")) die(`--view 只配 check --doc ahuair 用（证据门控要有当前图才判得了目标哈希），收到 ${withRules ? "check --doc " + opts.doc : "c1"}`);
  if (opts.context && (!withRules || opts.doc !== "ahuapatch")) die(`--context 只配 check --doc ahuapatch 用（切片是补丁所依据的上下文），收到 ${withRules ? "check --doc " + opts.doc : "c1"}`);
  if (opts.fixtureMode && !opts.view) die("--fixture-mode 需要 --view <ledger-view.json>：它是收夹具视图这份输入的放行开关，不是全局开关");
  if (!opts.files.length) die("缺少输入文件");
  const sreg = new Registry();
  loadSchemas(sreg);
  let keyReg = null;
  if (withRules && opts.doc === "ahualedger" && !opts.keys) die("check --doc ahualedger 需要 --keys <keys.json>：签名绑定离开密钥注册表无从判定（规则 14）");
  if (withRules && opts.keys && (opts.doc === "ahualedger" || opts.ledger || opts.view)) {
    try { keyReg = loadKeys(path.resolve(opts.keys)); } catch (e) { die(`密钥注册表 ${opts.keys} 读不到或不是 JSON：${e.message}`); }
    if (keyReg.algorithm && keyReg.algorithm !== "ed25519") die(`密钥注册表算法 ${keyReg.algorithm} 不支持（本层只实现 ed25519）`);
  }
  const out = [];
  let graph = null;
  let doc = null;
  let docValid = false;
  const ledgerNotes = { attrMismatch: [] };
  let base = opts.base === "null" ? null : opts.base;
  for (const f of opts.files) {
    let bytes;
    try { bytes = fs.readFileSync(path.resolve(f)); } catch (e) { die(`${f} 读不到：${e.message}`); }
    let data;
    try { data = parseStrictBytes(bytes); }
    catch (e) {
      out.push({ code: e.code || "E_JSON_MALFORMED", severity: "error", kind: "hint",
        message: `严格 JSON 层拒绝：${e.message}`, node: null, path: "/", expected: "RFC 8259 严格子集（无 BOM、无重复键、无孤立代理项、无原始控制字符、数值可规范化）",
        actual: e.message, hint: "按 spec/canonicalization.md §3 六条改写输入", fixable: false,
        patch_template: null, privileged_action: null, verified_on: null });
      continue;
    }
    doc = data;
    let r;
    try { r = validate(sreg, DOC_IDS[opts.doc], data); }
    catch (e) { die(`schema 层内部错误（引用解析或关键字未实现）：${e.message}`); }
    // closure_complete=false 在 check 层是语义结论不是形状错（见 rules.mjs 的 checkPatch 与 D7）：
    // 那一条 const 违规由 E_CONTEXT_INCOMPLETE 顶替，其余形状错照发；c1 只判形状，不换码。
    const ctxBad = withRules && opts.doc === "ahuapatch" &&
      data && data.context_slice && data.context_slice.closure_complete === false;
    const ctxErr = (e) => ctxBad && e.path === "/context_slice/closure_complete";
    for (const err of r.errors) { if (!ctxErr(err)) out.push(toDiagnostic(err, opts.doc === "ahuair" ? data : null)); }
    // 只违这一条时补丁其余部分仍是可读的，规则层照跑：切片不完整不影响「base 对不对、角色够不够」的判定，
    // 而 E_CONTEXT_INCOMPLETE 本身已经把退出码压到 1。
    docValid = r.valid || (ctxBad && r.errors.every(ctxErr));
    if (withRules && opts.doc === "ahualedger" && r.valid) {
      out.push(...checkLedgerRecord(data, keyReg, opts.blobs, ledgerNotes));
    }
    if (opts.doc === "ahuair" && r.valid) {
      graph = data;
      // 根哈希算不出来（重复 id、悬空引用、成环）时不在这里 die：那是 C2 的诊断内容，
      // base 留 null，交给规则层出码。工具自身错误才是 exit 2。
      if (base == null) { try { base = graphBase(data); } catch { base = null; } }
    }
  }
  if (withRules) {
    if (opts.doc === "ahuair") {
      // 形状不过就不跑规则层：在坏图上推出来的引用结论只会把 agent 带偏。
      if (graph) {
        out.push(...checkGraph(graph));
        // 效果层两支不可评：effects 写成 poly 的枚举不出效果集；越权效果落在注册表没有码的那十种上。
        // 照实声明，不静默按"没出码＝合格"算（同 C4/C5/C7 的口径）。
        const effById = new Map();
        for (const n of (graph.nodes) || []) if (n && typeof n.id === "string" && !effById.has(n.id)) effById.set(n.id, n);
        const effGap = effectGapCounts(graph, effById);
        if (effGap.poly || effGap.unmapped) {
          console.error(`ahuav: 效果层未判完——${effGap.poly} 个 Transform 的 effects 是 poly（效果集枚举不出）、` +
            `${effGap.unmapped} 个越权效果注册表里没有对应码；${EFFECT_ALIAS_NOTE}。NOT_MEASURED，不算通过`);
        }
        // E_QUANTUM_UNVERIFIED 只落了「策略档＝不可独立验证」那一支；第二支（近似/量子后端的结果缺 classical
        // 核对或误差界）在 IR 上接不上线——Merge 的 risk tier 按 schema 释义是机械推导、不由作者写，
        // 本层拿不到「哪条结果走哪个后端、有没有配对核对」，只在 stderr 声明未判。
        const qGap = quantumGapCount(graph);
        if (qGap) {
          console.error(`ahuav: 图上有 ${qGap} 个近似或非经典类 BackendProfile；E_QUANTUM_UNVERIFIED 的第二支` +
            `（这类后端的结果有没有 classical 核对／误差界）的触发条件待 v3 设计表定档：NOT_MEASURED，不算通过`);
        }
        // 套件强度只落了 0.60 下限那一档；PM 同条指令写的「高风险 0.70」要 risk tier，
        // 而 Merge 的 risk tier 按 schema 释义机械推导、IR 里没有可读字段 → 该分档声明未判。
        const oracleless = ((graph.nodes) || []).filter((n) => n && n.kind === "Obligation" &&
          n.level === "E1" && n.test_suite && n.test_suite.oracle === false).length;
        if (oracleless) {
          console.error(`ahuav: 图上有 ${oracleless} 条 E1 义务的套件 oracle=false；E_TEST_SUITE_WEAK 只按 ` +
            `${SUITE_MUTATION_FLOOR} 下限判（阈值出自 PM m-364d278a2750 第 3 条），该条同段的「高风险 0.70」分档` +
            `要 risk tier，IR 里读不到：NOT_MEASURED，不算通过`);
        }
        const cex = ((graph.nodes) || []).filter((n) => n.kind === "Counterexample").length;
          let led = null;
          // 没给 --ledger 时 C4 有两种去向：给了可判的视图，就按视图的 state-transition 条目判（设计表 v2.3-r1 §3.2）；
          // 否则照旧声明未判。两者都在下方视图步骤之后落定（c4FromView）。
          let c4FromView = null;
          if (opts.ledger) {
            if (!keyReg) die("check --doc ahuair --ledger 还要 --keys <keys.json>：反例闭合与 declassify 授权都要看签名身份（C4/C5）");
            led = loadLedger(opts.ledger, sreg);
            out.push(...checkCounterexamples(graph, led, keyReg, opts.blobs));
          }
        // C5：图上判得到的污点流。没给 --ledger 时 reveal 授权的 Warden 签名无从证实，
        // 照样出码（fail-closed：未证实的降级不是合法出口），但消息里写明是"未判"而非"确认无签名"。
        out.push(...checkSecret(graph, led, keyReg));
        const surf = mentionsSecret(graph);
        if (surf) {
          console.error(`ahuav: 图上有 ${surf} 个节点的类型带 secret；C5 的 7 类红队 sink 已按 sink 级代理判据落码，但 ` +
            `${SECRET_IMPL_BODY_UNJUDGED.join(" / ")} 的「实现体字面量形态」锚在 impl.blob 里（IR 只有内容引用）` +
            `，代理判据覆盖不到的那部分未判：NOT_MEASURED，不算通过`);
        }
        // S04 的白名单是封闭清单，共 6 个名、大小写精确（PM m-bb7ebc500f35 第 1 条 + m-91595039bf91 第 1 条 + m-37963f9c9f90 第 2 条）：
        // 清单外的包装名（含大小写变体）与没有第二参数的 result 是不是错误通道 IR 读不出来。
        const exGap = secretExceptionGap(graph);
        if (exGap) {
          console.error(`ahuav: 图上有 ${exGap} 处含 secret 的包装类型不在 E_SECRET_EXCEPTION 的封闭白名单` +
            `（result/Result 第二参 / error / Error / exception / Exception，六个名大小写精确）里，白名单外一律不算通过：NOT_MEASURED，不算通过`);
        }
        // C7：本层只判硬契约（E_CANDIDATE_CONTRACT 的 IR 可见部分）。另两支机器读不出：
        // 比较维度与结果是账本事件（IR 里没有排名），"平票不得自动通过"写在 selection_rule.rule 的自由文本里。
        const cset = ((graph.nodes) || []).filter((n) => n && n.kind === "CandidateSet").length;
        if (cset) {
          console.error(`ahuav: 图里有 ${cset} 个 CandidateSet，C7 只判了硬契约（同契约 + 带实现体 + 确认集分离）；` +
            `比较维度与结果在账本事件里、平票条款在 selection_rule.rule 自由文本里，本层未判：NOT_MEASURED，不算通过`);
        }
          // 步骤 3：证据门控。视图是账本的投影，读取侧只按 schema/README.md 规则 22–26 判（见 view.mjs 的出处注释）。
          if (opts.view) {
            const vin = loadViewInputs(opts, sreg);
            if (vin.refusals) {
              out.push(...vin.refusals);
            } else {
              out.push(...checkView(graph, vin.view, Object.assign(vin, {
                mode: opts.fixtureMode ? "fixture" : "export", keys: keyReg, records: led || [], blobs: opts.blobs,
              })));
              if (vin.view.view_kind === "fixture") {
                console.error(`ahuav: 夹具模式按 docs/ledger-view-field-conventions.md §6 的边界跳过 ${VIEW_NOT_MEASURED.join(" / ")}：` +
                  `这四支 NOT_MEASURED，不算通过；本图上的证据判定只到结构、绑定字段与目标哈希比对为止`);
                console.error(`ahuav: ${VIEW_SEQ_NOT_MEASURED}：NOT_MEASURED，不算通过`);
                // suite-freeze 的第三条判据（修订套件须由非前作作者签署）单份视图读不到；PM m-4ae13582bd83 裁定 v3 只落两条，这一条只声明。
                const frozen = (Array.isArray(vin.view.entries) ? vin.view.entries : []).filter((e) => e && e.kind === "suite-freeze").length;
                if (frozen) {
                  console.error(`ahuav: 视图里有 ${frozen} 条 suite-freeze 条目；NOT_MEASURED 不算通过：修订套件是否由非前作作者签署未判` +
                    `（单份视图读不到前作作者，超出 v3 的两条判据）`);
                }
              }
              // C4 的夹具模式：没给 --ledger 时反例的状态按视图的 state-transition 条目判（设计表 v2.3-r1 §3.2）。
              if (!opts.ledger) c4FromView = checkCounterexamplesFromView(graph, vin.view);
            }
          }
          if (!opts.ledger) {
            if (!c4FromView) {
              // 反例状态是账本事实（ahuair 的 Counterexample 定义逐字："state ... is derived from the ledger"）。
              // 没给 --ledger、也没有可判的视图时本次判定不含 C4：stderr 如实声明，不静默当作已闭合，也不为此改退出码
              // （纯图检查仍要能用；给了 --ledger 或带条目的夹具视图才出 C4 结论）。
              if (cex) console.error(`ahuav: 图里有 ${cex} 个 Counterexample 节点但没给 --ledger，也没有可判的视图：C4 反例闭合未判（不可评，不算通过）`);
            } else {
              out.push(...c4FromView.diagnostics);
              if (c4FromView.unjudged) {
                console.error(`ahuav: 图里有 ${cex} 个 Counterexample 节点，视图的 state-transition 条目只覆盖 ${c4FromView.judged} 个，` +
                  `其余 ${c4FromView.unjudged} 个没有条目：C4 反例闭合未判（不可评，不算通过）`);
              } else {
                console.error(`ahuav: C4 按视图的 state-transition 条目判了 ${c4FromView.judged} 个反例的状态；` +
                  `refuted_by 所引反证的绑定与独立性、waiver 的有效性夹具模式不判：NOT_MEASURED，不算通过`);
              }
            }
          }
      }
    } else if (opts.doc === "ahuapatch") {
      if (!opts.graph) die("check --doc ahuapatch 需要 --graph <图文件>：base 与目标存在性离开基图无从判定");
      let gbytes, gdata;
      try { gbytes = fs.readFileSync(path.resolve(opts.graph)); } catch (e) { die(`基图 ${opts.graph} 读不到：${e.message}`); }
      try { gdata = parseStrictBytes(gbytes); } catch (e) { die(`基图不合严格 JSON：${e.message}`); }
      const gr = validate(sreg, DOC_IDS.ahuair, gdata);
      if (!gr.valid) die(`基图不合 schema（${gr.errors.length} 条形状错），拒绝在这种基图上验证补丁`);
      let gbase;
      try { gbase = graphBase(gdata); } catch (e) { die(`基图根哈希实算失败：${e.message}`); }
      base = opts.base && opts.base !== "null" ? opts.base : gbase;
      // 补丁自身形状不过 → 只出 schema 诊断，不在坏补丁上推角色与前置哈希。
      // R08–R11（PM m-a8745e26dc6b）：给了 --context 就拿切片对照基图与补丁。切片是补丁所依据的输入：读不到、不合严格 JSON、
      // 不合 ahuacontext schema 一律 exit 2（不在坏切片上推结论）；补丁自报的 slice_digest 与切片不同，说明调用方给错了切片，同样 exit 2。
      let slice = null;
      if (opts.context) {
        let cbytes, cdata;
        try { cbytes = fs.readFileSync(path.resolve(opts.context)); } catch (e) { die(`切片 ${opts.context} 读不到：${e.message}`); }
        try { cdata = parseStrictBytes(cbytes); } catch (e) { die(`切片不合严格 JSON：${e.message}`); }
        const cr = validate(sreg, DOC_IDS.ahuacontext, cdata);
        if (!cr.valid) die(`切片不合 ahuacontext schema（${cr.errors.length} 条形状错），拒绝在这份切片上验证补丁`);
        if (docValid && (!doc.context_slice || doc.context_slice.slice_digest !== cdata.slice_digest)) {
          die(`补丁不是从这份切片派生的：补丁 context_slice.slice_digest=${doc.context_slice && doc.context_slice.slice_digest}，切片 slice_digest=${cdata.slice_digest}`);
        }
        slice = cdata;
        // R09 的另一半：repo_hash 对照的是仓库，本层只拿得到基图 → 未判，如实声明。
        console.error("ahuav: 切片的 repo_hash 无从对照（本层只拿得到基图，拿不到仓库）：仓库在切片之后有没有变过未判：NOT_MEASURED，不算通过");
      }
      // P02：checkPatch 与 R10 / R11 的 op 级诊断在多操作补丁里归并成一条 E_PATCH_NON_ATOMIC（被压下的码留在它的 suppress 字段里）；
      // R08 / R09 落在切片上（/context/…），不是 op 级码，不归并。
      if (docValid) out.push(...mergeNonAtomic(doc, slice
        ? [...checkContext(slice, doc, gdata, gbase), ...checkPatch(doc, gdata, gbase)]
        : checkPatch(doc, gdata, gbase)));
    } else if (opts.doc === "ahualedger") {
      // 链连续性、检查点包含关系、witness、新鲜度要整条链才判（步骤 3）；这里只出单条记录的绑定诊断。
      // 清单 blob 取不回已经进诊断（E_LEDGER_BLOB_UNRESOLVED，fail-closed）；这里只补报 spec 未规定
      // 记录级取回义务的 raw_log/artifact 摘要：不可评 ≠ 通过，调用方别把 exit 0 读成「blob 全验过」。
      if (ledgerNotes.attrMismatch.length) console.error("ahuav: 签名自报身份与注册表不符（规则 14 以注册表为准，不另发 error 码）: " + ledgerNotes.attrMismatch.join("; "));
    } else die(`check 目前支持 --doc ahuair|ahuapatch|ahualedger，收到 ${opts.doc}`);
  }
  report(reg, sreg, envelope(base, out), opts);
}

// C8 文本层。三个动作共用同一套诊断件出口（ahuadiag 0.2）：
//   parse     .ahua → IR：文本层十一码 + IR 的 schema 判定 + C2 引用完整性（文本合文法不等于图合法，§11）
//   project   IR → .ahua：只在合 ahuair schema 的图上投影；写不出来的一律 E_TEXT_UNPROJECTABLE
//   roundtrip .ahua → IR → .ahua → IR：按 §8.4 比规范化图根哈希，比不过就是投影器缺陷
// 投影件与投影后的绑定表只走 --text-out / --binding-out 落盘，stdout 仍然只有诊断件。
function jsonDiagOf(err) {
  return { code: err.code || "E_JSON_MALFORMED", severity: "error", kind: "hint",
    message: `严格 JSON 层拒绝：${err.message}`, node: null, path: "/",
    expected: "RFC 8259 严格子集（无 BOM、无重复键、无孤立代理项、无原始控制字符、数值可规范化）",
    actual: err.message, hint: "按 spec/canonicalization.md §3 六条改写输入", fixable: false,
    patch_template: null, privileged_action: null, verified_on: null };
}

function runText(opts) {
  if (!["parse", "project", "roundtrip"].includes(opts.mode)) die(`text 需要 parse|project|roundtrip 之一，收到 ${String(opts.mode)}`);
  if (opts.doc !== null) die("text 不接受 --doc（输入种类由动作决定）");
  if (!opts.files.length) die(`text ${opts.mode} 缺少输入文件`);
  if (opts.files.length > 1) die(`text ${opts.mode} 只吃一个输入文件，收到 ${opts.files.length} 个`);
  const reg = loadRegistry();
  const sreg = new Registry();
  loadSchemas(sreg);
  let binding = null;
  if (opts.binding) {
    const b = readJson(opts.binding, "绑定表");
    if (b.jsonError) die(`绑定表 ${opts.binding} 读不进来或不合严格 JSON：${b.jsonError}`);
    binding = b.data;
  }
  const target = opts.files[0];
  const out = [];
  let base = opts.base === "null" ? null : opts.base;
  let text = null, newBinding = null, note = "";

  if (opts.mode === "project") {
    const j = readJson(target, "图文件");
    if (j.jsonError) {
      out.push(jsonDiagOf(j.jsonError));
    } else {
      const r = validate(sreg, DOC_IDS.ahuair, j.data);
      for (const e of r.errors) out.push(toDiagnostic(e, j.data));
      if (!r.valid) {
        console.error(`ahuav: 图不合 ahuair schema（${r.errors.length} 条形状错），拒绝在这张图上做 IR → 文本投影：坏图推出来的文本只会把 agent 带偏`);
      } else {
        if (base == null) { try { base = graphBase(j.data); } catch { base = null; } }
        const p = projectGraph(j.data, binding);
        out.push(...p.diagnostics);
        if (p.text !== null) { text = p.text; newBinding = p.binding; note = `投影件 ${Buffer.byteLength(p.text, "utf8")} 字节，读回对账通过（§8.4 根哈希一致）`; }
      }
    }
  } else {
    let src;
    try { src = fs.readFileSync(path.resolve(target), "utf8"); } catch (e) { die(`${target} 读不到：${e.message}`); }
    const p = parseText(src, binding);
    out.push(...p.diagnostics);
    if (!p.ir) {
      console.error("ahuav: 文本层没过，本次不含 IR 的 schema 与 C2 判定（不可评 ≠ 通过）");
    } else {
      if (base == null) { try { base = graphBase(p.ir); } catch { base = null; } }
      const r = validate(sreg, DOC_IDS.ahuair, p.ir);
      for (const e of r.errors) out.push(toDiagnostic(e, p.ir));
      if (r.valid) out.push(...checkGraph(p.ir));
      if (p.unresolved.length) {
        console.error(`ahuav: 文本里 ${p.unresolved.length} 个名字在本文件内没有声明（${p.unresolved.map((u) => u.name).join(", ")}）：` +
          `读不报错，图层的引用完整性按 E_GRAPH_REF_UNRESOLVED 出码——exit 1 说的是图不全，不是文本不合文法`);
      }
      if (opts.mode === "roundtrip") {
        const q = projectGraph(p.ir, p.binding);
        out.push(...q.diagnostics);
        if (q.text !== null) { text = q.text; newBinding = q.binding; note = `往返一致：文本 → IR → 文本 → IR 的规范化根哈希相同（${base}）`; }
      }
    }
  }
  if (text !== null) {
    if (opts.textOut) {
      try { fs.writeFileSync(path.resolve(opts.textOut), text, "utf8"); } catch (e) { die(`投影件写不进 ${opts.textOut}：${e.message}`); }
      console.error(`ahuav: 投影件已写入 ${opts.textOut}（${note}）`);
    } else {
      console.error(`ahuav: ${note}；没给 --text-out，投影件不落盘也不进 stdout（stdout 只放诊断件）`);
    }
    if (opts.bindingOut) {
      try { fs.writeFileSync(path.resolve(opts.bindingOut), JSON.stringify(newBinding, null, 2) + "\n", "utf8"); }
      catch (e) { die(`绑定表写不进 ${opts.bindingOut}：${e.message}`); }
      console.error(`ahuav: 投影出的绑定表已写入 ${opts.bindingOut}（${Object.keys(newBinding.names).length} 个键）`);
    }
  }
  report(reg, sreg, envelope(base, out), opts);
}

function runCodes() {
  const reg = loadRegistry();
  const missing = OWN_CODES.filter((c) => !reg.codes.has(c));
  const owner = OWN_CODES.filter((c) => reg.codes.has(c) && reg.owner.get(c) !== "ahuav" && !OWNER_UNION.has(c))
    .map((c) => `${c}→${reg.owner.get(c)}`);
  const union = OWN_CODES.filter((c) => reg.codes.has(c) && reg.owner.get(c) !== "ahuav" && OWNER_UNION.has(c))
    .map((c) => `${c}→${reg.owner.get(c)}`);
  console.log(`注册表 ${reg.version} 共 ${reg.codes.size} 码；ahuav 本层用码 ${OWN_CODES.length} 个；缺口 ${missing.length} 个${missing.length ? ": " + missing.join(", ") : ""}；归口不符 ${owner.length} 个${owner.length ? ": " + owner.join(", ") : ""}；共用白名单待改归口 ${union.length} 个${union.length ? ": " + union.join(", ") : ""}`);
  process.exit(missing.length || owner.length ? 1 : 0);
}

const argv = process.argv.slice(2);
if (argv[0] === "codes") runCodes();
else if (argv[0] === "check") runCheck(main(argv));
else if (argv[0] === "text") runText(main(argv));
else runC1(main(argv));
