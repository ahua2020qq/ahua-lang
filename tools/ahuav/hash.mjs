// AHUA ahuav：三类哈希与规范化视图（spec/canonicalization.md §2/§4/§5/§6）
// 按 PM m-0bab5125b537 / m-f50b24056e53 的修订版实现：
//   · impl.body = SHA-256(UTF-8("ahua-impl-v0\n" + blob_hash_hex))，裸十六进制、不带 JSON 引号；
//   · base 把顶层 nodes 按 id、edges 按 (from,to,kind) 排序后并入规范化，使 base 与书写顺序解耦；
//   · 重复节点 ID 拒绝（E_GRAPH_DUPLICATE_NODE_ID）。
// 本文件零依赖，只用 node:crypto；不导入 tools/ahuac 的任何代码。
import { createHash } from "node:crypto";
import { canonicalBytes, jcs } from "./jcs.mjs";

export { jcs, canonicalBytes };

export class GraphError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function sha256Hex(text) { return createHash("sha256").update(text, "utf8").digest("hex"); }
export function sha256Bytes(buf) { return createHash("sha256").update(buf).digest("hex"); }

export function H(tag, x) { return sha256Hex(tag + "\n" + jcs(x)); }
export function implBody(blobHash) { return sha256Hex("ahua-impl-v0\n" + blobHash); }

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function cmpEdge(a, b) {
  return byCodeUnit(String(a.from), String(b.from))
    || byCodeUnit(String(a.to), String(b.to))
    || byCodeUnit(String(a.kind), String(b.kind));
}

// 书写顺序无关的图规范化件（只为 base 用；不改原对象）
export function normalizeGraphForBase(graph) {
  if (!graph || typeof graph !== "object" || Array.isArray(graph)) throw new GraphError("E_GRAPH_MALFORMED", "图不是对象");
  checkShape(graph);
  const out = { ...graph };
  out.nodes = [...graph.nodes].sort((a, b) => byCodeUnit(String(a.id), String(b.id)));
  if (Array.isArray(graph.edges)) out.edges = [...graph.edges].sort(cmpEdge);
  return out;
}
function idOf(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) throw new GraphError("E_GRAPH_MALFORMED", "节点不是对象");
  return String(node.id ?? "");
}

// §8.4 的图层结构拒绝：缺 nodes 数组、节点无 id、边缺 kind，一律 E_GRAPH_MALFORMED；id 重复另有专码
function checkShape(graph) {
  if (!Array.isArray(graph.nodes)) throw new GraphError("E_GRAPH_MALFORMED", "图没有 nodes 数组");
  const seen = new Set();
  for (const n of graph.nodes) {
    const id = idOf(n);
    if (!id) throw new GraphError("E_GRAPH_MALFORMED", "节点缺少 id");
    if (seen.has(id)) throw new GraphError("E_GRAPH_DUPLICATE_NODE_ID", `节点 id 重复: ${id}`);
    seen.add(id);
  }
  if (graph.edges !== undefined) {
    if (!Array.isArray(graph.edges)) throw new GraphError("E_GRAPH_MALFORMED", "edges 不是数组");
    for (const e of graph.edges) {
      if (!e || typeof e !== "object" || Array.isArray(e)) throw new GraphError("E_GRAPH_MALFORMED", "边不是对象");
      for (const k of ["from", "to", "kind"]) {
        if (typeof e[k] !== "string" || !e[k]) throw new GraphError("E_GRAPH_MALFORMED", `边缺少 ${k}`);
      }
    }
  }
}

export function graphBase(graph) { return sha256Bytes(canonicalBytes(normalizeGraphForBase(graph))); }
export function blobHash(bytes) { return sha256Bytes(bytes); }

// §5.1 语义视图：自底向上。先处理子结构，再按元素类型决定数组是否排序。
export function semanticView(node) {
  return collapse(rebuild(node, true), true);
}

function rebuild(v, isNodeRoot) {
  if (Array.isArray(v)) {
    const arr = v.map((x) => rebuild(x, false));
    const allStr = arr.length > 0 && arr.every((x) => typeof x === "string");
    const allIdObj = arr.length > 0 && arr.every((x) => x && typeof x === "object" && !Array.isArray(x) && typeof x.id === "string");
    if (allStr) return [...arr].sort(byCodeUnit);
    if (allIdObj) return [...arr].sort((a, b) => byCodeUnit(a.id, b.id));
    return arr;
  }
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === "note") continue;
      out[k] = rebuild(val, false);
    }
    // 第 4 步只在节点根上做（impl 是 Transform 的直属字段，不在更深层）
    if (isNodeRoot && out.kind === "Transform" && out.impl && typeof out.impl === "object") {
      out.impl = { lang: out.impl.lang, entry: out.impl.entry, body: implBody(out.impl.blob.blob_hash) };
    }
    return out;
  }
  return v;
}

// 第 2 步：删掉所有值为空数组的属性（数组元素里的空数组保留为 []）
function collapse(v, isRoot) {
  if (Array.isArray(v)) return v.map((x) => collapse(x, false));
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (Array.isArray(val) && val.length === 0) continue;
      out[k] = collapse(val, false);
    }
    return out;
  }
  return v;
}

// 图索引：负责 id 唯一性、引用解析、两类哈希的自底向上带环检测求值。
export class GraphIndex {
  constructor(graph) {
    this.byId = new Map();
    checkShape(graph);
    this.nodes = graph.nodes;
    for (const n of this.nodes) {
      const id = idOf(n);
      if (this.byId.has(id)) throw new GraphError("E_GRAPH_DUPLICATE_NODE_ID", `节点 id 重复: ${id}`);
      this.byId.set(id, n);
    }
    this._sem = new Map();
    this._ifc = new Map();
    this._stack = new Set();
  }
  node(id) { return this.byId.get(id); }
  semanticHash(id) {
    if (this._sem.has(id)) return this._sem.get(id);
    if (this._stack.has("sem:" + id)) throw new GraphError("E_GRAPH_DEPENDENCY_CYCLE", `语义哈希求值成环: ${id}`);
    this._stack.add("sem:" + id);
    try {
      const n = this.byId.get(id);
      if (!n) throw new GraphError("E_GRAPH_REF_UNRESOLVED", `引用指向图里不存在的节点: ${id}`);
      const h = H("ahua-sem-v0", semanticView(n));
      this._sem.set(id, h);
      return h;
    } finally { this._stack.delete("sem:" + id); }
  }
  interfaceView(id) {
    const n = this.byId.get(id);
    if (!n) throw new GraphError("E_GRAPH_REF_UNRESOLVED", `引用指向图里不存在的节点: ${id}`);
    const view = semanticView(n);
    if (n.kind !== "Transform") return view;
    delete view.impl;
    delete view.calibration;
    const bind = (field, hashFn) => {
      if (view[field] === undefined) return;
      const ref = view[field];
      if (!this.byId.has(ref)) throw new GraphError("E_GRAPH_REF_UNRESOLVED", `${n.kind} ${n.name ?? ""} 的 ${field} 指向不存在的节点 ${ref}`);
      view[field] = [ref, hashFn(ref)];
    };
    bind("contract", (x) => this.semanticHash(x));
    bind("capability", (x) => this.semanticHash(x));
    if (view.depends !== undefined) {
      const seen = new Map();
      for (const d of view.depends) {
        if (!this.byId.has(d)) throw new GraphError("E_GRAPH_REF_UNRESOLVED", `Transform ${n.name ?? ""} 的 depends 指向不存在的节点 ${d}`);
        const isT = this.byId.get(d).kind === "Transform";
        if (!seen.has(d)) seen.set(d, [d, isT ? this.interfaceHash(d) : this.semanticHash(d)]);
      }
      view.depends = [...seen.values()].sort((a, b) => byCodeUnit(a[0], b[0]));
    }
    return view;
  }
  interfaceHash(id) {
    if (this._ifc.has(id)) return this._ifc.get(id);
    if (this._stack.has("ifc:" + id)) throw new GraphError("E_GRAPH_DEPENDENCY_CYCLE", `依赖成环: ${id}`);
    this._stack.add("ifc:" + id);
    try {
      const h = H("ahua-ifc-v0", this.interfaceView(id));
      this._ifc.set(id, h);
      return h;
    } finally { this._stack.delete("ifc:" + id); }
  }
}
