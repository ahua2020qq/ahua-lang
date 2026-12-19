// A small parsing-expression-grammar kit: just enough to transcribe spec/grammar/ahua-0.1.pegjs
// rule by rule, without a dependency. Ordered choice, backtracking and the meaning of `!` are the
// same as in Peggy. A combinator returns a value, or FAIL after putting the position back.

export const FAIL: unique symbol = Symbol('no match');

interface State {
  text: string;
  pos: number;
  /** How far the parse got before failing, and what was expected there. */
  far: number;
  expected: Set<string>;
}

export type P<T> = (state: State) => T | typeof FAIL;

const ANY_IDCHAR = /[A-Za-z0-9_$]/;

function fail(state: State, what: string): typeof FAIL {
  if (state.pos >= state.far) {
    if (state.pos > state.far) {
      state.far = state.pos;
      state.expected.clear();
    }
    state.expected.add(what);
  }
  return FAIL;
}

export const failed = (value: unknown): value is typeof FAIL => value === FAIL;

/** The current offset, for error messages. Matches the empty string. */
export const mark: P<number> = (state) => state.pos;

/** A literal piece of text. */
export function lit(text: string): P<string> {
  return (state) => (state.text.startsWith(text, state.pos) ? ((state.pos += text.length), text) : fail(state, JSON.stringify(text)));
}

/** A word that must not run on into a name character, as `!idchar` says in the grammar. `what` names it in an error. */
export function kw(word: string, what: string = word): P<string> {
  return (state) => {
    if (!state.text.startsWith(word, state.pos)) return fail(state, what);
    const next = state.text[state.pos + word.length] ?? '';
    return ANY_IDCHAR.test(next) ? fail(state, what) : ((state.pos += word.length), word);
  };
}

/** One word out of a fixed set, reported as the set: `expected effect`, not seventeen effect names. */
export function oneOf(words: readonly string[], what: string): P<string> {
  return alt(...words.map((word) => kw(word, what)));
}

/** A sticky regular expression that must match at the current offset. */
export function rx(re: RegExp, what: string): P<string> {
  return (state) => {
    re.lastIndex = state.pos;
    const match = re.exec(state.text);
    return match !== null && match.index === state.pos ? ((state.pos += match[0].length), match[0]) : fail(state, what);
  };
}

/** `!p`: matches when p does not, and consumes nothing either way. */
export function not(part: P<unknown>): P<null> {
  return (state) => {
    const start = state.pos;
    const value = part(state);
    state.pos = start;
    return failed(value) ? null : FAIL;
  };
}

/** A sequence. The tuple type keeps every element's type, so `.map` can pick by position. */
export function seq<T extends unknown[]>(...parts: { [K in keyof T]: P<T[K]> }): P<T> {
  return (state) => {
    const start = state.pos;
    const out: unknown[] = [];
    for (const part of parts) {
      const value = (part as P<unknown>)(state);
      if (failed(value)) {
        state.pos = start;
        return FAIL;
      }
      out.push(value);
    }
    return out as T;
  };
}

/** Ordered choice: the first alternative that matches wins. */
export function alt<T>(...parts: P<T>[]): P<T> {
  return (state) => {
    for (const part of parts) {
      const value = part(state);
      if (!failed(value)) return value;
    }
    return FAIL;
  };
}

/** `p?`: the value of p, or null. */
export function opt<T>(part: P<T>): P<T | null> {
  return (state) => {
    const value = part(state);
    return failed(value) ? null : value;
  };
}

/** `p*`: as many as there are, possibly none. */
export function star<T>(part: P<T>): P<T[]> {
  return (state) => {
    const out: T[] = [];
    for (;;) {
      const value = part(state);
      if (failed(value)) return out;
      out.push(value);
    }
  };
}

/** `p+` */
export function plus<T>(part: P<T>): P<T[]> {
  return map(seq(part, star(part)), ([first, rest]) => [first, ...rest]);
}

/** Keeps a transformed value of what p matched. */
export function map<A, B>(part: P<A>, f: (value: A) => B): P<B> {
  return (state) => {
    const value = part(state);
    return failed(value) ? FAIL : f(value);
  };
}

/** For rules that refer to themselves or to a rule written further down: `p = lazy(() => rule)`. */
export function lazy<T>(get: () => P<T>): P<T> {
  return (state) => get()(state);
}

/** End of input. */
export const eof: P<null> = (state) => (state.pos === state.text.length ? null : fail(state, 'end of input'));

export interface TextPosition {
  offset: number;
  line: number;
  column: number;
}

export function position(text: string, offset: number): TextPosition {
  const before = text.slice(0, offset);
  return { offset, line: before.split('\n').length, column: offset - before.lastIndexOf('\n') };
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: TextPosition & { expected: string[] } };

/** Parses the whole text with p. */
export function parse<T>(text: string, p: P<T>): Result<T> {
  const state: State = { text, pos: 0, far: 0, expected: new Set() };
  const value = p(state);
  if (!failed(value)) return { ok: true, value };
  return { ok: false, error: { ...position(text, state.far), expected: [...state.expected].sort() } };
}
