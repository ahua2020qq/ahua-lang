// The 0.1 text tools: spec/grammar/ahua-0.1.pegjs read rule for rule, the projection rules of
// spec/0.1-core.md §8, and A5 (text → IR → text → IR is the same graph).
//
//   node --test tools/ahuac/tests/text.test.ts
//
// With Peggy on the node path (NODE_PATH=<dir with node_modules>), the hand-written parser is also
// checked against the normative grammar; without it that one check is skipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { parseText, TextError, type Binding, type ParsedText } from '../text/parse.ts';
import { projectText } from '../text/project.ts';
import { graphBase, nodeHashes, type GraphRecord, type NodeRecord } from '../src/hash.ts';
import { droppedLexemes } from './text-leak.ts';

type Fields = Record<string, unknown>;

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CORPUS = join(ROOT, 'conformance', 'corpus', 'text');
const CLI = fileURLToPath(new URL('../text/cli.ts', import.meta.url));
const H = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const read = (file: string): string => readFileSync(file, 'utf8');
/** The one node of a kind (and of a name) in a graph. */
function one(graph: GraphRecord, kind: string, name?: string): Fields {
  const found = graph.nodes.filter((node) => node.kind === kind && (name === undefined || node.name === name));
  assert.equal(found.length, 1, `${kind} ${name ?? ''}`);
  return found[0] as Fields;
}

/** The error a call threw, or null when it went through. */
function thrown(call: () => unknown): unknown {
  try {
    call();
    return null;
  } catch (error) {
    return error;
  }
}

/** The code an error carries, whoever raised it. */
function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

/** What reading a text threw, or null when it was read. Anything but a TextError is a bug and is thrown on. */
function refusal(call: () => unknown): TextError | null {
  const error = thrown(call);
  if (error !== null && !(error instanceof TextError)) throw error;
  return error as TextError | null;
}

const POLICY = 'policy default {\n  license "Apache-2.0";\n  license_allowlist "Apache-2.0";\n  data { max_classification internal; pii_allowed false; }\n  human_review_floor mechanical_only;\n}\n';
const CAPABILITY = 'capability cap_default { allow io; }\n';
/** A well-formed file around the declarations a test is about. */
const file = (...declarations: string[]): string => `ahua 0.1;\n\n${POLICY}${declarations.map((declaration) => (declaration.endsWith('\n') ? declaration : `${declaration}\n`)).join('')}`;
/** `contract <name>(ctx: Context) -> R effects {} { <body> }`, the body indented as a file would have it. */
const contract = (body: string, name = 'c'): string => `contract ${name}(ctx: Context) -> R\neffects {}\n{\n${body}}\n`;
const transform = (name: string, body: string): string => `transform ${name}(ctx: Context) -> R\neffects {}\n{\n${body}}\n`;
/** The IR of the first `pre` of a contract that has only that one. */
const preOf = (body: string): unknown => ((parseText(file(contract(body))).graph.nodes[1] as Fields).pre as unknown[])[0];
/** The IR of `pre <source>;` in a contract of its own. */
const exprOf = (source: string): unknown => preOf(`  pre ${source};\n`);
/** `pre …;` of a contract, read and written back. */
function roundTrip(source: string): string {
  const parsed = parseText(file(contract(`  pre ${source};\n`)));
  return projectText(parsed.graph, parsed.binding).text.split('\n').find((line) => line.startsWith('  pre ')) ?? '';
}

// ---- the frozen vector ----

interface Vector {
  vector: string;
  text: { file: string; sha256: string };
  expected: { graph: GraphRecord; binding: Binding; unresolved: string[] };
  base: string;
  projected: { file: string; sha256: string };
  /** The example of spec/0.1-core.md §9, read the same way: only its hash and its projected text are frozen. */
  spec_example: { text: { file: string; sha256: string }; unresolved: string[]; base: string; nodes: number; projected: { file: string; sha256: string } };
}
const vector = JSON.parse(read(join(HERE, 'vectors', 'text.v2.json'))) as Vector;
const SOURCE = read(join(ROOT, vector.text.file));
const PROJECTED = read(join(HERE, 'vectors', vector.projected.file));
const EXAMPLE = read(join(ROOT, vector.spec_example.text.file));
const EXAMPLE_PROJECTED = read(join(HERE, 'vectors', vector.spec_example.projected.file));
const ID = (n: number): string => `01HF7YAT00${String(n).padStart(16, '0')}`;

/** A text read with ids in a fixed order: a fixed graph id, every other id minted in order. */
function deterministic(text: string): ParsedText {
  let n = 0;
  return parseText(text, { bind: { graph: ID(999), names: {} }, mint: () => ID(n++) });
}

/** The vector file under the ids it was frozen with. */
const frozen = (): ParsedText => deterministic(SOURCE);

test('corpus: every file behaves as the manifest says', () => {
  const manifest = JSON.parse(read(join(CORPUS, 'MANIFEST.json'))) as { samples: { file: string; expect: string }[] };
  assert.ok(manifest.samples.length >= 22);
  for (const sample of manifest.samples) {
    const error = refusal(() => parseText(read(join(CORPUS, sample.file))));
    // A valid file reads whole. An invalid one is refused by the grammar: as text, or for an escape the grammar does not have.
    if (sample.expect === 'parses') assert.equal(error, null, sample.file);
    else assert.ok(error?.code === 'E_TEXT_SYNTAX' || error?.code === 'E_TEXT_BAD_ESCAPE', `${sample.file}: ${String(error?.code)}`);
  }
});

test('vector: the example of spec/0.1-core.md §9 reads, and says which get_user it means', () => {
  assert.equal(H(readFileSync(join(ROOT, vector.spec_example.text.file))), vector.spec_example.text.sha256, 'the example changed: review and freeze a new vector');
  const parsed = deterministic(EXAMPLE);
  assert.equal(parsed.graph.nodes.length, vector.spec_example.nodes);
  assert.equal(graphBase(parsed.graph), vector.spec_example.base);
  assert.deepEqual(parsed.unresolved, vector.spec_example.unresolved);
  // A contract and a transform share the name get_user. Every position names one kind, so none of them has to guess.
  const names = new Map(Object.entries(parsed.binding.names).map(([key, id]) => [id, key]));
  assert.deepEqual(parsed.graph.edges, [{ from: parsed.binding.names['Transform|get_user'], to: parsed.binding.names['Contract|get_user'], kind: 'depends' }]);
  for (const node of parsed.graph.nodes.filter((entry) => entry.target !== undefined)) assert.equal(names.get(node.target as string), 'Transform|get_user');
  const candidates = parsed.graph.nodes.find((node) => node.kind === 'CandidateSet') as Fields;
  assert.deepEqual((candidates.candidates as string[]).map((id) => names.get(id)), ['Transform|get_user', 'Transform|get_user_v2']);
  const merge = parsed.graph.nodes.find((node) => node.kind === 'Merge') as Fields;
  assert.deepEqual((merge.targets as string[]).map((id) => names.get(id)), ['Transform|get_user']);
  const intent = parsed.graph.nodes.find((node) => node.kind === 'Intent') as Fields;
  assert.deepEqual((intent.accepts as string[]).map((id) => names.get(id)), ['Contract|get_user']);
});

test('A5 holds for the example of spec/0.1-core.md §9', () => {
  const first = deterministic(EXAMPLE);
  const projected = projectText(first.graph, first.binding);
  assert.equal(projected.text, EXAMPLE_PROJECTED);
  assert.equal(H(projected.text), vector.spec_example.projected.sha256);
  const again = parseText(projected.text, { bind: projected.binding });
  assert.equal(graphBase(again.graph), vector.spec_example.base);
  assert.deepEqual(again.unresolved, first.unresolved);
  assert.equal(droppedLexemes(EXAMPLE, first).dropped.length, 0);
});

test('vector: the full-coverage file reads into the frozen graph', () => {
  assert.equal(H(readFileSync(join(ROOT, vector.text.file))), vector.text.sha256, 'the corpus file changed: review and freeze a new vector');
  const parsed = frozen();
  assert.deepEqual(parsed.graph, vector.expected.graph);
  assert.deepEqual(parsed.binding, vector.expected.binding);
  assert.deepEqual(parsed.unresolved, vector.expected.unresolved);
  assert.equal(graphBase(parsed.graph), vector.base);
  assert.deepEqual(parsed.unresolved, ['hash_password']);
});

test('A5: text → IR → text → IR is the same graph', () => {
  const first = frozen();
  const projected = projectText(first.graph, first.binding);
  assert.equal(projected.text, PROJECTED, 'the layout is frozen');
  assert.equal(H(projected.text), vector.projected.sha256);
  assert.ok(projected.text.endsWith('\n') && !projected.text.endsWith('\n\n') && !projected.text.includes('\r'));
  const again = parseText(projected.text, { bind: projected.binding });
  assert.equal(graphBase(again.graph), vector.base);
  assert.deepEqual(again.binding, projected.binding);
  assert.deepEqual(again.unresolved, first.unresolved);
  // Writing the graph that was read back gives the same text again.
  assert.equal(projectText(again.graph, again.binding).text, PROJECTED);
});

test('A5: without a binding, names made from ids read back to the same graph', () => {
  const resolved = SOURCE.replace('  depends hash_password;\n', '').replace('depends find_order_impl, hash_password;', 'depends find_order_impl;');
  assert.notEqual(resolved, SOURCE);
  const first = parseText(resolved);
  assert.deepEqual(first.unresolved, []);
  const projected = projectText(first.graph);
  // The graph keeps its own id, and a node without a name of its own is named after its id.
  assert.equal(projected.binding.graph, first.graph.id);
  assert.match(projected.text, /^hypothesis hypothesis_[0-9A-HJKMNP-TV-Z]{26} \{$/m);
  const again = parseText(projected.text, { bind: projected.binding });
  assert.equal(graphBase(again.graph), graphBase(first.graph));
  assert.deepEqual([...nodeHashes(again.graph)], [...nodeHashes(first.graph)]);
});

test('A5: an unresolved reference is listed, and the hash layer refuses it', () => {
  const first = frozen();
  assert.deepEqual(first.unresolved, ['hash_password']);
  assert.equal(graphBase(first.graph), vector.base);
  assert.equal(codeOf(thrown(() => nodeHashes(first.graph))), 'E_GRAPH_REF_UNRESOLVED');
});

test('nothing read is dropped', () => {
  const leak = droppedLexemes(SOURCE, frozen());
  assert.equal(leak.dropped.length, 0, leak.dropped.join(' '));
  assert.ok(leak.counted > 500);
});

// ---- what the text means ----

test('expressions map as §7 says', () => {
  const ref = (name: string): unknown => ({ ref: name });
  const comparisons = [['a < b', 'lt'], ['a <= b', 'le'], ['a > b', 'gt'], ['a >= b', 'ge'], ['a == b', 'eq'], ['a != b', 'ne']] as const;
  for (const [source, cmp] of comparisons) assert.deepEqual([source, exprOf(source)], [source, { cmp, args: [ref('a'), ref('b')] }]);
  for (const source of ['a and b', 'a && b']) assert.deepEqual([source, exprOf(source)], [source, { bool: 'and', args: [ref('a'), ref('b')] }]);
  for (const source of ['a or b', 'a || b']) assert.deepEqual([source, exprOf(source)], [source, { bool: 'or', args: [ref('a'), ref('b')] }]);
  // The symbols may run straight into a name. The words may not: they are names too.
  for (const source of ['not a', '!a']) assert.deepEqual([source, exprOf(source)], [source, { bool: 'not', args: [ref('a')] }]);
  assert.deepEqual(exprOf('!!a'), { bool: 'not', args: [{ bool: 'not', args: [{ ref: 'a' }] }] });
  assert.deepEqual(exprOf('notb'), ref('notb'));
  // `true` and `false` are literals, tried before any name as in the grammar, so they cannot be called or carry a path.
  assert.equal(refusal(() => exprOf('true(1)'))?.code, 'E_TEXT_SYNTAX');
  assert.equal(refusal(() => exprOf('true.x'))?.code, 'E_TEXT_SYNTAX');
  assert.deepEqual(exprOf('truex'), ref('truex'));
  // `not` binds less tightly than a comparison, `and` more tightly than `or`, and both bind from the left.
  assert.deepEqual(exprOf('a == true'), { cmp: 'eq', args: [ref('a'), { lit: true }] });
  assert.deepEqual(exprOf('not a == b'), { bool: 'not', args: [{ cmp: 'eq', args: [ref('a'), ref('b')] }] });
  assert.deepEqual(exprOf('a || b && c'), { bool: 'or', args: [ref('a'), { bool: 'and', args: [ref('b'), ref('c')] }] });
  assert.deepEqual(exprOf('(a || b) && c'), { bool: 'and', args: [{ bool: 'or', args: [ref('a'), ref('b')] }, ref('c')] });
  assert.deepEqual(exprOf('a && b && c'), { bool: 'and', args: [{ bool: 'and', args: [ref('a'), ref('b')] }, ref('c')] });
  assert.deepEqual(exprOf('all x in xs { f(x, 1, "s") }'), { quant: 'all', var: 'x', in: 'xs', expr: { call: 'f', args: [ref('x'), { lit: 1 }, { lit: 's' }] } });
  assert.deepEqual(exprOf('exists y in a.b { y.ready == false }'), { quant: 'exists', var: 'y', in: 'a.b', expr: { cmp: 'eq', args: [ref('y.ready'), { lit: false }] } });
  assert.deepEqual(exprOf('a.x.y != -0.50'), { cmp: 'ne', args: [ref('a.x.y'), { lit: -0.5 }] });
});

test('the projector writes an expression back with as few parentheses as it takes', () => {
  assert.equal(roundTrip('a||b&&c'), '  pre a or b and c;');
  assert.equal(roundTrip('a&&(b||c)'), '  pre a and (b or c);');
  assert.equal(roundTrip('!!(a==b)'), '  pre not not a == b;');
  assert.equal(roundTrip('!(a&&b)||c'), '  pre not (a and b) or c;');
  assert.equal(roundTrip('f( a ,"s\\"t",true)'), '  pre f(a, "s\\"t", true);');
});

test('items map as §8 says', () => {
  const graph = vector.expected.graph;
  const cap = one(graph, 'Capability', 'cap_api');
  assert.deepEqual(cap.allow, [{ effect: 'io' }, { effect: 'fs_read' }, { effect: 'db', scope: ['users', 'orders'] }, { effect: 'secret_read', scope: ['find_order_key'] }, { effect: 'time' }]);
  assert.deepEqual(cap.budget, [
    { resource: 'wall_ms', limit: 250, enforced: 'runtime', scope: 'call' },
    { resource: 'memory_bytes', limit: 1048576, enforced: 'static', scope: 'suite' },
    { resource: 'cost_micros', limit: 0, enforced: 'runtime', scope: 'day' },
  ]);
  const intent = one(graph, 'Intent', 'find_order_intent');
  // Two `risk` lines are one list, and `accepts` may point at a contract written further down.
  assert.deepEqual(intent.risks, ["An unauthenticated caller reads another customer's order", 'A missing order is reported as an empty order']);
  assert.deepEqual(intent.accepts, [one(graph, 'Contract', 'find_order').id]);
  const [cmp, satisfies] = one(graph, 'Contract', 'find_order').stat as Fields[];
  assert.deepEqual(cmp?.threshold, { cmp: 'lt', args: [{ ref: 'p95_latency_ms' }, { lit: 500 }] });
  assert.deepEqual(satisfies?.threshold, { call: 'bound_ok', args: [{ ref: 'p95_latency_ms' }] });
  assert.equal(cmp?.confidence_level, 0.95);
  assert.equal(cmp?.sample_size, 1000);
  assert.deepEqual(one(graph, 'Contract', 'find_order').interface, {
    type_params: ['elem', 'key'],
    params: [
      { name: 'ctx', type: { ty: 'ref', name: 'Context' } },
      { name: 'order_id', type: { ty: 'ref', name: 'key' } },
      { name: 'decode', type: { ty: 'fn', params: [{ ty: 'ref', name: 'Bytes' }], result: { ty: 'ref', name: 'elem' }, effects: { poly: 'e' } } },
    ],
    result: { ty: 'ref', name: 'Result', args: [{ ty: 'ref', name: 'elem' }, { ty: 'ref', name: 'Error' }] },
    effects: { fixed: ['io', 'db'] },
  });
  const obligations = graph.nodes.filter((node) => node.kind === 'Obligation');
  assert.deepEqual(obligations.map((node) => [node.level, node.check ?? node.test_suite]), [
    ['E0', 'secret_taint'],
    ['E1', { blob: { blob_hash: '0'.repeat(63) + '5', size: 45 }, oracle: true }],
    ['E1', { blob: { blob_hash: '0'.repeat(63) + '9', size: 300, external_url: 'https://suites.example.org/list_orders.zip' }, oracle: false, mutation_score_min: 0.75 }],
  ]);
  const transforms = graph.nodes.filter((node) => node.kind === 'Transform');
  assert.equal(transforms[2]?.impl, null);
  assert.deepEqual(transforms[0]?.impl, { blob: { blob_hash: '0'.repeat(63) + '2', size: 123 }, lang: 'typescript', entry: 'findOrder' });
  assert.deepEqual(transforms[0]?.calibration, [
    { site: 'result.confidence', dataset: one(graph, 'Dataset', 'orders_labeled').id, metric: one(graph, 'Metric', 'order_accuracy').id, max_error: 0.05, min_samples: 200, applicability: 'EU traffic only', valid_until: '2027-06-30' },
  ]);
  // A line that is not written is a field that is not there.
  const merges = graph.nodes.filter((node) => node.kind === 'Merge');
  assert.deepEqual(Object.keys(merges[0]?.requires as object), ['obligations', 'counterexamples_closed']);
  assert.deepEqual(Object.keys(merges[1]?.requires as object), ['obligations']);
  assert.deepEqual(graph.edges, [
    { from: transforms[1]?.id, to: transforms[0]?.id, kind: 'depends' },
    { from: transforms[0]?.id, to: one(graph, 'Contract', 'find_order').id, kind: 'refines' },
  ]);
  assert.deepEqual(graph.extensions, [{ id: 'audit-trail', version: '1.0.0' }, { id: 'host-enforcement', version: '0.3.1-rc.2' }]);
  // Seven kinds carry their name in the IR. The other five, and the grants, are named by the binding alone.
  const named = new Set(['Policy', 'Capability', 'Metric', 'Dataset', 'Intent', 'Contract', 'Transform']);
  for (const node of graph.nodes) assert.equal(typeof node.name, named.has(node.kind) ? 'string' : 'undefined', node.kind);
  const keys = Object.keys(vector.expected.binding.names);
  assert.deepEqual(keys.filter((key) => key.startsWith('Grant|')), ['Grant|export_audit', 'Grant|respond_client']);
  assert.ok(keys.includes('*|hash_password'));
  assert.equal((one(graph, 'Policy', 'team_default').declassify_grants as unknown[]).length, 2);
});

test('names: a reference is resolved by the kinds its position names', () => {
  // A contract and a transform may share a name. Where the position names contracts, it is the contract.
  const both = ['intent i { goal "g"; accepts get_user; }\n', contract('', 'get_user'), transform('get_user', '  contract get_user;\n  capability cap_default;\n  impl none;\n')];
  // Every read below mints its ids in the same order, so one read's id is the other read's.
  const parsed = deterministic(file(CAPABILITY, ...both));
  const [policy, cap, intent, contractNode, transformNode] = parsed.graph.nodes as Fields[];
  assert.equal(policy?.kind, 'Policy');
  assert.equal(transformNode?.contract, contractNode?.id);
  assert.equal(transformNode?.capability, cap?.id);
  assert.deepEqual(intent?.accepts, [contractNode?.id]);
  assert.deepEqual(parsed.unresolved, []);
  // Where the position names transforms, it is the transform: a merge target, `depends`, and the `from` end of an edge.
  const reads = (...declarations: string[]): ParsedText => deterministic(file(CAPABILITY, ...declarations));
  assert.deepEqual(one(reads(...both, 'merge m { targets get_user; on_fail hold; }\n').graph, 'Merge').targets, [transformNode?.id]);
  assert.deepEqual(one(reads(...both, transform('t', '  contract get_user;\n  capability cap_default;\n  impl none;\n  depends get_user;\n')).graph, 'Transform', 't').depends, [transformNode?.id]);
  // The `to` end of an edge may name any node but the one the edge leaves, so the name twice is the transform and then the contract.
  assert.deepEqual(reads(...both, 'edge from get_user to get_user kind depends;\n').graph.edges, [{ from: transformNode?.id, to: contractNode?.id, kind: 'depends' }]);
  assert.deepEqual(reads(...both, 'edge from get_user to cap_default kind depends;\n').graph.edges, [{ from: transformNode?.id, to: cap?.id, kind: 'depends' }]);
  // That end is the one position open to more than one kind, so there two nodes of other kinds under one name are one too many.
  const clash = [contract('', 'x'), 'metric x { unit "ms"; higher_is_better false; }\n', transform('t', '  contract x;\n  capability cap_default;\n  impl none;\n')];
  const ambiguousText = file(CAPABILITY, ...clash, 'edge from t to x kind depends;\n');
  const ambiguous = refusal(() => parseText(ambiguousText));
  const line = (of: string): number => ambiguousText.slice(0, ambiguousText.indexOf(of)).split('\n').length;
  assert.deepEqual([ambiguous?.code, ambiguous?.offset], ['E_TEXT_NAME_AMBIGUOUS', ambiguousText.indexOf('edge from t to x')]);
  assert.equal(ambiguous?.message, `"x" names a contract (line ${line('contract x(')}) and a metric (line ${line('metric x')}) and the to end of an edge may name any of them, so the file does not say which is meant; rename all but one`);
});

test('names: what names no node of the kind the position names is listed; what is declared twice is refused', () => {
  const text = file(CAPABILITY, 'transform t(ctx: Context) -> R\neffects {}\n{\n  contract nowhere;\n  capability cap_default;\n  impl none;\n  depends ghost, cap_default, ghost;\n}\n', 'edge from t to missing kind refines;\n');
  const parsed = parseText(text);
  // In order of first use, each once; every use of one name gets the one id.
  assert.deepEqual(parsed.unresolved, ['nowhere', 'ghost', 'cap_default', 'missing']);
  const names = parsed.binding.names;
  // `depends` names transforms. cap_default is a capability, so there it names no node, as `ghost` does.
  assert.deepEqual(one(parsed.graph, 'Transform').depends, [names['*|ghost'], names['*|cap_default'], names['*|ghost']]);
  assert.notEqual(names['*|cap_default'], names['Capability|cap_default']);
  assert.notEqual(names['*|ghost'], names['*|nowhere']);
  // The same text read with that binding has the same ids.
  assert.deepEqual(parseText(text, { bind: parsed.binding }).graph, parsed.graph);

  const twiceText = file(CAPABILITY, 'capability cap_default { allow fs_read; }\n');
  const twice = refusal(() => parseText(twiceText));
  assert.equal(twice?.code, 'E_TEXT_NAME_REDEFINED');
  assert.equal(twice?.message, 'capability "cap_default" is declared more than once');
  assert.equal(twiceText.slice(twice?.offset ?? 0).startsWith('capability cap_default'), true);
});

test('comments and layout never reach the IR', () => {
  const plain = file(CAPABILITY, contract('  pre a && b;\n'));
  const chatty = `ahua 0.1; // the header\n\n/* before\n   the policy */\n${POLICY.replace('{', '{ /* inside */').replace('\n}\n', '\n  // last line\n}\n')}${CAPABILITY}contract c /* name */ (ctx: Context) -> R\neffects {}\n\n{\n  pre /* not */ a && b; // same predicate\n}\n`;
  assert.notEqual(plain, chatty);
  assert.deepEqual(deterministic(chatty).graph, deterministic(plain).graph);
});

test('strings, numbers and dates', () => {
  // A backslash written without wondering how many a source literal needs.
  const BS = String.fromCharCode(92);
  // A string knows five escapes (spec/0.1-core.md §4): \" \\ \n \r \t.
  const parsed = parseText(file(`dataset d {\n  content sha256:${'0'.repeat(63)}1 size 7 external https://example.org/a.jsonl;\n  license "CC0-1.0";\n  note "a${BS}"b${BS}${BS}c${BS}nd${BS}re${BS}tf";\n}\n`));
  const dataset = parsed.graph.nodes[1] as Fields;
  assert.equal(dataset.note, 'a"b\\c\nd\re\tf');
  assert.deepEqual(dataset.content, { blob_hash: '0'.repeat(63) + '1', size: 7, external_url: 'https://example.org/a.jsonl' });
  // A backslash before anything else is refused, at the backslash. The letters other languages escape with are refused too.
  for (const after of ['g', 'u0041', '0', "'", ' ', 'x', 'a', 'b', 'f', 'v', 'N', 'U']) {
    const text = file(`dataset d {\n  note "a ${BS}${after} b";\n}\n`);
    const error = refusal(() => parseText(text));
    const at = text.indexOf(`${BS}${after}`);
    assert.deepEqual([after, error?.code, error?.offset, text.slice(error?.offset ?? 0, (error?.offset ?? 0) + 2)], [after, 'E_TEXT_BAD_ESCAPE', at, `${BS}${after[0]}`]);
  }
  assert.equal(refusal(() => parseText(file(`dataset d {\n  note "a ${BS}g b";\n}\n`)))?.message, `unknown escape "${BS}g" in a string; the escapes are ${BS}", ${BS}${BS}, ${BS}n, ${BS}r and ${BS}t`);
  // A string that never closes is not text. A comment may hold any backslash, and a string may hold a real tab.
  assert.equal(refusal(() => parseText(file(`dataset d {\n  note "a${BS}";\n}\n`)))?.code, 'E_TEXT_SYNTAX');
  assert.equal(deterministic(file(`// not an escape: ${BS}g\n/* nor ${BS}u0041 */\ndataset d {\n  note "${BS}${BS}";\n}\n`)).graph.nodes.length, 2);
  assert.equal((parseText(file('dataset d {\n  note "a\tb";\n}\n')).graph.nodes[1] as Fields).note, 'a\tb');
  assert.deepEqual(exprOf('x >= 0.50'), { cmp: 'ge', args: [{ ref: 'x' }, { lit: 0.5 }] });
  // A date has its shape checked here and its calendar checked by the validator (spec/0.1-core.md §4).
  const stat = file(contract('  stat m on d < 1 at 0.5 with 10 samples by "t" mc none_declared applies "a" until 2027-13-40;\n'));
  assert.equal(((parseText(stat).graph.nodes[1] as Fields).stat as Fields[])[0]?.valid_until, '2027-13-40');
});

test('refusals, by code', () => {
  // A syntax error says where, and what was expected there.
  const broken = file('capability cap_two { allow io; budget cpu_ms <= ; }\n');
  const syntax = refusal(() => parseText(broken));
  assert.equal(syntax?.code, 'E_TEXT_SYNTAX');
  assert.equal(syntax?.offset, broken.indexOf('<= ') + 3);
  const lines = broken.slice(0, syntax?.offset).split('\n');
  assert.equal(syntax?.message, `not 0.1 text: expected comment or integer or whitespace at line ${lines.length}, column ${(lines.at(-1)?.length ?? 0) + 1}`);
  assert.equal(refusal(() => parseText('\ufeff' + file(CAPABILITY)))?.code, 'E_TEXT_SYNTAX', 'a byte order mark is not whitespace');
  assert.equal(refusal(() => parseText(file('metric m { unit "ms"; higher_is_better true; note "x"; }')))?.code, 'E_TEXT_SYNTAX', 'a metric has no note');
  // One word out of a set is reported as the set.
  assert.match(refusal(() => parseText(file('capability cap_two { allow gps; }')))?.message ?? '', /: expected comment or effect or whitespace at line \d+, column \d+$/);

  for (const version of ['0.2', '1.0', '0.1-rc1', '0.1.0']) {
    const error = refusal(() => parseText(`ahua ${version};\n\n${POLICY}`));
    assert.deepEqual([version, error?.code, error?.offset], [version, 'E_TEXT_UNSUPPORTED_VERSION', null]);
  }
  assert.equal(refusal(() => parseText(`ahua 0.1;\n\n${POLICY}${POLICY.replace('default', 'other')}`))?.code, 'E_TEXT_POLICY_COUNT');
  assert.equal(refusal(() => parseText(`ahua 0.1;\n\n${CAPABILITY}`))?.code, 'E_TEXT_POLICY_COUNT');
  const twiceText = file('intent i { goal "one"; goal "two"; accepts nowhere; }\n');
  const twice = refusal(() => parseText(twiceText));
  assert.deepEqual([twice?.code, twice?.message], ['E_TEXT_DUPLICATE_ITEM', 'intent: "goal" is written more than once']);
  assert.equal(twiceText.slice(twice?.offset ?? 0).startsWith('goal "two"'), true);
  // The IR requires a transform's capability binding (schema/ahuair.schema.json), so a transform without the line is refused where it is declared.
  const bare = file(CAPABILITY, transform('t', '  contract nowhere;\n  impl none;\n'));
  const capability = refusal(() => parseText(bare));
  assert.deepEqual([capability?.code, capability?.offset, bare.slice(capability?.offset ?? 0).startsWith('transform t(')], ['E_TEXT_MISSING_CAPABILITY', bare.indexOf('transform t('), true]);
  assert.equal(capability?.message, 'transform "t" binds no capability; the IR requires one, so a transform without a `capability` line is not valid');
});

test('bindings: one id for one name, ULIDs only', () => {
  const text = file(CAPABILITY);
  const id = ID(1);
  // Two names bound to one id.
  assert.equal(refusal(() => parseText(text, { bind: { graph: ID(999), names: { 'Policy|default': id, 'Capability|cap_default': id } } }))?.code, 'E_TEXT_BINDING_MISMATCH');
  // An id a name is bound to is not handed out a second time, as a node's or as the graph's.
  assert.equal(refusal(() => parseText(text, { bind: { graph: ID(999), names: { 'Policy|default': id } }, mint: () => id }))?.code, 'E_TEXT_BINDING_MISMATCH');
  assert.equal(refusal(() => parseText(text, { bind: { graph: id, names: { 'Policy|default': id } } }))?.code, 'E_TEXT_BINDING_MISMATCH');
  // Not a ULID, wherever it comes from.
  assert.equal(refusal(() => parseText(text, { bind: { graph: 'not a ulid', names: {} } }))?.code, 'E_TEXT_BINDING_MALFORMED');
  assert.equal(refusal(() => parseText(text, { bind: { graph: ID(999), names: { 'Policy|default': 'abc' } } }))?.code, 'E_TEXT_BINDING_MALFORMED');
  assert.equal(refusal(() => parseText(text, { bind: { graph: ID(999), names: {} }, mint: () => 'abc' }))?.code, 'E_TEXT_BINDING_MALFORMED');
  assert.equal(refusal(() => parseText(text, { bind: { graph: ID(999), names: [] } as unknown as Binding }))?.code, 'E_TEXT_BINDING_MALFORMED');
  assert.equal(refusal(() => parseText(text, { bind: 'nope' as unknown as Binding }))?.code, 'E_TEXT_BINDING_MALFORMED');
});

// ---- the projector ----

test('projector: IR that 0.1 text cannot write is refused, with the place', () => {
  const first = frozen();
  const refused = (change: (graph: GraphRecord) => void): TextError | null => {
    const graph = structuredClone(first.graph);
    change(graph);
    return refusal(() => projectText(graph, first.binding));
  };
  const cases: [string, (graph: GraphRecord) => void, RegExp, string | null][] = [
    ['a note on a stat clause', (g) => { (one(g, 'Contract', 'find_order').stat as Fields[])[0]!.note = 'nowhere to write'; }, /reads back differently at \/nodes\/9\/stat\/0\/note: "nowhere to write" written/, '/nodes/9/stat/0/note'],
    ['a note on a budget clause', (g) => { (one(g, 'Capability', 'cap_api').budget as Fields[])[0]!.note = 'nowhere'; }, /at \/nodes\/1\/budget\/0\/note/, '/nodes/1/budget/0/note'],
    ['a note on the graph', (g) => { g.note = 'nowhere'; }, /at \/note: "nowhere"/, '/note'],
    ['a reference named true', (g) => { one(g, 'Contract', 'find_order').pre = [{ ref: 'true' }]; }, /a reference named "true"/, null],
    ['a reference named false', (g) => { one(g, 'Contract', 'find_order').pre = [{ ref: 'false' }]; }, /a reference named "false"/, null],
    ['and over three places', (g) => { one(g, 'Contract', 'find_order').pre = [{ bool: 'and', args: [{ ref: 'a' }, { ref: 'b' }, { ref: 'c' }] }]; }, /at \/nodes\/9\/pre\/0\/args\/0\/ref/, '/nodes/9/pre/0/args/0/ref'],
    ['an unknown field on a node', (g) => { g.nodes[1]!.mood = 'bright'; }, /at \/nodes\/1\/mood: "bright"/, '/nodes/1/mood'],
    ['a Policy node without its name: the name from the binding would be written instead', (g) => { delete g.nodes[0]!.name; }, /at \/nodes\/0\/name: absent, "team_default" read back/, '/nodes/0/name'],
    ['a node of a kind 0.1 has no declaration for', (g) => { g.nodes.push({ id: '01MA70H9J1YNVFESFX979QJW7Z', kind: 'Plan' }); }, /kind Plan/, null],
    ['an empty list, which no line can write', (g) => { one(g, 'Capability', 'cap_api').deny = []; }, /does not read back/, null],
    ['a graph whose policy points elsewhere', (g) => { g.policy = g.nodes[1]!.id; }, /at \/policy/, '/policy'],
    ['a name that is not a name', (g) => { one(g, 'Metric', 'p95_latency_ms').name = 'not a name'; }, /which is not a 0\.1 name/, null],
    ['two nodes of one kind with one name', (g) => { one(g, 'Metric', 'order_accuracy').name = 'p95_latency_ms'; }, /two metrics named "p95_latency_ms"/, null],
    ['another graph id than the binding\'s', (g) => { g.id = '01MA70H9J1YNVFESFX979QJW7Z'; }, /at \/id: /, '/id'],
    ['a URL that ends in a semicolon with more of the line after it: the semicolon would close the item', (g) => { ((g.nodes.find((node) => node.kind === 'Obligation' && node.check === undefined) as Fields).test_suite as Fields).blob = { ...(((g.nodes.find((node) => node.kind === 'Obligation' && node.check === undefined) as Fields).test_suite as Fields).blob as Fields), external_url: 'https://example.org/a;' }; }, /does not read back/, null],
  ];
  for (const [what, change, place, pointer] of cases) {
    const error = refused(change);
    assert.equal(error?.code, 'E_TEXT_UNPROJECTABLE', what);
    assert.match(error?.message ?? '', place, what);
    // The pointer of the first difference goes with the error when the text was written and read back.
    assert.equal(error?.path, pointer, what);
  }
  // And the frozen graph itself writes the frozen text.
  assert.equal(projectText(first.graph, first.binding).text, PROJECTED);
});

test('projector: a URL may carry a semicolon in its path', () => {
  const first = frozen();
  const graph = structuredClone(first.graph);
  (one(graph, 'Dataset', 'orders_labeled').content as Fields).external_url = 'https://example.org/a;b=c';
  const projected = projectText(graph, first.binding);
  assert.match(projected.text, /external https:\/\/example\.org\/a;b=c;\n/);
  assert.deepEqual(parseText(projected.text, { bind: projected.binding }).graph, graph);
});

test('projector: without a binding, a reference to a node outside the graph has no name', () => {
  const first = frozen();
  const error = refusal(() => projectText(first.graph));
  assert.equal(error?.code, 'E_TEXT_UNPROJECTABLE');
  // 01HF7YAT00…25 is the id `hash_password` was bound to.
  assert.match(error?.message ?? '', /the id 01HF7YAT000000000000000025, which names no node of this graph and has no name in the binding/);
});

// ---- the normative grammar ----

interface Grammar {
  parse: (text: string) => unknown;
}
const require = createRequire(import.meta.url);
let grammar: Grammar | null = null;
let skip: string | false = 'peggy not found: npm install --no-save peggy@5.1.1, or set NODE_PATH to a node_modules that has it';
try {
  const peggy = require('peggy') as { generate: (source: string, options?: { cache?: boolean }) => Grammar };
  grammar = peggy.generate(read(join(ROOT, 'spec', 'grammar', 'ahua-0.1.pegjs')), { cache: true });
  skip = false;
} catch {
  grammar = null;
}
const peggyReads = (text: string): boolean => {
  if (grammar === null) throw new Error('no grammar');
  try {
    grammar.parse(text);
    return true;
  } catch {
    return false;
  }
};
/** The parser's reading of "this is text": neither the grammar nor the escape rule refuses it. What the text says is not at issue. */
const parserReads = (text: string): boolean => !['E_TEXT_SYNTAX', 'E_TEXT_BAD_ESCAPE'].includes(refusal(() => parseText(text))?.code ?? '');

test('grammar: the parser and Peggy agree on the corpus and on random edits', { skip }, () => {
  for (const name of ['all_declarations', 'permission_api', 'extension', 'blob_external', 'function_type', 'operator_symbols', 'string-escapes', 'url-semicolon', 'delimiter-space']) {
    assert.deepEqual([name, peggyReads(read(join(CORPUS, 'valid', `${name}.ahua`)))], [name, true]);
  }
  // One edit at a time: delete, insert or replace one character. What is still text to one is still text to the other.
  let seed = 20261219;
  const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_{}();",.<>=!- \n\t/*$:';
  const edits = ['delete', 'insert', 'replace'];
  for (const [label, source] of [['spec example', read(join(CORPUS, 'valid', 'permission_api.ahua'))], ['all_declarations', SOURCE]] as const) {
    let stillText = 0;
    for (let k = 0; k < 800; k++) {
      const at = random(source.length);
      const choice = random(3);
      const mutated = choice === 0 ? source.slice(0, at) + source.slice(at + 1) : choice === 1 ? source.slice(0, at) + alphabet[random(alphabet.length)] + source.slice(at) : source.slice(0, at) + alphabet[random(alphabet.length)] + source.slice(at + 1);
      const theirs = peggyReads(mutated);
      const context = JSON.stringify(mutated.slice(Math.max(0, at - 30), at + 30));
      assert.deepEqual([label, edits[choice], context, parserReads(mutated)], [label, edits[choice], context, theirs]);
      if (theirs) stillText++;
    }
    assert.ok(stillText > 100, label);
  }
});

// ---- the command line ----

interface Run {
  status: number | null;
  stdout: Buffer;
  stderr: Buffer;
}

function cli(...args: string[]): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'buffer' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The one diagnostic a refused command printed. */
function diagnosticOf(done: Run): { code: string; message: string; path: string | null; actual: string | null } {
  const diag = JSON.parse(done.stderr.toString('utf8')) as { ahua_diag: string; tool: { name: string; version: string }; base: string; diagnostics: { code: string; message: string; path: string | null; actual: string | null }[] };
  assert.equal(diag.ahua_diag, '0.2');
  assert.equal(diag.tool.name, 'ahuac');
  assert.equal(done.stderr.at(-1), 0x0a);
  assert.equal(diag.diagnostics.length, 1);
  return diag.diagnostics[0]!;
}

test('text cli: parse writes the graph, the binding and the unresolved names', () => {
  const done = cli('parse', '--in', join(CORPUS, 'valid', 'all_declarations.ahua'));
  assert.equal(done.status, 0, done.stderr.toString('utf8'));
  const out = JSON.parse(done.stdout.toString('utf8')) as { ahua_text: string; text_sha256: string; base: string; graph: GraphRecord; binding: Binding; unresolved: string[] };
  assert.equal(out.ahua_text, '0.1');
  assert.equal(out.text_sha256, vector.text.sha256);
  assert.equal(out.base, graphBase(out.graph));
  assert.deepEqual(out.unresolved, ['hash_password']);
  // The same graph as the vector, node for node and reference for reference, under ids of its own.
  const ofVector = vector.expected.binding.names;
  const swap = new Map(Object.entries(out.binding.names).map(([key, id]) => [id, ofVector[key] ?? id]));
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return swap.get(value) ?? value;
    if (Array.isArray(value)) return value.map(walk);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry)]));
    return value;
  };
  assert.deepEqual(walk(out.graph.nodes), vector.expected.graph.nodes);
  assert.equal(done.stdout.at(-1), 0x0a);
  assert.equal(done.stdout.includes(0x0d), false);
});

test('text cli: parse --binding gives the ids of an earlier read, and project writes the text back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahuac-text-'));
  try {
    const binding = join(dir, 'binding.json');
    writeFileSync(binding, JSON.stringify(vector.expected.binding));
    const done = cli('parse', '--in', join(CORPUS, 'valid', 'all_declarations.ahua'), '--binding', binding, '--out', join(dir, 'read.json'));
    assert.equal(done.status, 0, done.stderr.toString('utf8'));
    assert.equal(done.stdout.length, 0);
    const out = JSON.parse(read(join(dir, 'read.json'))) as { graph: GraphRecord; base: string; binding: Binding };
    assert.deepEqual(out.graph, vector.expected.graph);
    assert.deepEqual(out.binding, vector.expected.binding);
    assert.equal(out.base, vector.base);
    // `project` takes the graph itself, and the binding of the read gives it back the names.
    const graph = join(dir, 'graph.json');
    writeFileSync(graph, JSON.stringify(out.graph));
    const back = cli('project', '--graph', graph, '--binding', binding);
    assert.equal(back.status, 0, back.stderr.toString('utf8'));
    assert.equal(back.stdout.toString('utf8'), PROJECTED);
    const toFile = join(dir, 'projected.ahua');
    assert.equal(cli('project', '--graph', graph, '--binding', binding, '--out', toFile).status, 0);
    assert.equal(H(readFileSync(toFile)), vector.projected.sha256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('text cli: a rejected file gives one diagnostic document and exit code 1', () => {
  const done = cli('parse', '--in', join(CORPUS, 'invalid', 'metric-note.ahua'));
  assert.equal(done.status, 1);
  assert.equal(done.stdout.length, 0);
  const diag = JSON.parse(done.stderr.toString('utf8')) as { base: string };
  assert.equal(diag.base, '0'.repeat(64));
  const diagnostic = diagnosticOf(done);
  assert.equal(diagnostic.code, 'E_TEXT_SYNTAX');
  assert.match(diagnostic.message, /^not 0\.1 text: expected .* at line 19, column 3$/);
  // An offset is written the way the schema wants it: a pointer, and the number as a string.
  assert.match(diagnostic.path ?? '', /^\/offset\/[0-9]+$/);
  assert.equal(diagnostic.actual, (diagnostic.path ?? '').slice('/offset/'.length));
});

test('text cli: the spec example reads whole, and writes back to the frozen text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahuac-text-'));
  try {
    // The ids are the command's own, so its graph hash is not the vector's. What is frozen is what the text becomes.
    const outFile = join(dir, 'read.json');
    const done = cli('parse', '--in', join(CORPUS, 'valid', 'permission_api.ahua'), '--out', outFile);
    assert.equal(done.status, 0, done.stderr.toString('utf8'));
    const out = JSON.parse(read(outFile)) as { ahua_text: string; text_sha256: string; graph: GraphRecord; binding: Binding; unresolved: string[] };
    assert.deepEqual([out.ahua_text, out.text_sha256, out.graph.nodes.length, out.unresolved], ['0.1', vector.spec_example.text.sha256, vector.spec_example.nodes, ['hash_password']]);
    const graph = join(dir, 'graph.json');
    const binding = join(dir, 'binding.json');
    writeFileSync(graph, JSON.stringify(out.graph));
    writeFileSync(binding, JSON.stringify(out.binding));
    const back = cli('project', '--graph', graph, '--binding', binding);
    assert.equal(back.status, 0, back.stderr.toString('utf8'));
    assert.equal(H(back.stdout.toString('utf8')), vector.spec_example.projected.sha256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('text cli: an unknown escape and a transform without a capability are refused where they are', () => {
  const escaped = read(join(CORPUS, 'invalid', 'string-escape-unknown.ahua'));
  const at = escaped.indexOf('\\x";');
  assert.ok(at > 0);
  const escape = diagnosticOf(cli('parse', '--in', join(CORPUS, 'invalid', 'string-escape-unknown.ahua')));
  assert.deepEqual([escape.code, escape.path, escape.actual], ['E_TEXT_BAD_ESCAPE', `/offset/${at}`, String(at)]);
  const dir = mkdtempSync(join(tmpdir(), 'ahuac-text-'));
  try {
    const bare = join(dir, 'bare.ahua');
    writeFileSync(bare, file(CAPABILITY, transform('t', '  contract nowhere;\n  impl none;\n')));
    const capability = diagnosticOf(cli('parse', '--in', bare));
    assert.deepEqual([capability.code, capability.path], ['E_TEXT_MISSING_CAPABILITY', `/offset/${read(bare).indexOf('transform t(')}`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('text cli: what cannot be written is refused, with the place and the graph hash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahuac-text-'));
  try {
    const graph = structuredClone(vector.expected.graph);
    (one(graph, 'Contract', 'find_order').stat as Fields[])[0]!.note = 'nowhere to write';
    const where = join(dir, 'graph.json');
    const binding = join(dir, 'binding.json');
    writeFileSync(where, JSON.stringify(graph));
    writeFileSync(binding, JSON.stringify(vector.expected.binding));
    const done = cli('project', '--graph', where, '--binding', binding);
    assert.equal(done.status, 1);
    assert.equal(done.stdout.length, 0);
    // The graph as given could be hashed, so its hash is quoted, not the hash of what it should have been.
    assert.equal((JSON.parse(done.stderr.toString('utf8')) as { base: string }).base, graphBase(graph));
    const diagnostic = diagnosticOf(done);
    assert.equal(diagnostic.code, 'E_TEXT_UNPROJECTABLE');
    assert.equal(diagnostic.path, '/nodes/9/stat/0/note');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('text cli: unreadable, undecodable and malformed input; usage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahuac-text-'));
  try {
    const source = join(CORPUS, 'valid', 'all_declarations.ahua');
    const missing = join(dir, 'nowhere.ahua');
    assert.equal(diagnosticOf(cli('parse', '--in', missing)).code, 'E_INPUT_UNREADABLE');
    assert.equal(diagnosticOf(cli('project', '--graph', join(dir, 'nowhere.json'))).code, 'E_INPUT_UNREADABLE');
    // Not UTF-8.
    const bytes = join(dir, 'bytes.ahua');
    writeFileSync(bytes, Buffer.concat([Buffer.from('ahua 0.1;\n'), Buffer.from([0xff, 0xfe])]));
    assert.equal(diagnosticOf(cli('parse', '--in', bytes)).code, 'E_JSON_INVALID_STRING');
    // A binding that is not one, and a graph that is not JSON.
    const binding = join(dir, 'binding.json');
    writeFileSync(binding, JSON.stringify({ names: 'no' }));
    assert.equal(diagnosticOf(cli('parse', '--in', source, '--binding', binding)).code, 'E_TEXT_BINDING_MALFORMED');
    const notJson = join(dir, 'graph.json');
    writeFileSync(notJson, '{');
    assert.equal(diagnosticOf(cli('project', '--graph', notJson)).code, 'E_JSON_MALFORMED');
    // Usage.
    for (const args of [[], ['parse'], ['transmogrify']]) {
      const done = cli(...args);
      assert.equal(done.status, 2);
      assert.match(done.stderr.toString('utf8'), /usage: node tools\/ahuac\/text\/cli\.ts <command> \[options\]/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
