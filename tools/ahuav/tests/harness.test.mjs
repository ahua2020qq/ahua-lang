// AHUA ahuav：通用受控 harness 的三向自证（PM m-05382678162d 第 6b 条）
// 判据来源（一手）：`tools/ahuav/harness.mjs` 自己的 --help、`urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record`
// 的字段清单、`docs/ledger-view-spec.md:9-11`（夹具/生产硬隔离 + 三件外部绑定，不得凭口头声明收裸视图）、
// `docs/heldout-freeze.md:43`（实现方不得读最终集）、`schema/README.md` 规则 10。
// 三向：能抓错（expected 不符 / ahuav 环境错 / 参数缺失 / 哈希不符 / 空执行记录 都要让 harness 非零退出并说清哪一步）；
//       不误抓（dev 基图与夹具视图正例全过、执行记录追加行合 $defs、路径原样透传不被改写成绝对路径）；
//       现件干净（harness 源码里没有任何夹具路径字面量，全部输入来自命令行）。
// 只用 dev 夹具与 examples，绝不指向 conformance 下的冻结集；本席也没有那份的读权限。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const HARNESS = path.join(ROOT, "tools", "ahuav", "harness.mjs");
const DEV = "conformance/dev/ahuav";
const GRAPH = DEV + "/graph/graph.base.ahuair.json";
const VIEW_DIR = DEV + "/view/case-valid";
const REG_SCHEMA = "urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record";
const REG_ROW_FIELDS = ["execution_id", "mode", "view_path", "view_sha256", "manifest_path", "manifest_sha256", "invocation", "started_at", "exit_code", "result"];

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 220), want: String(want).slice(0, 220) });

function harness(args) {
  const r = spawnSync(process.execPath, [HARNESS, ...args], { cwd: ROOT, encoding: "utf8" });
  let rep = null;
  try { rep = JSON.parse(r.stdout); } catch { rep = null; }
  return { exit: r.status, rep, stdout: r.stdout || "", stderr: (r.stderr || "").trim() };
}
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-harness-"));
const reg = new Registry();
for (const f of fs.readdirSync(path.join(ROOT, "schema")).filter((f) => f.endsWith(".schema.json")).sort()) {
  reg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", f), "utf8")));
}
const manifestSha = sha(path.join(ROOT, VIEW_DIR, "MANIFEST.json"));

// —— 1. 不误抓：dev 基图、图+补丁、文本往返三条路都能跑通并如实汇总 ——
{
  const exp = path.join(tmp, "expect-pass.json");
  fs.writeFileSync(exp, JSON.stringify({ graph: { codes: [], exit: 0 } }), "utf8");
  const x = harness(["--case", "base-graph", "--graph", GRAPH, "--expect", exp]);
  check("基图正例退出码 0", x.exit, 0);
  check("基图正例 verdict", x.rep && x.rep.verdict, "pass");
  check("基图正例只跑一步", x.rep && x.rep.steps.length, 1);
  check("基图正例的码集为空", x.rep && x.rep.steps[0].error_codes.join(","), "");
  check("报告记下 ahuav 实算的根哈希", /^[0-9a-f]{64}$/.test(x.rep && x.rep.steps[0].base || ""), true);
  check("报告带 ahuav codes 对账行（含注册表版本）", /注册表 \S+ 共 \d+ 码/.test(x.rep && x.rep.ahuav_codes || ""), true);
  check("报告口径写明未判定不算通过", x.rep && x.rep.caliber.includes("verdict=registered"), true);

  // 补丁例：dev 图例台账里挑一条 exit 0 的 ahuapatch 例（路径全部现取自台账，不手抄）
  const devCases = Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, DEV, "MANIFEST.json"), "utf8")).cases);
  const okPatch = devCases.find((c) => c.doc === "ahuapatch" && c.expect_exit === 0);
  check("dev 台账里有 exit 0 的补丁例", okPatch !== undefined, true);
  if (okPatch) {
    const e2 = path.join(tmp, "expect-patch.json");
    fs.writeFileSync(e2, JSON.stringify({ graph: { codes: [], exit: 0 }, patch: { codes: okPatch.expect_codes, exit: okPatch.expect_exit } }), "utf8");
    const y = harness(["--case", okPatch.id, "--graph", okPatch.graph, "--patch", okPatch.file, "--expect", e2]);
    check("补丁例两步都跑", y.rep && y.rep.steps.map((s) => s.name).join(","), "graph,patch");
    check("补丁例 verdict " + okPatch.id, y.rep && y.rep.verdict, "pass");
  }

  // 文本往返：期望直接从 C8 台账取（公开语料那份文本留着未声明名字，图层码不为空是台账里写好的事实）
  const rt = DEV + "/text/case-rt-all-declarations";
  const rtCase = JSON.parse(fs.readFileSync(path.join(ROOT, DEV, "text", "CASES.json"), "utf8")).cases["rt-all-declarations"];
  const e3 = path.join(tmp, "expect-text.json");
  fs.writeFileSync(e3, JSON.stringify({ text: { codes: rtCase.expect_other_codes, exit: rtCase.expect_exit }, graph: { codes: [], exit: 0 } }), "utf8");
  const z = harness(["--case", "text-roundtrip", "--graph", GRAPH, "--text", rt + "/input.ahua", "--expect", e3]);
  check("文本往返一步与图检查一步都在", z.rep && z.rep.steps.map((s) => s.name).join(","), "graph,text");
  check("文本往返 verdict", z.rep && z.rep.verdict, "pass");
  const dedupCodes = [...new Set(rtCase.expect_other_codes)].sort();
  check("文本往返实测码与台账一致（按码集，不按条数）", z.rep && z.rep.steps[1].error_codes.join(","), dedupCodes.join(","));
  // 台账里这条例实测有 2 个同名诊断，expected 也照抄了 2 个：harness 两侧都去重，所以仍能对上
  check("台账的码表本身带重复（去重语义有实测对象）", rtCase.expect_other_codes.length > dedupCodes.length, true);
  check("重复码不冒充成两条不一致", z.rep && z.rep.mismatches.length, 0);
  check("未写 expected 的步骤记进 unasserted", JSON.stringify((harness(["--case", "no-expect", "--graph", GRAPH]).rep || {}).unasserted_steps), '["graph"]');
  check("只登记不判定退出码仍 0 但 verdict=registered", (() => { const q = harness(["--case", "no-expect", "--graph", GRAPH]); return q.exit + "/" + q.rep.verdict; })(), "0/registered");
}

// —— 2. 能抓错：五种不成立各自退出码与说法都对 ——
{
  const eBad = path.join(tmp, "expect-wrong.json");
  fs.writeFileSync(eBad, JSON.stringify({ graph: { codes: ["E_TEXT_SYNTAX"], exit: 0 } }), "utf8");
  const x = harness(["--case", "wrong-expect", "--graph", GRAPH, "--expect", eBad]);
  check("码集期望错了要 fail", x.exit, 1);
  check("fail 的 verdict", x.rep && x.rep.verdict, "fail");
  check("mismatch 说清期望与实测", x.rep && x.rep.mismatches.some((m) => m.includes("码集期望 E_TEXT_SYNTAX") && m.includes("实测 （空）")), true);

  const eExit = path.join(tmp, "expect-exit.json");
  fs.writeFileSync(eExit, JSON.stringify({ graph: { codes: [], exit: 1 } }), "utf8");
  const y = harness(["--case", "wrong-exit", "--graph", GRAPH, "--expect", eExit]);
  check("退出码期望错了也要 fail", y.exit, 1);
  check("mismatch 点名退出码", y.rep && y.rep.mismatches.some((m) => m.startsWith("graph：退出码期望 1")), true);

  const missing = harness(["--case", "missing", "--graph", DEV + "/graph/graph.nope.ahuair.json"]);
  check("输入文件不在 → 环境错退出 2", missing.exit, 2);
  check("环境错的话术点名是哪个输入", /graph 指向的文件不存在/.test(missing.stderr), true);

  const noGraph = harness(["--case", "nothing"]);
  check("既没图也没文本 → 2", noGraph.exit, 2);
  const patchOnly = harness(["--case", "patch-only", "--patch", DEV + "/graph/graph.base.ahuair.json"]);
  check("只给 --patch 不给 --graph → 2", patchOnly.exit, 2);
  const bogus = harness(["--case", "bogus", "--whatever", "1"]);
  check("未知参数 → 2", bogus.exit, 2);
  const badExp = path.join(tmp, "expect-bad-key.json");
  fs.writeFileSync(badExp, JSON.stringify({ ledger: { codes: [] } }), "utf8");
  const z = harness(["--case", "bad-expect-key", "--graph", GRAPH, "--expect", badExp]);
  check("expected 里出现未知步骤 → 2", z.exit, 2);
  // 记录文件得先在盘上：harness 先查输入存在性，再算清单哈希（顺序不对就会报成「文件不存在」，测不到哈希那条）
  const r0 = path.join(tmp, "r0.jsonl"); fs.writeFileSync(r0, "", "utf8");
  const badSha = harness(["--case", "bad-sha", "--graph", GRAPH, "--view", VIEW_DIR + "/ledger-view.json", "--keys", DEV + "/view/keys.json",
    "--fixture-mode", "--fixture-manifest", VIEW_DIR + "/MANIFEST.json", "--fixture-manifest-sha256", "0".repeat(64), "--fixture-run-record", r0]);
  check("清单实算哈希与参数不符 → 2（不带着不一致去判）", badSha.exit, 2);
  check("不符时先说清是清单哈希", /清单实算 sha256/.test(badSha.stderr), true);
  check("环境错这轮不留执行记录行（没跑就不登记）", fs.readFileSync(r0, "utf8"), "");
  const shortSha = harness(["--case", "short-sha", "--graph", GRAPH, "--view", VIEW_DIR + "/ledger-view.json", "--keys", DEV + "/view/keys.json",
    "--fixture-mode", "--fixture-manifest", VIEW_DIR + "/MANIFEST.json", "--fixture-manifest-sha256", "abc", "--fixture-run-record", path.join(tmp, "r1.jsonl")]);
  check("哈希写法不合 64 位十六进制 → 2", shortSha.exit, 2);
  for (const drop of [["--fixture-manifest", VIEW_DIR + "/MANIFEST.json"], ["--fixture-manifest-sha256", manifestSha], ["--fixture-run-record", path.join(tmp, "r2.jsonl")]]) {
    const args = ["--case", "drop-" + drop[0], "--graph", GRAPH, "--view", VIEW_DIR + "/ledger-view.json", "--keys", DEV + "/view/keys.json", "--fixture-mode"];
    if (drop[0] !== "--fixture-manifest") args.push("--fixture-manifest", VIEW_DIR + "/MANIFEST.json");
    if (drop[0] !== "--fixture-manifest-sha256") args.push("--fixture-manifest-sha256", manifestSha);
    if (drop[0] !== "--fixture-run-record") args.push("--fixture-run-record", path.join(tmp, "r3.jsonl"));
    const d = harness(args);
    check("夹具模式缺 " + drop[0] + " → 2（不接受口头声明受控）", d.exit, 2);
  }
}

// —— 3. 夹具三件外部绑定：正例落记录、反例不落伪造绑定 ——
{
  const rec = path.join(tmp, "run-valid.jsonl");
  const orig = fs.readFileSync(path.join(ROOT, VIEW_DIR, "execution-log.jsonl"), "utf8");
  fs.writeFileSync(rec, orig, "utf8");
  const before = orig.trim().split("\n").length;
  const e = path.join(tmp, "expect-view.json");
  fs.writeFileSync(e, JSON.stringify({ graph: { codes: [], exit: 0 } }), "utf8");
  const x = harness(["--case", "fixture-view", "--graph", GRAPH, "--view", VIEW_DIR + "/ledger-view.json", "--keys", DEV + "/view/keys.json",
    "--fixture-mode", "--fixture-manifest", VIEW_DIR + "/MANIFEST.json", "--fixture-manifest-sha256", manifestSha, "--fixture-run-record", rec, "--expect", e]);
  check("夹具视图正例 verdict", x.rep && x.rep.verdict, "pass");
  const lines = fs.readFileSync(rec, "utf8").trim().split("\n");
  check("执行记录只追加不覆盖（行数 +1）", lines.length, before + 1);
  check("原有的冻结绑定行一字未动", lines.slice(0, before).join("\n") + "\n", orig.endsWith("\n") ? orig : orig + "\n");
  const row = JSON.parse(lines[lines.length - 1]);
  check("追加行的字段与 $defs 逐字相符", Object.keys(row).sort().join(","), REG_ROW_FIELDS.slice().sort().join(","));
  check("追加行进 $defs 校验", validate(reg, REG_SCHEMA, row).valid, true);
  check("追加行记的是本轮真实退出码", row.exit_code, 0);
  check("追加行的 view_sha256 ＝ 视图文件实算", row.view_sha256, sha(path.join(ROOT, VIEW_DIR, "ledger-view.json")));
  check("追加行的 manifest_sha256 ＝ 清单实算", row.manifest_sha256, manifestSha);
  check("追加行的 argv 与报告里的调用一致", JSON.stringify(row.invocation.argv), JSON.stringify(x.rep.steps[0].argv));
  // 临时记录文件本身是绝对路径（测试给的），所以这里钉的是「仓库相对路径没被 harness 改写」而不是「argv 里无绝对路径」
  check("视图路径原样透传（清单按这条字符串绑定）", x.rep.steps[0].argv.includes(VIEW_DIR + "/ledger-view.json"), true);
  check("清单与记录路径也原样透传", x.rep.steps[0].argv.includes(VIEW_DIR + "/MANIFEST.json"), true);

  // 反向钉：记录里没有冻结时那一行 → ahuav 必须拒（E_LEDGER_VIEW_INVALID），harness 不得自己补一行蒙过去
  const empty = path.join(tmp, "run-empty.jsonl");
  fs.writeFileSync(empty, "", "utf8");
  const e2 = path.join(tmp, "expect-view-empty.json");
  fs.writeFileSync(e2, JSON.stringify({ graph: { codes: [], exit: 0 } }), "utf8");
  const y = harness(["--case", "fixture-no-binding", "--graph", GRAPH, "--view", VIEW_DIR + "/ledger-view.json", "--keys", DEV + "/view/keys.json",
    "--fixture-mode", "--fixture-manifest", VIEW_DIR + "/MANIFEST.json", "--fixture-manifest-sha256", manifestSha, "--fixture-run-record", empty, "--expect", e2]);
  check("空执行记录时 ahuav 拒收视图", y.rep && y.rep.steps[0].error_codes.join(","), "E_LEDGER_VIEW_INVALID");
  check("harness 如实报 fail（不把拒收当通过）", y.exit, 1);
  check("harness 没有伪造绑定行（记录里只有本轮结果那一行）", fs.readFileSync(empty, "utf8").trim().split("\n").length, 1);
  check("追加的那一行 mode 只能是 fixture", JSON.parse(fs.readFileSync(empty, "utf8").trim().split("\n")[0]).mode, "fixture");
}

// —— 4. 现件干净：本件不内置任何夹具路径 ——
{
  const src = fs.readFileSync(HARNESS, "utf8");
  check("harness 源码不含 conformance/ 路径字面量", src.includes("conformance/"), false);
  check("harness 源码不含 held-out 字面量", src.includes("held" + "-out/"), false);
  check("harness 源码不含 examples/ 路径字面量", src.includes("examples/"), false);
  check("harness 除 ahuav 外不 spawn 别的可执行件", (src.match(/spawnSync\(/g) || []).length, 1);
  check("harness 只 import node 内置与自身", [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).every((m) => m.startsWith("node:")), true);
  const hp = harness(["--help"]);
  check("harness --help 退出 0", hp.exit, 0);
  check("--help 里写了三条边界", ["--fixture-run-record", "--expect", "本件不猜路径"].every((s) => hp.stdout.includes(s)), true);
}

const bad = results.filter((x) => !x.ok);
for (const x of bad) console.log(`不一致 ${x.name}: got=${x.got} want=${x.want}`);
console.log(`harness 自测 ${results.length} 条，不一致 ${bad.length} 条`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(bad.length ? 1 : 0);
