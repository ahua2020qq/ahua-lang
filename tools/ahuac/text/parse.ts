// The 0.1 text of an Ahua file, read into an IR graph: spec/grammar/ahua-0.1.pegjs transcribed rule
// for rule, then the projection rules of spec/0.1-core.md §8.
//
//   parseText(text) -> { graph, binding, unresolved }
//
// The text refers to nodes by name and the IR by id, so names are bound to ULIDs here. A reference
// is resolved by the kind its position calls for (a transform's `contract` names a Contract), which
// is why `contract get_user` and `transform get_user` can share a name, as the spec example does.
// A name that names no declared node is still bound, to a fresh ULID, and listed under `unresolved`:
// the grammar accepts it, and whether the graph may carry it is the validator's decision.

import { alt, eof, kw, lazy, lit, map, mark, not, opt, parse, rx, seq, star, type P } from './peg.ts';
import { mintUlid } from '../src/ids.ts';
import type { GraphRecord, NodeRecord } from '../src/hash.ts';

/** The only text version that maps to IR 0.2. */
export const TEXT_VERSION = '0.1';

export class TextError extends Error {
  code: string;
  /** Code unit offset into the text, when the error has a place. */
  offset: number | null;
  constructor(code: string, message: string, offset: number | null = null) {
    super(message);
    this.name = 'TextError';
    this.code = code;
    this.offset = offset;
  }
}

type Cmp = 'lt' | 'le' | 'gt' | 'ge' | 'eq' | 'ne';
export type Expr =
  | { lit: string | boolean | number }
  | { ref: string }
  | { cmp: Cmp; args: [Expr, Expr] }
  | { bool: 'and' | 'or' | 'not'; args: Expr[] }
  | { quant: 'all' | 'exists'; var: string; in: string; expr: Expr }
  | { call: string; args: Expr[] };
export type Effects = { fixed: string[] } | { poly: string };
export interface TypeRef { ty: 'ref'; name: string; args?: TypeExpr[] }
export interface TypeFn { ty: 'fn'; params: TypeExpr[]; result: TypeExpr; effects: Effects }
export type TypeExpr = TypeRef | TypeFn;
export interface FnInterface { type_params?: string[]; params: { name: string; type: TypeExpr }[]; result: TypeExpr; effects: Effects }
export interface BlobRef { blob_hash: string; size: number; external_url?: string }

/** Which ULID every name of a file was bound to. Keys are `Kind|name`; `*|name` for a name that resolved to nothing. */
export interface Binding {
  graph: string;
  names: Record<string, string>;
}
export interface ParsedText {
  graph: GraphRecord;
  binding: Binding;
  /** Names that were used but never declared, in order of first use. */
  unresolved: string[];
}

// ---- lexemes ----

const WS = rx(/[ \t\r\n]+/y, 'whitespace');
const COMMENT = alt(rx(/\/\/[^\r\n]*/y, 'comment'), rx(/\/\*[^]*?\*\//y, 'comment'));
/** `_` in the grammar: whitespace and comments, which never reach the IR. */
const _: P<string[]> = star(alt(WS, COMMENT));
const IDCHAR: P<string> = rx(/[A-Za-z0-9_$]/y, '');
const idchar = not(IDCHAR);

const NAME = rx(/[a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)*/y, 'name');
const TYPE_NAME = rx(/[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*/y, 'type name');
const IDENT = rx(/[a-z][a-z0-9_]*/y, 'identifier');
const EXTENSION_ID = map(seq(rx(/[a-z0-9]+(?:-[a-z0-9]+)*/y, 'extension id'), idchar), ([id]) => id);
const INTEGER = map(rx(/[0-9]+/y, 'integer'), Number);
const NUMBER = map(rx(/-?[0-9]+(?:\.[0-9]+)?/y, 'number'), Number);
const BOOLEAN = map(alt(kw('true'), kw('false')), (word) => word === 'true');
const DATE = rx(/[0-9]{4}-[0-9]{2}-[0-9]{2}/y, 'date');
const SEMVER = rx(/[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?/y, 'semver');
const URL = rx(/https:\/\/[A-Za-z0-9.-]+(?:\/[^\s"]*)?/y, 'https URL');
const HEX64 = map(rx(/sha256:[0-9a-f]{64}/y, 'sha256 digest'), (text) => text.slice('sha256:'.length));
const UNIT = map(seq(rx(/[0-9]+(?:\.[0-9]+)?/y, 'number'), idchar), ([text]) => Number(text));
const STRING = map(rx(/"(?:\\[^]|[^"\\\r\n])*"/y, 'string'), decodeString);

const ESCAPES: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
/** `\"`, `\\`, `\n`, `\r`, `\t` are the escapes; a backslash before anything else is dropped. */
function decodeString(literal: string): string {
  let out = '';
  for (let i = 1; i < literal.length - 1; i++) {
    const ch = literal[i] ?? '';
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = literal[++i];
    out += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next ?? '';
  }
  return out;
}
export function encodeString(value: string): string {
  return '"' + value.replace(/["\\\n\r\t]/g, (ch) => ESCAPES[ch] ?? ch) + '"';
}

/** `p ("," p)*`: the elements, with the separators dropped. */
const sepList = <T>(part: P<T>): P<T[]> => map(seq(part, star(seq(_, lit(','), _, part))), ([first, rest]) => [first, ...rest.map((row) => row[3] as T)]);
const nameList = sepList(NAME);
const stringList = sepList(STRING);

const blob: P<BlobRef> = map(seq(HEX64, _, kw('size'), _, INTEGER, opt(seq(_, kw('external'), _, URL))), ([blob_hash, , , , size, external]) =>
  external ? { blob_hash, size, external_url: external[3] } : { blob_hash, size },
);

// ---- expressions (spec/0.1-core.md §7) ----

const expr: P<Expr> = lazy(() => orExpr);
const exprList = sepList(expr);
const CMP_OPS: Record<string, Cmp> = { '<=': 'le', '>=': 'ge', '!=': 'ne', '==': 'eq', '<': 'lt', '>': 'gt' };
const cmpOp = map(alt(lit('<='), lit('>='), lit('!='), lit('=='), lit('<'), lit('>')), (text) => CMP_OPS[text]!);
const word = (text: string): P<string> => alt(kw(text), map(seq(lit(text), idchar), () => text));

const literalExpr: P<Expr> = map(alt<number | string | boolean>(NUMBER, STRING, BOOLEAN), (lit) => ({ lit }));
const refExpr: P<Expr> = map(NAME, (ref) => ({ ref }));
const callExpr: P<Expr> = map(seq(NAME, _, lit('('), _, opt(exprList), lit(')')), ([call, , , , args]) => ({ call, args: args ?? [] }));
const quantExpr: P<Expr> = map(seq(alt(kw('all'), kw('exists')), _, IDENT, _, kw('in'), _, NAME, _, lit('{'), _, expr, _, lit('}')), ([quant, , variable, , , , domain, , , , body]) => ({ quant: quant as 'all' | 'exists', var: variable, in: domain, expr: body }));
const parenExpr: P<Expr> = map(seq(lit('('), _, expr, _, lit(')')), ([, , inner]) => inner);
const atom: P<Expr> = lazy(() => alt<Expr>(quantExpr, callExpr, refExpr, literalExpr, parenExpr));
const cmp: P<Expr> = map(seq(atom, opt(seq(_, cmpOp, _, atom))), ([left, rest]) => (rest ? ({ cmp: rest[1], args: [left, rest[3]] } as Expr) : left));
const notExpr: P<Expr> = map(seq(star(seq(alt(kw('not'), word('!')), _)), cmp), ([nots, value]) => nots.reduce((inner: Expr) => ({ bool: 'not', args: [inner] }) as Expr, value));
const andExpr: P<Expr> = map(seq(notExpr, star(seq(_, alt(kw('and'), word('&&')), _, notExpr))), ([first, rest]) => rest.reduce((left: Expr, row) => ({ bool: 'and', args: [left, row[3] as Expr] }) as Expr, first));
const orExpr: P<Expr> = map(seq(andExpr, star(seq(_, alt(kw('or'), word('||')), _, andExpr))), ([first, rest]) => rest.reduce((left: Expr, row) => ({ bool: 'or', args: [left, row[3] as Expr] }) as Expr, first));

// ---- types and interfaces (spec/0.1-core.md §6) ----

const EFFECT = alt(
  kw('io'), kw('fs_read'), kw('fs_write'), kw('net'), kw('db'), kw('gpu'), kw('rand'), kw('time'), kw('secret_read'), kw('secret_write'),
  kw('unsafe'), kw('eval'), kw('dynamic_import'), kw('native'), kw('child_process'), kw('worker'), kw('proto_mutate'),
);
const effectSet: P<Effects> = alt<Effects>(
  map(seq(lit('{'), _, opt(sepList(EFFECT)), _, lit('}')), ([, , list]) => ({ fixed: list ?? [] })),
  map(seq(lit('{'), _, kw('poly'), _, IDENT, _, lit('}')), ([, , , , poly]) => ({ poly })),
);
const typeExpr: P<TypeExpr> = lazy(() => alt<TypeExpr>(fnType, typeRef));
const typeList = sepList(typeExpr);
const typeRef: P<TypeExpr> = map(seq(TYPE_NAME, opt(seq(_, lit('<'), _, typeList, _, lit('>')))), ([name, args]) => (args ? { ty: 'ref', name, args: args[3] } : { ty: 'ref', name }));
const fnType: P<TypeExpr> = map(seq(kw('fn'), _, lit('('), _, opt(typeList), _, lit(')'), _, lit('->'), _, typeExpr, _, kw('effects'), _, effectSet), ([, , , , params, , , , , , result, , , , effects]) => ({ ty: 'fn', params: params ?? [], result, effects }));
const param = map(seq(IDENT, _, lit(':'), _, typeExpr), ([name, , , , type]) => ({ name, type }));
const fnInterface: P<FnInterface> = map(seq(opt(seq(_, kw('type_params'), _, sepList(IDENT))), _, lit('('), _, opt(sepList(param)), _, lit(')'), _, lit('->'), _, typeExpr, _, kw('effects'), _, effectSet),
  ([typeParams, , , , params, , , , , , result, , , , effects]) => ({ ...(typeParams ? { type_params: typeParams[3] } : {}), params: params ?? [], result, effects }));

// ---- items and blocks ----

interface Item {
  /** Offset of the item, for error messages. */
  at: number;
  key: string;
  value: unknown;
}

/** One item of a block, with the place it was written at. */
const item = <A extends unknown[]>(part: P<A>, key: string, pick: (parts: A) => unknown): P<Item> => map(seq(mark, part), ([at, parts]) => ({ at, key, value: pick(parts) }));
/** The same for a rule that already returns the value. */
const itemOf = (part: P<unknown>, key: string): P<Item> => map(seq(mark, part), ([at, value]) => ({ at, key, value }));
/** `word value;` */
const line = <T>(word: string, part: P<T>): P<T> => map(seq(kw(word), _, part, _, lit(';')), ([, , value]) => value);
const lineItem = <T>(word: string, part: P<T>, key = word): P<Item> => itemOf(line(word, part), key);
/** `_ word _ p`: what follows a keyword, as in `at 0.95`. */
const after = <T>(word: string, part: P<T>): P<T> => map(seq(_, kw(word), _, part), ([, , , value]) => value);
const NOTE: P<Item> = lineItem('note', STRING);

/** `{ item* }`. */
const block = <T>(entry: P<T>): P<T[]> => map(seq(lit('{'), _, star(seq(entry, _)), lit('}')), ([, , entries]) => entries.map(([value]) => value));

/** Keys whose every line is itself a list (`depends a, b;`): the lines are joined into one list. */
const JOINED = new Set(['accepts', 'tests', 'counterexamples', 'candidates', 'depends', 'targets', 'obligations', 'counterexamples_closed']);

/** Joins the items of one block into one object. A key in `many` collects a list; any other key may appear once. */
function merge(items: Item[], many: readonly string[], what: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { at, key, value } of items) {
    if (many.includes(key)) {
      const list = (out[key] as unknown[] | undefined) ?? [];
      if (JOINED.has(key)) list.push(...(value as unknown[]));
      else list.push(value);
      out[key] = list;
    } else {
      if (key in out) throw new TextError('E_TEXT_DUPLICATE_ITEM', `${what}: "${key}" is written more than once`, at);
      out[key] = value;
    }
  }
  return out;
}

interface Headed {
  at: number;
  name: string;
  items: Item[];
}
/** `word name { items }` */
const headed = (word: string, entry: P<Item>): P<Headed> => map(seq(mark, kw(word), _, NAME, _, block(entry)), ([at, , , name, , items]) => ({ at, name, items }));
/** `word name interface { items }` */
const headedWithInterface = (word: string, entry: P<Item>): P<[number, string, FnInterface, Item[]]> => map(seq(mark, kw(word), _, NAME, _, fnInterface, _, block(entry)), ([at, , , name, , iface, , items]) => [at, name, iface, items]);

const effectGrant = map(seq(EFFECT, opt(seq(_, lit('('), _, stringList, _, lit(')')))), ([effect, scope]) => (scope ? { effect, scope: scope[3] } : { effect }));
const effectGrantList = sepList(effectGrant);
const RESOURCE = alt(kw('cpu_ms'), kw('memory_bytes'), kw('gpu_ms'), kw('net_bytes'), kw('fs_writes'), kw('wall_ms'), kw('cost_micros'), kw('processes'));
const budget: P<Record<string, unknown>> = map(seq(kw('budget'), _, RESOURCE, _, lit('<='), _, INTEGER, _, alt(kw('static'), kw('runtime')), _, kw('per'), _, alt(kw('call'), kw('suite'), kw('day')), _, lit(';')),
  ([, , resource, , , , limit, , enforced, , , , scope]) => ({ resource, limit, enforced, scope }));

const statTest = alt<{ op: Cmp; rhs: Expr } | { satisfies: Expr }>(
  map(seq(cmpOp, _, expr), ([op, , rhs]) => ({ op, rhs })),
  map(seq(kw('satisfies'), _, expr), ([, , satisfies]) => ({ satisfies })),
);
const MULTIPLE_COMPARISON = alt(kw('none_declared'), kw('holm_bonferroni'), kw('benjamini_hochberg'));
const stat: P<Record<string, unknown>> = map(
  seq(kw('stat'), _, NAME, _, kw('on'), _, NAME, _, statTest, after('at', UNIT), after('with', INTEGER), after('samples', after('by', STRING)), after('mc', MULTIPLE_COMPARISON), after('applies', STRING), after('until', DATE), _, lit(';')),
  ([, , metric, , , , dataset, , test, confidence_level, sample_size, test_method, multiple_comparison, applicability, valid_until]) => ({
    metric, dataset,
    threshold: 'op' in test ? { cmp: test.op, args: [{ ref: metric }, test.rhs] } : test.satisfies,
    confidence_level, sample_size, test_method, multiple_comparison, applicability, valid_until,
  }),
);

const CLASSIFICATION = alt(kw('public'), kw('internal'), kw('confidential'), kw('secret'));
const SINK = alt(kw('io'), kw('net'), kw('db'), kw('log'), kw('artifact'), kw('response'));
const dataItem = alt<Item>(
  lineItem('max_classification', CLASSIFICATION),
  lineItem('pii_allowed', BOOLEAN),
  lineItem('regions', stringList),
  lineItem('retention_days', INTEGER),
);
const grantItem = alt<Item>(
  lineItem('sink', SINK),
  lineItem('purpose', STRING),
  lineItem('scope', stringList),
  lineItem('not_before', DATE),
  lineItem('valid_until', DATE),
  NOTE,
);
const policyItem = alt<Item>(
  lineItem('license', STRING),
  lineItem('license_allowlist', stringList),
  item(seq(kw('data'), _, block(dataItem)), 'data', ([, , entries]) => merge(entries, [], 'data')),
  lineItem('human_review_floor', alt(kw('mechanical_only'), kw('warden_on_high_risk'), kw('always'))),
  item(seq(kw('grant'), _, NAME, _, block(grantItem)), 'declassify_grants', ([, , name, , entries]) => ({ name, fields: merge(entries, [], 'grant') })),
  NOTE,
);
const capabilityItem = alt<Item>(lineItem('allow', effectGrantList), lineItem('deny', effectGrantList), itemOf(budget, 'budget'), NOTE);
const metricItem = alt<Item>(lineItem('unit', STRING), lineItem('higher_is_better', BOOLEAN), lineItem('description', STRING));
const datasetItem = alt<Item>(lineItem('content', blob), lineItem('license', STRING), NOTE);
const intentItem = alt<Item>(lineItem('goal', STRING), lineItem('accepts', nameList), lineItem('risk', STRING, 'risks'), NOTE);
const contractItem = alt<Item>(lineItem('pre', expr), lineItem('post', expr), itemOf(stat, 'stat'), itemOf(budget, 'budget'), NOTE);
const falsifiableItem = alt<Item>(lineItem('metric', NAME), lineItem('dataset', NAME), lineItem('fail_if', expr), lineItem('procedure', blob));
const falsifiable = item(seq(kw('falsifiable'), _, block(falsifiableItem)), 'falsifiable', ([, , entries]) => merge(entries, [], 'falsifiable'));
const hypothesisItem = alt<Item>(lineItem('statement', STRING), falsifiable, lineItem('tests', nameList), lineItem('counterexamples', nameList), NOTE);
const counterexampleItem = alt<Item>(lineItem('target', NAME), lineItem('case', STRING), lineItem('repro', blob), lineItem('expected_violation', STRING), NOTE);
const testSuite = map(seq(blob, _, kw('oracle'), _, BOOLEAN, opt(after('mutation_score_min', UNIT))), ([suite, , , , oracle, mutation_score_min]) => ({ blob: suite, oracle, ...(mutation_score_min !== null ? { mutation_score_min } : {}) }));
const level = alt<{ level: 'E0'; check: string } | { level: 'E1'; test_suite: Record<string, unknown> }>(
  map(seq(kw('E0'), _, kw('check'), _, NAME), ([level, , , , check]) => ({ level: 'E0', check })),
  map(seq(kw('E1'), _, kw('suite'), _, testSuite), ([level, , , , test_suite]) => ({ level: 'E1', test_suite })),
);
const obligationItem = alt<Item>(lineItem('target', NAME), item(seq(kw('level'), _, level, _, lit(';')), 'level', ([, , value]) => value), NOTE);
const impl: P<unknown> = alt<unknown>(
  map(seq(blob, _, kw('lang'), _, alt(kw('typescript'), kw('javascript')), _, kw('entry'), _, NAME), ([reference, , , , lang, , , , entry]) => ({ blob: reference, lang, entry })),
  map(kw('none'), () => null),
);
const calibrationItem = alt<Item>(lineItem('site', NAME), lineItem('dataset', NAME), lineItem('metric', NAME), lineItem('max_error', UNIT), lineItem('min_samples', INTEGER), lineItem('applicability', STRING), lineItem('valid_until', DATE));
const transformItem = alt<Item>(
  lineItem('contract', NAME),
  lineItem('capability', NAME),
  lineItem('impl', impl),
  item(seq(kw('calibration'), _, block(calibrationItem)), 'calibration', ([, , entries]) => merge(entries, [], 'calibration')),
  lineItem('depends', nameList),
  NOTE,
);
const ruleItem = alt<Item>(lineItem('rule', STRING), lineItem('confirm_set', blob), lineItem('metric_version', SEMVER));
const candidateItem = alt<Item>(
  lineItem('target', NAME),
  lineItem('candidates', nameList),
  item(seq(kw('selection_rule'), _, block(ruleItem)), 'selection_rule', ([, , entries]) => merge(entries, [], 'selection_rule')),
  NOTE,
);
const mergeItem = alt<Item>(lineItem('targets', nameList), lineItem('obligations', nameList), lineItem('counterexamples_closed', nameList), lineItem('on_fail', alt(kw('reject'), kw('hold'))), NOTE);

interface Declaration {
  at: number;
  kind: string;
  name: string;
  node: Record<string, unknown>;
}
interface EdgeLine {
  at: number;
  from: string;
  to: string;
  kind: string;
}
interface ExtensionLine {
  id: string;
  version: string;
}
type TopLevel = Declaration | { edge: EdgeLine } | { extension: ExtensionLine };
interface Program {
  version: string;
  declarations: Declaration[];
  edges: EdgeLine[];
  extensions: ExtensionLine[];
}

interface GrantDraft {
  name: string;
  fields: Record<string, unknown>;
}

const topLevel: P<TopLevel> = alt<TopLevel>(
  map(headed('policy', policyItem), ({ at, name, items }) => ({ at, kind: 'Policy', name, node: merge(items, ['declassify_grants'], 'policy') })),
  map(headed('capability', capabilityItem), ({ at, name, items }) => ({ at, kind: 'Capability', name, node: merge(items, ['budget'], 'capability') })),
  map(headed('metric', metricItem), ({ at, name, items }) => ({ at, kind: 'Metric', name, node: merge(items, [], 'metric') })),
  map(headed('dataset', datasetItem), ({ at, name, items }) => ({ at, kind: 'Dataset', name, node: merge(items, [], 'dataset') })),
  map(headed('intent', intentItem), ({ at, name, items }) => ({ at, kind: 'Intent', name, node: merge(items, ['accepts', 'risks'], 'intent') })),
  map(headedWithInterface('contract', contractItem), ([at, name, iface, items]) => ({ at, kind: 'Contract', name, node: { interface: iface, ...merge(items, ['pre', 'post', 'stat', 'budget'], 'contract') } })),
  map(headed('hypothesis', hypothesisItem), ({ at, name, items }) => ({ at, kind: 'Hypothesis', name, node: merge(items, ['tests', 'counterexamples'], 'hypothesis') })),
  map(headed('counterexample', counterexampleItem), ({ at, name, items }) => ({ at, kind: 'Counterexample', name, node: merge(items, [], 'counterexample') })),
  map(headed('obligation', obligationItem), ({ at, name, items }) => {
    const { level, ...rest } = merge(items, [], 'obligation') as { level: Record<string, unknown> } & Record<string, unknown>;
    return { at, kind: 'Obligation', name, node: { ...level, ...rest } };
  }),
  map(headedWithInterface('transform', transformItem), ([at, name, iface, items]) => ({ at, kind: 'Transform', name, node: { interface: iface, ...merge(items, ['calibration', 'depends'], 'transform') } })),
  map(headed('candidate_set', candidateItem), ({ at, name, items }) => ({ at, kind: 'CandidateSet', name, node: merge(items, ['candidates'], 'candidate set') })),
  map(headed('merge', mergeItem), ({ at, name, items }) => {
    const fields = merge(items, ['targets', 'obligations', 'counterexamples_closed'], 'merge');
    const requires: Record<string, unknown> = { obligations: fields.obligations };
    if ('counterexamples_closed' in fields) requires.counterexamples_closed = fields.counterexamples_closed;
    return { at, kind: 'Merge', name, node: { targets: fields.targets, requires, on_fail: fields.on_fail, ...(fields.note !== undefined ? { note: fields.note } : {}) } };
  }),
  map(seq(mark, kw('edge'), _, kw('from'), _, NAME, _, kw('to'), _, NAME, _, kw('kind'), _, alt(kw('depends'), kw('refines')), _, lit(';')), ([at, , , , , from, , , , to, , , , kind]) => ({ edge: { at, from, to, kind } })),
  map(seq(kw('extension'), _, EXTENSION_ID, _, kw('version'), _, SEMVER, _, lit(';')), ([, , id, , , , version]) => ({ extension: { id, version } })),
);

const header = map(seq(kw('ahua'), _, rx(/[0-9]+(?:\.[0-9]+)+(?:-[a-z][a-z0-9_]*)?/y, 'version'), _, lit(';')), ([, , version]) => version);
const program: P<Program> = map(seq(_, header, _, star(seq(_, topLevel)), _, eof), ([, version, , found]) => {
  const out: Program = { version, declarations: [], edges: [], extensions: [] };
  for (const entry of found.map(([, value]) => value)) {
    if ('edge' in entry) out.edges.push(entry.edge);
    else if ('extension' in entry) out.extensions.push(entry.extension);
    else out.declarations.push(entry);
  }
  return out;
});

// ---- names to ids (spec/0.1-core.md §8) ----

type Named = Record<string, string>;

/** Grants are not nodes; they only need an id of their own in the binding. */
const GRANT = 'Grant';
/** The kinds whose IR node carries a `name`. Hypothesis, Counterexample, Obligation, CandidateSet and Merge do not: their names live in the binding only. */
const NAMED_KINDS = new Set(['Policy', 'Capability', 'Metric', 'Dataset', 'Intent', 'Contract', 'Transform']);
/** The kinds a `target` may name, in the order they are tried: a transform that carries the name wins over its contract. */
const TARGET = ['Transform', 'Capability', 'Policy', 'Dataset', 'Metric', 'CandidateSet', 'Merge', 'Intent', 'Contract'];

/**
 * Reads one file. With `bind`, the binding of an earlier read, the same names get the same ULIDs,
 * which is what makes text → IR → text → IR come back to the same graph. `mint` is for tests.
 */
export function parseText(text: string, options: { bind?: Binding; mint?: () => string } = {}): ParsedText {
  const result = parse(text, program);
  if (!result.ok) {
    const { line, column, expected } = result.error;
    throw new TextError('E_TEXT_SYNTAX', `not 0.1 text: expected ${expected.join(' or ')} at line ${line}, column ${column}`, result.error.offset);
  }
  if (result.value.version !== TEXT_VERSION) {
    throw new TextError('E_TEXT_UNSUPPORTED_VERSION', `text version ${result.value.version} has no mapping to the IR; only ${TEXT_VERSION} does`);
  }
  return build(result.value, options);
}

function build(source: Program, options: { bind?: Binding; mint?: () => string }): ParsedText {
  const names: Named = { ...(options.bind?.names ?? {}) };
  const taken = new Set(Object.values(names));
  const mint = options.mint ?? (() => mintUlid());
  const unresolved: string[] = [];

  const claim = (key: string, at: number): string => {
    const bound = names[key];
    if (bound !== undefined) return bound;
    const id = mint();
    if (taken.has(id)) throw new TextError('E_TEXT_BINDING_MISMATCH', `the binding hands out ${id} more than once`, at);
    taken.add(id);
    names[key] = id;
    return id;
  };

  // Every declaration gets its id before any reference is resolved, so a reference may point forward.
  const declared = new Map<string, Named>();
  const declare = (kind: string, name: string, at: number): string => {
    const ofKind = declared.get(kind) ?? {};
    if (name in ofKind) throw new TextError('E_TEXT_NAME_REDEFINED', `${kind.toLowerCase()} "${name}" is declared more than once`, at);
    const id = claim(`${kind}|${name}`, at);
    ofKind[name] = id;
    declared.set(kind, ofKind);
    return id;
  };
  const resolve = (name: unknown, kinds: readonly string[], at: number): string => {
    for (const kind of kinds) {
      const id = declared.get(kind)?.[name as string];
      if (id !== undefined) return id;
    }
    if (!unresolved.includes(name as string)) unresolved.push(name as string);
    return claim(`*|${name as string}`, at);
  };
  const resolveList = (value: unknown, kinds: readonly string[], at: number): string[] | undefined =>
    value === undefined ? undefined : (value as string[]).map((name) => resolve(name, kinds, at));

  const nodes: NodeRecord[] = [];
  // Pass one: every declaration gets its id, so that a reference may point at a declaration written further down.
  const ids = source.declarations.map(({ at, kind, name }) => declare(kind, name, at));
  // Pass two: the references.
  for (const [index, { at, kind, name, node }] of source.declarations.entries()) {
    const id = ids[index]!;
    const body: Record<string, unknown> = { ...node };
    const one = (key: string, kinds: readonly string[]): void => {
      if (body[key] !== undefined) body[key] = resolve(body[key], kinds, at);
    };
    const many = (key: string, kinds: readonly string[]): void => {
      body[key] = resolveList(body[key], kinds, at);
    };
    switch (kind) {
      case 'Policy':
        body.declassify_grants = ((body.declassify_grants as GrantDraft[] | undefined) ?? []).map((grant) => ({ id: declare(GRANT, grant.name, at), ...grant.fields }));
        break;
      case 'Intent':
        many('accepts', ['Contract']);
        break;
      case 'Contract':
        for (const clause of (body.stat as Record<string, unknown>[] | undefined) ?? []) {
          clause.metric = resolve(clause.metric, ['Metric'], at);
          clause.dataset = resolve(clause.dataset, ['Dataset'], at);
        }
        break;
      case 'Hypothesis': {
        const falsifiableRule = body.falsifiable as Record<string, unknown> | undefined;
        if (falsifiableRule) {
          falsifiableRule.metric = resolve(falsifiableRule.metric, ['Metric'], at);
          falsifiableRule.dataset = resolve(falsifiableRule.dataset, ['Dataset'], at);
        }
        many('tests', ['Transform', 'Obligation']);
        many('counterexamples', ['Counterexample']);
        break;
      }
      case 'Counterexample':
      case 'Obligation':
        one('target', TARGET);
        break;
      case 'CandidateSet':
        one('target', TARGET);
        many('candidates', ['Transform']);
        break;
      case 'Merge': {
        many('targets', TARGET);
        const requires = body.requires as Record<string, unknown>;
        requires.obligations = resolveList(requires.obligations, ['Obligation'], at) ?? [];
        if (requires.counterexamples_closed !== undefined) requires.counterexamples_closed = resolveList(requires.counterexamples_closed, ['Counterexample'], at);
        break;
      }
      case 'Transform':
        one('contract', ['Contract']);
        one('capability', ['Capability']);
        many('depends', ['Transform']);
        for (const requirement of (body.calibration as Record<string, unknown>[] | undefined) ?? []) {
          requirement.dataset = resolve(requirement.dataset, ['Dataset'], at);
          requirement.metric = resolve(requirement.metric, ['Metric'], at);
        }
        break;
      default:
        break; // Capability, Metric, Dataset: nothing in them refers to another node.
    }
    nodes.push({ id, kind, ...(NAMED_KINDS.has(kind) ? { name } : {}), ...body } as NodeRecord);
  }

  const policies = source.declarations.filter((entry) => entry.kind === 'Policy');
  if (policies.length !== 1) {
    throw new TextError('E_TEXT_POLICY_COUNT', `a file needs exactly one policy declaration; this one has ${policies.length}`, policies[0]?.at ?? 0);
  }
  const edges = source.edges.map(({ at, from, to, kind }) => ({ from: resolve(from, TARGET, at), to: resolve(to, TARGET, at), kind }));
  const graph: GraphRecord = {
    ahua: '0.2',
    kind: 'Graph',
    id: options.bind?.graph ?? mint(),
    policy: declared.get('Policy')?.[policies[0]!.name] ?? '',
    nodes,
    ...(edges.length > 0 ? { edges } : {}),
    ...(source.extensions.length > 0 ? { extensions: source.extensions } : {}),
  };
  return { graph, binding: { graph: graph.id, names }, unresolved };
}
