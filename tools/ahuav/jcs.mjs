// AHUA ahuav：JCS 规范化文本（RFC 8785，spec/canonicalization.md §4）
// 键按 UTF-16 码元升序；只转义 `"`、`\` 与 U+0000–U+001F（控制字符用最短写法，其余 \u00xx 小写十六进制）；
// 数值走 ECMAScript Number::toString（V8 最短还原十进制）；负零写成 0；数组保序；无空白。
const CTRL_SHORT = { "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

export function jcsString(s) {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '"' || ch === "\\") out += "\\" + ch;
    else if (c < 0x20) out += CTRL_SHORT[ch] || "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

export function jcsNumber(n) {
  if (Object.is(n, -0)) return "0";
  if (!Number.isFinite(n)) throw new TypeError(`JCS 不接受非有限数值: ${n}`);
  return String(n);
}

export function jcs(value) {
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") return jcsNumber(value);
  if (typeof value === "string") return jcsString(value);
  if (Array.isArray(value)) return "[" + value.map(jcs).join(",") + "]";
  if (typeof value === "object") {
    const keys = Object.keys(value).sort(byCodeUnit);
    return "{" + keys.map((k) => `${jcsString(k)}:${jcs(value[k])}`).join(",") + "}";
  }
  throw new Error(`JCS 不接受的值类型: ${typeof value}`);
}

// JS 的 < 对字符串按 UTF-16 码元比较，与区域设置无关；localeCompare 不能用。
function byCodeUnit(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

export function canonicalBytes(value) { return Buffer.from(jcs(value), "utf8"); }
