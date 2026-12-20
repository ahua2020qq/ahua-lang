// AHUA ahuav：C1 CLI 三向自证（能抓错 / 不误抓 / 现件干净 + 注册表缺口门禁 + 严格 JSON 层）
// 用子进程跑 CLI，断言退出码与诊断件；诊断件本身再拿 schema 层独立复核一遍。
// 注册表缺口门禁不依赖"当前注册表恰好缺码"（0.0.6-seed 已登记 E_SCHEMA_MALFORMED），
// 而是在临时目录里造一份删掉该码的注册表，验证门禁仍能抓、且不抓合法例。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { graphBase } from "../hash.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join("tools", "ahuav", "ahuav.mjs");
const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 140), want: String(want).slice(0, 140) });

function cli(args, cwd = ROOT) {
  const r = spawnSync(process.execPath, [path.join(cwd, CLI), ...args], { cwd, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
function cliHarness(args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "ahuav", "harness.mjs"), ...args], { cwd: ROOT, encoding: "utf8" });
  return { exit: r.status, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
const onlyCode = (x) => {
  const list = Array.isArray(x) ? x : x && Array.isArray(x.diagnostics) ? x.diagnostics : null;
  return list ? [...new Set(list.map((d) => d.code))].sort().join(",") : "";
};

// schema 复核诊断件用同一批 schema（CLI 自校验过，这里独立再核一次，防自校验被改坏）
const sreg = new Registry();
for (const n of ["ahuair", "ahuapatch", "ahuadiag", "ahuacontext", "ahualedger", "ledger-view"]) {
  sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", n + ".schema.json"), "utf8")));
}

// —— 现件干净 + 不误抓：27 例 schema-v0 全部按 MANIFEST 结论落到对的退出码与码集 ——
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "examples", "schema-v0", "MANIFEST.json"), "utf8"));
let diagBad = 0, shapeCase = null, unknownCase = null;
for (const s of manifest.samples) {
  const rel = path.join("examples", "schema-v0", s.file);
  const r = cli(["c1", "--doc", s.schema, rel]);
  const errCodes = r.env ? r.env.diagnostics.filter((d) => d.severity === "error") : [];
  check(`c1 ${s.file} → ${s.expect}`, r.exit, s.expect === "valid" ? 0 : 1);
  check(`c1 ${s.file} 诊断件合 ahuadiag`, r.env ? validate(sreg, "urn:ahua:schema:ahuadiag:v0", r.env).valid : "无 stdout 件", true);
  check(`c1 ${s.file} 默认不开 dev 开关时不报缺口`, /registry_gap/.test(r.stderr), false);
  if (s.expect === "valid" && errCodes.length) diagBad++;
  if (s.expect === "invalid" && !errCodes.length) diagBad++;
  const hasUnknown = errCodes.some((d) => d.code === "E_UNKNOWN_FIELD");
  if (!hasUnknown && !shapeCase && errCodes.some((d) => d.code === "E_SCHEMA_MALFORMED")) shapeCase = { file: s.file, schema: s.schema, only: onlyCode(errCodes) };
  if (hasUnknown && !unknownCase) unknownCase = { file: s.file, first: errCodes.find((d) => d.code === "E_UNKNOWN_FIELD") };
}
check("27 例里合法例零诊断、非法例至少一条", diagBad, 0);
check("存在只犯形状错的样例（供门禁取材）", shapeCase !== null, true);
check("门禁取材样例只犯形状码", shapeCase && shapeCase.only, "E_SCHEMA_MALFORMED");

// —— 未知字段码归口 + 定位到指针与节点 id（不用行号） ——
check("E_UNKNOWN_FIELD 带 JSON 指针", unknownCase && /^\/(nodes\/\d+\/)?.+/.test(unknownCase.first.path), true);
check("E_UNKNOWN_FIELD 带稳定 node id", unknownCase && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(String(unknownCase.first.node)), true);

// —— 合法 ahuair 图的 base 字段与哈希层实算一致（C1 与 base 口径同源） ——
{
  const rel = path.join("examples", "schema-v0", "graph.valid.ahuair.json");
  const r = cli(["c1", "--doc", "ahuair", rel]);
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  check("合法图自动填 base 且等于 graphBase()", r.env && r.env.base, graphBase(g));
}

// —— 注册表缺口门禁：临时树里删掉 E_SCHEMA_MALFORMED，门禁必须抓；合法例必须不抓 ——
if (shapeCase) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-gate-"));
  fs.mkdirSync(path.join(tmp, "tools", "ahuav"), { recursive: true });
  // 拷贝清单从 CLI 的本地 import 现场取（含传递 import），不手列：漏一个模块会让子进程以
  // 「找不到模块」退出 1，把门禁断言伪装成静默通过的回归。
  const localDeps = (entry) => {
    const seen = new Set();
    const stack = [entry];
    while (stack.length) {
      const f = stack.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      const src = fs.readFileSync(path.join(ROOT, "tools", "ahuav", f), "utf8");
      for (const m of src.matchAll(/from "\.\/([^"]+\.mjs)"/g)) stack.push(m[1]);
    }
    return [...seen].sort();
  };
  const locals = localDeps("ahuav.mjs");
  // C8 起 text.mjs 也在 CLI 的传递依赖里（它只 import schema.mjs 与 json-strict.mjs，不新增第三方依赖）
  check("沙箱模块清单含 CLI 本体与传递依赖", locals.join(","), "ahuav.mjs,evidence.mjs,hash.mjs,jcs.mjs,json-strict.mjs,rules.mjs,schema.mjs,secret.mjs,text.mjs,view.mjs");
  for (const f of locals) {
    fs.copyFileSync(path.join(ROOT, "tools", "ahuav", f), path.join(tmp, "tools", "ahuav", f));
  }
  check("沙箱里每个模块都拷到了", locals.every((f) => fs.existsSync(path.join(tmp, "tools", "ahuav", f))), true);
  fs.mkdirSync(path.join(tmp, "schema"), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, "schema"))) {
    if (!f.endsWith(".json")) continue;
    if (f !== "diagnostics.json") { fs.copyFileSync(path.join(ROOT, "schema", f), path.join(tmp, "schema", f)); continue; }
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", f), "utf8"));
    const kept = d.codes.filter((c) => c.code !== "E_SCHEMA_MALFORMED");
    check("临时注册表确实少了一码", kept.length, d.codes.length - 1);
    fs.writeFileSync(path.join(tmp, "schema", f), JSON.stringify({ ...d, codes: kept }, null, 2), "utf8");
  }
  fs.mkdirSync(path.join(tmp, "examples", "schema-v0"), { recursive: true });
  for (const f of [shapeCase.file, "graph.valid.ahuair.json"]) {
    fs.copyFileSync(path.join(ROOT, "examples", "schema-v0", f), path.join(tmp, "examples", "schema-v0", f));
  }
  const badRel = path.join("examples", "schema-v0", shapeCase.file);
  const blocked = cli(["c1", "--doc", shapeCase.schema, badRel], tmp);
  check("形状码未入册时默认 exit 2（不是静默通过）", blocked.exit, 2);
  check("exit 2 时 stdout 不发出诊断件", blocked.env, null);
  check("exit 2 的 stderr 给出缺口清单", /registry_gap.*E_SCHEMA_MALFORMED/.test(blocked.stderr), true);
  const dev = cli(["c1", "--doc", shapeCase.schema, "--allow-registry-gap", badRel], tmp);
  check("开 dev 开关后 exit 1 并发出该码", dev.exit + "/" + (onlyCode(dev.env).includes("E_SCHEMA_MALFORMED") ? "sent" : "missing"), "1/sent");
  check("开 dev 开关后 stderr 仍记 registry_gap", /registry_gap: E_SCHEMA_MALFORMED/.test(dev.stderr), true);
  check("开 dev 开关后诊断件仍合 ahuadiag", dev.env ? validate(sreg, "urn:ahua:schema:ahuadiag:v0", dev.env).valid : "无 stdout 件", true);
  const okSandbox = cli(["c1", "--doc", "ahuair", path.join("examples", "schema-v0", "graph.valid.ahuair.json")], tmp);
  check("缺口注册表下的合法例不受门禁牵连（不误抓）", okSandbox.exit, 0);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// —— codes 子命令：注册表 0.0.6-seed 已收 E_SCHEMA_MALFORMED，本层应当零缺口 ——
{
  const r = cli(["codes"]);
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8"));
  const row = reg.codes.find((c) => c.code === "E_SCHEMA_MALFORMED");
  check("codes 子命令报出的注册表码数", /共 (\d+) 码/.exec(r.stdout)[1], String(reg.codes.length));
  check("codes 子命令零缺口", /缺口 0 个/.test(r.stdout), true);
  check("codes 子命令退出码（无缺口=0）", r.exit, 0);
  check("注册表里 E_SCHEMA_MALFORMED 归 ahuav", row && row.owner, "ahuav");
  check("PM 裁决 m-a23871ca1ebb 已写进该码来源", row && /m-a23871ca1ebb/.test(String(row.source)), true);
}

// —— 严格 JSON 层：重复键 / BOM / 原始控制字符 各走一次 CLI ——
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-c1-"));
  const cases = [
    ["dup.json", '{"a":1,"a":2}', "E_JSON_DUPLICATE_KEY"],
    ["bom.json", String.fromCharCode(0xfeff) + "{}", "E_JSON_MALFORMED"],
    ["ctrl.json", '{"a":"' + String.fromCharCode(1) + '"}', "E_JSON_INVALID_STRING"],
  ];
  for (const [name, text, want] of cases) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, text, "utf8");
    const r = cli(["c1", "--doc", "ahuair", path.relative(ROOT, f)]);
    check(`严格层 ${want} 经 CLI 发出`, onlyCode(r.env) || "exit" + r.exit, want);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

// —— 环境错误一律 exit 2，不混进退出码 1 ——
check("未知 --doc 退出 2", cli(["c1", "--doc", "nope", path.join("examples", "schema-v0", "graph.valid.ahuair.json")]).exit, 2);
check("未知选项退出 2", cli(["c1", "--bogus", "x"]).exit, 2);
check("缺输入文件退出 2", cli(["c1", "--doc", "ahuair"]).exit, 2);
check("读不到的文件退出 2", cli(["c1", "--doc", "ahuair", "examples/schema-v0/nope.json"]).exit, 2);
check("--help 退出 0", cli(["--help"]).exit, 0);

// —— README 对账：文档里的码数与路径必须是实盘值（PM m-05382678162d 第 6a 条：README 要对齐现有 CLI）——
{
  const rm = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "README.md"), "utf8");
  const codes = cli(["codes"]);
  check("codes 退出 0", codes.exit, 0);
  const m = codes.stdout.match(/注册表 (\S+) 共 (\d+) 码；ahuav 本层用码 (\d+) 个；缺口 (\d+) 个；归口不符 (\d+) 个；共用白名单待改归口 (\d+) 个/);
  check("codes 对账行形状可解析", m !== null, true);
  if (m) {
    for (const label of ["注册表 `" + m[1] + "` 共 " + m[2], "本层用码 **" + m[3] + "**", "缺口 **" + m[4] + "**",
      "归口不符 **" + m[5] + "**", "待改归口 " + m[6] + " 个"]) {
      check("README 里的「" + label + "」与实盘一致", rm.includes(label), true);
    }
  }
  const cited = [...new Set([
    ...(rm.match(/`([A-Za-z][A-Za-z0-9._/-]*\/[A-Za-z0-9._-]+\.(?:mjs|json|md|ahua|ahuair|pegjs|jsonl))(?::\d+)?`/g) || []).map((s) => s.slice(1, -1).replace(/:\d+$/, "")),
    ...(rm.match(/`node ([A-Za-z0-9._/-]+\.mjs)/g) || []).map((s) => s.slice(6)),
  ])];
  check("README 至少引用 8 条可回指路径", cited.length >= 8, true);
  for (const p of cited) check("README 引用的 " + p + " 在盘上", fs.existsSync(path.join(ROOT, p)), true);
  // 测试件清单双向钉：README 大列表点名的套件集合必须与盘上目录逐字相等（漏了或多写都算文档没跟着代码走）
  const suites = fs.readdirSync(path.join(ROOT, "tools", "ahuav", "tests")).filter((f) => f.endsWith(".test.mjs")).sort().map((f) => f.replace(/\.test\.mjs$/, ""));
  const brace = rm.match(/tools\/ahuav\/tests\/\{([a-z0-9,_-]+)\}\.test\.mjs/);
  check("README 点名的套件集合 == 盘上套件目录", (brace ? brace[1].split(",") : []).slice().sort().join(","), suites.slice().sort().join(","));
  for (const named of brace ? brace[1].split(",") : []) {
    check("README 点名的 " + named + ".test.mjs 在盘上", fs.existsSync(path.join(ROOT, "tools", "ahuav", "tests", named + ".test.mjs")), true);
  }
  check("README 里的套件数「下共 " + suites.length + " 件」与盘上一致", rm.includes("下共 " + suites.length + " 件"), true);
  // harness 是受控运行入口，README 里写的用法必须和它自己的 --help 对得上（不能文档一套 CLI 一套）
  const hp = cliHarness(["--help"]);
  check("harness --help 退出 0", hp.exit, 0);
  for (const flag of ["--case", "--graph", "--patch", "--context", "--ledger", "--keys", "--text", "--binding", "--view", "--blob",
    "--fixture-mode", "--fixture-manifest", "--fixture-manifest-sha256", "--fixture-run-record", "--expect", "--out", "--quiet", "--allow-registry-gap"]) {
    check("harness 支持的 " + flag + " 在 README 里有交代", rm.includes(flag), true);
    check("harness --help 里也列了 " + flag, hp.stdout.includes(flag), true);
  }
  check("README 的 harness 复算命令逐字可在盘上跑（--quiet 那条）", rm.includes("node tools/ahuav/harness.mjs --case dev-view"), true);
  // ahuav 自己的选项与 README 双向钉：--help 里每个选项都要在 README 有交代（新增选项忘了写文档即断）
  const opts = [...new Set((cli(["--help"]).stdout.match(/^ {2}--[a-z0-9-]+/gm) || []).map((s) => s.trim()))];
  // 16 → 17：check --doc ahuapatch 的 --context（上下文切片，R08–R11，PM m-a8745e26dc6b 第 2 项）。
  check("--help 的选项清单可解析且不少于实盘数", opts.length, 17);
  for (const f of opts) check("CLI 选项 " + f + " 在 README 里有交代", rm.includes(f), true);
  check("README 写了 --blobs 目录形式与逐条形式的优先次序", /`--blobs <目录>[\s\S]{0,200}以 `--blob` 逐条点名的那份为准/.test(rm), true);
  check("README 声称零依赖：tools/ahuav 下不得有 package.json", fs.existsSync(path.join(ROOT, "tools", "ahuav", "package.json")), false);
  // 6c：README 必须有一节把与对端的接口实测结论落字，且不能还挂在"未做"里
  const sec = rm.split(/^## /m).find((s) => s.startsWith("与 `tools/ahuad` / `tools/runner` 的接口冒烟"));
  check("README 有 6c 接口冒烟小节", sec !== undefined, true);
  if (sec) {
    for (const need of ["--keys", "JSONL", "view_kind: fixture", "E_LEDGER_BLOB_UNRESOLVED", "interface_closure_hash", "child_process"]) {
      check("6c 小节写了 " + need + " 这条实测口径", sec.includes(need), true);
    }
    const todo = rm.split(/^## /m).find((s) => s.startsWith("未做 / 已知缺口")) || "";
    check("未做清单里没有 6c 的接口冒烟（已交付不许再挂未做）", /ahuad.*接口冒烟|冒烟（第 6c/.test(todo), false);
    check("未做清单登记了 --keys／账本载体形状缺口未定归口", /形状缺口.*未落成|未落成正式适配层/.test(todo), true);
    // 文档里的每条断言都得有测试件来源：冒烟件源码里必须真有对应断言，不是 README 单方面声称
    const smoke = fs.readFileSync(path.join(ROOT, "tools", "ahuav", "tests", "integration-smoke.test.mjs"), "utf8");
    check("6c 小节声称的两侧同拒在冒烟件里确有对应断言",
      [/E_LEDGER_SIGNATURE_INVALID/, /E_LEDGER_VIEW_INVALID/, /E_RUNNER_BLOB_MISSING/].every((re) => re.test(smoke)), true);
    // 冒烟件只在注释里声明过 held-out 边界，代码路径里一处不许出现（本席对它没有读权限）
    check("冒烟件的 held-out 只出现在注释行", smoke.split("\n").filter((l) => l.includes("held-out"))
      .every((l) => /^\s*(\/\/|\*)/.test(l)), true);
  }
}

const bad = results.filter((x) => !x.ok);
for (const x of bad) console.log(`不一致 ${x.name}: got=${x.got} want=${x.want}`);
console.log(`c1 对账 ${results.length} 条，不一致 ${bad.length} 条`);
process.exit(bad.length ? 1 : 0);
