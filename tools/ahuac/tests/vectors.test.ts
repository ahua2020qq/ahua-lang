import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { canonicalize } from '../src/jcs.ts';
import { graphBase, nodeHashes, semanticView, interfaceView, orderGraph, rehashPatch, type GraphRecord, type NodeRecord, type NodeHashes } from '../src/hash.ts';

const load = (name: string): unknown => JSON.parse(readFileSync(new URL(`./vectors/${name}`, import.meta.url), 'utf8'));
interface Expected {
  vector: string;
  base: string;
  canonical: string;
  nodes: Record<string, NodeHashes>;
  views: Record<string, { semantic: unknown; interface: unknown }>;
}
// The same graph twice: written out of order, and in the order base is computed over.
const graph = load('graph.v2.json') as GraphRecord;
const sorted = load('graph.v2.sorted.json') as GraphRecord;
const expected = load('expected.v2.json') as Expected;
const ID = (n: number): string => `01HF7YAT00${String(n).padStart(16, '0')}`;
const H = (text: string): string => createHash('sha256').update(text).digest('hex');
const nodeOf = (g: GraphRecord, n: number): NodeRecord => g.nodes.find((x) => x.id === ID(n))!;
const withNode = (g: GraphRecord, n: number, change: (node: NodeRecord) => NodeRecord): GraphRecord => ({ ...g, nodes: g.nodes.map((x) => (x.id === ID(n) ? change(x) : x)) });

test('vectors: the reference digests in spec/canonicalization.md are reproduced', () => {
  assert.equal(graphBase(graph), expected.base);
  assert.equal(graphBase(sorted), expected.base);
  assert.deepEqual(orderGraph(graph), sorted);
  // base is the SHA-256 of the canonical text printed in the spec, nothing else.
  assert.equal(canonicalize(sorted), expected.canonical);
  assert.equal(H(expected.canonical), expected.base);
  const hashes = nodeHashes(graph);
  for (const [id, want] of Object.entries(expected.nodes)) {
    assert.deepEqual(hashes.get(id), want, id);
  }
  assert.equal(Object.keys(expected.nodes).length, graph.nodes.length);
});

test('vectors: the printed views are what the two hashes are taken over', () => {
  const hashes = nodeHashes(graph);
  for (const [id, view] of Object.entries(expected.views)) {
    const node = nodeOf(graph, Number(id.slice(-3)));
    assert.deepEqual(semanticView(node), view.semantic, id);
    assert.deepEqual(interfaceView(graph, node), view.interface, id);
    assert.equal(H('ahua-sem-v0\n' + canonicalize(view.semantic)), hashes.get(id)!.semantic_hash, id);
    assert.equal(H('ahua-ifc-v0\n' + canonicalize(view.interface)), hashes.get(id)!.interface_closure_hash, id);
  }
  // The implementation digest joins the blob hash to the tag as bare hex, with no JSON quotes.
  const impl = nodeOf(graph, 4).impl as { blob: { blob_hash: string } };
  const body = (expected.views[ID(4)]!.semantic as { impl: { body: string } }).impl.body;
  assert.equal(body, H('ahua-impl-v0\n' + impl.blob.blob_hash));
});

test('vectors: what each mutation changes', () => {
  const base = nodeHashes(graph);
  const sem = (g: GraphRecord, n: number): boolean => nodeHashes(g).get(ID(n))!.semantic_hash === base.get(ID(n))!.semantic_hash;
  const ifc = (g: GraphRecord, n: number): boolean => nodeHashes(g).get(ID(n))!.interface_closure_hash === base.get(ID(n))!.interface_closure_hash;
  const changed = (g: GraphRecord): boolean => graphBase(g) !== expected.base;
  const same = (g: GraphRecord, n: number): boolean => sem(g, n) && ifc(g, n);

  // M1 note on get_user: base only.
  const m1 = withNode(graph, 4, (x) => ({ ...x, note: 'edited' }));
  assert.deepEqual([changed(m1), sem(m1, 4), ifc(m1, 4)], [true, true, true]);

  // M2 swap the two parameters of get_user: both hashes of get_user, the interface closure of the two dependents.
  const m2 = withNode(graph, 4, (x) => ({ ...x, interface: { ...(x.interface as object), params: [...(x.interface as { params: unknown[] }).params].reverse() } }));
  assert.deepEqual([changed(m2), sem(m2, 4), ifc(m2, 4), sem(m2, 5), ifc(m2, 5), sem(m2, 7), ifc(m2, 7)], [true, false, false, true, false, true, false]);

  // M3 add a post-condition to the contract of get_user: the contract and the interface closure of its three Transforms.
  const m3 = withNode(graph, 3, (x) => ({ ...x, post: [{ cmp: 'eq', args: [{ ref: 'result.id' }, { ref: 'user_id' }] }] }));
  assert.deepEqual([changed(m3), sem(m3, 3), ifc(m3, 3), sem(m3, 4), ifc(m3, 4), sem(m3, 5), ifc(m3, 5), sem(m3, 7), ifc(m3, 7), same(m3, 6)], [true, false, false, true, false, true, false, true, false, true]);

  // M4 new implementation blob for get_user: its semantic hash only.
  const blob = createHash('sha256').update('impl v2').digest('hex');
  const m4 = withNode(graph, 4, (x) => ({ ...x, impl: { ...(x.impl as object), blob: { blob_hash: blob, size: 6 } } }));
  assert.deepEqual([changed(m4), sem(m4, 4), ifc(m4, 4)], [true, false, true]);

  // M5 two dependencies on list_users, written in either order: the same hashes.
  const withTwo = withNode(graph, 5, (x) => ({ ...x, depends: [ID(4), ID(6)] }));
  const reordered = withNode(graph, 5, (x) => ({ ...x, depends: [ID(6), ID(4)] }));
  assert.deepEqual(nodeHashes(reordered).get(ID(5)), nodeHashes(withTwo).get(ID(5)));
  assert.notEqual(graphBase(reordered), graphBase(withTwo));

  // M6 reverse the nodes array, M8 reverse the edges array: nothing changes, not even base.
  const m6: GraphRecord = { ...graph, nodes: [...graph.nodes].reverse() };
  assert.deepEqual([changed(m6), ...graph.nodes.map((_x, i) => same(m6, i + 1))], [false, ...graph.nodes.map(() => true)]);
  const m8: GraphRecord = { ...graph, edges: [...(graph.edges as unknown[])].reverse() as GraphRecord['edges'] };
  assert.equal(changed(m8), false);
  assert.deepEqual(nodeHashes(m8), base);

  // M7 drop the dependency of list_users: both of its hashes.
  const m7 = withNode(graph, 5, (x) => { const { depends: _drop, ...rest } = x; return rest; });
  assert.deepEqual([sem(m7, 5), ifc(m7, 5)], [false, false]);
});

test('rehash-patch fills only the hashes a patch already carries', () => {
  const patch = { ahua_patch: '0.2', base: 'f'.repeat(64), ops: [{ op: 'set_impl', node: ID(4), expect: { semantic_hash: '0'.repeat(64) }, impl: {} }] };
  assert.equal(rehashPatch(graph, patch), 2);
  assert.equal(patch.base, expected.base);
  assert.equal((patch.ops[0]! as { expect: { semantic_hash: string } }).expect.semantic_hash, expected.nodes[ID(4)]?.semantic_hash);
  assert.equal('interface_closure_hash' in (patch.ops[0]! as { expect: object }).expect, false);
  const replace = { base: 'f'.repeat(64), ops: [{ op: 'replace_subgraph', expect: { root_hash: 'f'.repeat(64) } }] };
  assert.equal(rehashPatch(graph, replace), 2);
  assert.equal((replace.ops[0]! as { expect: { root_hash: string } }).expect.root_hash, expected.base);
  // A graph with a duplicate node id is not rehashed against, whoever asks.
  const duplicate: GraphRecord = { ...graph, nodes: [...graph.nodes, nodeOf(graph, 4)] };
  const untouched = { base: 'f'.repeat(64) };
  assert.throws(() => rehashPatch(duplicate, untouched), { code: 'E_GRAPH_DUPLICATE_NODE_ID' });
  assert.equal(untouched.base, 'f'.repeat(64));
});
