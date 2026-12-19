#!/usr/bin/env node
// AHUA ahuav：规范化与哈希层的交叉校验
// 对账目标 = spec/canonicalization.md 修订版 §3/§4/§5/§6/§8 + tools/ahuac/tests/vectors/expected.v2.json
// 这是"三份实现同一规范"里的独立一侧：本件不导入 tools/ahuac 的任何代码，只把它的向量当对账目标。
// 用法：node tools/ahuav/tests/hash-vectors.test.mjs
// 退出码：0 = 全部对账一致；1 = 有不一致；2 = 向量件缺失/环境错误。
// 注：测试用的非 ASCII 字符全部写成 \u 转义，源文件本身保持纯 ASCII 可打印，避免字节被工具链改写。
import fs from "node:fs";
import path from "node:path";
import { parseStrictBytes } from "../json-strict.mjs";
import { jcs, sha256Hex, GraphIndex, graphBase, implBody, normalizeGraphForBase, semanticView } from "../hash.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const VDIR = path.join(ROOT, "tools", "ahuac", "tests", "vectors");
const read = (p) => fs.readFileSync(p);
const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: esc(got), want: esc(want) });
const throws = (name, fn, code) => {
  try { fn(); results.push({ name, ok: false, got: "未抛错", want: code }); }
  catch (e) { results.push({ name, ok: e.code === code || e.constructor?.name === code, got: `${e.code || e.constructor?.name}: ${String(e.message).slice(0, 60)}`, want: code }); }
};
const ok = (name, cond, detail) => results.push({ name, ok: !!cond, got: String(cond), want: `true${detail ? ` (${detail})` : ""}` });
function esc(s) {
  return String(s).slice(0, 90).replace(/["\\\r\t]/g, (c) => ({ '"': '\\"', "\\": "\\\\", "\r": "\\r", "\t": "\\t" }[c]))
    .replace(/[\x00-\x1f\ud800-\udfff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

// —— §4 JCS 向量 ——
const EURO = "\u20ac", C1 = "\u0080", OUML = "\u00f6", DALET = "\ufb33", EMOJI = "\ud83d\ude00";
const kv = {};
kv[EURO] = "E"; kv["\r"] = "CR"; kv[DALET] = "D"; kv["1"] = "One"; kv[EMOJI] = "Emoji"; kv[C1] = "C"; kv[OUML] = "O";
const ku = (s) => [...s].map((c) => c.charCodeAt(0)).join(".");
const jcsKeyOrder = (t) => { const re = /"(?:[^"\\]|\\.)*"(?=:)/g; const out = []; let m; while ((m = re.exec(t))) out.push(ku(JSON.parse(m[0]))); return out.join("|"); };
check("JCS 键序按 UTF-16 码元（§4）", jcsKeyOrder(jcs(kv)), ["\r", "1", C1, OUML, EURO, EMOJI, DALET].map(ku).join("|"));
check("JCS 数值（ES Number::toString）", jcs(JSON.parse('{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001]}')),
  '{"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27]}');
check("JCS 数字键 10/2/1 按码元序", jcs(JSON.parse('{"10":1,"2":2,"1":3}')), '{"1":3,"10":1,"2":2}');
check("JCS 负零写成 0", jcs({ a: -0 }), '{"a":0}');
check("JCS 1.0 / 1e21 / 1e-7", jcs(JSON.parse('{"b":1.0,"c":1000000000000000000000,"d":0.0000001}')), '{"b":1,"c":1e+21,"d":1e-7}');
const escIn = EURO + "$" + "\u000f" + "\n" + "A'B" + "\"" + "\\" + "/";
check("JCS 转义只留必要项", jcs(escIn), '"' + EURO + "$" + "\\u000f" + "\\n" + "A'B" + '\\"' + "\\\\" + "/" + '"');
throws("JCS 拒绝非有限数值", () => jcs({ a: Infinity }), "TypeError");

// —— §3 严格 JSON 拒绝向量（§8.4 表） ——
const rej = (s) => () => parseStrictBytes(Buffer.from(s, "utf8"));
throws("拒绝 重复键", rej('{"a":1,"a":2}'), "E_JSON_DUPLICATE_KEY");
throws("拒绝 转义写出的同名键", rej('{"a":1,"\\u0061":2}'), "E_JSON_DUPLICATE_KEY");
throws("拒绝 孤立高位代理", rej('{"s":"\\ud800"}'), "E_JSON_INVALID_STRING");
throws("拒绝 孤立低位代理", rej('{"s":"\\udc00"}'), "E_JSON_INVALID_STRING");
throws("拒绝 高位后非低位", rej('{"s":"\\ud800x"}'), "E_JSON_INVALID_STRING");
throws("拒绝 原始制表符", rej('{"s":"a\tb"}'), "E_JSON_INVALID_STRING");
throws("拒绝 原始 U+001F", rej('{"s":"a' + String.fromCharCode(0x1f) + 'b"}'), "E_JSON_INVALID_STRING");
throws("拒绝 顶层值后有内容", rej("{} x"), "E_JSON_MALFORMED");
throws("拒绝 尾逗号", rej("[1,]"), "E_JSON_MALFORMED");
throws("拒绝 前导零", rej("01"), "E_JSON_MALFORMED");
throws("拒绝 加号数值", rej("+1"), "E_JSON_MALFORMED");
throws("拒绝 缺整数部分", rej(".5"), "E_JSON_MALFORMED");
throws("拒绝 尾点", rej("1."), "E_JSON_MALFORMED");
throws("拒绝 空输入", rej(""), "E_JSON_MALFORMED");
throws("拒绝 BOM", () => parseStrictBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("{}", "utf8")])), "E_JSON_MALFORMED");
throws("拒绝 非法 UTF-8 字节", () => parseStrictBytes(Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0xff, 0xfe, 0x7d])), "E_JSON_MALFORMED");
throws("拒绝 1e999", rej("1e999"), "E_JSON_NUMBER_INVALID");
throws("拒绝 65 层嵌套", rej("[".repeat(65) + "]".repeat(65)), "E_JSON_DEPTH_EXCEEDED");
check("接受 64 层嵌套", (() => { try { parseStrictBytes(Buffer.from("[".repeat(64) + "]".repeat(64))); return "ok"; } catch (e) { return e.code; } })(), "ok");
throws("拒绝 非 NFC（e + U+0301）", rej('{"s":"e\\u0301"}'), "E_JSON_NON_NFC");
throws("拒绝 非法转义 \\x", rej('{"s":"\\x41"}'), "E_JSON_INVALID_STRING");
throws("拒绝 未闭合字符串", rej('{"s":"abc}'), "E_JSON_INVALID_STRING");
check("接受 合法代理对", parseStrictBytes(Buffer.from('{"s":"\\ud83d\\ude00"}')).s.length, 2);
check("接受 NFC 预组合 U+00E9", parseStrictBytes(Buffer.from('{"s":"\\u00e9"}')).s.length, 1);

// —— §2/§5.1 impl body 定点值 ——
check("impl body 定点值（规范 §8.2 注）",
  implBody("789e4140fc759c416d0a37b8c0295e59204d27dacff77103f958aa1f5384931b"),
  "80e555c01fc6bdbb7cc341c0d08aedc4d03c52ce35c754966dbda35d8cabe8f6");

// —— §8.1 图向量（v2：7 节点 14 个哈希） ——
for (const f of ["graph.v2.json", "graph.v2.sorted.json", "expected.v2.json"]) {
  if (!fs.existsSync(path.join(VDIR, f))) { console.error("缺向量件:", path.join("tools/ahuac/tests/vectors", f)); process.exit(2); }
}
const graph = parseStrictBytes(read(path.join(VDIR, "graph.v2.json")));
const graphSorted = parseStrictBytes(read(path.join(VDIR, "graph.v2.sorted.json")));
const exp = JSON.parse(read(path.join(VDIR, "expected.v2.json"), "utf8"));
const idx = new GraphIndex(graph);

check("base(graph.v2)", graphBase(graph), exp.base);
check("base(graph.v2.sorted) 与书写次序无关", graphBase(graphSorted), exp.base);
const canonicalText = jcs(normalizeGraphForBase(graph));
check("规范化文本逐字节等于 §8.1 的 canonical", canonicalText, exp.canonical);
check("canonical 文本的 SHA-256 就是 base", sha256Hex(canonicalText), exp.base);
for (const [id, e] of Object.entries(exp.nodes)) {
  check(`semantic_hash …${id.slice(-3)}`, idx.semanticHash(id), e.semantic_hash);
  check(`interface_closure_hash …${id.slice(-3)}`, idx.interfaceHash(id), e.interface_closure_hash);
}
ok("向量覆盖 7 个节点 × 2 类哈希", Object.keys(exp.nodes).length === 7, `nodes=${Object.keys(exp.nodes).length}`);
for (const [id, e] of Object.entries(exp.views || {})) {
  if (e.semantic !== undefined) check(`语义视图逐字节 …${id.slice(-3)}`, jcs(semanticView(idx.node(id))), jcs(e.semantic));
  if (e.interface !== undefined) check(`接口闭包视图逐字节 …${id.slice(-3)}`, jcs(idx.interfaceView(id)), jcs(e.interface));
}

// —— §8.3 改动向量 M1–M8 ——
const clone = (g) => JSON.parse(JSON.stringify(g));
const byName = (g, kind, name) => g.nodes.find((n) => n.kind === kind && n.name === name);
const snapshot = (g) => { const i = new GraphIndex(g); const h = new Map(); for (const n of i.nodes) h.set(n.id, i.semanticHash(n.id) + "|" + i.interfaceHash(n.id)); return { base: graphBase(g), h }; };
const base0 = graphBase(graph), snap0 = snapshot(graph);

function cmpSnap(name, g, expect) {
  const cur = snapshot(g);
  const baseChanged = cur.base !== base0;
  const semIds = [], ifcIds = [];
  for (const [id, x] of snap0.h) {
    const y = cur.h.get(id);
    if (y === undefined) continue;
    const [s0, i0] = x.split("|"), [s1, i1] = y.split("|");
    if (s0 !== s1) semIds.push(Number(id.slice(-1)));
    if (i0 !== i1) ifcIds.push(Number(id.slice(-1)));
  }
  const num = (a) => [...a].sort((x, y) => x - y);
  const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  results.push({
    name,
    ok: baseChanged === (expect.base === "diff") && eq(num(semIds), num(expect.sem)) && eq(num(ifcIds), num(expect.ifc)),
    got: `base=${baseChanged ? "变" : "不变"} sem=[${num(semIds)}] ifc=[${num(ifcIds)}]`,
    want: `base=${expect.base === "diff" ? "变" : "不变"} sem=[${expect.sem}] ifc=[${expect.ifc}]`,
  });
}

const m1 = clone(graph); byName(m1, "Transform", "get_user").note = "changed-note";
cmpSnap("M1 改 note：只有 base 变", m1, { base: "diff", sem: [], ifc: [] });

const m2 = clone(graph); byName(m2, "Transform", "get_user").interface.params.reverse();
cmpSnap("M2 调换接口两个参数：get_user 两哈希都变，两个依赖方只变接口闭包哈希", m2, { base: "diff", sem: [4], ifc: [4, 5, 7] });

const m3 = clone(graph); byName(m3, "Contract", "get_user").post = [{ args: [{ ref: "ctx.principal" }, { lit: "anonymous" }], cmp: "ne" }];
cmpSnap("M3 给 get_user 契约加一条 post：契约两哈希变，三个 Transform 只变接口闭包哈希", m3, { base: "diff", sem: [3], ifc: [3, 4, 5, 7] });

const m4 = clone(graph); byName(m4, "Transform", "get_user").impl.blob.blob_hash = "f".repeat(64);
cmpSnap("M4 换实现 blob：只有 get_user 语义哈希变", m4, { base: "diff", sem: [4], ifc: [] });

const g5a = clone(graph), g5b = clone(graph);
byName(g5a, "Transform", "list_users").depends = ["01HF7YAT000000000000000004", "01HF7YAT000000000000000006"];
byName(g5b, "Transform", "list_users").depends = ["01HF7YAT000000000000000006", "01HF7YAT000000000000000004"];
const s5a = snapshot(g5a), s5b = snapshot(g5b);
ok("M5 两个依赖调换顺序：全部哈希相同", [...s5a.h.values()].join(",") === [...s5b.h.values()].join(","), "14 个哈希逐项相等");
ok("M5 两个依赖调换顺序：base 不同", s5a.base !== s5b.base, `${s5a.base.slice(0, 12)} vs ${s5b.base.slice(0, 12)}`);

const m6 = clone(graph); m6.nodes = [...m6.nodes].reverse();
cmpSnap("M6 nodes 数组倒过来：全部不变", m6, { base: "same", sem: [], ifc: [] });

const m7 = clone(graph); delete byName(m7, "Transform", "list_users").depends;
cmpSnap("M7 去掉 list_users 的 depends：该节点两个哈希都变", m7, { base: "diff", sem: [5], ifc: [5] });

const m8 = clone(graph); m8.edges = [...m8.edges].reverse();
cmpSnap("M8 edges 数组倒过来：全部不变", m8, { base: "same", sem: [], ifc: [] });

// —— §8.4 图层拒绝向量 ——
const dup = clone(graph); dup.nodes = [...dup.nodes, clone(dup.nodes[0])];
throws("拒绝 重复节点 id（§3 第 7 条）", () => new GraphIndex(dup), "E_GRAPH_DUPLICATE_NODE_ID");
throws("拒绝 重复节点 id（base 路径）", () => graphBase(dup), "E_GRAPH_DUPLICATE_NODE_ID");
throws("拒绝 没有 nodes 数组的图", () => graphBase({ ahua: "0.2", kind: "Graph" }), "E_GRAPH_MALFORMED");
const noId = clone(graph); delete noId.nodes[0].id;
throws("拒绝 节点没有 id", () => new GraphIndex(noId), "E_GRAPH_MALFORMED");
const noKind = clone(graph); delete noKind.edges[0].kind;
throws("拒绝 边缺 kind", () => graphBase(noKind), "E_GRAPH_MALFORMED");
const dangling = clone(graph); byName(dangling, "Transform", "get_user").contract = "01HF7YAT000000000000000099";
throws("拒绝 contract 悬空引用", () => new GraphIndex(dangling).interfaceHash("01HF7YAT000000000000000004"), "E_GRAPH_REF_UNRESOLVED");
const danglingDep = clone(graph); byName(danglingDep, "Transform", "list_users").depends = ["01HF7YAT000000000000000099"];
throws("拒绝 depends 悬空引用", () => new GraphIndex(danglingDep).interfaceHash("01HF7YAT000000000000000005"), "E_GRAPH_REF_UNRESOLVED");
const cyc = clone(graph);
byName(cyc, "Transform", "get_user").depends = ["01HF7YAT000000000000000005"];
throws("拒绝 依赖成环", () => new GraphIndex(cyc).interfaceHash("01HF7YAT000000000000000004"), "E_GRAPH_DEPENDENCY_CYCLE");

let bad = 0;
for (const r of results) { if (!r.ok) bad++; console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : `\n       实际 ${r.got}\n       期望 ${r.want}`}`); }
console.log(`---\n交叉校验 ${results.length} 条，不一致 ${bad} 条`);
process.exit(bad ? 1 : 0);
