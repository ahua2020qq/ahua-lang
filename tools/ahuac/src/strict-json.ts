// Strict JSON reader for Ahua (RFC 8785 input rules, fail-closed).
//
// JSON.parse is not enough here: it accepts duplicate keys (last one wins) and lone surrogates,
// either of which makes two different texts look identical after parsing. This reader rejects
// them, plus BOMs, raw control characters, non-finite numbers, trailing data and deep nesting.
// It never runs code and has no dependencies.

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface StrictJsonOptions {
  /** Nesting limit for arrays and objects. Default 64. */
  maxDepth?: number;
  /** Input size limit in UTF-16 code units. Default 10 MiB, the per-blob cap. */
  maxChars?: number;
}

export class StrictJsonError extends Error {
  code: string;
  /** UTF-16 code unit offset in the input where the problem was found. */
  offset: number;
  constructor(code: string, message: string, offset: number) {
    super(message);
    this.name = 'StrictJsonError';
    this.code = code;
    this.offset = offset;
  }
}

const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_CHARS = 10 * 1024 * 1024;

// Sticky patterns: the leading position is the current offset, so they carry no "^" anchor.
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const HEX4 = /[0-9a-fA-F]{4}/y;

function isHighSurrogate(c: number): boolean {
  return c >= 0xd800 && c <= 0xdbff;
}
function isLowSurrogate(c: number): boolean {
  return c >= 0xdc00 && c <= 0xdfff;
}

export function parseStrictJson(text: string, opts: StrictJsonOptions = {}): JsonValue {
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS;
  let i = 0;
  const n = text.length;

  // Declared with an explicit type so that control flow narrows after a call: it never returns.
  const fail: (code: string, message: string, at?: number) => never = (code, message, at = i): never => {
    throw new StrictJsonError(code, message, at);
  };
  const skipWs = (): void => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++;
      else break;
    }
  };

  // Reads one string literal starting at the opening quote. Returns the value and the offset of
  // the quote, so a duplicate key can be reported where it is.
  const readString = (): { value: string; start: number } => {
    const start = i;
    i++;
    let out = '';
    let seg = i;
    while (true) {
      if (i >= n) fail('E_JSON_MALFORMED', 'unterminated string', start);
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        out += text.slice(seg, i);
        i++;
        return { value: out, start };
      }
      if (c === 0x5c) {
        out += text.slice(seg, i);
        i++;
        if (i >= n) fail('E_JSON_INVALID_STRING', 'unterminated escape sequence', start);
        const e = text[i];
        i++;
        switch (e) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'u': {
            const unit = readHex4(start);
            if (isHighSurrogate(unit)) {
              // A high surrogate must be followed by an escaped low surrogate.
              if (!(text.charCodeAt(i) === 0x5c && text.charCodeAt(i + 1) === 0x75)) {
                fail('E_JSON_INVALID_STRING', 'lone high surrogate', start);
              }
              i += 2;
              const low = readHex4(start);
              if (!isLowSurrogate(low)) fail('E_JSON_INVALID_STRING', 'lone high surrogate', start);
              out += String.fromCharCode(unit, low);
            } else if (isLowSurrogate(unit)) {
              fail('E_JSON_INVALID_STRING', 'lone low surrogate', start);
            } else {
              out += String.fromCharCode(unit);
            }
            break;
          }
          default:
            fail('E_JSON_INVALID_STRING', 'unknown escape sequence', start);
        }
        seg = i;
      } else if (c < 0x20) {
        fail('E_JSON_INVALID_STRING', 'raw control character in string', start);
      } else if (isHighSurrogate(c)) {
        // A raw surrogate pair can only come from a caller, never from decoded UTF-8.
        if (!isLowSurrogate(text.charCodeAt(i + 1))) fail('E_JSON_INVALID_STRING', 'lone high surrogate', start);
        i += 2;
      } else if (isLowSurrogate(c)) {
        fail('E_JSON_INVALID_STRING', 'lone low surrogate', start);
      } else {
        i++;
      }
    }
  };

  const readHex4 = (at: number): number => {
    HEX4.lastIndex = i;
    const m = HEX4.exec(text);
    if (!m) fail('E_JSON_INVALID_STRING', '\\u must be followed by four hex digits', at);
    i += 4;
    return parseInt(m[0], 16);
  };

  const readKeyword = (word: string, value: boolean | null): boolean | null => {
    if (!text.startsWith(word, i)) fail('E_JSON_MALFORMED', `expected ${word}`);
    i += word.length;
    return value;
  };

  const readNumber = (): number => {
    const start = i;
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(text);
    if (!m) fail('E_JSON_MALFORMED', 'invalid number', start);
    i += m[0].length;
    const value = Number(m[0]);
    if (!Number.isFinite(value)) fail('E_JSON_NUMBER_INVALID', 'number is out of range for a double', start);
    return value;
  };

  const readObject = (depth: number): { [key: string]: JsonValue } => {
    i++; // '{'
    // defineProperty instead of assignment, so a key named "__proto__" becomes a plain own
    // property rather than the object's prototype.
    const out: { [key: string]: JsonValue } = {};
    skipWs();
    if (text.charCodeAt(i) === 0x7d) {
      i++;
      return out;
    }
    const seen = new Set<string>();
    while (true) {
      skipWs();
      if (text.charCodeAt(i) !== 0x22) fail('E_JSON_MALFORMED', 'expected a string key');
      const key = readString();
      if (seen.has(key.value)) fail('E_JSON_DUPLICATE_KEY', `duplicate key "${key.value}"`, key.start);
      seen.add(key.value);
      skipWs();
      if (text.charCodeAt(i) !== 0x3a) fail('E_JSON_MALFORMED', 'expected ":" after key');
      i++;
      Object.defineProperty(out, key.value, { value: readValue(depth), enumerable: true, writable: true, configurable: true });
      skipWs();
      const c = text.charCodeAt(i);
      if (c === 0x2c) {
        i++;
        continue;
      }
      if (c === 0x7d) {
        i++;
        return out;
      }
      fail('E_JSON_MALFORMED', 'expected "," or "}"');
    }
  };

  const readArray = (depth: number): JsonValue[] => {
    i++; // '['
    const out: JsonValue[] = [];
    skipWs();
    if (text.charCodeAt(i) === 0x5d) {
      i++;
      return out;
    }
    while (true) {
      out.push(readValue(depth));
      skipWs();
      const c = text.charCodeAt(i);
      if (c === 0x2c) {
        i++;
        continue;
      }
      if (c === 0x5d) {
        i++;
        return out;
      }
      fail('E_JSON_MALFORMED', 'expected "," or "]"');
    }
  };

  // depth is the nesting level of the value's parent container; the value read here sits one level deeper.
  const readValue = (depth: number): JsonValue => {
    skipWs();
    if (i >= n) fail('E_JSON_MALFORMED', 'unexpected end of input');
    const c = text[i];
    if ((c === '{' || c === '[') && depth + 1 > maxDepth) fail('E_JSON_DEPTH_EXCEEDED', `nesting deeper than ${maxDepth}`);
    switch (c) {
      case '{': return readObject(depth + 1);
      case '[': return readArray(depth + 1);
      case '"': return readString().value;
      case 't': return readKeyword('true', true) as boolean;
      case 'f': return readKeyword('false', false) as boolean;
      case 'n': return readKeyword('null', null) as null;
      default: return readNumber();
    }
  };

  if (n === 0) fail('E_JSON_MALFORMED', 'empty input', 0);
  if (n > maxChars) fail('E_JSON_MALFORMED', `input longer than ${maxChars} code units`, 0);
  if (text.charCodeAt(0) === 0xfeff) fail('E_JSON_MALFORMED', 'byte order mark is not allowed', 0);
  const value = readValue(0);
  skipWs();
  if (i < n) fail('E_JSON_MALFORMED', 'trailing data after the top-level value');
  return value;
}

/**
 * Reads UTF-8 strictly: invalid byte sequences are an error instead of U+FFFD. A byte order mark
 * is kept as U+FEFF, not stripped, so that parseStrictJson sees it and rejects the input.
 */
export function decodeUtf8Strict(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new StrictJsonError('E_JSON_INVALID_STRING', 'input is not valid UTF-8', 0);
  }
}

export interface NonNfcFinding {
  path: string;
  sample: string;
}

/** Returns the first string that is not in Unicode Normalization Form C, or null. */
export function findNonNfc(value: unknown, path = ''): NonNfcFinding | null {
  if (typeof value === 'string') {
    if (value !== value.normalize('NFC')) return { path, sample: value.slice(0, 40) };
    return null;
  }
  if (Array.isArray(value)) {
    for (let k = 0; k < value.length; k++) {
      const found = findNonNfc(value[k], `${path}/${k}`);
      if (found) return found;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const found = findNonNfc((value as { [key: string]: unknown })[key], `${path}/${escapePointer(key)}`);
      if (found) return found;
    }
  }
  return null;
}

function escapePointer(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1');
}
