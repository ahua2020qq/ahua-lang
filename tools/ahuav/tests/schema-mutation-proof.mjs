#!/usr/bin/env node
// AHUA ahuav：schema 层三向自证之"能抓错"（定向变异 schema.mjs → 跑 MANIFEST 对账件 → 还原并核对哈希）
// 用法：node tools/ahuav/tests/schema-mutation-proof.mjs
// 退出码：0 = 预期变异全部按预期（该抓的抓到、判等价的仍等价）且源件哈希还原一致；1 = 与预期不符；2 = 环境错误。
// 等价变异是指"这段代码在本组用例上与不写它等效"，不是漏检：要么用例集里没有能分歧的输入（同时是用例弱点，已准备报 PM），
// 要么该分支在 6 份 schema 里根本没被用到。
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const SRC = path.join(ROOT, "tools", "ahuav", "schema.mjs");
const TEST = path.join(ROOT, "tools", "ahuav", "tests", "schema-manifest.test.mjs");
const sha = (p) => createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const orig = fs.readFileSync(SRC, "utf8");
const before = sha(SRC);
if (!fs.existsSync(TEST)) { console.error("缺对账件"); process.exit(2); }

const CAUGHT = "caught";
const EQUIV = "equivalent";

const muts = [
  ["properties 命中的键不再写注解（父层误报未知字段）",
    "      ann.props.add(k);\n      take(reg, doc, sub, data[k], jp(p, k), rep, ann);",
    "      take(reg, doc, sub, data[k], jp(p, k), rep, ann);", CAUGHT],
  ["unevaluatedProperties 整段失效",
    "if (isObj && sch.unevaluatedProperties !== undefined) {",
    "if (false && isObj && sch.unevaluatedProperties !== undefined) {", CAUGHT],
  ["additionalProperties 整段失效",
    "if (sch.additionalProperties !== undefined) {",
    "if (false && sch.additionalProperties !== undefined) {", CAUGHT],
  ["required 不再检查",
    "if (sch.required) for (const k of sch.required) if (!(k in data))",
    "if (sch.required) for (const k of sch.required) if (false && !(k in data))", CAUGHT],
  ["contains 不再检查",
    'if (n < min) rep.add(p, "contains"',
    'if (false && n < min) rep.add(p, "contains"', CAUGHT],
  ["pattern 不再检查",
    "if (sch.pattern !== undefined && !new RegExp(sch.pattern).test(data))",
    "if (false && sch.pattern !== undefined)", CAUGHT],
  ["oneOf 通过分支的注解不再上卷",
    "for (const r of rs) if (r.valid) mergeInto(ann, r.ann);\n  }\n  if (sch.not",
    "for (const r of rs) if (false && r.valid) mergeInto(ann, r.ann);\n  }\n  if (sch.not", CAUGHT],
  ["integer 放开为任意数字",
    'integer: (v) => typeof v === "number" && Number.isInteger(v),',
    'integer: (v) => typeof v === "number",', CAUGHT],
  ["oneOf 允许多分支同时命中（n!==1 放宽为 n<1）",
    "if (n !== 1) {", "if (n < 1) {", CAUGHT],
  ["minLength/maxLength 改用 UTF-16 码元计数",
    "const cpLen = (s) => [...s].length;", "const cpLen = (s) => s.length;", CAUGHT],
  ["未知关键字守卫放宽为全部忽略",
    'if (k.startsWith("x-") || ASSERTIONS.has(k) || META.has(k)) continue;', "continue;", CAUGHT],
  ["unevaluatedItems 整段失效",
    "if (isArr && sch.unevaluatedItems !== undefined) {",
    "if (false && isArr && sch.unevaluatedItems !== undefined) {", CAUGHT],
  ["propertyNames 整段失效",
    "if (sch.propertyNames !== undefined) for (const k of keys) {",
    "if (false && sch.propertyNames !== undefined) for (const k of keys) {", CAUGHT],
  // 等价变异：实例路径转义里去掉 "/"→"~1" 这一半。6 份 schema 的 properties/patternProperties 键名里没有一个含 "/"，
  // 所以本用例集上删掉与保留等效；真出现含斜杠的键名时才会分歧（届时 JSON Pointer 会歧义，属可接受的已知限制）。
  ["实例路径不再转义斜杠",
    String.raw`String(k).replace(/~/g, "~0").replace(/\//g, "~1");`,
    String.raw`String(k).replace(/~/g, "~0");`, EQUIV],
];

let bad = 0;
const counts = { caught: 0, equiv: 0 };
for (const [name, from, to, kind] of muts) {
  const hits = orig.split(from).length - 1;
  if (hits !== 1) { console.log(`BAD  锚点命中 ${hits} 次（应为 1）: ${name}`); bad++; continue; }
  fs.writeFileSync(SRC, orig.replace(from, to));
  const r = spawnSync(process.execPath, [TEST], { cwd: ROOT, encoding: "utf8" });
  fs.writeFileSync(SRC, orig);
  const out = (r.stdout || "") + (r.stderr || "");
  const m = /schema 对账 (\d+) 条，不一致 (\d+) 条/.exec(out);
  const fails = m ? Number(m[2]) : null;
  // 抓到 = 对账件以 1 退出（逐例不一致，或变异打断了对账件本身）。2 是环境错，另计。
  const caught = r.status === 1;
  if (r.status === 2) console.log(`     ↑ 对账件 exit=2（环境错），本次判定不可信`);
  const asExpected = kind === CAUGHT ? caught : !caught;
  if (asExpected) counts[kind === CAUGHT ? "caught" : "equiv"]++; else bad++;
  const first = (out.match(/^不一致 .*$/gm) || []).slice(0, 2).join(" / ").slice(0, 160);
  const crash = fails === null ? " | 对账件异常退出（无汇总行）" : "";
  console.log(`${asExpected ? "OK  " : "BAD "}「${name}」预期${kind === CAUGHT ? "被抓" : "等价(抓不到)"} 实际${caught ? "抓到" : "未抓"} exit=${r.status} 不一致=${fails}${crash}${first ? ` | ${first}` : ""}`);
}
const after = sha(SRC);
console.log(`${after === before ? "OK  " : "BAD "}还原核对：schema.mjs ${before} → ${after}${after === before ? " 一致" : " 不一致！"}`);
if (after !== before) bad++;
const wantCaught = muts.filter((x) => x[3] === CAUGHT).length;
const wantEquiv = muts.length - wantCaught;
console.log(`---\nschema 变异自证 ${muts.length} 个：应抓 ${wantCaught} 个实抓 ${counts.caught} 个，等价 ${wantEquiv} 个实为等价 ${counts.equiv} 个；不符预期 ${bad} 项`);
process.exit(bad ? 1 : 0);
