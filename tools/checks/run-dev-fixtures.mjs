#!/usr/bin/env node
// Ahua T09：dev 夹具执行器（三向自证的执行件）
//   向 1「能抓错」：每个 REJECT 用例必须命中预期 FAIL 码集，且 exit=1；
//   向 2「不误抓」：每个 PASS/WARN 用例的 FAIL 集与 WARN 集必须与期望逐项相等（多一个也算失败）；
//   向 3「现件干净/如实登记」：report_only 组对现行 docs/ 与现行台账跑一遍，只登记不断言。
// 判等口径：exit code + FAIL 码集 + WARN 码集（各自排序去重，顺序无关）——见 conformance/dev/manifest.json.caliber。
// 用法：node tools/checks/run-dev-fixtures.mjs [--only <case-id>] [--quiet]
// 退出码：0 = 全部用例通过；1 = 有用例不通过；2 = 夹具/清单错误。
import fs from "node:fs";
import path from "node:path";
// AHUA_STABLE_AT=<ISO> 时输出件用同一时刻，便于台账快照跨重跑保持稳定（不冻结会每次改 bytes）。
const STABLE_AT = () => process.env.AHUA_STABLE_AT || new Date().toISOString();
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const MAN = path.join(ROOT, "conformance", "dev", "manifest.json");
if (!fs.existsSync(MAN)) { console.error("缺 manifest.json，先跑 build-dev-fixtures.mjs"); process.exit(2); }
const manifest = JSON.parse(fs.readFileSync(MAN, "utf8"));
const TOOLS = {
  "spec-ref-completeness": path.join(ROOT, "tools", "checks", "spec-ref-completeness.mjs"),
  "hash-ledger-audit": path.join(ROOT, "tools", "checks", "hash-ledger-audit.mjs"),
};
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const quiet = process.argv.includes("--quiet");

function runCase(c) {
  // 跑前先删本次要落的出件：否则上一轮的残件会让"工具没写出结果件/清单件"这一类失败被旧内容掩盖。
  const ji = c.argv.indexOf("--json");
  const jsonOut = ji >= 0 ? c.argv[ji + 1] : undefined;
  for (const p of [jsonOut, c.artifact_check]) {
    if (!p) continue;
    const abs = path.join(ROOT, p);
    if (fs.existsSync(abs)) fs.rmSync(abs);
  }
  const r = spawnSync(process.execPath, [TOOLS[c.tool], ...c.argv], { cwd: ROOT, encoding: "utf8" });
  const outFile = jsonOut;
  let codes = [], failCodes = [], warnCodes = [], fails = 0, warns = 0;
  if (outFile && fs.existsSync(path.join(ROOT, outFile))) {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, outFile), "utf8"));
    const list = j.findings || [];
    codes = [...new Set(list.map((f) => f.code))].sort();
    failCodes = [...new Set(list.filter((f) => f.severity === "FAIL").map((f) => f.code))].sort();
    warnCodes = [...new Set(list.filter((f) => f.severity === "WARN").map((f) => f.code))].sort();
    fails = list.filter((f) => f.severity === "FAIL").length;
    warns = list.filter((f) => f.severity === "WARN").length;
  } else if (c.argv.includes("--json")) {
    return { id: c.id, ok: false, why: "工具未写出 JSON 结果件", exit: r.status, codes: [] };
  }
  if (c.artifact_check && !fs.existsSync(path.join(ROOT, c.artifact_check))) {
    return { id: c.id, ok: false, why: `声明件未落盘 ${c.artifact_check}`, exit: r.status, codes };
  }
  const exp = [...(c.expect_codes || [])].sort();
  const expWarn = [...(c.expect_warns || [])].sort();
  const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const same = eq(exp, failCodes) && eq(expWarn, warnCodes);
  const forbidden = (c.forbid_codes || []).filter((x) => codes.includes(x));
  const okExit = r.status === c.expect_exit;
  const ok = same && okExit && !forbidden.length;
  return { id: c.id, ok, exit: r.status, expect_exit: c.expect_exit, codes, fail_codes: failCodes, warn_codes: warnCodes, expected: exp, expected_warns: expWarn, forbidden, fails, warns, why: !okExit ? `exit ${r.status}≠${c.expect_exit}` : forbidden.length ? `出现禁现码 ${forbidden.join(",")}` : !same ? `FAIL 集 实际[${failCodes.join(",")}] 期望[${exp.join(",")}] / WARN 集 实际[${warnCodes.join(",")}] 期望[${expWarn.join(",")}]` : "" };
}

let bad = 0, ran = 0;
const caseResults = [];
for (const c of manifest.cases) {
  if (only && c.id !== only) continue;
  const res = runCase(c);
  caseResults.push(res);
  ran++;
  if (!res.ok) bad++;
  if (!quiet) console.log(`${res.ok ? "PASS" : "FAIL"} ${c.id.padEnd(26)} exit=${res.exit} codes=[${res.codes.join(",")}] ${res.why || ""}`);
}
console.log("--- report_only（对现行件的真实扫描，不断言）---");
const report = [];
for (const c of manifest.report_only || []) {
  const res = runCase(c);
  report.push(res);
  console.log(`REG  ${c.id.padEnd(16)} exit=${res.exit} FAIL=${res.fails} WARN=${res.warns} codes=[${res.codes.join(",")}]`);
}
console.log(`用例 ${ran} 个，不通过 ${bad} 个`);
fs.writeFileSync(path.join(ROOT, "tools", "checks", "out", "dev-fixture-run.json"), JSON.stringify({ at: STABLE_AT(), node: process.version, caliber: manifest.caliber, cases: caseResults, report_only: report, cases_run: ran, cases_failed: bad }, null, 2) + "\n");
process.exit(bad ? 1 : 0);
