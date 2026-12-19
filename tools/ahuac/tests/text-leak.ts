// The other half of "nothing is dropped on the way into the IR": every value the text carries — a
// string, a number, a date, a digest, a URL, a version, a name — has to be found in the graph or in the
// binding. Only the words that carry structure and nothing else may be missing (STRUCTURAL).
//
// It checks the parser, so it does not use the parser's own lexer.

/** Every word of the grammar that only carries structure: it names a field or a construct and is never a value. */
export const STRUCTURAL: ReadonlySet<string> = new Set(
  (
    'accepts ahua allow applicability applies at budget by calibration candidate_set candidates capability case check confirm_set content ' +
    'contract counterexample counterexamples counterexamples_closed data dataset deny description edge effects entry expected_violation extension ' +
    'external fail_if falsifiable from goal grant higher_is_better human_review_floor hypothesis impl in intent kind lang level license ' +
    'license_allowlist max_classification max_error mc merge metric metric_version min_samples none not_before note obligation obligations on ' +
    'on_fail oracle per pii_allowed policy poly post pre procedure purpose regions repro retention_days risk rule samples satisfies scope ' +
    'selection_rule sink site size stat statement target targets tests to transform type_params unit until valid_until version with ' +
    'mutation_score_min'
  ).split(' '),
);

// One pass, left to right: a comment swallows the quotes inside it, a string swallows the `//` and `/*`
// inside it, and a URL starts before its own `//`.
const LEXEME = /\/\*[^]*?\*\/|\/\/[^\r\n]*|"(?:\\[^]|[^"\\\r\n])*"|[0-9]{4}-[0-9]{2}-[0-9]{2}|sha256:[0-9a-f]{64}|https:\/\/[^\s";]+|[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?|-?[0-9]+(?:\.[0-9]+)?|[a-z0-9]+(?:-[a-z0-9]+)+|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g;
const NUMBER = /^-?[0-9]+(?:\.[0-9]+)?$/;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' };

function decode(literal: string): string {
  let out = '';
  for (let i = 1; i < literal.length - 1; i++) {
    const ch = literal[i] ?? '';
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    // The five escapes of spec/0.1-core.md §4: \" and \\ are the character itself, n r t are the control character.
    const next = literal[++i] ?? '';
    out += ESCAPES[next] ?? next;
  }
  return out;
}

export interface LeakReport {
  /** How many value lexemes the text has. */
  counted: number;
  /** The ones that are in neither the graph nor the binding, structural words included. */
  unfound: string[];
  /** The same without the structural words: empty when the parser read the file whole. */
  dropped: string[];
}

export function droppedLexemes(text: string, parsed: { graph: unknown; binding: { names: Record<string, string> }; unresolved: string[] }): LeakReport {
  const strings = new Set<string>();
  const numbers = new Set<number>();
  const booleans = new Set<boolean>();
  const walk = (value: unknown): void => {
    if (typeof value === 'string') strings.add(value);
    else if (typeof value === 'number') numbers.add(value);
    else if (typeof value === 'boolean') booleans.add(value);
    else if (Array.isArray(value)) for (const entry of value) walk(entry);
    else if (value !== null && typeof value === 'object') for (const entry of Object.values(value)) walk(entry);
  };
  walk(parsed.graph);
  for (const key of Object.keys(parsed.binding.names)) strings.add(key.slice(key.indexOf('|') + 1));
  for (const name of parsed.unresolved) strings.add(name);

  // The one value that is missing by design: the version in the header, which the IR replaces with its own.
  const header = /^[ \t\r\n]*ahua[ \t\r\n]+(0\.1)[ \t\r\n]*;/.exec(text);
  const headerVersionAt = header === null ? -1 : header.index + header[0].indexOf(header[1] ?? '');

  const dropped = new Set<string>();
  const missing = new Set<string>();
  let counted = 0;
  let previous = '';
  for (const match of text.matchAll(LEXEME)) {
    const lexeme = match[0];
    if (lexeme.startsWith('/*') || lexeme.startsWith('//') || match.index === headerVersionAt) continue;
    counted++;
    let kept: boolean;
    if (lexeme.startsWith('"')) kept = strings.has(decode(lexeme));
    else if (lexeme.startsWith('sha256:')) kept = strings.has(lexeme.slice('sha256:'.length));
    else if (lexeme === 'true' || lexeme === 'false') kept = booleans.has(lexeme === 'true');
    else if (NUMBER.test(lexeme)) kept = numbers.has(Number(lexeme));
    else kept = strings.has(lexeme); // names, type names, dates, versions, URLs, extension ids
    // `suite` opens a test suite after a level (`level E1 suite …`) and is the scope of a budget after `per`. Only the first carries nothing.
    if (!kept) (STRUCTURAL.has(lexeme) || (lexeme === 'suite' && previous === 'E1') ? missing : dropped).add(lexeme);
    previous = lexeme;
  }
  return { counted, unfound: [...missing, ...dropped].sort(), dropped: [...dropped].sort() };
}
