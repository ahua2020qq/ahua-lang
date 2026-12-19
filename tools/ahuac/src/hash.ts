// The three hashes of decision plan D2, computed from an IR graph.
//
//   blob_hash                SHA-256 of the raw artifact bytes (see blobHash)
//   base                     SHA-256 of JCS(the whole graph document, its top-level nodes and
//                            edges brought into order first; see orderGraph)
//   semantic_hash(node)      SHA-256 over the node without notes, with implementation replaced
//                            by its implementation digest
//   interface_closure_hash   SHA-256 over the node without implementation and calibration, with
//                            every direct reference resolved to the referenced node's hash
//
// The exact rules are normative in spec/canonicalization.md. This file is the reference
// implementation; ahuav implements the same rules independently so the two can be cross-checked.

import { createHash } from 'node:crypto';
import { canonicalize, CanonicalizeError } from './jcs.ts';
import { findNonNfc } from './strict-json.ts';

/** Domain tags. A rule change bumps the version in the tag, so old and new digests never collide. */
export const HASH_TAGS = {
  semantic: 'ahua-sem-v0',
  interface: 'ahua-ifc-v0',
  /** v0 identifies an implementation by its raw blob hash: any byte change changes semantic_hash. */
  impl: 'ahua-impl-v0',
} as const;

export interface NodeRecord {
  id: string;
  kind: string;
  [key: string]: unknown;
}

export interface GraphRecord {
  ahua: string;
  kind: string;
  id: string;
  nodes: NodeRecord[];
  [key: string]: unknown;
}

export interface EdgeRecord {
  from: string;
  to: string;
  kind: string;
  [key: string]: unknown;
}

export interface NodeHashes {
  semantic_hash: string;
  interface_closure_hash: string;
}

export class HashError extends Error {
  code: string;
  /** JSON pointer into the graph. */
  path: string;
  constructor(code: string, message: string, path: string) {
    super(message);
    this.name = 'HashError';
    this.code = code;
    this.path = path;
  }
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function blobHash(bytes: Uint8Array): { blob_hash: string; size: number } {
  return { blob_hash: sha256Hex(bytes), size: bytes.byteLength };
}

export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}

function taggedHash(tag: string, canonical: string): string {
  return sha256Hex(`${tag}\n${canonical}`);
}

function isRecord(value: unknown): value is { [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** UTF-16 code unit order: the order JCS uses for keys and the spec for ids. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function malformed(message: string, path: string): HashError {
  return new HashError('E_GRAPH_MALFORMED', message, path);
}

/**
 * The graph with its top-level `nodes` ordered by `id` and its `edges` by (from, to, kind), so the
 * order they were written in does not reach `base`. Both sorts are stable; nothing else moves.
 * A duplicate node id is rejected, and so is anything that has no order to sort by.
 */
export function orderGraph(graph: GraphRecord): GraphRecord {
  if (!isRecord(graph)) throw malformed('graph must be a JSON object', '');
  if (!Array.isArray(graph.nodes)) throw malformed('graph has no nodes array', '/nodes');
  const seen = new Set<string>();
  graph.nodes.forEach((node, index) => {
    if (!isRecord(node) || typeof node.id !== 'string') {
      throw malformed(`node at /nodes/${index} is not an object with a string id`, `/nodes/${index}`);
    }
    if (seen.has(node.id)) {
      throw new HashError('E_GRAPH_DUPLICATE_NODE_ID', `node id ${node.id} appears more than once`, `/nodes/${index}`);
    }
    seen.add(node.id);
  });
  const edges = graph.edges;
  if (edges !== undefined) {
    if (!Array.isArray(edges)) throw malformed('edges must be an array', '/edges');
    edges.forEach((edge, index) => {
      if (!isRecord(edge) || typeof edge.from !== 'string' || typeof edge.to !== 'string' || typeof edge.kind !== 'string') {
        throw malformed(`edge at /edges/${index} must be an object with string from, to and kind`, `/edges/${index}`);
      }
    });
  }
  const ordered: GraphRecord = { ...graph, nodes: [...graph.nodes].sort((a, b) => compareStrings(a.id, b.id)) };
  if (edges) {
    const byTuple = (a: EdgeRecord, b: EdgeRecord): number => compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.kind, b.kind);
    ordered.edges = [...(edges as EdgeRecord[])].sort(byTuple);
  }
  return ordered;
}

/** Root hash of a canonical graph. Patches, diagnostics and context slices quote this value. */
export function graphBase(graph: GraphRecord): string {
  return sha256Hex(canonicalBytes(orderGraph(graph)));
}

const DROP = Symbol('empty array');

function normalize(value: unknown): unknown | typeof DROP {
  if (Array.isArray(value)) {
    if (value.length === 0) return DROP;
    const items = value.map((item) => {
      const normalized = normalize(item);
      return normalized === DROP ? [] : normalized;
    });
    if (items.every((item) => typeof item === 'string')) return [...(items as string[])].sort();
    if (items.every((item) => isRecord(item) && typeof item.id === 'string')) {
      return [...(items as { id: string }[])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
    return items;
  }
  if (isRecord(value)) {
    const out: { [key: string]: unknown } = {};
    for (const key of Object.keys(value)) {
      if (key === 'note') continue;
      const normalized = normalize(value[key]);
      if (normalized === DROP) continue;
      out[key] = normalized;
    }
    return out;
  }
  return value;
}

/**
 * Implementation digest: SHA-256(UTF-8("ahua-impl-v0\n" + blob_hash)), the 64 hex digits of the
 * blob hash joined to the tag as they are. This is the one place a tag is not followed by JCS.
 * v0 is conservative: any byte of the implementation changes it.
 */
export function implDigest(impl: unknown): string {
  const blob = isRecord(impl) && isRecord(impl.blob) ? impl.blob : undefined;
  const hash = blob && typeof blob.blob_hash === 'string' ? blob.blob_hash : undefined;
  if (hash === undefined) {
    throw new HashError('E_BLOB_MISSING', 'implementation has no blob hash', '/impl');
  }
  return sha256Hex(`${HASH_TAGS.impl}\n${hash}`);
}

/**
 * The node as far as evidence is concerned: notes dropped, empty lists dropped, set-like lists
 * sorted, implementation replaced by its digest.
 */
export function semanticView(node: NodeRecord): { [key: string]: unknown } {
  const normalized = normalize(node);
  if (!isRecord(normalized)) {
    throw malformed('a node must be an object', '/nodes');
  }
  if (normalized.kind === 'Transform' && isRecord(normalized.impl)) {
    const impl = normalized.impl;
    normalized.impl = { lang: impl.lang, entry: impl.entry, body: implDigest(node.impl) };
  }
  return normalized;
}

export function semanticHash(node: NodeRecord): string {
  return taggedHash(HASH_TAGS.semantic, canonicalize(semanticView(node)));
}

function indexNodes(graph: GraphRecord): Map<string, { node: NodeRecord; index: number }> {
  // Indexes point into the document as it was read, not into its ordered copy.
  const byId = new Map<string, { node: NodeRecord; index: number }>();
  graph.nodes.forEach((node, index) => byId.set(node.id, { node, index }));
  return byId;
}

function resolve(byId: Map<string, { node: NodeRecord; index: number }>, from: NodeRecord, ref: unknown, field: string): NodeRecord {
  if (typeof ref !== 'string' || !byId.has(ref)) {
    throw new HashError('E_GRAPH_REF_UNRESOLVED', `node ${from.id} references ${field} ${String(ref)}, which is not a node of this graph`, `/nodes/${byId.get(from.id)?.index ?? '?'}/${field}`);
  }
  return byId.get(ref)!.node;
}

/**
 * The interface closure view of one node (spec §5.2). `semanticHashOf` and `interfaceHashOf`
 * answer for the nodes it refers to.
 */
function closureView(
  byId: Map<string, { node: NodeRecord; index: number }>,
  node: NodeRecord,
  semanticHashOf: (target: NodeRecord) => string,
  interfaceHashOf: (target: NodeRecord) => string,
): { [key: string]: unknown } {
  if (node.kind !== 'Transform') return semanticView(node);
  const view = semanticView(node);
  delete view.impl;
  delete view.calibration;
  const contract = resolve(byId, node, node.contract, 'contract');
  const capability = resolve(byId, node, node.capability, 'capability');
  view.contract = [contract.id, semanticHashOf(contract)];
  view.capability = [capability.id, semanticHashOf(capability)];
  const depends = Array.isArray(node.depends) ? (node.depends as unknown[]).filter((d): d is string => typeof d === 'string') : [];
  const closure = [...new Set(depends)].sort().map((d) => {
    const target = resolve(byId, node, d, 'depends');
    return [d, target.kind === 'Transform' ? interfaceHashOf(target) : semanticHashOf(target)];
  });
  if (closure.length > 0) view.depends = closure;
  return view;
}

/**
 * Hashes of every node in the graph. The interface closure hash of a Transform resolves its
 * contract, capability and dependencies, so a change in any of them changes the Transform's hash.
 * The graph goes through orderGraph first, so a duplicate node id is rejected here as well.
 */
export function nodeHashes(graph: GraphRecord): Map<string, NodeHashes> {
  orderGraph(graph); // rejects a duplicate node id before anything is hashed
  const byId = indexNodes(graph);
  const semantic = new Map<string, string>();
  const interfaceClosure = new Map<string, string>();
  const visiting = new Set<string>();

  const sem = (node: NodeRecord): string => {
    let value = semantic.get(node.id);
    if (value === undefined) {
      value = semanticHash(node);
      semantic.set(node.id, value);
    }
    return value;
  };

  const ich = (node: NodeRecord): string => {
    const done = interfaceClosure.get(node.id);
    if (done !== undefined) return done;
    if (visiting.has(node.id)) {
      throw new HashError('E_GRAPH_DEPENDENCY_CYCLE', `dependency cycle through node ${node.id}`, '/nodes');
    }
    visiting.add(node.id);
    const value = taggedHash(HASH_TAGS.interface, canonicalize(closureView(byId, node, sem, ich)));
    visiting.delete(node.id);
    interfaceClosure.set(node.id, value);
    return value;
  };

  const result = new Map<string, NodeHashes>();
  for (const { node } of byId.values()) {
    result.set(node.id, { semantic_hash: sem(node), interface_closure_hash: ich(node) });
  }
  return result;
}

/** The interface closure view of one node of the graph: what its interface closure hash is taken over. */
export function interfaceView(graph: GraphRecord, node: NodeRecord): { [key: string]: unknown } {
  const hashes = nodeHashes(graph);
  const byId = indexNodes(graph);
  return closureView(byId, node, (target) => hashes.get(target.id)!.semantic_hash, (target) => hashes.get(target.id)!.interface_closure_hash);
}

/** Checks every string in the value is NFC, for callers that parse with the built-in parser. */
export function assertNfc(value: unknown): void {
  const found = findNonNfc(value);
  if (found) {
    throw new CanonicalizeError('E_JSON_NON_NFC', `string is not in Unicode Normalization Form C: "${found.sample}"`, found.path);
  }
}

/**
 * Rewrites, in place, the `base` of a patch and every `expect` hash the patch already carries.
 * A missing expect field stays missing, so a fixture that tests a missing precondition keeps
 * testing it. Returns how many hashes were written. Used to repair fixtures written before the
 * hash algorithm existed.
 */
export function rehashPatch(graph: GraphRecord, patch: { [key: string]: unknown }): number {
  const base = graphBase(graph);
  const hashes = nodeHashes(graph);
  let written = 0;
  if (typeof patch.base === 'string') {
    patch.base = base;
    written++;
  }
  if (!Array.isArray(patch.ops)) return written;
  for (const op of patch.ops) {
    if (!isRecord(op) || !isRecord(op.expect)) continue;
    const expect = op.expect;
    const target = typeof op.node === 'string' ? op.node : typeof op.from === 'string' ? op.from : null;
    const current = target === null ? undefined : hashes.get(target);
    if (current) {
      if ('semantic_hash' in expect) {
        expect.semantic_hash = current.semantic_hash;
        written++;
      }
      if ('interface_closure_hash' in expect) {
        expect.interface_closure_hash = current.interface_closure_hash;
        written++;
      }
    }
    if ('root_hash' in expect) {
      expect.root_hash = base;
      written++;
    }
  }
  return written;
}
