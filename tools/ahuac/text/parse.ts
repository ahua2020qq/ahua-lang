// The 0.1 text of an Ahua file, read into an IR graph: spec/grammar/ahua-0.1.pegjs transcribed rule
// for rule, then the projection rules of spec/0.1-core.md §8.
//
//   parseText(text) -> { graph, binding, unresolved }
//
// The text refers to nodes by name and the IR by id, so names are bound to ULIDs here. A reference
// position names nodes of certain kinds (a transform's `contract` names a Contract) and is resolved
// among the declared nodes of those kinds, so a contract and a transform may share a name. A name that
// names no declared node is still bound, to a fresh ULID, and listed under `unresolved`: the grammar
// accepts it, and whether the graph may carry it is the validator's decision. A name that matches two
// nodes where the position may name any of them is refused: the file does not say which one is meant.

import { alt, eof, kw, lazy, lit, map, mark, not, oneOf, opt, parse, rx, seq, star, type P } from './peg.ts';
import { isUlid, mintUlid } from '../src/ids.ts';
import type { GraphRecord, NodeRecord } from '../src/hash.ts';

/** The only text version that maps to IR 0.2. */
export const TEXT_VERSION = '0.1';

export class TextError extends Error {
  code: string;
  /** Code unit offset into the text, when the error has a place. */
  offset: number | null;
  /** JSON pointer into the graph, when the error is about a graph. */
  path: string | null;
  constructor(code: string, message: string, offset: number | null = null, path: string | null = null) {
    super(message);
    this.name = 'TextError';
    this.code = code;
    this.offset = offset;
    this.path = path;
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

/** The `name` lexeme of the grammar as a pattern source, so that the projector checks names against the same one. */
export const NAME_SOURCE = '[a-z][A-Za-z0-9_]*(?:\\.[a-z][A-Za-z0-9_]*)*';
const NAME = rx(new RegExp(NAME_SOURCE, 'y'), 'name');
const TYPE_NAME = rx(/[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*/y, 'type name');
const IDENT = rx(/[a-z][a-z0-9_]*/y, 'identifier');
const EXTENSION_ID = map(seq(rx(/[a-z0-9]+(?:-[a-z0-9]+)*/y, 'extension id'), idchar), ([id]) => id);
const INTEGER = map(rx(/[0-9]+/y, 'integer'), Number);
const NUMBER = map(rx(/-?[0-9]+(?:\.[0-9]+)?/y, 'number'), Number);
const BOOLEAN = map(oneOf(['true', 'false'], 'true or false'), (word) => word === 'true');
const DATE = rx(/[0-9]{4}-[0-9]{2}-[0-9]{2}/y, 'date');
const SEMVER = rx(/[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?/y, 'semver');
/**
 * As the grammar writes it. The path may carry a `;`, as the IR pattern allows; the `;` that closes
 * the item is the one followed by whitespace, `}` or the end of the file.
 */
const URL = rx(/https:\/\/[A-Za-z0-9.-]+(?:\/(?:;(?![\s}]|$)|[^\s";])*)?/y, 'https URL');
const HEX64 = map(rx(/sha256:[0-9a-f]{64}/y, 'sha256 digest'), (text) => text.slice('sha256:'.length));
const UNIT = map(seq(rx(/[0-9]+(?:\.[0-9]+)?/y, 'number'), idchar), ([text]) => Number(text));
const STRING = map(rx(/"(?:\\[^]|[^"\\\r\n])*"/y, 'string'), decodeString);

/** The five escapes of spec/0.1-core.md §4: by the letter after the backslash, the character each one writes. */
const ESCAPE_CHARS: Record<string, string> = { '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t' };
/** The same five the other way round: by the character, how it is written in a string. */
const ESCAPE_TEXT: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
function decodeString(literal: string): string {
  let out = '';
  // A backslash before anything else never gets here: refuseBadEscapes has read the strings already.
  for (let i = 1; i < literal.length - 1; i++) {
    const ch = literal[i] ?? '';
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    out += ESCAPE_CHARS[literal[++i] ?? ''] ?? '';
  }
  return out;
}
export function encodeString(value: string): string {
  return '"' + value.replace(/["\\\n\r\t]/g, (ch) => ESCAPE_TEXT[ch] ?? ch) + '"';
}

// Comments and strings in one pass, left to right: a comment swallows the quotes inside it, a string the `//` inside it.
const STRINGS = /\/\*[^]*?\*\/|\/\/[^\r\n]*|"(?:\\[^]|[^"\\\r\n])*"/g;

/** Every string is read before the parse, so that an unknown escape is refused as itself, at its place. */
function refuseBadEscapes(text: string): void {
  for (const match of text.matchAll(STRINGS)) {
    const literal = match[0];
    if (!literal.startsWith('"')) continue;
    for (let i = 1; i < literal.length - 1; i++) {
      if (literal[i] !== '\\') continue;
      const next = literal[++i] ?? '';
      if (!Object.hasOwn(ESCAPE_CHARS, next)) {
        throw new TextError('E_TEXT_BAD_ESCAPE', `unknown escape "\\${next}" in a string; the escapes are \\", \\\\, \\n, \\r and \\t`, (match.index ?? 0) + i - 1);
      }
    }
  }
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
/** `&&`, `||` and `!` are punctuation: unlike the word operators they may run straight into a name. */
const andOp: P<string> = alt(kw('and'), lit('&&'));
const orOp: P<string> = alt(kw('or'), lit('||'));
const notOp: P<string> = alt(kw('not'), lit('!'));
const literalExpr: P<Expr> = map(alt<number | string>(NUMBER, STRING), (lit) => ({ lit }));
/** `true` and `false` are literals (spec/0.1-core.md §7) and are tried before any name, as in the grammar: they cannot be called. */
const boolExpr: P<Expr> = map(BOOLEAN, (lit) => ({ lit }));
/** A name in an expression. */
const refExpr: P<Expr> = map(NAME, (ref) => ({ ref }));
const callExpr: P<Expr> = map(seq(NAME, _, lit('('), _, opt(exprList), _, lit(')')), ([call, , , , args]) => ({ call, args: args ?? [] }));
const quantExpr: P<Expr> = map(seq(oneOf(['all', 'exists'], 'all or exists'), _, IDENT, _, kw('in'), _, NAME, _, lit('{'), _, expr, _, lit('}')), ([quant, , variable, , , , domain, , , , body]) => ({ quant: quant as 'all' | 'exists', var: variable, in: domain, expr: body }));
const parenExpr: P<Expr> = map(seq(lit('('), _, expr, _, lit(')')), ([, , inner]) => inner);
const atom: P<Expr> = lazy(() => alt<Expr>(quantExpr, boolExpr, callExpr, refExpr, literalExpr, parenExpr));
const cmp: P<Expr> = map(seq(atom, opt(seq(_, cmpOp, _, atom))), ([left, rest]) => (rest ? ({ cmp: rest[1], args: [left, rest[3]] } as Expr) : left));
const notExpr: P<Expr> = map(seq(star(seq(notOp, _)), cmp), ([nots, value]) => nots.reduce((inner: Expr) => ({ bool: 'not', args: [inner] }) as Expr, value));
const andExpr: P<Expr> = map(seq(notExpr, star(seq(_, andOp, _, notExpr))), ([first, rest]) => rest.reduce((left: Expr, row) => ({ bool: 'and', args: [left, row[3] as Expr] }) as Expr, first));
const orExpr: P<Expr> = map(seq(andExpr, star(seq(_, orOp, _, andExpr))), ([first, rest]) => rest.reduce((left: Expr, row) => ({ bool: 'or', args: [left, row[3] as Expr] }) as Expr, first));

// ---- types and interfaces (spec/0.1-core.md §6) ----

const EFFECT = oneOf(
  ['io', 'fs_read', 'fs_write', 'net', 'db', 'gpu', 'rand', 'time', 'secret_read', 'secret_write', 'unsafe', 'eval', 'dynamic_import', 'native', 'child_process', 'worker', 'proto_mutate'],
  'effect',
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

/** Where the items of a block were written, carried on the object `merge` returns, out of the IR's way. */
const PLACES: unique symbol = Symbol('places');
type Places = Record<string, number[]>;
const placesOf = (fields: unknown): Places => ((fields as { [PLACES]?: Places } | null)?.[PLACES]) ?? {};
/** The offset of the item a key came from: the nth element of a list, or the one item of any other key. */
const placeOf = (fields: unknown, key: string, index = 0): number | undefined => placesOf(fields)[key]?.[index];
/** An object built from what `merge` returned keeps knowing where its items were written. */
function carrying<T extends object>(node: T, fields: unknown): T {
  Object.defineProperty(node, PLACES, { value: placesOf(fields) });
  return node;
}

/**
 * Joins the items of one block into one object. A key in `many` collects a list; any other key may
 * appear once. The object remembers where each item was written (PLACES), for error messages.
 */
function merge(items: Item[], many: readonly string[], what: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const places: Places = {};
  for (const { at, key, value } of items) {
    if (many.includes(key)) {
      const list = (out[key] as unknown[] | undefined) ?? [];
      const added: unknown[] = JOINED.has(key) ? (value as unknown[]) : [value];
      list.push(...added);
      (places[key] ??= []).push(...added.map(() => at));
      out[key] = list;
    } else {
      if (key in out) throw new TextError('E_TEXT_DUPLICATE_ITEM', `${what}: "${key}" is written more than once`, at);
      out[key] = value;
      places[key] = [at];
    }
  }
  Object.defineProperty(out, PLACES, { value: places });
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
const RESOURCE = oneOf(['cpu_ms', 'memory_bytes', 'gpu_ms', 'net_bytes', 'fs_writes', 'wall_ms', 'cost_micros', 'processes'], 'resource');
const budget: P<Record<string, unknown>> = map(seq(kw('budget'), _, RESOURCE, _, lit('<='), _, INTEGER, _, oneOf(['static', 'runtime'], 'static or runtime'), _, kw('per'), _, oneOf(['call', 'suite', 'day'], 'call, suite or day'), _, lit(';')),
  ([, , resource, , , , limit, , enforced, , , , scope]) => ({ resource, limit, enforced, scope }));

const statTest = alt<{ op: Cmp; rhs: Expr } | { satisfies: Expr }>(
  map(seq(cmpOp, _, expr), ([op, , rhs]) => ({ op, rhs })),
  map(seq(kw('satisfies'), _, expr), ([, , satisfies]) => ({ satisfies })),
);
const MULTIPLE_COMPARISON = oneOf(['none_declared', 'holm_bonferroni', 'benjamini_hochberg'], 'none_declared, holm_bonferroni or benjamini_hochberg');
const stat: P<Record<string, unknown>> = map(
  seq(kw('stat'), _, NAME, _, kw('on'), _, NAME, _, statTest, after('at', UNIT), after('with', INTEGER), after('samples', after('by', STRING)), after('mc', MULTIPLE_COMPARISON), after('applies', STRING), after('until', DATE), _, lit(';')),
  ([, , metric, , , , dataset, , test, confidence_level, sample_size, test_method, multiple_comparison, applicability, valid_until]) => ({
    metric, dataset,
    threshold: 'op' in test ? { cmp: test.op, args: [{ ref: metric }, test.rhs] } : test.satisfies,
    confidence_level, sample_size, test_method, multiple_comparison, applicability, valid_until,
  }),
);

const CLASSIFICATION = oneOf(['public', 'internal', 'confidential', 'secret'], 'classification');
const SINK = oneOf(['io', 'net', 'db', 'log', 'artifact', 'response'], 'sink');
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
  lineItem('human_review_floor', oneOf(['mechanical_only', 'warden_on_high_risk', 'always'], 'mechanical_only, warden_on_high_risk or always')),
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
  map(seq(blob, _, kw('lang'), _, oneOf(['typescript', 'javascript'], 'typescript or javascript'), _, kw('entry'), _, NAME), ([reference, , , , lang, , , , entry]) => ({ blob: reference, lang, entry })),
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
const mergeItem = alt<Item>(lineItem('targets', nameList), lineItem('obligations', nameList), lineItem('counterexamples_closed', nameList), lineItem('on_fail', oneOf(['reject', 'hold'], 'reject or hold')), NOTE);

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
  map(headedWithInterface('contract', contractItem), ([at, name, iface, items]) => {
    const fields = merge(items, ['pre', 'post', 'stat', 'budget'], 'contract');
    return { at, kind: 'Contract', name, node: carrying({ interface: iface, ...fields }, fields) };
  }),
  map(headed('hypothesis', hypothesisItem), ({ at, name, items }) => ({ at, kind: 'Hypothesis', name, node: merge(items, ['tests', 'counterexamples'], 'hypothesis') })),
  map(headed('counterexample', counterexampleItem), ({ at, name, items }) => ({ at, kind: 'Counterexample', name, node: merge(items, [], 'counterexample') })),
  map(headed('obligation', obligationItem), ({ at, name, items }) => {
    const merged = merge(items, [], 'obligation');
    const { level, ...rest } = merged as { level: Record<string, unknown> } & Record<string, unknown>;
    return { at, kind: 'Obligation', name, node: carrying({ ...level, ...rest }, merged) };
  }),
  map(headedWithInterface('transform', transformItem), ([at, name, iface, items]) => {
    const fields = merge(items, ['calibration', 'depends'], 'transform');
    return { at, kind: 'Transform', name, node: carrying({ interface: iface, ...fields }, fields) };
  }),
  map(headed('candidate_set', candidateItem), ({ at, name, items }) => ({ at, kind: 'CandidateSet', name, node: merge(items, ['candidates'], 'candidate set') })),
  map(headed('merge', mergeItem), ({ at, name, items }) => {
    const fields = merge(items, ['targets', 'obligations', 'counterexamples_closed'], 'merge');
    const node: Record<string, unknown> = { targets: fields.targets, on_fail: fields.on_fail };
    // An absent line is an absent field: `requires` exists only when one of its lines was written.
    if (fields.obligations !== undefined || fields.counterexamples_closed !== undefined) {
      const requires: Record<string, unknown> = {};
      if (fields.obligations !== undefined) requires.obligations = fields.obligations;
      if (fields.counterexamples_closed !== undefined) requires.counterexamples_closed = fields.counterexamples_closed;
      node.requires = requires;
    }
    if (fields.note !== undefined) node.note = fields.note;
    return { at, kind: 'Merge', name, node: carrying(node, fields) };
  }),
  map(seq(mark, kw('edge'), _, kw('from'), _, NAME, _, kw('to'), _, NAME, _, kw('kind'), _, oneOf(['depends', 'refines'], 'depends or refines'), _, lit(';')), ([at, , , , , from, , , , to, , , , kind]) => ({ edge: { at, from, to, kind } })),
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
/**
 * The kinds a reference position may name (spec/0.1-core.md §8). A name is unique within a kind, so a
 * position that names one kind finds at most one node. A contract and a transform may share a name
 * because no position has both in its kinds. The one position that may name any node is the `to` end of
 * an edge, and an edge never joins a node to itself.
 */
const SITE = {
  accepts: ['Contract'],
  contract: ['Contract'],
  capability: ['Capability'],
  'stat.metric': ['Metric'],
  'stat.dataset': ['Dataset'],
  'falsifiable.metric': ['Metric'],
  'falsifiable.dataset': ['Dataset'],
  'calibration.metric': ['Metric'],
  'calibration.dataset': ['Dataset'],
  tests: ['Obligation'],
  counterexamples: ['Counterexample'],
  target: ['Transform'],
  depends: ['Transform'],
  'candidate_set.target': ['Transform'],
  candidates: ['Transform'],
  'merge.targets': ['Transform'],
  'merge.obligations': ['Obligation'],
  'merge.counterexamples_closed': ['Counterexample'],
  'edge.from': ['Transform'],
  'edge.to': null,
} as const satisfies Record<string, readonly string[] | null>;
type Site = keyof typeof SITE;
/** How a position is named in an error, where its key would not read. */
const SITE_WORD: Partial<Record<Site, string>> = { 'edge.to': 'the to end of an edge' };
const ALL_KINDS = ['Policy', 'Capability', 'Metric', 'Dataset', 'Intent', 'Contract', 'Hypothesis', 'Counterexample', 'Obligation', 'Transform', 'CandidateSet', 'Merge'];
const KIND_WORD: Record<string, string> = { Policy: 'policy', Capability: 'capability', Metric: 'metric', Dataset: 'dataset', Intent: 'intent', Contract: 'contract', Hypothesis: 'hypothesis', Counterexample: 'counterexample', Obligation: 'obligation', Transform: 'transform', CandidateSet: 'candidate set', Merge: 'merge', [GRANT]: 'grant' };

/**
 * Reads one file. With `bind`, the binding of an earlier read, the same names get the same ULIDs,
 * which is what makes text → IR → text → IR come back to the same graph. `mint` is for tests.
 */
export function parseText(text: string, options: { bind?: Binding; mint?: () => string } = {}): ParsedText {
  // The strings first: an unknown escape is refused as itself, at its place, not as a syntax error.
  refuseBadEscapes(text);
  const result = parse(text, program);
  if (!result.ok) {
    const { line, column, expected } = result.error;
    throw new TextError('E_TEXT_SYNTAX', `not 0.1 text: expected ${expected.join(' or ')} at line ${line}, column ${column}`, result.error.offset);
  }
  if (result.value.version !== TEXT_VERSION) {
    throw new TextError('E_TEXT_UNSUPPORTED_VERSION', `text version ${result.value.version} has no mapping to the IR; only ${TEXT_VERSION} does`);
  }
  return build(result.value, text, options);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function build(source: Program, text: string, options: { bind?: Binding; mint?: () => string }): ParsedText {
  // A binding comes from a file as often as from a function, so its shape is checked here, once.
  const bind = options.bind;
  if (bind !== undefined && (!isRecord(bind) || !isRecord(bind.names) || (bind.graph !== undefined && !isUlid(bind.graph)))) {
    throw new TextError('E_TEXT_BINDING_MALFORMED', 'a binding is an object with a `graph` ULID and a `names` object of names to ULIDs');
  }
  const names: Named = { ...((bind?.names ?? {}) as Named) };
  const taken = new Set(Object.values(names));
  const mint = options.mint ?? (() => mintUlid());
  const unresolved: string[] = [];
  /** One-based line of an offset, for messages. */
  const lineOf = (at: number): number => text.slice(0, at).split('\n').length;
  const word = (key: string): string => key.slice(key.indexOf('|') + 1);

  const claim = (key: string, at: number): string => {
    const bound = names[key];
    if (bound !== undefined) {
      if (!isUlid(bound)) throw new TextError('E_TEXT_BINDING_MALFORMED', `"${word(key)}" is bound to ${JSON.stringify(bound)}, which is not a ULID`, at);
      return bound;
    }
    const id = mint();
    if (!isUlid(id)) throw new TextError('E_TEXT_BINDING_MALFORMED', `the new id ${JSON.stringify(id)} for "${word(key)}" is not a ULID`, at);
    if (taken.has(id)) throw new TextError('E_TEXT_BINDING_MISMATCH', `the new id ${id} for "${word(key)}" is already bound`, at);
    taken.add(id);
    names[key] = id;
    return id;
  };

  // Every declaration gets its id before any reference is resolved, so a reference may point forward.
  const declared = new Map<string, Named>();
  /** Where each declared node was written. */
  const written = new Map<string, number>();
  /** The one name each id belongs to: a binding that gives one id to two names is refused. */
  const owner = new Map<string, string>();
  const exclusive = (key: string, at: number): string => {
    const id = claim(key, at);
    const other = owner.get(id);
    if (other !== undefined && other !== key) throw new TextError('E_TEXT_BINDING_MISMATCH', `"${word(key)}" and "${word(other)}" are bound to the same id ${id}`, at);
    owner.set(id, key);
    return id;
  };
  const declare = (kind: string, name: string, at: number): string => {
    const ofKind = declared.get(kind) ?? {};
    if (name in ofKind) throw new TextError('E_TEXT_NAME_REDEFINED', `${KIND_WORD[kind] ?? kind} "${name}" is declared more than once`, at);
    const id = exclusive(`${kind}|${name}`, at);
    ofKind[name] = id;
    declared.set(kind, ofKind);
    written.set(id, at);
    return id;
  };
  /** `not` is the node the other end of an edge already names: an edge never joins a node to itself. */
  const resolve = (name: string, site: Site, at: number, not: string | null = null): string => {
    const found: { id: string; kind: string; at: number }[] = [];
    for (const kind of SITE[site] ?? ALL_KINDS) {
      const id = declared.get(kind)?.[name];
      if (id !== undefined && id !== not) found.push({ id, kind, at: written.get(id) ?? at });
    }
    const only = found.length === 1 ? found[0] : undefined;
    if (only !== undefined) return only.id;
    if (found.length > 1) {
      // Named in the order the file declares them.
      const byLine = found.toSorted((one, other) => one.at - other.at);
      throw new TextError('E_TEXT_NAME_AMBIGUOUS', `"${name}" names ${byLine.map((one) => `a ${KIND_WORD[one.kind] ?? one.kind} (line ${lineOf(one.at)})`).join(' and ')} and ${SITE_WORD[site] ?? site} may name any of them, so the file does not say which is meant; rename all but one`, at);
    }
    if (!unresolved.includes(name)) unresolved.push(name);
    return exclusive(`*|${name}`, at);
  };

  const nodes: NodeRecord[] = [];
  // Pass one: every declaration gets its id, so that a reference may point at a declaration written further down.
  const ids = source.declarations.map(({ at, kind, name }) => declare(kind, name, at));
  // Pass two: the references.
  for (const [index, { at, kind, name, node }] of source.declarations.entries()) {
    const id = ids[index]!;
    const body: Record<string, unknown> = { ...node };
    /** Where an item of this declaration was written: the place a reference that cannot be resolved is reported at. */
    const place = (key: string, index = 0): number => placeOf(node, key, index) ?? at;
    const one = (key: string, site: Site): void => {
      if (body[key] !== undefined) body[key] = resolve(body[key] as string, site, place(key));
    };
    const many = (key: string, site: Site): void => {
      if (body[key] !== undefined) body[key] = (body[key] as string[]).map((each, index) => resolve(each, site, place(key, index)));
    };
    switch (kind) {
      case 'Policy':
        body.declassify_grants = ((body.declassify_grants as GrantDraft[] | undefined) ?? []).map((grant, index) => ({ id: declare(GRANT, grant.name, place('declassify_grants', index)), ...grant.fields }));
        break;
      case 'Intent':
        many('accepts', 'accepts');
        break;
      case 'Contract':
        for (const [index, clause] of ((body.stat as Record<string, unknown>[] | undefined) ?? []).entries()) {
          clause.metric = resolve(clause.metric as string, 'stat.metric', placeOf(clause, 'metric') ?? place('stat', index));
          clause.dataset = resolve(clause.dataset as string, 'stat.dataset', placeOf(clause, 'dataset') ?? place('stat', index));
        }
        break;
      case 'Hypothesis': {
        const rule = body.falsifiable as Record<string, unknown> | undefined;
        if (rule) {
          rule.metric = resolve(rule.metric as string, 'falsifiable.metric', placeOf(rule, 'metric') ?? place('falsifiable'));
          rule.dataset = resolve(rule.dataset as string, 'falsifiable.dataset', placeOf(rule, 'dataset') ?? place('falsifiable'));
        }
        many('tests', 'tests');
        many('counterexamples', 'counterexamples');
        break;
      }
      case 'Counterexample':
      case 'Obligation':
        one('target', 'target');
        break;
      case 'CandidateSet':
        one('target', 'candidate_set.target');
        many('candidates', 'candidates');
        break;
      case 'Merge': {
        many('targets', 'merge.targets');
        const requires = body.requires as Record<string, unknown> | undefined;
        if (requires?.obligations !== undefined) requires.obligations = (requires.obligations as string[]).map((each, index) => resolve(each, 'merge.obligations', place('obligations', index)));
        if (requires?.counterexamples_closed !== undefined) requires.counterexamples_closed = (requires.counterexamples_closed as string[]).map((each, index) => resolve(each, 'merge.counterexamples_closed', place('counterexamples_closed', index)));
        break;
      }
      case 'Transform':
        one('contract', 'contract');
        one('capability', 'capability');
        // The IR requires the binding (schema/ahuair.schema.json), so a transform without the line is not valid text.
        if (body.capability === undefined) throw new TextError('E_TEXT_MISSING_CAPABILITY', `transform "${name}" binds no capability; the IR requires one, so a transform without a \`capability\` line is not valid`, at);
        many('depends', 'depends');
        for (const [index, requirement] of ((body.calibration as Record<string, unknown>[] | undefined) ?? []).entries()) {
          requirement.dataset = resolve(requirement.dataset as string, 'calibration.dataset', placeOf(requirement, 'dataset') ?? place('calibration', index));
          requirement.metric = resolve(requirement.metric as string, 'calibration.metric', placeOf(requirement, 'metric') ?? place('calibration', index));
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
  const edges = source.edges.map(({ at, from, to, kind }) => {
    const fromId = resolve(from, 'edge.from', at);
    return { from: fromId, to: resolve(to, 'edge.to', at, fromId), kind };
  });
  const graphId = bind?.graph ?? mint();
  if (!isUlid(graphId)) throw new TextError('E_TEXT_BINDING_MALFORMED', `the graph id ${JSON.stringify(graphId)} is not a ULID`, 0);
  if (taken.has(graphId)) throw new TextError('E_TEXT_BINDING_MISMATCH', `the graph id ${graphId} is also the id of a name`, 0);
  const graph: GraphRecord = {
    ahua: '0.2',
    kind: 'Graph',
    id: graphId,
    policy: declared.get('Policy')?.[policies[0]!.name] ?? '',
    nodes,
    ...(edges.length > 0 ? { edges } : {}),
    ...(source.extensions.length > 0 ? { extensions: source.extensions } : {}),
  };
  return { graph, binding: { graph: graph.id, names }, unresolved };
}
