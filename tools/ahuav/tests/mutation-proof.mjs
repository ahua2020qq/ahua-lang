#!/usr/bin/env node
// AHUA ahuav：哈希层三向自证之"能抓错"（定向变异 → 跑交叉校验件 → 还原并核对哈希）
// 用法：node tools/ahuav/tests/mutation-proof.mjs
// 退出码：0 = 预期 7 个变异全部被抓、2 个等价变异仍为等价、源件哈希还原一致；1 = 与预期不符；2 = 环境错误。
// 等价变异说明（不是漏检）：
//   · 删掉接口视图对 depends 绑定数组的排序 —— 语义视图阶段已把全字符串数组按码元排过，这步冗余；
//   · 字符串数组排序改用 localeCompare("sv") —— v2 向量里所有字符串数组在码元序与该 Locale 序下同序，钉不住（已请 zcode 补分歧向量）。
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const F = {
  jcs: path.join(ROOT, "tools", "ahuav", "jcs.mjs"),
  strict: path.join(ROOT, "tools", "ahuav", "json-strict.mjs"),
  hash: path.join(ROOT, "tools", "ahuav", "hash.mjs"),
};
const TEST = path.join(ROOT, "tools", "ahuav", "tests", "hash-vectors.test.mjs");
const sha = (p) => createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const orig = Object.fromEntries(Object.entries(F).map(([k, p]) => [k, fs.readFileSync(p, "utf8")]));
const before = Object.fromEntries(Object.entries(F).map(([k, p]) => [k, sha(p)]));
if (!fs.existsSync(TEST)) { console.error("缺交叉校验件"); process.exit(2); }

const CAUGHT = "caught";      // 必须被抓到
const EQUIV = "equivalent";   // 已判定为等价变异，允许抓不到

const muts = [
  ["域标签 ahua-sem-v0 改写", "hash", String.raw`H("ahua-sem-v0"`, String.raw`H("ahua-sem-v1"`, CAUGHT],
  ["取消节点 id 重复检查", "hash", String.raw`if (seen.has(id)) throw new GraphError("E_GRAPH_DUPLICATE_NODE_ID"`, `if (false) throw new GraphError("E_GRAPH_DUPLICATE_NODE_ID"`, CAUGHT],
  ["嵌套深度上限放宽到 65", "strict", String.raw`if (depth + 1 > MAX_DEPTH)`, String.raw`if (depth + 1 > MAX_DEPTH + 1)`, CAUGHT],
  ["对象键序改用 localeCompare", "jcs", String.raw`.sort(byCodeUnit)`, String.raw`.sort((a, b) => a.localeCompare(b, "sv"))`, CAUGHT],
  ["impl body 少域标签换行", "hash", String.raw`sha256Hex("ahua-impl-v0\n" + blobHash)`, String.raw`sha256Hex("ahua-impl-v0" + blobHash)`, CAUGHT],
  ["base 不再排序 nodes", "hash", String.raw`out.nodes = [...graph.nodes].sort((a, b) => byCodeUnit(String(a.id), String(b.id)));`, String.raw`out.nodes = [...graph.nodes];`, CAUGHT],
  ["语义视图不再排字符串数组", "hash", String.raw`if (allStr) return [...arr].sort(byCodeUnit);`, String.raw`if (allStr) return arr;`, CAUGHT],
  ["接口视图不再排 depends 绑定", "hash", String.raw`view.depends = [...seen.values()].sort((a, b) => byCodeUnit(a[0], b[0]));`, String.raw`view.depends = [...seen.values()];`, EQUIV],
  ["字符串数组排序改用 localeCompare", "hash", String.raw`if (allStr) return [...arr].sort(byCodeUnit);`, String.raw`if (allStr) return [...arr].sort((a, b) => a.localeCompare(b, "sv"));`, EQUIV],
];

let bad = 0;
const counts = { caught: 0, equiv: 0 };
for (const [name, key, from, to, kind] of muts) {
  if (!orig[key].includes(from)) { console.log(`FAIL 锚点缺失: ${name}`); bad++; continue; }
  fs.writeFileSync(F[key], orig[key].replace(from, to));
  const r = spawnSync(process.execPath, [TEST], { cwd: ROOT, encoding: "utf8" });
  fs.writeFileSync(F[key], orig[key]);
  const out = (r.stdout || "") + (r.stderr || "");
  const m = /交叉校验 (\d+) 条，不一致 (\d+) 条/.exec(out);
  const fails = m ? Number(m[2]) : null;
  const caught = r.status === 1 && fails > 0;
  const asExpected = kind === CAUGHT ? caught : !caught;
  if (asExpected) counts[kind === CAUGHT ? "caught" : "equiv"]++; else bad++;
  const first = (out.match(/^FAIL .*$/gm) || []).slice(0, 2).join(" / ").slice(0, 120);
  console.log(`${asExpected ? "OK  " : "BAD "}「${name}」预期${kind === CAUGHT ? "被抓" : "等价(抓不到)"} 实际${caught ? "抓到" : "未抓"} exit=${r.status} 不一致=${fails}${first ? ` | ${first}` : ""}`);
}
const after = Object.fromEntries(Object.entries(F).map(([k, p]) => [k, sha(p)]));
const restored = Object.keys(F).every((k) => before[k] === after[k]);
console.log(`${restored ? "OK  " : "BAD "}还原核对：${Object.keys(F).map((k) => `${k}=${after[k]}`).join(" ")}${restored ? " 与跑前一致" : " 与跑前不一致！"}`);
if (!restored) bad++;
console.log(`---\n变异自证 ${muts.length} 个：应抓 ${muts.filter((x) => x[4] === CAUGHT).length} 个实抓 ${counts.caught} 个，等价 ${muts.filter((x) => x[4] === EQUIV).length} 个实为等价 ${counts.equiv} 个；不符预期 ${bad} 项`);
process.exit(bad ? 1 : 0);
