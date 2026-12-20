// AHUA ahuav 步骤 6c：与 zcode 的 `tools/ahuad` / `tools/runner` 做接口冒烟（PM m-05382678162d 第 6c 条）
// 本件**只读**它们的源码、只以子进程调它们的 CLI，一切落盘都在 mkdtemp 里；绝不指向 conformance/held-out，
// 不 import、不抄改 tools/ahuac / tools/ahuad / tools/runner 的任何代码（jcs、指纹、读件全走本目录实现）。
// 冒烟回答四件事：
//   A 生产链路对得上：ahuad 用真私钥签出一条链 + 一份真 export 视图 → ahuad 自验通过 → ahuav 生产模式（真验签、真取 blob）也收下；
//     缺 blob、篡改条目、篡改记录签名三类不成立，两侧都得拒（不把「都过」当唯一证据）。
//   B 边界对得上：ahuad 见 view_kind=fixture 一律拒（tools/ahuad/README.md 默认处置 10）——「夹具期不验签」只有 ahuav 一侧的语义；
//     ahuad 与 runner 都没有外部 gate 钩子（源码实测），所以受控编排只能在 shell 层，正是 6b harness 的定位。
//   C 交换件契约对得上：ahuav / ahuad / runner 三份**真实**诊断件都过 urn:ahua:schema:ahuadiag:v0。
//   D 哈希口径对得上：同一张图同一个义务，runner 交付的 subject / contract / interface_closure / test_suite 四个哈希
//     与 ahuav 读取侧复算逐一相等（视图行就靠这四个字段与账本对，口径不一致就是假门控）。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误（对端 CLI 跑不起来就按环境错，不给"通过"）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { jcs } from "../jcs.mjs";
import { Registry, validate } from "../schema.mjs";
import { GraphIndex } from "../hash.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const AHUAD = path.join("tools", "ahuad", "cli.ts");
const RUNNER = path.join("tools", "runner", "cli.ts");
const DEV = "conformance/dev/ahuav";
const BASE_GRAPH = DEV + "/graph/graph.base.ahuair.json";

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 220), want: String(want).slice(0, 220) });
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const nonce = () => crypto.randomBytes(16).toString("hex");
// ULID＝Crockford base32 大写（schema/ahuair.schema.json#/$defs/ulid：^[0-9A-HJKMNP-TV-Z]{26}$，字母表里没有 I/L/O/U）
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ulid = (seed) => { const h = crypto.createHash("sha256").update(seed).digest(); let s = ""; for (let i = 0; i < 26; i++) s += B32[h[i] % 32]; return s; };
function runCLI(rel, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, rel), ...args], { cwd: ROOT, encoding: "utf8" });
  let json = null;
  try { json = JSON.parse((r.stdout || "").trim()); } catch { json = null; }
  let diag = null;
  try { diag = JSON.parse((r.stderr || "").trim().split("\n").filter((l) => l.startsWith("{"))[0]); } catch { diag = null; }
  return { exit: r.status, json, diag, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}
const ahuad = (args) => runCLI(AHUAD, args);
const runner = (args) => runCLI(RUNNER, args);
const ahuav = (args) => runCLI(path.join("tools", "ahuav", "ahuav.mjs"), args);
const codesOf = (x) => (x.json && Array.isArray(x.json.diagnostics) ? x.json.diagnostics.map((d) => d.code + " " + d.path) : []);

const reg = new Registry();
for (const f of fs.readdirSync(path.join(ROOT, "schema")).filter((f) => f.endsWith(".schema.json")).sort()) {
  reg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", f), "utf8")));
}
const DIAG_SCHEMA = "urn:ahua:schema:ahuadiag:v0";
const validDiag = (doc) => (doc ? validate(reg, DIAG_SCHEMA, doc).valid : false);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-smoke-"));
const T0 = 1766080000000; // 钉住的墙上时间：冒烟结论要能被别人在同一输入上复算，不吃当天的时钟
const W = (n, text) => { const p = path.join(tmp, n); fs.writeFileSync(p, text, "utf8"); return p; };

// —— 0. 对端在不在、跑不跑得起来（跑不起来是环境错，本件不出「通过」）——
{
  for (const [label, rel] of [["ahuad", AHUAD], ["runner", RUNNER]]) {
    check(label + " 的 CLI 在盘上（本席只读它，不改它）", fs.existsSync(path.join(ROOT, rel)), true);
    const h = runCLI(rel, ["--help"]);
    check(label + " 能被 node 直接跑起来（原生 TS 剥离，无构建步骤）", h.exit === 0 || h.exit === 2, true);
  }
}

// —— A. ahuad 用真私钥产一条链 + 一份 export 视图（生产模式的全套：注册表、blob、检查点、witness）——
const chain = {};
try {
  const keygen = (n) => {
    const p = path.join(tmp, n);
    const r = ahuad(["keygen", "--out", p]);
    if (r.exit !== 0) throw new Error("ahuad keygen 失败：" + r.stderr.slice(0, 160));
    return { file: p, fp: r.json.key_fingerprint };
  };
  // 四把钥匙各走各的信任域：注册表钥匙只签 key_event，席位钥匙出 E1 证据（ahuad 要 producer_role ∈ {Tester, Verifier}），
  // 工具钥匙签检查点与导出视图，witness 钥匙属独立信任域——少一把链就立不起来（README 默认处置 7）。
  chain.registry = keygen("reg.jwk");
  chain.seat = keygen("seat.jwk");
  chain.tool = keygen("tool.jwk");
  chain.witness = keygen("witness.jwk");

  chain.keys = path.join(tmp, "keys.ahuad.json");
  for (const k of [chain.registry, chain.seat, chain.tool, chain.witness]) {
    check("ahuad key-add " + path.basename(k.file), ahuad(["key-add", "--keys", chain.keys, "--key", k.file]).exit, 0);
  }
  const store = JSON.parse(fs.readFileSync(chain.keys, "utf8"));
  check("ahuad 的公钥库形状＝ahua_keys + 指纹→base64 字符串（与本层 keys.json 不同形）",
    [store.ahua_keys, typeof Object.values(store.keys)[0]].join("/"), "0.1/string");

  chain.trust = W("trust.json", JSON.stringify({
    ahua_trust: "0.1", registry_keys: [chain.registry.fp], boss: [], wardens: [],
    writer_domain: "ledger.example", witness_domains: ["witness.example"], checkpoint_period_ms: 3600000,
  }, null, 2) + "\n");

  // 四个 blob：两份扁平清单按 JCS 摘要点名，原始日志与制品按原始字节摘要点名（spec/canonicalization.md §3 与 docs/ledger-view-spec.md:43）
  chain.blobs = path.join(tmp, "blobs"); fs.mkdirSync(chain.blobs, { recursive: true });
  const putBlob = (buf) => { const h = sha(buf); fs.writeFileSync(path.join(chain.blobs, h), buf); return h; };
  const envManifest = { os: "windows11", runtime: "node24", flags: "no-network", seat: "qoder-next-coding-coder" };
  const toolManifest = { ahuav: "0.0.1", ahuad: "0.1.0", runner: "0.1.0" };
  chain.envHash = sha(Buffer.from(jcs(envManifest), "utf8"));
  fs.writeFileSync(path.join(chain.blobs, chain.envHash), Buffer.from(jcs(envManifest), "utf8"));
  chain.toolHash = sha(Buffer.from(jcs(toolManifest), "utf8"));
  fs.writeFileSync(path.join(chain.blobs, chain.toolHash), Buffer.from(jcs(toolManifest), "utf8"));
  chain.logHash = putBlob(Buffer.from("ahuav 6c smoke: one suite, zero failures\n", "utf8"));
  chain.artifactHash = putBlob(Buffer.from(JSON.stringify({ smoke: "ahuad->ahuav", ok: true }), "utf8"));

  chain.ledger = path.join(tmp, "ledger.jsonl");
  const keyEvent = (k, kind, id, at, role) => {
    const p = W("key_event-" + kind + ".json", JSON.stringify({
      action: "register", key_fingerprint: k.fp, subject_kind: kind, subject_id: id,
      ...(role ? { role } : {}), effective_at: at, timestamp: at, nonce: nonce(), registrar_key_fingerprint: chain.registry.fp,
    }) + "\n");
    const r = ahuad(["append", "--ledger", chain.ledger, "--kind", "key_event", "--payload", p,
      "--key", chain.registry.file, "--subject-key", k.file, "--trust", chain.trust, "--keys", chain.keys]);
    check("ahuad append key_event（" + kind + "）", r.exit + " " + (r.exit ? r.stderr.slice(0, 150) : "ok"), r.exit + " ok");
    return r;
  };
  keyEvent(chain.seat, "seat", "qoder-next-coding-coder", T0, "Verifier");
  keyEvent(chain.tool, "tool", "runner", T0 + 1);
  keyEvent(chain.witness, "witness", "witness.example", T0 + 2);

  chain.obligation = ulid("ahuav-6c-smoke-obligation");
  const evPayload = W("evidence.json", JSON.stringify({
    level: "E1", schema_version: "0.2", subject_semantic_hash: sha(Buffer.from(jcs({ smoke: "target" }), "utf8")),
    obligation_id: chain.obligation, contract_hash: sha(Buffer.from(jcs({ contract: "smoke" }), "utf8")),
    interface_closure_hash: sha(Buffer.from(jcs({ closure: "smoke" }), "utf8")),
    test_suite_hash: sha(Buffer.from(jcs({ suite: "smoke" }), "utf8")),
    dataset_hash: sha(Buffer.from(jcs({ dataset: "public-corpus" }), "utf8")),
    environment_components: chain.envHash, tool_versions: chain.toolHash,
    result: "pass", raw_log_blob_hash: chain.logHash, artifact_blob_hash: chain.artifactHash,
    timestamp: T0 + 3, nonce: nonce(),
    model: "n/a", seed: 0, prompt_hash: sha(Buffer.from("smoke", "utf8")),
    context_slice_digest: sha(Buffer.from("smoke", "utf8")),
    provenance_attainment: "self_reported", model_family_attainment: "unknown",
  }) + "\n");
  const ev = ahuad(["append", "--ledger", chain.ledger, "--kind", "evidence", "--payload", evPayload,
    "--key", chain.seat.file, "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  check("ahuad append evidence（写这条证据时四个 blob 当场取回重算）", ev.exit + " " + (ev.exit ? ev.stderr.slice(0, 150) : "ok"), ev.exit + " ok");
  const lines = () => fs.readFileSync(chain.ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const evRec = lines().find((l) => l.kind === "evidence");
  check("证据行的 producer_* 由 ahuad 从注册表补上（不是调用方自报的）",
    evRec ? [evRec.payload.producer_key_fingerprint === chain.seat.fp, evRec.payload.producer_role, evRec.payload.producer_seat].join("/") : "missing",
    "true/Verifier/qoder-next-coding-coder");

  const cp = ahuad(["checkpoint", "--ledger", chain.ledger, "--key", chain.tool.file, "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  check("ahuad checkpoint", cp.exit, 0);
  chain.cpHash = cp.json && cp.json.entry_hash;
  const wi = ahuad(["witness", "--ledger", chain.ledger, "--checkpoint", chain.cpHash, "--domain", "witness.example",
    "--key", chain.witness.file, "--trust", chain.trust, "--keys", chain.keys]);
  check("ahuad witness（缺它门是关的：检查点无有效见证＝gate-class finding）", wi.exit + " " + (wi.exit ? wi.stderr.slice(0, 150) : "ok"), wi.exit + " ok");

  chain.view = path.join(tmp, "view.export.json");
  const ex = ahuad(["export", "--ledger", chain.ledger, "--trust", chain.trust, "--keys", chain.keys,
    "--blobs", chain.blobs, "--checkpoint", chain.cpHash, "--key", chain.tool.file, "--out", chain.view]);
  check("ahuad export 出一份真视图", ex.exit, 0);
  const view = JSON.parse(fs.readFileSync(chain.view, "utf8"));
  check("视图是 export 种", view.view_kind, "export");
  check("视图 view_digest 由本层独立重算相符（不信导出者自报）",
    sha(Buffer.from(jcs({ view_format_version: view.view_format_version, view_kind: view.view_kind, checkpoint_hash: view.checkpoint_hash, entries: view.entries }), "utf8")),
    view.view_digest);
  const vv = ahuad(["verify-view", "--view", chain.view, "--ledger", chain.ledger, "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  check("ahuad verify-view 收下自己产的视图", vv.exit + "/" + (vv.json && vv.json.ok), "0/true");
} catch (e) {
  check("ahuad 生产链路搭建跑通（抛异常＝本轮不成立）", "throw: " + String(e && e.message).slice(0, 200), "ok");
}

// —— A2. 同一份真产物交给 ahuav 生产模式判（这里也是两侧 --keys／账本形状差别的实测处）——
try {
  // 适配 1：keys 形状。ahuad 的库是 指纹→base64 字符串，本层要的是 指纹→{signer_kind,signer_id,role,public_key}；
  // 身份字段只在链上的 key_event 里，所以这份注册表必须由 key_event 现拼——冒烟把它当作接口缺口登记，不当成已兼容。
  const store = JSON.parse(fs.readFileSync(chain.keys, "utf8"));
  const recs = fs.readFileSync(chain.ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const ahuavKeys = {};
  for (const r of recs.filter((r) => r.kind === "key_event")) {
    ahuavKeys[r.payload.key_fingerprint] = {
      signer_kind: r.payload.subject_kind, signer_id: r.payload.subject_id,
      role: r.payload.role ?? null, public_key: store.keys[r.payload.key_fingerprint],
    };
  }
  chain.ahuavKeys = W("keys.ahuav.json", JSON.stringify({
    license: "Apache-2.0", note: "6c 冒烟：由 ahuad 公钥库 + 链上 key_event 现拼的 ahuav 侧注册表", algorithm: "ed25519", keys: ahuavKeys,
  }, null, 2) + "\n");
  // 适配 2：账本载体。ahuad 是一条 JSONL，本层读的是「单个 JSON 文档」或一目录 *.ahualedger.json（ahuav.mjs:246-251）
  chain.records = path.join(tmp, "records"); fs.mkdirSync(chain.records, { recursive: true });
  for (const r of recs) fs.writeFileSync(path.join(chain.records, "rec-" + String(r.seq).padStart(4, "0") + ".ahualedger.json"), JSON.stringify(r, null, 2) + "\n");
  check("ahuav 直接读 ahuad 的 JSONL 账本会被严格 JSON 层拒（载体形状差别的实测）", (() => {
    const x = ahuav(["check", "--doc", "ahuair", "--keys", chain.ahuavKeys, "--ledger", chain.ledger, "--view", chain.view, BASE_GRAPH]);
    return x.exit + "|" + /不合严格 JSON/.test(x.stderr);
  })(), "2|true");

  const blobArgs = ["--blobs", chain.blobs];   // 具名 blob 库整目录点名（ahuad 的库形状：文件名＝摘要）
  const V = ["check", "--doc", "ahuair", BASE_GRAPH, "--view", chain.view, "--keys", chain.ahuavKeys, "--ledger", chain.records];
  const clean = ahuav([...V, ...blobArgs]);
  // 同一份 blob 库换回逐条点名，视图层判定必须一字不差（--blobs 只是省 argv，不改口径）
  const perFile = [];
  for (const f of fs.readdirSync(chain.blobs)) perFile.push("--blob", f + "=" + path.join(chain.blobs, f));
  check("--blobs 目录与 --blob 逐条在本层视图判定上给出同一份诊断件",
    JSON.stringify(ahuav([...V, ...perFile]).json.diagnostics), JSON.stringify(clean.json.diagnostics));
  check("ahuav 生产模式收下 ahuad 导出的真视图（退出码 0 与否看图层，视图层必须无码）",
    codesOf(clean).filter((c) => /\/entries|\/attestation|\/view_digest/.test(c)).join(","), "");
  check("ahuav 给这份视图判出的图侧码就是 dev 基图对该义务的实测",
    codesOf(clean).map((c) => c.split(" ")[0]).filter((c) => c !== "E_LEDGER_VIEW_INVALID").sort().join(","),
    "E_COUNTEREXAMPLE_OPEN,E_EVIDENCE_MISSING,E_EVIDENCE_MISSING");
  check("ahuav 的这份诊断件仍合 ahuadiag:v0", validDiag(clean.json), true);

  const noBlobs = ahuav([...V]);
  check("不给 blob 映射时 ahuav 退出 1（不可评不是通过）", noBlobs.exit, 1);
  check("缺 blob 的四个入口逐一出码",
    codesOf(noBlobs).filter((c) => c.startsWith("E_LEDGER_BLOB_UNRESOLVED")).sort().join(","),
    ["E_LEDGER_BLOB_UNRESOLVED /entries/0/payload/artifact_blob_hash",
      "E_LEDGER_BLOB_UNRESOLVED /entries/0/payload/environment_components",
      "E_LEDGER_BLOB_UNRESOLVED /entries/0/payload/raw_log_blob_hash",
      "E_LEDGER_BLOB_UNRESOLVED /entries/0/payload/tool_versions"].sort().join(","));

  // 形状不对的注册表必须整份拒收，而不是当成"没注册也能过"
  const wrongShape = ahuav(["check", "--doc", "ahuair", BASE_GRAPH, "--view", chain.view, "--keys", chain.keys, "--ledger", chain.records, ...blobArgs]);
  check("把 ahuad 形状的库当 --keys 交给 ahuav＝整份视图拒收（不是崩、不是放行）",
    wrongShape.exit + "|" + codesOf(wrongShape).filter((c) => c.startsWith("E_LEDGER_VIEW_INVALID")).join(","),
    "1|E_LEDGER_VIEW_INVALID /attestation/key_fingerprint");
  check("这条拒收路径产出的仍是合法诊断件", validDiag(wrongShape.json), true);

  // 反例 1：改视图条目（result 由 pass 改 fail）——两侧都要整份拒
  const tamperedView = JSON.parse(fs.readFileSync(chain.view, "utf8"));
  tamperedView.entries[0].result = "fail";
  const tv = W("view.tampered.json", JSON.stringify(tamperedView, null, 2) + "\n");
  const aBad = ahuad(["verify-view", "--view", tv, "--ledger", chain.ledger, "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  const vBad = ahuav(["check", "--doc", "ahuair", BASE_GRAPH, "--view", tv, "--keys", chain.ahuavKeys, "--ledger", chain.records, ...blobArgs]);
  check("篡改视图条目：ahuad 拒", aBad.exit + "|" + (aBad.diag && aBad.diag.diagnostics[0].code), "1|E_LEDGER_VIEW_INVALID");
  check("篡改视图条目：ahuav 也拒（同一处缺陷同一支码，不各说各话）",
    codesOf(vBad).some((c) => c === "E_LEDGER_VIEW_INVALID /view_digest"), true);

  // 反例 2：改账本里证据记录的签名（同处篡改同时落进 JSONL 与本层逐行件）
  const recs2 = fs.readFileSync(chain.ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const ev = recs2.find((r) => r.kind === "evidence");
  const sig = ev.signatures[0].value;
  ev.signatures[0].value = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  W("ledger.tampered.jsonl", recs2.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(chain.records, "rec-" + String(ev.seq).padStart(4, "0") + ".ahualedger.json"), JSON.stringify(ev, null, 2) + "\n");
  const aSig = ahuad(["verify-view", "--view", chain.view, "--ledger", path.join(tmp, "ledger.tampered.jsonl"), "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  const vSig = ahuav([...V, ...blobArgs]);
  check("篡改记录签名：ahuad 拒（链断即拒）", aSig.exit, 1);
  check("篡改记录签名：ahuav 报得出验签失败（这一支在补上前是本层视图门的漏口）",
    codesOf(vSig).some((c) => c.startsWith("E_LEDGER_SIGNATURE_INVALID /entries/")), true);
  fs.writeFileSync(path.join(chain.records, "rec-" + String(ev.seq).padStart(4, "0") + ".ahualedger.json"),
    JSON.stringify(recs.find((r) => r.kind === "evidence"), null, 2) + "\n");
} catch (e) {
  check("ahuav 侧冒烟跑通（抛异常＝本轮不成立）", "throw: " + String(e && e.message).slice(0, 200), "ok");
}

// —— B. 夹具/生产的硬隔离与「没有 gate 钩子」这两条边界（6b harness 的定位就靠它们）——
{
  const fixtureView = DEV + "/view/case-valid/ledger-view.json";
  const x = ahuad(["verify-view", "--view", fixtureView, "--ledger", chain.ledger, "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  check("ahuad 一律拒 ahuav 的夹具视图（tools/ahuad/README.md 默认处置 10）", x.exit, 1);
  check("ahuad 的拒收话术点名夹具视图只归 ahuav 的显式夹具模式",
    /fixture/.test(x.stderr) && /ahuav/.test(x.stderr), true);
  check("同一份夹具视图在 ahuav 的 --fixture-mode 下仍是受控收受（两侧分工不是重复判定）", (() => {
    const c = ahuav(["check", "--doc", "ahuair", "--fixture-mode",
      "--fixture-manifest", DEV + "/view/case-valid/MANIFEST.json",
      "--fixture-manifest-sha256", sha(fs.readFileSync(path.join(ROOT, DEV, "view/case-valid/MANIFEST.json"))),
      "--fixture-run-record", DEV + "/view/case-valid/execution-log.jsonl",
      "--keys", DEV + "/view/keys.json", "--view", fixtureView, BASE_GRAPH]);
    return codesOf(c).some((s) => s.startsWith("E_LEDGER_VIEW_INVALID"));
  })(), false);

  const adSrc = ["cli.ts", "src/record.ts", "src/view.ts", "src/verify.ts"].filter((f) => fs.existsSync(path.join(ROOT, "tools", "ahuad", f)))
    .map((f) => fs.readFileSync(path.join(ROOT, "tools", "ahuad", f), "utf8")).join("\n");
  check("ahuad 源码里没有任何子进程钩子（外部 gate 得在 shell 层编排）", (adSrc.match(/child_process|spawnSync|\bspawn\(|execFile/g) || []).length, 0);
  const rnCli = fs.readFileSync(path.join(ROOT, RUNNER), "utf8");
  const rnSandbox = fs.readFileSync(path.join(ROOT, "tools", "runner", "src", "sandbox.ts"), "utf8");
  check("runner 的 --help 里没有指向外部 gate 的选项", /--(gate|tool|exe|pre|post)\b/.test(ahuad(["--help"]).stdout + runner(["--help"]).stdout), false);
  check("runner 唯一的 spawn 只跑它自己写进临时工作区的 suite（不接受调用方给的可执行件）",
    /spawn\(process\.execPath/.test(rnSandbox) && /join\(work,\s*['"]suite\.ts['"]\)/.test(rnSandbox), true);
  check("runner 只认 run/check 两个子命令", (rnCli.match(/command === '([a-z]+)'/g) || []).length, 2);
}

// —— C. 交换件契约：三份真实诊断件都过同一份 ahuadiag schema ——
{
  // 负例取自 dev 夹具的图级缺陷件（conformance/dev/ahuav/tools/gen.mjs:72 的 graph.dup-node-id）。
  // 这里必须用 check 而不是 c1：重复 id 不违 schema，是规则层的图形状判定（ahuav.mjs:242 的 c1 只做 schema 校验）。
  const neg = ahuav(["check", "--doc", "ahuair", DEV + "/graph/graph.dup-node-id.ahuair.json"]);
  check("ahuav 的负例诊断件过 ahuadiag:v0", validDiag(neg.json), true);
  check("ahuav 的负例确有 error 码（不是拿空件冒充「过了 schema」）",
    neg.json && neg.json.diagnostics.some((d) => d.severity === "error"), true);
  const adNeg = ahuad(["verify", "--ledger", path.join(tmp, "ledger.tampered.jsonl"), "--trust", chain.trust, "--keys", chain.keys, "--blobs", chain.blobs]);
  check("ahuad 的拒绝诊断件过 ahuadiag:v0", validDiag(adNeg.diag), true);
  // obligation 用 dev 基图里真实存在的 E1 义务，而不是本件现造的 ULID：给个图里没有的 id，
  // runner 先按入参不合法拒（E_RUNNER_INPUT_INVALID），就测不到它「blob 取不回即 fail-closed」这条路。
  const devObl = JSON.parse(fs.readFileSync(path.join(ROOT, BASE_GRAPH), "utf8"))
    .nodes.find((n) => n.kind === "Obligation" && n.level === "E1" && n.test_suite).id;
  const rnNeg = runner(["check", "--graph", BASE_GRAPH, "--obligation", devObl, "--blobs", chain.blobs]);
  check("runner 的拒绝诊断件过 ahuadiag:v0", validDiag(rnNeg.diag), true);
  check("runner 拿不到义务点名的 suite blob 时 fail-closed（dev 基图只带哈希引用，字节不落盘）",
    rnNeg.exit + "|" + (rnNeg.diag && rnNeg.diag.diagnostics[0].code), "1|E_RUNNER_BLOB_MISSING");
}

// —— D. 哈希口径：同一张图同一个义务，runner 交付的四个哈希与 ahuav 读取侧复算逐一相等 ——
{
  // dev 基图里的 blob 只有哈希引用、字节不在盘上（C 段实测）。这里把图里每个 blob 引用换成
  // 本件现造的字节（写进临时库），让 runner 能真跑一遍 check——它交付的哈希才是一手对照。
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, BASE_GRAPH), "utf8"));
  const store = path.join(tmp, "suite-store"); fs.mkdirSync(store, { recursive: true });
  let n = 0;
  const walk = (o) => {
    if (!o || typeof o !== "object") return;
    if (typeof o.blob_hash === "string") {
      const buf = Buffer.from("ahuav-6c-smoke-blob-" + (n++) + "\n", "utf8");
      const h = sha(buf);
      o.blob_hash = h; o.size = buf.length;
      fs.writeFileSync(path.join(store, h), buf);
    }
    for (const k of Object.keys(o)) walk(o[k]);
  };
  walk(g);
  const graphPath = W("graph.for-runner.ahuair.json", JSON.stringify(g, null, 2) + "\n");
  const obl = g.nodes.find((x) => x.kind === "Obligation" && x.level === "E1" && x.test_suite);
  const rc = runner(["check", "--graph", graphPath, "--obligation", obl.id, "--blobs", store]);
  check("runner check 在 blob 齐了就退出 0", rc.exit, 0);
  check("runner 交付件的 test_suite_hash＝图里义务点名的那个 blob 摘要（tools/runner/README.md:38 的口径）",
    rc.json && rc.json.test_suite_hash, obl.test_suite.blob.blob_hash);
  const idx = new GraphIndex(g);
  const target = g.nodes.find((x) => x.id === obl.target);
  check("subject_semantic_hash：runner 交付＝ahuav 读取侧复算", rc.json && rc.json.hashes.subject_semantic_hash, idx.semanticHash(obl.target));
  check("interface_closure_hash：runner 交付＝ahuav 读取侧复算", rc.json && rc.json.hashes.interface_closure_hash, idx.interfaceHash(obl.target));
  check("contract_hash：runner 交付＝ahuav 读取侧复算（目标是 Transform 才有合约节点）",
    rc.json && rc.json.hashes.contract_hash, idx.semanticHash(target.contract));
  check("ahuav 对同一张图的判定不因 blob 内容改写而变（换过引用的图与基图码集逐条相等）",
    codesOf(ahuav(["check", "--doc", "ahuair", graphPath])).sort().join(","),
    codesOf(ahuav(["check", "--doc", "ahuair", BASE_GRAPH])).sort().join(","));
  check("改过的图仍能被本层算出根哈希（A5 独立锚的口径不随 blob 内容改写而失效）",
    /^[0-9a-f]{64}$/.test(ahuav(["check", "--doc", "ahuair", graphPath]).json.base || ""), true);
}

const bad = results.filter((x) => !x.ok);
for (const x of bad) console.log(`不一致 ${x.name}: got=${x.got} want=${x.want}`);
console.log(`6c 冒烟断言 ${results.length} 条，不一致 ${bad.length} 条`);
if (process.env.SMOKE_KEEP === "1") console.log("tmp =", tmp); else fs.rmSync(tmp, { recursive: true, force: true });
process.exit(bad.length ? 1 : 0);
