// JCS, RFC 8785: canonical JSON serialization.
//
// Two things JSON.stringify does not give us: object keys in UTF-16 code unit order regardless
// of insertion order or integer-like names, and rejection of values that cannot be canonical
// (non-finite numbers, lone surrogates, undefined). NFC is required as well: two spellings of
// the same text must not produce two different digests.

export class CanonicalizeError extends Error {
  code: string;
  /** JSON pointer of the offending value. */
  path: string;
  constructor(code: string, message: string, path: string) {
    super(message);
    this.name = 'CanonicalizeError';
    this.code = code;
    this.path = path;
  }
}

export interface CanonicalizeOptions {
  /** Reject strings that are not in Unicode Normalization Form C. Default true. */
  requireNfc?: boolean;
}

export function canonicalize(value: unknown, opts: CanonicalizeOptions = {}): string {
  const out: string[] = [];
  write(value, '', opts.requireNfc ?? true, out);
  return out.join('');
}

function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function write(value: unknown, path: string, requireNfc: boolean, out: string[]): void {
  if (value === null) {
    out.push('null');
    return;
  }
  switch (typeof value) {
    case 'string':
      if (requireNfc && value !== value.normalize('NFC')) {
        throw new CanonicalizeError('E_JSON_NON_NFC', 'string is not in Unicode Normalization Form C', path);
      }
      if (hasLoneSurrogate(value)) {
        throw new CanonicalizeError('E_JSON_INVALID_STRING', 'string contains a lone surrogate', path);
      }
      out.push(JSON.stringify(value));
      return;
    case 'boolean':
      out.push(value ? 'true' : 'false');
      return;
    case 'number':
      if (!Number.isFinite(value)) {
        throw new CanonicalizeError('E_JSON_NUMBER_INVALID', 'number is not finite', path);
      }
      // ECMAScript Number::toString, which is what RFC 8785 requires. -0 prints as 0.
      out.push(JSON.stringify(value));
      return;
    case 'object': {
      if (Array.isArray(value)) {
        out.push('[');
        for (let k = 0; k < value.length; k++) {
          if (k > 0) out.push(',');
          write(value[k], `${path}/${k}`, requireNfc, out);
        }
        out.push(']');
        return;
      }
      // The default comparator orders strings by UTF-16 code units.
      const keys = Object.keys(value).sort();
      const record = value as { [key: string]: unknown };
      out.push('{');
      let first = true;
      for (const key of keys) {
        if (!first) out.push(',');
        first = false;
        out.push(JSON.stringify(key), ':');
        write(record[key], `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`, requireNfc, out);
      }
      out.push('}');
      return;
    }
    default:
      throw new CanonicalizeError('E_JSON_UNSUPPORTED_VALUE', `cannot canonicalize a value of type ${typeof value}`, path);
  }
}
