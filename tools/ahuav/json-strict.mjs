// AHUA ahuav：严格 JSON 输入层（spec/canonicalization.md §3 六条）
// node 的 JSON.parse 会静默接受孤立代理项、重复键与原始控制字符，所以这里自己写一个识别器。
// 返回 {value} 或抛 {code, message}；六条码全部 fail-closed，不修补、不猜。
const ESC = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
const NUM_RE = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;
const MAX_DEPTH = 64;

class StrictError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseText(text) {
  let i = 0;
  const fail = (code, msg) => { throw new StrictError(code, `${msg}（偏移 ${i}）`); };
  const value = readValue(0);
  skipWs();
  if (i < text.length) fail("E_JSON_MALFORMED", "顶层值之后还有多余内容");
  return { value };

  function skipWs() {
    while (i < text.length) {
      const c = text[i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") i++;
      else break;
    }
  }
  function readValue(depth) {
    // 层级从 1 数起：顶层值算第 1 层，数组/对象的每个成员比父级多 1 层。第 65 层即拒绝。
    if (depth + 1 > MAX_DEPTH) fail("E_JSON_DEPTH_EXCEEDED", "嵌套超过 64 层");
    skipWs();
    if (i >= text.length) fail("E_JSON_MALFORMED", "输入提前结束");
    const c = text[i];
    if (c === "{") return readObject(depth);
    if (c === "[") return readArray(depth);
    if (c === '"') return readString();
    if (c === "t") return readKeyword("true", true);
    if (c === "f") return readKeyword("false", false);
    if (c === "n") return readKeyword("null", null);
    return readNumber();
  }
  function readKeyword(word, val) {
    if (text.startsWith(word, i)) { i += word.length; return val; }
    fail("E_JSON_MALFORMED", "字面量不合法");
  }
  function readNumber() {
    const m = /^[-0-9][0-9.eE+-]*/.exec(text.slice(i));
    if (!m) fail("E_JSON_MALFORMED", "不是合法值的起始字符");
    const raw = m[0];
    if (!NUM_RE.test(raw)) fail("E_JSON_MALFORMED", `数值不符合 JSON 文法: ${raw}`);
    i += raw.length;
    const n = Number(raw);
    if (!Number.isFinite(n)) fail("E_JSON_NUMBER_INVALID", `数值超出双精度可表示范围: ${raw}`);
    return n;
  }
  function readString() {
    let out = "";
    i++;
    while (i < text.length) {
      const c = text[i];
      if (c === '"') { i++; return finishString(out); }
      if (c === "\\") {
        i++;
        const e = text[i];
        if (e === "u") {
          const hex = text.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("E_JSON_INVALID_STRING", `\\u 转义缺 4 位十六进制: ${hex}`);
          i += 5;
          const cp = parseInt(hex, 16);
          if (cp >= 0xd800 && cp <= 0xdbff) {
            if (text[i] !== "\\" || text[i + 1] !== "u") fail("E_JSON_INVALID_STRING", "孤立高位代理项");
            const lo = text.slice(i + 2, i + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(lo)) fail("E_JSON_INVALID_STRING", "\\u 转义缺 4 位十六进制");
            const loCp = parseInt(lo, 16);
            if (loCp < 0xdc00 || loCp > 0xdfff) fail("E_JSON_INVALID_STRING", "高位代理项后不是低位代理项");
            i += 6;
            out += String.fromCharCode(cp, loCp);
          } else if (cp >= 0xdc00 && cp <= 0xdfff) {
            fail("E_JSON_INVALID_STRING", "孤立低位代理项");
          } else out += String.fromCharCode(cp);
        } else if (e in ESC) { out += ESC[e]; i++; }
        else fail("E_JSON_INVALID_STRING", `不在允许集合内的转义 \\${e}`);
        continue;
      }
      if (c.charCodeAt(0) < 0x20) fail("E_JSON_INVALID_STRING", `字符串里有原始控制字符 U+${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
      out += c;
      i++;
    }
    fail("E_JSON_INVALID_STRING", "字符串未闭合");
  }
  function finishString(s) {
    if (s !== s.normalize("NFC")) fail("E_JSON_NON_NFC", "字符串不是 NFC 形式");
    // 只找"落单的"代理项：高位后不跟低位、或低位前面不是高位。合法代理对的两个码元不算。
    if (/[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/.test(s)) fail("E_JSON_INVALID_STRING", "字符串含孤立代理项");
    return s;
  }
  function readObject(depth) {
    i++;
    const obj = Object.create(null);
    const keys = new Set();
    skipWs();
    if (text[i] === "}") { i++; return obj; }
    for (;;) {
      skipWs();
      if (text[i] !== '"') fail("E_JSON_MALFORMED", "对象键必须是字符串");
      const key = readString();
      if (keys.has(key)) fail("E_JSON_DUPLICATE_KEY", `重复的键 "${key}"（不同转义写出的同名键也算）`);
      keys.add(key);
      skipWs();
      if (text[i] !== ":") fail("E_JSON_MALFORMED", "键后缺冒号");
      i++;
      obj[key] = readValue(depth + 1);
      skipWs();
      if (text[i] === ",") { i++; continue; }
      if (text[i] === "}") { i++; return obj; }
      fail("E_JSON_MALFORMED", "对象成员后既不是逗号也不是右花括号");
    }
  }
  function readArray(depth) {
    i++;
    const arr = [];
    skipWs();
    if (text[i] === "]") { i++; return arr; }
    for (;;) {
      arr.push(readValue(depth + 1));
      skipWs();
      if (text[i] === ",") { i++; continue; }
      if (text[i] === "]") { i++; return arr; }
      fail("E_JSON_MALFORMED", "数组元素后既不是逗号也不是右方括号");
    }
  }
}

export function parseStrictBytes(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new StrictError("E_JSON_MALFORMED", "开头有 BOM");
  }
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { throw new StrictError("E_JSON_MALFORMED", "字节流不是合法 UTF-8"); }
  const r = parseText(text);
  return r.value;
}

export { StrictError };
