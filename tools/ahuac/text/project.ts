// An IR graph written back as 0.1 text: the other direction of parse.ts, item for item
// (spec/0.1-core.md §8).
//
//   projectText(graph, binding?) -> { text, binding }
//
// Names come from the binding that parseText returns. Without one, a node that carries a `name`
// keeps it and everything else gets a name made from its id. The binding that was used is returned,
// so that reading the text again with it gives back the same graph (A5).
//
// The layout is fixed: two spaces of indent, one item per line, a blank line between declarations,
// one LF at the end of the file. Comments never reach the IR, so the text is equivalent to what was
// read, not equal to it.
//
// Nothing is dropped silently. An IR field that 0.1 text has no way to write (a note on a stat clause,
// a graph-level note, a three-place `and`) makes the graph unprojectable, and the text is read back
// before it is returned: a graph whose text reads back as anything else is refused too.

import { encodeString, NAME_SOURCE, TEXT_VERSION, TextError, parseText, type Binding, type Effects, type Expr, type FnInterface, type TypeExpr } from './parse.ts';
import { graphBase, type GraphRecord } from '../src/hash.ts';

type Fields = Record<string, unknown>;

/** A name the grammar reads back as the same name. */
const NAME_OK = new RegExp(`^(?:${NAME_SOURCE})$`);
const GRANT_KIND = 'Grant';

/** Collects lines, each at the depth of the block it is in: two spaces per level. */
class Lines {
  private readonly parts: string[] = [];
  private depth = 0;
  line(text: string): void {
    this.parts.push('  '.repeat(this.depth) + text);
  }
  /** An empty line between two declarations, never at the end of the text. */
  blank(): void {
    if (this.parts.length > 0 && this.parts.at(-1) !== '') this.parts.push('');
  }
  /** The head of a block, its body one level deeper, then the closing brace. */
  block(head: string, body: () => void): void {
    this.line(head);
    this.depth++;
    try {
      body();
    } finally {
      this.depth--;
    }
    this.line('}');
  }
  toString(): string {
    while (this.parts.at(-1) === '') this.parts.pop();
    return `${this.parts.join('\n')}\n`;
  }
}

/** What a printer needs to turn ids back into names. */
interface Context {
  ref: (id: unknown) => string;
  grant: (id: unknown) => string;
}
type Printer = (node: Fields, out: Lines, ctx: Context) => void;

const CMP_TEXT: Record<string, string> = { lt: '<', le: '<=', gt: '>', ge: '>=', eq: '==', ne: '!=' };
/** How tightly an expression binds. An operand that binds less tightly than its place needs parentheses. */
const LEVEL: Record<string, number> = { lit: 4, ref: 4, call: 4, quant: 4, cmp: 3 };
/** The kinds whose IR node carries a `name`. The other five are named by the binding alone. */
const NAMED_KINDS = new Set(['Policy', 'Capability', 'Metric', 'Dataset', 'Intent', 'Contract', 'Transform']);
/** The keyword each kind is declared with. */
const KEYWORD: Record<string, string> = { Policy: 'policy', Capability: 'capability', Metric: 'metric', Dataset: 'dataset', Intent: 'intent', Contract: 'contract', Hypothesis: 'hypothesis', Counterexample: 'counterexample', Obligation: 'obligation', Transform: 'transform', CandidateSet: 'candidate_set', Merge: 'merge' };

function unprojectable(what: string, path: string | null = null): never {
  throw new TextError('E_TEXT_UNPROJECTABLE', `${what} cannot be written as ${TEXT_VERSION} text`, null, path);
}

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string') unprojectable(`${what}, which is ${value === null ? 'null' : typeof value}`);
  return value;
}

/** A number as the grammar writes it: an integer or a decimal. Exponents have no text form. */
function number(value: unknown, what: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) unprojectable(`${what} (${String(value)})`);
  const written = String(value);
  if (!/^-?[0-9]+(\.[0-9]+)?$/.test(written)) unprojectable(`${what} (${written})`);
  return value === 0 ? '0' : written;
}

function integer(value: unknown, what: string): string {
  const written = number(value, what);
  if (written.startsWith('-') || written.includes('.')) unprojectable(`${what} (${written}), which is not a non-negative integer`);
  return written;
}

function boolean(value: unknown, what: string): string {
  if (typeof value !== 'boolean') unprojectable(`${what}, which is not a boolean`);
  return String(value);
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) unprojectable(`${what}, which is not a list`);
  return value;
}

const quoted = (value: unknown, what: string): string => encodeString(text(value, what));
const quotedList = (value: unknown, what: string): string => list(value, what).map((item) => quoted(item, what)).join(', ');

// ---- expressions, types, interfaces ----

export function printExpr(expr: Expr): string {
  if (!isRecord(expr)) unprojectable('an expression that is not an object');
  if ('lit' in expr) return typeof expr.lit === 'string' ? encodeString(expr.lit) : typeof expr.lit === 'boolean' ? String(expr.lit) : number(expr.lit, 'a literal');
  if ('ref' in expr) {
    const ref = text(expr.ref, 'a reference');
    // The grammar reads a bare `true` as a literal (spec/0.1-core.md §7), so this reference would not come back.
    if (ref === 'true' || ref === 'false') unprojectable(`a reference named "${ref}", which reads back as a boolean`);
    return ref;
  }
  if ('call' in expr) return `${text(expr.call, 'the name of a call')}(${list(expr.args, 'call arguments').map((arg) => printExpr(arg as Expr)).join(', ')})`;
  if ('quant' in expr) return `${text(expr.quant, 'a quantifier')} ${text(expr.var, 'a quantifier variable')} in ${text(expr.in, 'a quantified name')} { ${printExpr(expr.expr as Expr)} }`;
  if ('cmp' in expr) {
    const args = list(expr.args, 'the operands of a comparison') as Expr[];
    return `${operand(args[0] as Expr, 3)} ${text(CMP_TEXT[text(expr.cmp, 'a comparison')], 'a comparison')} ${operand(args[1] as Expr, 3)}`;
  }
  if ('bool' in expr) {
    const args = list(expr.args, 'the operands of a boolean expression') as Expr[];
    const word = text(expr.bool, 'a boolean operator');
    // The operand of `not` is a comparison, so another `not` under it needs no parentheses: `not not a` is `not (not a)`.
    if (word === 'not') return (binding(args[0] as Expr) ?? 0) <= 1 ? `not (${printExpr(args[0] as Expr)})` : `not ${printExpr(args[0] as Expr)}`;
    return args.map((arg) => operand(arg, word === 'and' ? 2 : 1)).join(` ${word} `);
  }
  return unprojectable(`an expression with the keys ${Object.keys(expr).join(', ')}`);
}

function binding(expr: Expr): number {
  if ('bool' in expr) return expr.bool === 'not' ? 2 : expr.bool === 'and' ? 1 : 0;
  return LEVEL[Object.keys(expr)[0] ?? ''] ?? 0;
}

function operand(expr: Expr, place: number): string {
  const written = printExpr(expr);
  return binding(expr) < place ? `(${written})` : written;
}

function printType(type: TypeExpr): string {
  if (!isRecord(type) || (type.ty !== 'ref' && type.ty !== 'fn')) unprojectable('a type that is neither a reference nor a function');
  if (type.ty === 'ref') return Array.isArray(type.args) && type.args.length > 0 ? `${text(type.name, 'a type name')}<${type.args.map((arg) => printType(arg as TypeExpr)).join(', ')}>` : text(type.name, 'a type name');
  const params = list(type.params, 'function type parameters').map((arg) => printType(arg as TypeExpr)).join(', ');
  return `fn(${params}) -> ${printType(type.result as TypeExpr)} effects ${printEffects(type.effects as Effects)}`;
}

function printEffects(effects: Effects): string {
  if (!isRecord(effects)) unprojectable('an effect set that is not an object');
  return 'fixed' in effects ? `{ ${list(effects.fixed, 'effects').map((effect) => text(effect, 'an effect')).join(', ')} }` : `{ poly ${text(effects.poly, 'an effect variable')} }`;
}

function printInterface(iface: FnInterface): string {
  if (!isRecord(iface)) unprojectable('an interface that is not an object');
  const typeParams = Array.isArray(iface.type_params) && iface.type_params.length > 0 ? `type_params ${iface.type_params.map((name) => text(name, 'a type parameter')).join(', ')} ` : '';
  const params = list(iface.params, 'interface parameters').map((param) => `${text((param as Fields).name, 'a parameter name')}: ${printType((param as Fields).type as TypeExpr)}`).join(', ');
  return `${typeParams}(${params}) -> ${printType(iface.result as TypeExpr)} effects ${printEffects(iface.effects as Effects)}`;
}

function printBlob(blob: Fields): string {
  const external = blob.external_url === undefined ? '' : ` external ${text(blob.external_url, 'an external URL')}`;
  return `sha256:${text(blob.blob_hash, 'a blob hash')} size ${integer(blob.size, 'a blob size')}${external}`;
}

// ---- items ----

/** `key value;` for a field that is present. */
function field(out: Lines, fields: Fields, key: string, write: (value: unknown) => string): void {
  if (fields[key] !== undefined && fields[key] !== null) out.line(`${key} ${write(fields[key])};`);
}

const word = (value: unknown): string => text(value, 'a keyword');
const name = (value: unknown): string => text(value, 'a name');
const date = name;
const note = (value: unknown): string => quoted(value, 'a note');
const exprText = (value: unknown): string => printExpr(value as Expr);
const blobText = (value: unknown): string => printBlob(value as Fields);
const nameList = (ref: Context['ref']) => (value: unknown): string => list(value, 'a name list').map(ref).join(', ');

function effectGrant(grant: Fields): string {
  return Array.isArray(grant.scope) ? `${word(grant.effect)}(${quotedList(grant.scope, 'a scope entry')})` : word(grant.effect);
}
const effectGrantList = (value: unknown): string => list(value, 'an effect list').map((grant) => effectGrant(grant as Fields)).join(', ');

function budget(clause: Fields): string {
  return `budget ${word(clause.resource)} <= ${integer(clause.limit, 'a budget limit')} ${word(clause.enforced)} per ${word(clause.scope)};`;
}

function stat(clause: Fields, ref: Context['ref']): string {
  const threshold = clause.threshold as Fields;
  const test = isRecord(threshold) && 'cmp' in threshold
    ? `${CMP_TEXT[word(threshold.cmp)]} ${printExpr((list(threshold.args, 'comparison operands') as Expr[])[1] as Expr)}`
    : `satisfies ${printExpr(threshold as Expr)}`;
  return `stat ${ref(clause.metric)} on ${ref(clause.dataset)} ${test} at ${number(clause.confidence_level, 'a confidence level')} with ${integer(clause.sample_size, 'a sample size')} samples by ${quoted(clause.test_method, 'a test method')} mc ${word(clause.multiple_comparison)} applies ${quoted(clause.applicability, 'an applicability')} until ${date(clause.valid_until)};`;
}

const calibration = (requirement: Fields, ref: Context['ref']): string[] => {
  const lines: string[] = [];
  for (const key of ['site', 'dataset', 'metric']) if (requirement[key] !== undefined) lines.push(`${key} ${key === 'site' ? name(requirement[key]) : ref(requirement[key])};`);
  if (requirement.max_error !== undefined) lines.push(`max_error ${number(requirement.max_error, 'a calibration error')};`);
  if (requirement.min_samples !== undefined) lines.push(`min_samples ${integer(requirement.min_samples, 'a calibration sample size')};`);
  if (requirement.applicability !== undefined) lines.push(`applicability ${quoted(requirement.applicability, 'an applicability')};`);
  if (requirement.valid_until !== undefined) lines.push(`valid_until ${date(requirement.valid_until)};`);
  return lines;
};

const PRINTER: Record<string, Printer> = {
  Policy(node, out, ctx) {
    field(out, node, 'license', (value) => quoted(value, 'a license'));
    field(out, node, 'license_allowlist', (value) => quotedList(value, 'a license in the allowlist'));
    if (node.data !== undefined) {
      const data = node.data as Fields;
      out.block('data {', () => {
        field(out, data, 'max_classification', word);
        field(out, data, 'pii_allowed', (value) => boolean(value, 'pii_allowed'));
        field(out, data, 'regions', (value) => quotedList(value, 'a region'));
        field(out, data, 'retention_days', (value) => integer(value, 'a retention period'));
      });
    }
    field(out, node, 'human_review_floor', word);
    for (const raw of (node.declassify_grants as Fields[] | undefined) ?? []) {
      out.block(`grant ${ctx.grant(raw.id)} {`, () => {
        field(out, raw, 'sink', word);
        field(out, raw, 'purpose', (value) => quoted(value, 'a purpose'));
        field(out, raw, 'scope', (value) => quotedList(value, 'a scope entry'));
        field(out, raw, 'not_before', date);
        field(out, raw, 'valid_until', date);
        field(out, raw, 'note', note);
      });
    }
    field(out, node, 'note', note);
  },
  Capability(node, out, ctx) {
    void ctx;
    field(out, node, 'allow', effectGrantList);
    field(out, node, 'deny', effectGrantList);
    for (const clause of (node.budget as Fields[] | undefined) ?? []) out.line(budget(clause));
    field(out, node, 'note', note);
  },
  Metric(node, out) {
    field(out, node, 'unit', (value) => quoted(value, 'a unit'));
    field(out, node, 'higher_is_better', (value) => boolean(value, 'higher_is_better'));
    field(out, node, 'description', (value) => quoted(value, 'a description'));
  },
  Dataset(node, out) {
    field(out, node, 'content', blobText);
    field(out, node, 'license', (value) => quoted(value, 'a license'));
    field(out, node, 'note', note);
  },
  Intent(node, out, ctx) {
    field(out, node, 'goal', (value) => quoted(value, 'a goal'));
    field(out, node, 'accepts', nameList(ctx.ref));
    for (const risk of (node.risks as unknown[] | undefined) ?? []) out.line(`risk ${quoted(risk, 'a risk')};`);
    field(out, node, 'note', note);
  },
  Contract(node, out, ctx) {
    for (const key of ['pre', 'post']) for (const clause of (node[key] as unknown[] | undefined) ?? []) out.line(`${key} ${exprText(clause)};`);
    for (const clause of (node.stat as Fields[] | undefined) ?? []) out.line(stat(clause, ctx.ref));
    for (const clause of (node.budget as Fields[] | undefined) ?? []) out.line(budget(clause));
    field(out, node, 'note', note);
  },
  Hypothesis(node, out, ctx) {
    field(out, node, 'statement', (value) => quoted(value, 'a statement'));
    if (node.falsifiable !== undefined) {
      const rule = node.falsifiable as Fields;
      out.block('falsifiable {', () => {
        field(out, rule, 'metric', ctx.ref);
        field(out, rule, 'dataset', ctx.ref);
        field(out, rule, 'fail_if', exprText);
        field(out, rule, 'procedure', blobText);
      });
    }
    field(out, node, 'tests', nameList(ctx.ref));
    field(out, node, 'counterexamples', nameList(ctx.ref));
    field(out, node, 'note', note);
  },
  Counterexample(node, out, ctx) {
    field(out, node, 'target', ctx.ref);
    field(out, node, 'case', (value) => quoted(value, 'a case'));
    field(out, node, 'repro', blobText);
    field(out, node, 'expected_violation', (value) => quoted(value, 'an expected violation'));
    field(out, node, 'note', note);
  },
  Obligation(node, out, ctx) {
    field(out, node, 'target', ctx.ref);
    if (node.level === 'E0') {
      out.line(`level E0 check ${name(node.check)};`);
    } else if (node.level === 'E1') {
      const suite = node.test_suite as Fields;
      const threshold = suite.mutation_score_min === undefined ? '' : ` mutation_score_min ${number(suite.mutation_score_min, 'a mutation score')}`;
      out.line(`level E1 suite ${printBlob(suite.blob as Fields)} oracle ${boolean(suite.oracle, 'oracle')}${threshold};`);
    } else if (node.level !== undefined) {
      unprojectable(`an obligation level ${String(node.level)}`);
    }
    field(out, node, 'note', note);
  },
  Transform(node, out, ctx) {
    field(out, node, 'contract', ctx.ref);
    field(out, node, 'capability', ctx.ref);
    if (node.impl === null) {
      out.line('impl none;');
    } else if (node.impl !== undefined) {
      const impl = node.impl as Fields;
      out.line(`impl ${printBlob(impl.blob as Fields)} lang ${word(impl.lang)} entry ${name(impl.entry)};`);
    }
    for (const requirement of (node.calibration as Fields[] | undefined) ?? []) {
      out.block('calibration {', () => {
        for (const line of calibration(requirement, ctx.ref)) out.line(line);
      });
    }
    field(out, node, 'depends', nameList(ctx.ref));
    field(out, node, 'note', note);
  },
  CandidateSet(node, out, ctx) {
    field(out, node, 'target', ctx.ref);
    field(out, node, 'candidates', nameList(ctx.ref));
    if (node.selection_rule !== undefined) {
      const rule = node.selection_rule as Fields;
      out.block('selection_rule {', () => {
        field(out, rule, 'rule', (value) => quoted(value, 'a selection rule'));
        field(out, rule, 'confirm_set', blobText);
        field(out, rule, 'metric_version', word);
      });
    }
    field(out, node, 'note', note);
  },
  Merge(node, out, ctx) {
    field(out, node, 'targets', nameList(ctx.ref));
    const requires = (node.requires ?? {}) as Fields;
    if (requires.obligations !== undefined) out.line(`obligations ${nameList(ctx.ref)(requires.obligations)};`);
    if (requires.counterexamples_closed !== undefined) out.line(`counterexamples_closed ${nameList(ctx.ref)(requires.counterexamples_closed)};`);
    field(out, node, 'on_fail', word);
    field(out, node, 'note', note);
  },
};

// ---- the graph ----

export interface ProjectedText {
  text: string;
  binding: Binding;
}

/**
 * Writes a graph as text. With the binding that parseText returned, every name is the one the file
 * was written with. Without one, a node that carries a `name` keeps it and everything else gets a
 * name made from its id; a reference to a node that is not in the graph then has no name to write
 * and is refused.
 */
export function projectText(graph: GraphRecord, binding?: Binding): ProjectedText {
  if (!isRecord(graph) || !Array.isArray(graph.nodes)) unprojectable('a document without a nodes array');
  const oldNames = new Map<string, string>();
  for (const [key, id] of Object.entries(binding?.names ?? {})) if (!oldNames.has(id)) oldNames.set(id, key.slice(key.indexOf('|') + 1));

  const names: Record<string, string> = {};
  const bind = (kind: string, name: string, id: unknown): string => {
    if (!NAME_OK.test(name)) unprojectable(`the name "${name}" of a ${kind.toLowerCase()}, which is not a ${TEXT_VERSION} name`);
    const key = `${kind}|${name}`;
    const id2 = text(id, 'an id');
    if (names[key] !== undefined && names[key] !== id2) unprojectable(`two ${kind.toLowerCase()}s named "${name}"`);
    names[key] = id2;
    return name;
  };
  /** A node's name: its own, or the one the binding has for its id, or one made from the id. */
  const nodeName = (node: Fields): string => {
    const kind = text(node.kind, 'a node kind');
    if (!Object.hasOwn(KEYWORD, kind)) unprojectable(`a node of kind ${kind}, which ${TEXT_VERSION} text has no declaration for`);
    if (NAMED_KINDS.has(kind) && typeof node.name === 'string') return bind(kind, node.name, node.id);
    return bind(kind, oldNames.get(text(node.id, 'an id')) ?? `${kind.toLowerCase()}_${text(node.id, 'an id')}`, node.id);
  };
  const nodeNames = new Map<string, string>();
  for (const node of graph.nodes as Fields[]) {
    if (!isRecord(node)) unprojectable('a node that is not an object');
    nodeNames.set(text(node.id, 'an id'), nodeName(node));
  }
  /** An id that belongs to no node of this graph: it was an unresolved name when the file was read. */
  const dangling = (id: unknown): string => {
    const id2 = text(id, 'an id');
    const old = oldNames.get(id2);
    if (old === undefined) unprojectable(`the id ${id2}, which names no node of this graph and has no name in the binding`);
    return bind('*', old, id2);
  };
  const ctx: Context = {
    ref: (id) => {
      const id2 = text(id, 'an id');
      return nodeNames.get(id2) ?? dangling(id);
    },
    grant: (id) => {
      const id2 = text(id, 'a grant id');
      return bind(GRANT_KIND, oldNames.get(id2) ?? `grant_${id2}`, id2);
    },
  };

  const out = new Lines();
  out.line(`ahua ${TEXT_VERSION};`);
  out.blank();
  for (const node of graph.nodes as Fields[]) {
    const kind = text(node.kind, 'a node kind');
    const printer = PRINTER[kind];
    if (printer === undefined) unprojectable(`a node of kind ${kind}, which ${TEXT_VERSION} text has no declaration for`);
    const nodeName2 = nodeNames.get(text(node.id, 'an id')) ?? '';
    const signature = kind === 'Contract' || kind === 'Transform' ? ` ${printInterface(node.interface as FnInterface)}` : '';
    out.block(`${KEYWORD[kind]} ${nodeName2}${signature} {`, () => printer(node, out, ctx));
    out.blank();
  }
  for (const edge of (graph.edges ?? []) as Fields[]) {
    out.line(`edge from ${ctx.ref(edge.from)} to ${ctx.ref(edge.to)} kind ${word(edge.kind)};`);
    out.blank();
  }
  for (const extension of (graph.extensions ?? []) as Fields[]) {
    out.line(`extension ${text(extension.id, 'an extension id')} version ${text(extension.version, 'a version')};`);
    out.blank();
  }

  // The text is read back with the binding it was written with before it is returned.
  const written = out.toString();
  const used: Binding = { graph: binding?.graph ?? text(graph.id, 'a graph id'), names };
  const base = graphBase(graph);
  let again: GraphRecord;
  try {
    again = parseText(written, { bind: used }).graph;
  } catch (error) {
    if (!(error instanceof TextError)) throw error;
    unprojectable(`a graph whose text does not read back: ${error.message}`);
  }
  if (graphBase(again) !== base) {
    const where = firstDifference(graph, again);
    unprojectable(where === null ? 'a graph whose text reads back to another graph hash' : `a graph whose text reads back differently at ${where.path}: ${where.detail}`, where?.path ?? null);
  }
  return { text: written, binding: used };
}

interface Difference {
  /** The JSON pointer of the first place the two documents differ. */
  path: string;
  detail: string;
}

/** The first place two documents differ, or null when they carry the same data. */
function firstDifference(written: unknown, read: unknown, path = ''): Difference | null {
  if (written === read) return null;
  if (Array.isArray(written) && Array.isArray(read)) {
    for (let i = 0; i < Math.min(written.length, read.length); i++) {
      const where = firstDifference(written[i], read[i], `${path}/${i}`);
      if (where !== null) return where;
    }
    return written.length === read.length ? null : { path, detail: `${written.length} entries written, ${read.length} read back` };
  }
  if (isRecord(written) && isRecord(read)) {
    for (const key of Object.keys(written)) {
      const where = firstDifference(written[key], read[key], `${path}/${key}`);
      if (where !== null) return where;
    }
    for (const key of Object.keys(read)) if (!(key in written)) return { path: `${path}/${key}`, detail: `absent, ${JSON.stringify(read[key])} read back` };
    return null;
  }
  return { path: path || '/', detail: `${JSON.stringify(written)} written, ${JSON.stringify(read)} read back` };
}
