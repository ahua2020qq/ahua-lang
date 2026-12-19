// AHUA ahuav：C7（多候选比较的硬契约门槛）三向自证
// 判据来源（一手）：schema/diagnostics.json 的 E_CANDIDATE_CONTRACT 条目（owner=ahuav，释义逐字
// "A candidate fails a hard contract and cannot be selected. When every candidate fails, all are rejected and no ranking applies."）、
// spec/0.2-draft.md:107（同一变换的多个实现是多个 Transform 节点，IR 里不选中）、spec/0.1-core.md:104
// （candidate_set.target / candidates 允许种类＝Transform）、schema/ahuair.schema.json 的
// $defs.transform.impl（"null = declared interface only, no candidate yet."）与
// $defs.candidate_set.selection_rule.confirm_set（"Held-out confirmation set, separate from any development set"）。
// 三向：能抓错（10 例逐条钉码＋落点＋节点 id＋message 片段）、不误抓（正例零诊断＋把缺陷改回去诊断消失）、
//       现件干净（每份诊断件合 ahuadiag；夹具形状先过 C1，规则层码才归因得到）。
// 另两支判不出，本件钉的是「如实声明」而不是「判过」：比较维度与结果是账本事件、平票条款写在
// selection_rule.rule 的自由文本里 → 由 CLI 在 stderr 记 NOT_MEASURED，不算通过。
// 夹具由 conformance/dev/ahuav/tools/gen-cand.mjs 生成，期望写在 cand/CASES.json。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const D = path.join(ROOT, "conformance", "dev", "ahuav", "cand");
const BASE_GRAPH = path.join(ROOT, "conformance", "dev", "ahuav", "graph", "graph.base.ahuair.json");
const CODE = "E_CANDIDATE_CONTRACT";

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 170), want: String(want).slice(0, 170) });

function cli(args, cwd = ROOT) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
const run = (file) => cli(["check", "--doc", "ahuair", file]);
const errs = (x) => (x.env ? x.env.diagnostics.filter((d) => d.severity === "error") : []);
const c7Of = (x) => errs(x).filter((d) => d.code === CODE);
const sig = (list) => list.map((d) => d.code + "@" + d.path).sort().join(",");

const meta = JSON.parse(fs.readFileSync(path.join(D, "CASES.json"), "utf8"));
const baseGraph = JSON.parse(fs.readFileSync(BASE_GRAPH, "utf8"));
const sreg = new Registry();
for (const n of ["ahuadiag", "ahuair", "ahuapatch"]) sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8"));
const regEntry = (reg.diagnostics || reg.codes).find((d) => d.code === CODE);

// —— 0. 夹具台账：磁盘 == 清单；每例先过 C1（形状干净），规则层结论才归因得到 ——
const onDisk = fs.readdirSync(D).filter((f) => /^graph\.c7\..*\.ahuair\.json$/.test(f)).sort();
check("磁盘上的 C7 图与 CASES.json 一致", onDisk.join(","), Object.values(meta.cases).map((c) => c.graph).sort().join(","));
check("C7 夹具例数", Object.keys(meta.cases).length, 10);
for (const [dir, c] of Object.entries(meta.cases)) {
  const g = JSON.parse(fs.readFileSync(path.join(D, c.graph), "utf8"));
  check(dir + " 夹具形状合 ahuair（C1 干净）", validate(sreg, "urn:ahua:schema:ahuair:v0", g).valid, true);
  const cs = g.nodes.find((n) => n.kind === "CandidateSet");
  check(dir + " 候选集下标与清单一致", g.nodes.indexOf(cs), c.cs_index);
  check(dir + " 候选集就是基图那一个", cs && cs.id, c.candidate_set);
  check(dir + " 的 schema 诊断为零（码都来自规则层）",
    run(path.join(D, c.graph)).env.diagnostics.filter((d) => /^E_SCHEMA|^E_UNKNOWN_FIELD/.test(d.code)).length, 0);
}
// 基图自身的 C7 前提：候选≥1、全是 Transform、契约齐、确认集与图内数据集不同 blob
const baseCS = baseGraph.nodes.find((n) => n.kind === "CandidateSet");
check("基图候选都是 Transform", baseCS.candidates.every((id) => baseGraph.nodes.find((n) => n.id === id).kind === "Transform"), true);
check("基图确认集 blob 不等于图内任何数据集 blob",
  baseGraph.nodes.filter((n) => n.kind === "Dataset").some((n) => n.content.blob_hash === baseCS.selection_rule.confirm_set.blob_hash), false);

// —— 1. 能抓错：逐例对账（码集、落点、节点 id、message 片段、退出码、诊断件形状） ——
for (const [dir, c] of Object.entries(meta.cases)) {
  const x = run(path.join(D, c.graph));
  const want = c.expect.map((e) => e.code + "@" + e.path).sort().join(",");
  const wantOther = (c.expect_other_codes || []).slice().sort().join(",");
  check(dir + " 的 " + CODE + " 码集与落点", sig(c7Of(x)), want);
  check(dir + " 整套 error 码集（含分层例的 C2 码）",
    [...new Set(errs(x).map((d) => d.code))].sort().join(","),
    [...new Set(c.expect.map((e) => e.code).concat(c.expect_other_codes || []))].sort().join(","));
  check(dir + " 退出码", x.exit, c.expect_exit);
  check(dir + " 除 C7 与声明外没有其他规则层码",
    errs(x).filter((d) => d.code !== CODE && !(c.expect_other_codes || []).includes(d.code) && !/^E_SCHEMA|^E_UNKNOWN_FIELD/.test(d.code)).map((d) => d.code).join(","), "");
  check(dir + " 诊断件合 ahuadiag", validate(sreg, "urn:ahua:schema:ahuadiag:v0", x.env).valid, true);
  for (const e of c.expect) {
    const d = x.env.diagnostics.find((y) => y.code === e.code && y.path === e.path);
    check(dir + " " + e.path + " 定位到候选集节点", d && d.node, e.node);
    check(dir + " " + e.path + " message 含码与路径", d && d.message, e.code + " " + e.path + "：" + (d ? d.actual : ""));
    for (const frag of (e.must_contain_all || (e.must_contain ? [e.must_contain] : []))) {
      check(dir + " " + e.path + " 说明含「" + frag + "」", d && d.message.includes(frag), true);
    }
    check(dir + " " + e.path + " 的 expected/hint 非空", d && !!(d.expected && d.hint), true);
    check(dir + " " + e.path + " 不是可自动修补的", d && (d.fixable === false && d.patch_template === null && d.verified_on === null), true);
  }
}
// 五个反例把三类判定各钉一次：契约不符、无实现体、整组拒绝、确认集污染、一个候选两处缺陷只出一条
check("整组拒绝只出一条组级诊断", c7Of(run(path.join(D, meta.cases["case-all-rejected"].graph))).filter((d) => d.path.endsWith("/candidates")).length, 1);
check("同一候选两处缺陷只出一条", c7Of(run(path.join(D, meta.cases["case-two-defects-one-candidate"].graph))).length, 1);

// —— 2. 不误抓：正例零诊断；把缺陷改回去，诊断随之消失（证明码由缺陷引起，不由夹具形状引起） ——
for (const dir of ["case-sound", "case-tie-clause-free-text"]) {
  const x = run(path.join(D, meta.cases[dir].graph));
  check(dir + " 零诊断（不误抓）", x.env.diagnostics.length, 0);
  check(dir + " 退出码 0", x.exit, 0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-c7-"));
function fixUp(dir, label, patch) {
  const g = JSON.parse(fs.readFileSync(path.join(D, meta.cases[dir].graph), "utf8"));
  patch(g);
  const f = path.join(tmp, "fixed-" + label + ".ahuair.json");
  fs.writeFileSync(f, JSON.stringify(g, null, 2) + "\n");
  const x = run(f);
  check(dir + " 修好「" + label + "」后不再报 " + CODE, c7Of(x).map((d) => d.path).join(","), "");
  check(dir + " 修好后整套规则层诊断清零", errs(x).length, 0);
  return x;
}
const TARGET = "01K8Z3Q9V2J5N7X4M6P8R0T206";
const T2 = "01K8Z3Q9V2J5N7X4M6P8R0T212";
const CONTRACT = "01K8Z3Q9V2J5N7X4M6P8R0T205";
const csOf = (g) => g.nodes.find((n) => n.kind === "CandidateSet");
const implOf = () => structuredClone(baseGraph.nodes.find((n) => n.id === TARGET).impl);
fixUp("case-wrong-contract", "契约改回同一条", (g) => { g.nodes.find((n) => n.id === T2).contract = CONTRACT; });
fixUp("case-no-impl", "补上实现体", (g) => { g.nodes.find((n) => n.id === T2).impl = implOf(); });
fixUp("case-confirm-set-is-dev-set", "确认集换成图外 blob", (g) => {
  csOf(g).selection_rule.confirm_set.blob_hash = csOf(baseGraph).selection_rule.confirm_set.blob_hash;
});
fixUp("case-all-rejected", "两个候选都补齐", (g) => {
  const [a, b] = csOf(g).candidates.map((id) => g.nodes.find((n) => n.id === id));
  a.impl = implOf(); b.contract = a.contract;
});
// 反向：把正例的一处确认集改脏，必须立刻报（防止「修好」是假的）
{
  const g = structuredClone(baseGraph);
  csOf(g).selection_rule.confirm_set.blob_hash = g.nodes.find((n) => n.kind === "Dataset").content.blob_hash;
  const f = path.join(tmp, "dirtied.ahuair.json");
  fs.writeFileSync(f, JSON.stringify(g, null, 2) + "\n");
  check("正例确认集改脏立刻报错", sig(c7Of(run(f))), CODE + "@/nodes/" + baseGraph.nodes.indexOf(csOf(baseGraph)) + "/selection_rule/confirm_set");
}

// —— 3. 判不出的两支：CLI 必须每次带 CandidateSet 都声明 NOT_MEASURED，且不得为「平票」自由文本出码 ——
{
  const x = run(path.join(D, meta.cases["case-tie-clause-free-text"].graph));
  check("带候选集的图 stderr 声明 C7 只判硬契约", /C7 只判了硬契约/.test(x.stderr), true);
  check("声明点名比较维度与结果在账本事件里", /比较维度与结果在账本事件/.test(x.stderr), true);
  check("声明点名平票条款在自由文本里", /平票条款在 selection_rule\.rule 自由文本/.test(x.stderr), true);
  check("声明口径是不可评不算通过", /NOT_MEASURED，不算通过/.test(x.stderr), true);
  check("声明里的候选集计数", /图里有 (\d+) 个 CandidateSet/.exec(x.stderr)[1], "1");
  const repo = run(path.join(ROOT, "examples", "schema-v0", "graph.valid.ahuair.json"));
  check("无候选集的图不声明 C7 未判（不误报边界）", /C7 只判了硬契约/.test(repo.stderr), false);
  // 账本在场也不得凭空造出「比较结果」类诊断：C7 的码只有一条
  const led = path.join(ROOT, "conformance", "dev", "ahuav", "ledger");
  const keys = path.join(led, "keys.json");
  const withLedger = cli(["check", "--doc", "ahuair", path.join(D, meta.cases["case-wrong-contract"].graph), "--ledger", led, "--keys", keys]);
  check("给了账本，C7 仍只出硬契约那一码", c7Of(withLedger).map((d) => d.path).join(","), "/nodes/20/candidates/1");
  check("账本在场不会让 C7 多判一支比较结果",
    errs(withLedger).filter((d) => /^E_CANDIDATE_(RANK|TIE|COMPARE)/.test(d.code)).length, 0);
}

// —— 4. 确定性：同一夹具两次跑逐字节相同；规则层不读墙钟 ——
{
  const f = path.join(D, meta.cases["case-all-rejected"].graph);
  const a = run(f), b = run(f);
  check("同一图两次跑 stdout 逐字节相同", a.stdout === b.stdout && a.stdout.length > 0, true);
  check("C7 判定与账本无关（不带 --ledger 也能出码）", a.exit, 1);
  const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "rules.mjs"), "utf8");
  check("rules.mjs 不含墙钟调用（判定不随日期变）", /Date\.now\(|new Date\(/.test(src), false);
}

// —— 5. 一手依据核对：注册表释义与实现口径一致，归口是 ahuav ——
{
  check("注册表里该码存在", !!regEntry, true);
  check("注册表归口 owner", regEntry.owner, "ahuav");
  check("注册表释义含「no ranking applies」", /no ranking applies/.test(regEntry.description), true);
  const all = c7Of(run(path.join(D, meta.cases["case-all-rejected"].graph)));
  check("实现的组级消息照释义写「不排名」", all.some((d) => d.path.endsWith("/candidates") && /不排名/.test(d.message)), true);
  check("实现把「不能被选中」写进逐条消息", all.filter((d) => /\/candidates\/\d+$/.test(d.path)).every((d) => /不能被选中/.test(d.message)), true);
  check("确认集污染用的是同码（未自造新码）",
    c7Of(run(path.join(D, meta.cases["case-confirm-set-is-dev-set"].graph))).every((d) => d.code === CODE), true);
}

// —— 6. 门禁：码表对账仍零缺口，且本层用码数不低于 C7 落码后的 35（精确总数由 view.test.mjs 钉）——
{
  const codes = cli(["codes"]);
  check("ahuav codes 退出码", codes.exit, 0);
  check("codes 报零缺口零归口不符", /缺口 0 个.*归口不符 0 个/.test(codes.stdout), true);
  const used = Number(/ahuav 本层用码 (\d+) 个/.exec(codes.stdout)[1]);
  check("codes 的本层用码数 >= C7 时的 35（后续步骤只会并入不会掉）", used >= 35, true);
  check("C7 的 E_CANDIDATE_CONTRACT 已登记（注册表 owner 对得上）",
    (JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8")).codes.find((c) => c.code === "E_CANDIDATE_CONTRACT") || {}).owner, "ahuav");
}

const bad = results.filter((r) => !r.ok);
for (const r of bad) console.log(`不一致 ${r.name}: got=${r.got} want=${r.want}`);
console.log(`C7 断言 ${results.length} 条，不一致 ${bad.length} 条`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(bad.length ? 1 : 0);
