import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseStrictJson, decodeUtf8Strict, findNonNfc, type JsonValue } from '../src/strict-json.ts';
import { canonicalize, CanonicalizeError } from '../src/jcs.ts';
import { graphBase, nodeHashes, semanticView, interfaceView, orderGraph, blobHash, HashError, type GraphRecord, type NodeRecord, type NodeHashes } from '../src/hash.ts';
import { mintUlid, isUlid } from '../src/ids.ts';

const H = (s: string): string => createHash('sha256').update(s).digest('hex');
const U = (n: number): string => '01K8Z3Q9V2J5N7X4M6P8R0T2' + String(n).padStart(2, '0');

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return 'NO_ERROR';
}

test('strict JSON: RFC 8785 key order is UTF-16 code unit order', () => {
  const input = '{"\\u20ac":"Euro Sign","\\r":"Carriage Return","\\ufb33":"Hebrew Letter Dalet With Dagesh","1":"One","\\ud83d\\ude00":"Emoji: Grinning Face","\\u0080":"Control","\\u00f6":"Latin Small Letter O With Diaeresis"}';
  const expected = '{' + ['\r', '1', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33']
    .map((key) => `${JSON.stringify(key)}:${JSON.stringify((parseStrictJson(input) as Record<string, string>)[key])}`)
    .join(',') + '}';
  assert.equal(canonicalize(parseStrictJson(input)), expected);
  assert.equal(canonicalize({ 10: 'a', 2: 'b', 1: 'c' }), '{"1":"c","10":"a","2":"b"}');
});

test('strict JSON: RFC 8785 number serialization', () => {
  const input = '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"€$\\u000f\\nA\'B\\"\\\\\\"/"}';
  const expected = '{"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\"/"}';
  assert.equal(canonicalize(parseStrictJson(input)), expected);
  assert.equal(canonicalize(parseStrictJson('{"10":1,"2":2,"1":3}')), '{"1":3,"10":1,"2":2}');
  assert.equal(canonicalize(parseStrictJson('{"a":-0,"b":1.0,"c":1000000000000000000000,"d":0.0000001}')), '{"a":0,"b":1,"c":1e+21,"d":1e-7}');
  assert.equal(canonicalize([5e-324, 1.7976931348623157e308, 9007199254740992, 1e23, 1424953923781206.2, -0, 1.0, 1e21, 1e-7]),
    '[5e-324,1.7976931348623157e+308,9007199254740992,1e+23,1424953923781206.2,0,1,1e+21,1e-7]');
});

test('strict JSON: rejects what JSON.parse accepts', () => {
  const cases: [string, string][] = [
    ['{"a":1,"a":2}', 'E_JSON_DUPLICATE_KEY'],
    ['{"a":1,"\\u0061":2}', 'E_JSON_DUPLICATE_KEY'],
    ['"\\ud800"', 'E_JSON_INVALID_STRING'],
    ['"\\udc00"', 'E_JSON_INVALID_STRING'],
    ['"\\ud800x"', 'E_JSON_INVALID_STRING'],
    ['"\\ud800\\u0041"', 'E_JSON_INVALID_STRING'],
    ['"\\q"', 'E_JSON_INVALID_STRING'],
    ['"a\tb"', 'E_JSON_INVALID_STRING'],
    ['{} x', 'E_JSON_MALFORMED'],
    ['[1,]', 'E_JSON_MALFORMED'],
    ['{a:1}', 'E_JSON_MALFORMED'],
    ['01', 'E_JSON_MALFORMED'],
    ['+1', 'E_JSON_MALFORMED'],
    ['.5', 'E_JSON_MALFORMED'],
    ['1.', 'E_JSON_MALFORMED'],
    ['True', 'E_JSON_MALFORMED'],
    ['', 'E_JSON_MALFORMED'],
    ['[', 'E_JSON_MALFORMED'],
    ['\ufeff{}', 'E_JSON_MALFORMED'],
    ['1e999', 'E_JSON_NUMBER_INVALID'],
    ['-1e999', 'E_JSON_NUMBER_INVALID'],
    ['['.repeat(65) + ']'.repeat(65), 'E_JSON_DEPTH_EXCEEDED'],
    ['[1,2', 'E_JSON_MALFORMED'],
    ['{"a" 1}', 'E_JSON_MALFORMED'],
  ];
  for (const [text, code] of cases) {
    assert.equal(codeOf(() => parseStrictJson(text)), code, text);
  }
  // One below the limit is accepted, and lone surrogates that reach the API as raw text are caught too.
  assert.deepEqual(parseStrictJson('['.repeat(64) + ']'.repeat(64)), JSON.parse('['.repeat(64) + ']'.repeat(64)));
  assert.equal(codeOf(() => parseStrictJson('"\ud800"')), 'E_JSON_INVALID_STRING');
  assert.equal(parseStrictJson('"\\ud83d\\ude00"'), '\ud83d\ude00');
});

test('strict JSON: a __proto__ key is an ordinary own property', () => {
  const value = parseStrictJson('{"__proto__":{"polluted":1},"a":1}') as Record<string, unknown>;
  assert.deepEqual(Object.keys(value), ['__proto__', 'a']);
  assert.deepEqual(value.__proto__, { polluted: 1 });
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(canonicalize(value), '{"__proto__":{"polluted":1},"a":1}');
});

test('strict JSON: offsets and NFC findings point at the problem', () => {
  assert.equal(((() => { try { parseStrictJson('{"a":1,"a":2}'); } catch (e) { return (e as { offset: number }).offset; } })()), 7);
  assert.equal(codeOf(() => parseStrictJson('[1,2,,3]')), 'E_JSON_MALFORMED');
  assert.deepEqual(findNonNfc({ a: ['ok', 'e\u0301'] }), { path: '/a/1', sample: 'e\u0301' });
  assert.equal(findNonNfc({ a: ['\u00e9', 'a/b~c'] }), null);
});

test('strict JSON: bytes are decoded without forgiving anything', () => {
  const bytes = (hex: number[]): Uint8Array => Uint8Array.from(hex);
  assert.equal(decodeUtf8Strict(bytes([0x7b, 0x7d])), '{}');
  assert.equal(decodeUtf8Strict(bytes([0xe2, 0x82, 0xac])), '€');
  // A byte order mark survives decoding as U+FEFF, and the parser rejects it.
  assert.equal(decodeUtf8Strict(bytes([0xef, 0xbb, 0xbf, 0x7b, 0x7d])), '\ufeff{}');
  assert.equal(codeOf(() => parseStrictJson(decodeUtf8Strict(bytes([0xef, 0xbb, 0xbf, 0x7b, 0x7d])))), 'E_JSON_MALFORMED');
  // Overlong encodings, surrogates and truncated sequences are not valid UTF-8.
  for (const bad of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xe2, 0x82], [0xf4, 0x90, 0x80, 0x80]]) {
    assert.equal(codeOf(() => decodeUtf8Strict(bytes(bad))), 'E_JSON_INVALID_STRING', bad.join(' '));
  }
  assert.equal(decodeUtf8Strict(bytes([0xf0, 0x9f, 0x98, 0x80])), '\ud83d\ude00');
});

test('canonicalize: rejects values without a canonical form', () => {
  assert.equal(codeOf(() => canonicalize({ a: 'e\u0301' })), 'E_JSON_NON_NFC');
  assert.equal(codeOf(() => canonicalize({ a: undefined })), 'E_JSON_UNSUPPORTED_VALUE');
  assert.equal(codeOf(() => canonicalize({ a: NaN })), 'E_JSON_NUMBER_INVALID');
  assert.equal(codeOf(() => canonicalize({ a: '\ud800' })), 'E_JSON_INVALID_STRING');
  assert.equal(codeOf(() => canonicalize([1n])), 'E_JSON_UNSUPPORTED_VALUE');
  assert.equal(canonicalize({ a: 'e\u0301' }, { requireNfc: false }), '{"a":"é"}');
  assert.deepEqual(canonicalize({ a: 1, b: [true, null, 'x'] }, { requireNfc: false }), '{"a":1,"b":[true,null,"x"]}');
});

test('ULID: shape, time prefix, strict monotonicity', () => {
  assert.ok(isUlid(mintUlid()));
  assert.equal(mintUlid(0).slice(0, 10), '0000000000');
  assert.equal(mintUlid(2 ** 48 - 1).slice(0, 10), '7ZZZZZZZZZ');
  // 1700000000000 ms encodes as 01HF7YAT00 in Crockford base 32 (hand-computed).
  assert.equal(mintUlid(1700000000000).slice(0, 10), '01HF7YAT00');
  const ids = Array.from({ length: 1000 }, () => mintUlid(1700000000000));
  for (let k = 1; k < ids.length; k++) assert.ok((ids[k] ?? '') > (ids[k - 1] ?? ''), `${ids[k]} > ${ids[k - 1]}`);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(mintUlid(1700000000001) > (ids[ids.length - 1] ?? ''));
  assert.throws(() => mintUlid(-1), RangeError);
});

const iface = {
  params: [{ name: 'ctx', type: { ty: 'ref', name: 'context' } }, { name: 'user_id', type: { ty: 'ref', name: 'string' } }],
  result: { ty: 'ref', name: 'result', args: [{ ty: 'ref', name: 'user' }, { ty: 'ref', name: 'error' }] },
  effects: { fixed: ['io', 'db'] },
};
const impl = (v: string) => ({ blob: { blob_hash: H(v), size: 3 }, lang: 'typescript', entry: 'getUser' });

function vectorGraph(): GraphRecord {
  const policy: NodeRecord = { id: U(1), kind: 'Policy', name: 'policy.default', license: 'Apache-2.0', license_allowlist: ['Apache-2.0', 'MIT'], data: { max_classification: 'confidential', pii_allowed: false }, human_review_floor: 'warden_on_high_risk' };
  const capability: NodeRecord = { id: U(2), kind: 'Capability', name: 'cap.api', allow: [{ effect: 'io' }, { effect: 'db', scope: ['users'] }], deny: [{ effect: 'net' }] };
  const contract: NodeRecord = { id: U(3), kind: 'Contract', name: 'get_user', interface: iface, pre: [{ cmp: 'ne', args: [{ ref: 'ctx.principal' }, { lit: 'anonymous' }] }], note: 'callers must be authenticated' };
  const getUser: NodeRecord = { id: U(4), kind: 'Transform', name: 'get_user', interface: iface, contract: U(3), capability: U(2), impl: impl('impl v1'), depends: [] };
  const listUsers: NodeRecord = { id: U(5), kind: 'Transform', name: 'list_users', interface: { ...iface, effects: { fixed: ['db'] } }, contract: U(3), capability: U(2), impl: impl('impl list'), depends: [U(4)] };
  return {
    ahua: '0.2', kind: 'Graph', id: U(0), policy: U(1), nodes: [policy, capability, contract, getUser, listUsers],
    edges: [{ from: U(5), to: U(4), kind: 'depends' }, { from: U(5), to: U(3), kind: 'refines' }, { from: U(4), to: U(2), kind: 'depends' }, { from: U(5), to: U(4), kind: 'refines' }],
  };
}

/** Orders nodes and edges the way the spec says, without going through orderGraph. */
function orderedCopy(graph: GraphRecord): GraphRecord {
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const edges = graph.edges as { from: string; to: string; kind: string }[];
  return {
    ...graph,
    nodes: [...graph.nodes].sort((a, b) => cmp(a.id, b.id)),
    edges: [...edges].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind)),
  };
}

test('hashes: base is SHA-256 of the canonical document with nodes and edges brought into order', () => {
  const graph = vectorGraph();
  assert.equal(graphBase(graph), H(canonicalize(orderedCopy(graph))));
  assert.deepEqual(orderGraph(graph).edges, [
    { from: U(4), to: U(2), kind: 'depends' },
    { from: U(5), to: U(3), kind: 'refines' },
    { from: U(5), to: U(4), kind: 'depends' },
    { from: U(5), to: U(4), kind: 'refines' },
  ]);
  const withNote = vectorGraph();
  (withNote.nodes[3] as NodeRecord).note = 'a comment';
  assert.notEqual(graphBase(withNote), graphBase(graph));
  assert.deepEqual([...nodeHashes(withNote).values()], [...nodeHashes(graph).values()]);
});

test('hashes: the order of nodes and edges never reaches base', () => {
  const graph = vectorGraph();
  const base = graphBase(graph);
  const reversed: GraphRecord = { ...graph, nodes: [...graph.nodes].reverse(), edges: [...(graph.edges as unknown[])].reverse() as GraphRecord['edges'] };
  assert.equal(graphBase(reversed), base);
  assert.deepEqual(orderGraph(reversed), orderGraph(graph));
  // Seeded shuffles: the same multiset of nodes and edges always hashes the same.
  let seed = 7;
  const random = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const shuffle = <T>(items: T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  for (let k = 0; k < 200; k++) {
    const g: GraphRecord = { ...graph, nodes: shuffle(graph.nodes), edges: shuffle(graph.edges as unknown[]) as GraphRecord['edges'] };
    assert.equal(graphBase(g), base);
  }
  // Edges with the same (from, to, kind) are kept, in the order they were written.
  const twice: GraphRecord = { ...graph, edges: [{ from: U(5), to: U(4), kind: 'depends' }, { from: U(5), to: U(4), kind: 'depends' }] };
  assert.equal(graphBase(twice), graphBase({ ...twice, edges: [...twice.edges as unknown[]].reverse() }));
  assert.notEqual(graphBase(twice), graphBase({ ...twice, edges: [{ from: U(5), to: U(4), kind: 'depends' }] }));
});

test('hashes: semantic view drops notes and empty lists, sorts set-like lists, digests the implementation', () => {
  const graph = vectorGraph();
  const view = semanticView(graph.nodes[3] as NodeRecord);
  assert.equal('note' in view, false);
  assert.equal('depends' in view, false);
  // Lists of objects without an id keep their order: reordering them over-invalidates, never under.
  assert.deepEqual((semanticView(graph.nodes[1] as NodeRecord) as { allow: unknown }).allow, [{ effect: 'io' }, { effect: 'db', scope: ['users'] }]);
  assert.deepEqual(semanticView({ id: U(1), kind: 'Policy', license_allowlist: ['MIT', 'Apache-2.0'], note: 'x', data: { regions: [] } }), { id: U(1), kind: 'Policy', license_allowlist: ['Apache-2.0', 'MIT'], data: {} });
  assert.deepEqual((view as { impl: unknown }).impl, { lang: 'typescript', entry: 'getUser', body: H('ahua-impl-v0\n' + H('impl v1')) });
  assert.deepEqual(semanticView({ ...graph.nodes[3], depends: [U(9), U(4)] } as NodeRecord).depends, [U(4), U(9)]);
});

test('hashes: what changes which hash', () => {
  const graph = vectorGraph();
  const base = nodeHashes(graph);
  const at = (g: GraphRecord, i: number) => nodeHashes(g).get(U(i))!;
  const sem = (i: number) => base.get(U(i))!.semantic_hash;
  const ifc = (i: number) => base.get(U(i))!.interface_closure_hash;

  // A comment on the contract changes neither hash of the Transform.
  const note = vectorGraph();
  (note.nodes[2] as NodeRecord).note = 'another comment';
  assert.deepEqual(at(note, 4), base.get(U(4)));

  // A precondition on the contract changes the Transform's interface closure, not its semantics.
  const pre = vectorGraph();
  (pre.nodes[2] as NodeRecord).post = [{ cmp: 'eq', args: [{ ref: 'result.id' }, { lit: 1 }] }];
  assert.equal(at(pre, 4).semantic_hash, sem(4));
  assert.notEqual(at(pre, 4).interface_closure_hash, ifc(4));

  // Reordering dependencies changes nothing.
  const two = vectorGraph();
  (two.nodes[4] as NodeRecord).depends = [U(3), U(4)];
  const twoReordered = vectorGraph();
  (twoReordered.nodes[4] as NodeRecord).depends = [U(4), U(3)];
  assert.deepEqual(at(twoReordered, 5), at(two, 5));

  // Parameter order is semantic and part of the interface.
  const swapped = vectorGraph();
  const swappedIface = { ...iface, params: [...iface.params].reverse() };
  (swapped.nodes[3] as NodeRecord).interface = swappedIface;
  assert.notEqual(at(swapped, 4).semantic_hash, sem(4));
  assert.notEqual(at(swapped, 4).interface_closure_hash, ifc(4));

  // A new implementation changes the semantics, not the interface.
  const impl2 = vectorGraph();
  (impl2.nodes[3] as NodeRecord).impl = impl('impl v2');
  assert.notEqual(at(impl2, 4).semantic_hash, sem(4));
  assert.equal(at(impl2, 4).interface_closure_hash, ifc(4));

  // A dependency's interface change reaches the dependent's interface closure.
  assert.notEqual(at(swapped, 5).interface_closure_hash, ifc(5));
  assert.equal(at(swapped, 5).semantic_hash, sem(5));

  // A capability change reaches every Transform bound to it.
  const cap = vectorGraph();
  (cap.nodes[1] as NodeRecord).deny = [{ effect: 'net' }, { effect: 'db' }];
  assert.notEqual(at(cap, 4).interface_closure_hash, ifc(4));

  // The order of the nodes array changes nothing, not even base.
  const reordered = vectorGraph();
  reordered.nodes = [...reordered.nodes].reverse();
  assert.equal(graphBase(reordered), graphBase(graph));
  const bySemantic = (a: NodeHashes, b: NodeHashes) => (a.semantic_hash < b.semantic_hash ? -1 : 1);
  assert.deepEqual([...nodeHashes(reordered).values()].sort(bySemantic), [...base.values()].sort(bySemantic));
});

test('hashes: the interface view resolves every reference to [id, hash]', () => {
  const graph = vectorGraph();
  const hashes = nodeHashes(graph);
  const view = interfaceView(graph, graph.nodes[4] as NodeRecord) as Record<string, unknown>;
  assert.equal('impl' in view, false);
  assert.deepEqual(view.contract, [U(3), hashes.get(U(3))!.semantic_hash]);
  assert.deepEqual(view.capability, [U(2), hashes.get(U(2))!.semantic_hash]);
  // A Transform dependency contributes its interface closure hash.
  assert.deepEqual(view.depends, [[U(4), hashes.get(U(4))!.interface_closure_hash]]);
  assert.equal(H('ahua-ifc-v0\n' + canonicalize(view)), hashes.get(U(5))!.interface_closure_hash);
  // A node that is not a Transform: the interface view is the semantic view.
  assert.deepEqual(interfaceView(graph, graph.nodes[0] as NodeRecord), semanticView(graph.nodes[0] as NodeRecord));
});

test('hashes: a duplicate node id rejects the whole graph', () => {
  const graph = vectorGraph();
  graph.nodes.push({ ...(graph.nodes[3] as NodeRecord) });
  assert.equal(codeOf(() => graphBase(graph)), 'E_GRAPH_DUPLICATE_NODE_ID');
  assert.equal(codeOf(() => nodeHashes(graph)), 'E_GRAPH_DUPLICATE_NODE_ID');
  let caught: HashError | undefined;
  try {
    nodeHashes(graph);
  } catch (error) {
    caught = error as HashError;
  }
  // The pointer is where the second copy sits in the document as it was read.
  assert.equal(caught?.path, '/nodes/5');
  assert.match(caught?.message ?? '', /01K8Z3Q9V2J5N7X4M6P8R0T204/);
});

test('hashes: what has no order to sort by is malformed, never guessed', () => {
  assert.equal(codeOf(() => graphBase([] as unknown as GraphRecord)), 'E_GRAPH_MALFORMED');
  assert.equal(codeOf(() => graphBase({ ahua: '0.2', kind: 'Graph', id: U(0) } as unknown as GraphRecord)), 'E_GRAPH_MALFORMED');
  const noId = vectorGraph();
  delete (noId.nodes[2] as { id?: string }).id;
  assert.equal(codeOf(() => graphBase(noId)), 'E_GRAPH_MALFORMED');
  const noKind = vectorGraph();
  (noKind.edges as unknown[])[0] = { from: U(5), to: U(4) };
  assert.equal(codeOf(() => graphBase(noKind)), 'E_GRAPH_MALFORMED');
  const notArray = vectorGraph();
  (notArray as { edges?: unknown }).edges = 'none';
  assert.equal(codeOf(() => nodeHashes(notArray)), 'E_GRAPH_MALFORMED');
  // No edges, or no nodes at all, is an ordinary graph.
  const { edges: _drop, ...withoutEdges } = vectorGraph();
  assert.equal(typeof graphBase(withoutEdges as GraphRecord), 'string');
  assert.equal(typeof graphBase({ ...vectorGraph(), nodes: [] }), 'string');
});

test('hashes: unresolved references and cycles fail closed', () => {
  const graph = vectorGraph();
  (graph.nodes[3] as NodeRecord).contract = U(99);
  assert.equal(codeOf(() => nodeHashes(graph)), 'E_GRAPH_REF_UNRESOLVED');
  const cycle = vectorGraph();
  (cycle.nodes[3] as NodeRecord).depends = [U(5)];
  assert.equal(codeOf(() => nodeHashes(cycle)), 'E_GRAPH_DEPENDENCY_CYCLE');
  assert.ok(new HashError('E_X', 'x', '/p') instanceof Error);
});

test('blob hash', () => {
  assert.deepEqual(blobHash(new TextEncoder().encode('hello')), { blob_hash: H('hello'), size: 5 });
  assert.equal(blobHash(new Uint8Array()).blob_hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('parses as plain JSON value type', () => {
  const value: JsonValue = parseStrictJson('{"a":[1,"x",null,true]}');
  assert.deepEqual(value, { a: [1, 'x', null, true] });
  assert.ok(new CanonicalizeError('E_X', 'x', '/p') instanceof Error);
});
