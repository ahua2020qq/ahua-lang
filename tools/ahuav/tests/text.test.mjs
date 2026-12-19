// AHUA ahuav：C8（0.1 文本 ↔ IR 0.2 双向投影）三向自证
// 判据来源（一手）：spec/0.1-core.md §1（文本是 IR 0.2 的投影）、§2（事实住账本）、§5（policy 图级恰好一个）、
// §6（transform 必绑 capability）、§7（表达式与算符）、§8 第 1/6 条与 :109-112（名字唯一、允许种类、
// 未绑定按首现顺序铸造、edge.to 多候选即拒、无候选记 unresolved 交验证器）、§8.4 A5（IR(T′)≡IR(T)，比根哈希不比字节）、
// §8.6（写不回去的一律 E_TEXT_UNPROJECTABLE 并给 JSON 指针、投影器必须读回自己产的文本）、spec/0.1-core.md:254（同名跨种类的边解析裁定）、
// spec/grammar/ahua-0.1.pegjs（列表产生式至少一项 → 「字段在但空数组」不是文本形状）、schema/diagnostics.json 的 11 支 E_TEXT_* 释义。
// 三向：能抓错（反例逐条钉码＋JSON 指针／offset＋message 片段；期望是手写的，gen-text.mjs 现场断言，不符就非零退出）；
//       不误抓（9 份公开合法语料往返零诊断、投影正向零诊断、fix 件把缺陷改回去诊断即消失）；
//       现件干净（每份 stdout 都合 ahuadiag，夹具 IR 先过 C1，公开语料输入按 MANIFEST 公布的 sha256 复核）。
// 另钉两条口径：C1 与文本层分层（形状不合 schema 的三支只出 C1 码，一支 E_TEXT_* 都不发），
// 以及读回门控、铸造口径与确定性（同图重跑逐字节相同）。
// 夹具由 conformance/dev/ahuav/tools/gen-text.mjs 生成，期望写在 text/CASES.json。
// 退出码约定同其他测试件：0 全对，1 有不一致，2 环境错误。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Registry, validate } from "../schema.mjs";
import { parseText, MINT_SCHEME } from "../text.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const CLI = path.join(ROOT, "tools", "ahuav", "ahuav.mjs");
const D = path.join(ROOT, "conformance", "dev", "ahuav", "text");
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const results = [];
const check = (name, got, want) => results.push({ name, ok: got === want, got: String(got).slice(0, 200), want: String(want).slice(0, 200) });

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" });
  let env = null;
  try { env = JSON.parse(r.stdout); } catch { env = null; }
  return { exit: r.status, env, stderr: (r.stderr || "").trim(), stdout: r.stdout || "" };
}
const errs = (x) => (x.env ? x.env.diagnostics.filter((d) => d.severity === "error") : []);
const codesOf = (list) => list.map((d) => d.code).sort().join(",");
const modeOf = (kind) => (kind === "roundtrip" ? "roundtrip" : kind);

const meta = JSON.parse(fs.readFileSync(path.join(D, "CASES.json"), "utf8"));
const caseNames = Object.keys(meta.cases);
const sreg = new Registry();
for (const f of fs.readdirSync(path.join(ROOT, "schema")).filter((f) => f.endsWith(".schema.json")).sort()) {
  sreg.add(JSON.parse(fs.readFileSync(path.join(ROOT, "schema", f), "utf8")));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ahuav-text-"));
// 跑一个用例：mode 由 kind 决定，绑定表与投影件的落点由夹具清单决定
function run(c, rel, tag) {
  const args = ["text", modeOf(c.kind), path.isAbsolute(rel) ? rel : path.join(D, rel)];
  // roundtrip 的绑定表由文本自己铸/读出来，外部再塞一份就变成另一件事了
  if (c.kind !== "roundtrip" && c.files.binding) args.push("--binding", path.join(D, c.files.binding));
  if (tag) args.push("--text-out", path.join(tmp, tag + ".ahua"), "--binding-out", path.join(tmp, tag + ".binding.json"));
  return cli(args);
}
const assertEnvelope = (name, x) => {
  check(name + " 的 stdout 是一份 JSON 诊断件", x.env !== null, true);
  if (x.env) check(name + " 的诊断件合 ahuadiag schema", validate(sreg, "urn:ahua:schema:ahuadiag:v0", x.env).valid, true);
  check(name + " 的 stdout 不夹带投影件正文", /\npolicy /.test(x.stdout), false);
};

// —— 0. 台账对账：磁盘 == 清单，公开语料输入没被改过 ——
{
  const onDisk = fs.readdirSync(D).filter((f) => f.startsWith("case-")).sort();
  check("磁盘上的用例目录与 CASES.json 一致", onDisk.join(","), caseNames.map((c) => "case-" + c).sort().join(","));
  check("用例总数 81", caseNames.length, 81);
  check("rt 9 例", caseNames.filter((c) => c.startsWith("rt-")).length, 9);
  check("pj 41 例", caseNames.filter((c) => c.startsWith("pj-")).length, 41);
  check("pb 31 例", caseNames.filter((c) => c.startsWith("pb-")).length, 31);
  check("生成器落在 dev/tools 下", meta.generated_by, "node conformance/dev/ahuav/tools/gen-text.mjs");
  check("铸造口径逐字入台账", meta.mint_scheme, MINT_SCHEME);
  for (const [name, c] of Object.entries(meta.cases)) {
    for (const [role, rel] of Object.entries(c.files)) {
      check(name + " 的 " + role + " 文件在盘上", fs.existsSync(path.join(D, rel)), true);
    }
    if (c.corpus) {
      check(name + " 的公开语料输入与 MANIFEST 公布的 sha256 相符", sha(fs.readFileSync(path.join(ROOT, c.corpus))), c.corpus_sha256);
      check(name + " 的 input.ahua 与语料逐字节相同", sha(fs.readFileSync(path.join(D, c.files.input))), c.corpus_sha256);
    }
    if (c.kind === "project") {
      const ir = JSON.parse(fs.readFileSync(path.join(D, c.files.input), "utf8"));
      check(name + " 的夹具图合不合 schema 与台账一致", validate(sreg, "urn:ahua:schema:ahuair:v0", ir).valid, c.schema_valid);
    }
  }
}

// —— 1. 能抓错：反例逐条钉码、落点与 message 片段 ——
for (const [name, c] of Object.entries(meta.cases)) {
  const wantText = c.expect.filter((w) => w.code.startsWith("E_TEXT_"));
  if (c.expect_no_text_codes) {
    const x = run(c, c.files.input);
    assertEnvelope(name, x);
    const e = errs(x);
    check(name + " 一支 E_TEXT_* 都不发（形状问题归 C1）", e.filter((d) => d.code.startsWith("E_TEXT_")).length, 0);
    check(name + " 的码全落在 C1 码集里且至少一条", e.length > 0 && e.every((d) => c.expect_codes_prefix.includes(d.code)), true);
    check(name + " 退出码 1", x.exit, 1);
    continue;
  }
  if (!c.expect.length && !(c.expect_other_codes || []).length) continue;
  const x = run(c, c.files.input);
  assertEnvelope(name, x);
  const e = errs(x);
  check(name + " 的 error 码集合与期望一致", codesOf(e), c.expect.map((w) => w.code).concat(c.expect_other_codes || []).sort().join(","));
  c.expect.forEach((w, i) => {
    const hit = e.filter((d) => d.code === w.code);
    check(name + " 第 " + (i + 1) + " 支 " + w.code + " 出现", hit.length >= 1, true);
    if (w.path) check(name + " " + w.code + " 落在 " + w.path, hit.some((d) => d.path === w.path), true);
    if (w.must_contain) check(name + " " + w.code + " 的 message 含期望片段", hit.some((d) => d.message.includes(w.must_contain)), true);
    if (w.recorded_actual) check(name + " " + w.code + " 的 actual 未漂移", hit.some((d) => String(d.actual).includes(w.recorded_actual)), true);
  });
  check(name + " 退出码 " + c.expect_exit, x.exit, c.expect_exit);
  if (wantText.length) check(name + " 拒绝时不落投影件", fs.existsSync(path.join(tmp, name + ".ahua")), false);
}

// —— 2. 不误抓：往返向量与投影正向零诊断，且 A5 恒等成立 ——
for (const [name, c] of Object.entries(meta.cases)) {
  if (c.kind === "roundtrip") {
    const x = run(c, c.files.input, name);
    assertEnvelope(name, x);
    check(name + " 文本层零诊断", errs(x).filter((d) => d.code.startsWith("E_TEXT_")).length, 0);
    check(name + " 退出码 " + c.expect_exit, x.exit, c.expect_exit);
    check(name + " 的码只可能是台账里那几支图层码", errs(x).every((d) => (c.expect_other_codes || []).includes(d.code)), true);
    check(name + " 规范化根哈希与台账一致", x.env && x.env.base, c.expect_base);
    const got = fs.readFileSync(path.join(tmp, name + ".ahua"));
    check(name + " 现件投影与夹具投影逐字节相同", sha(got), sha(fs.readFileSync(path.join(D, c.files.projected))));
    check(name + " 投影件字节哈希与台账一致", sha(got), c.expect_projected_sha256);
    check(name + " 现件绑定表与夹具逐字节相同",
      sha(fs.readFileSync(path.join(tmp, name + ".binding.json"))), sha(fs.readFileSync(path.join(D, c.files.binding))));
    const txt = got.toString("utf8");
    for (const d of c.decls) {
      const kw = d.split(" ")[0];
      check(name + " 投影件里有 " + d + " 的声明", new RegExp("^" + kw + " " + d.slice(kw.length + 1) + "(\\s|\\{|\\()", "m").test(txt), true);
    }
    // A5 的另一半：投影件再走一次 文本 → IR → 文本，根哈希与文本都不变
    const y = cli(["text", "roundtrip", path.join(tmp, name + ".ahua"), "--text-out", path.join(tmp, name + ".re.ahua")]);
    check(name + " 的投影件再往返根哈希不变", y.env && y.env.base, c.expect_base);
    check(name + " 的投影件再往返文本不变", sha(fs.readFileSync(path.join(tmp, name + ".re.ahua"))), sha(got));
  }
  if (c.kind === "project" && !c.expect.length && !c.expect_no_text_codes) {
    const x = run(c, c.files.input, name);
    assertEnvelope(name, x);
    check(name + " 投影正向零诊断", errs(x).length, 0);
    check(name + " 退出码 0", x.exit, 0);
    const got = fs.readFileSync(path.join(tmp, name + ".ahua"));
    if (c.files.projected) check(name + " 现件投影与夹具一致", sha(got), sha(fs.readFileSync(path.join(D, c.files.projected))));
    // 投影件再走一次往返：号位由夹具那份绑定表决定（无名字种类只能靠绑定表得名），
    // 所以这里必须带上 --binding，否则比的是两张不同的图。
    const y = cli(["text", "roundtrip", path.join(tmp, name + ".ahua"), "--binding", path.join(D, c.files.binding),
      "--text-out", path.join(tmp, name + ".re.ahua")]);
    check(name + " 的投影件再往返根哈希等于 project 模式的 base", y.env && y.env.base, x.env.base);
  }
}

// —— 3. 反向钉：把缺陷改回去，钉住的那支码即消失 ——
{
  let fixed = 0;
  for (const [name, c] of Object.entries(meta.cases)) {
    if (!c.fix_file) continue;
    fixed++;
    const file = path.join(D, c.fix_file);
    check(name + " 的 fix 件在盘上", fs.existsSync(file), true);
    const args = ["text", modeOf(c.kind), file];
    // 解析例的 fix 文本自带名字，无须绑定表；只有台账里点名了绑定表（fixBindingSelf 那几例）才带上。
    const fb = c.fix_binding || c.files.binding;
    if (c.kind !== "roundtrip" && fb) args.push("--binding", path.join(D, fb));
    const x = cli(args);
    check(name + " 改回去以后 E_TEXT_* 消失", errs(x).filter((d) => d.code.startsWith("E_TEXT_")).length, 0);
    check(name + " 的 fix 件只剩台账登记的图层码", codesOf(errs(x)), (c.fix_expect_codes || []).slice().sort().join(","));
    check(name + " 的 fix 件退出码 " + (c.fix_expect_codes.length ? 1 : 0), x.exit, c.fix_expect_codes.length ? 1 : 0);
  }
  check("带反向钉的用例数 >= 10", fixed >= 10, true);
}

// —— 4. 分层与 fail-closed：坏图不投影、语法没过不进 C1/C2 ——
{
  const badGraph = path.join(ROOT, "examples", "schema-v0", "graph.invalid-fact-field.ahuair.json");
  const bad = cli(["text", "project", badGraph]);
  check("坏图上的 project 退出码", bad.exit, 1);
  check("坏图的 project 报 C1 码", errs(bad).some((d) => /^(E_SCHEMA_MALFORMED|E_UNKNOWN_FIELD)/.test(d.code)), true);
  check("坏图时 stderr 声明拒绝投影", /拒绝在这张图上做 IR → 文本投影/.test(bad.stderr), true);
  check("坏图时不发 E_TEXT_* 码", errs(bad).every((d) => !d.code.startsWith("E_TEXT_")), true);
  const broken = cli(["text", "project", path.join(tmp, "definitely-not-here.json")]);
  check("读不到的图文件退出码 2", broken.exit, 2);
  const twoFiles = cli(["text", "parse", path.join(D, "case-pb-bad-version", "input.ahua"), path.join(D, "case-pb-bad-version", "input.ahua")]);
  check("一次只吃一个输入文件", twoFiles.exit, 2);
  const badMode = cli(["text", "translate", path.join(D, "case-pb-bad-version", "input.ahua")]);
  check("未知动作退出码 2", badMode.exit, 2);
  const docFlag = cli(["text", "parse", "--doc", "ahuair", path.join(D, "case-pb-bad-version", "input.ahua")]);
  check("text 不接受 --doc", docFlag.exit, 2);
  const syntax = cli(["text", "parse", path.join(D, "case-pb-missing-header", "input.ahua")]);
  check("文本层没过时 stderr 声明本次不含 C1/C2 判定", /本次不含 IR 的 schema 与 C2 判定/.test(syntax.stderr), true);
  check("文本层没过时只发文本层码", errs(syntax).every((d) => d.code.startsWith("E_TEXT_")), true);
  check("文本层没过时 fail-closed（诊断非空且退出码 1）", syntax.exit, 1);
  const unres = cli(["text", "parse", path.join(D, "case-pb-no-binding-mints", "input.ahua")]);
  check("未绑定名字的 parse 退出码 1", unres.exit, 1);
  check("未闭合的说明写在 stderr 而不是诊断里", /exit 1 说的是图不全/.test(unres.stderr), true);
  // 无诊断的 parse 正向：blob_external 的图本身闭合
  const ok = cli(["text", "parse", path.join(D, "case-rt-blob-external", "input.ahua")]);
  check("闭合文本的 parse 退出码 0", ok.exit, 0);
  check("闭合文本的 parse 零诊断", errs(ok).length, 0);
}

// —— 5. 确定性与铸造口径：同图重跑逐字节相同，MINT_SCHEME 的号位钉死 ——
{
  const c = meta.cases["rt-all-declarations"];
  const a = run(c, c.files.input, "d1");
  const b = run(c, c.files.input, "d2");
  check("两次 roundtrip 的 stdout 逐字节相同", a.stdout, b.stdout);
  check("两次 roundtrip 的投影件逐字节相同", sha(fs.readFileSync(path.join(tmp, "d1.ahua"))), sha(fs.readFileSync(path.join(tmp, "d2.ahua"))));
  check("两次 roundtrip 的绑定表逐字节相同", sha(fs.readFileSync(path.join(tmp, "d1.binding.json"))), sha(fs.readFileSync(path.join(tmp, "d2.binding.json"))));
  check("roundtrip 的 base 与台账一致", a.env.base, c.expect_base);
  const m = meta.cases["pb-no-binding-mints"].recorded_mint;
  const fresh = parseText(fs.readFileSync(path.join(D, meta.cases["pb-no-binding-mints"].files.input), "utf8"));
  check("不给绑定表时铸造出的图 id 口径不变", fresh.binding.graph, m.graph);
  check("未声明名进 *| 槽且号位不变", fresh.binding.names["*|hash_password"], m.hash_password);
  check("具名节点的号位不变", fresh.binding.names["Capability|cap_api"], m.cap_api);
  check("铸造出来的 id 都是 26 位 ULID", Object.values(fresh.binding.names).every((v) => /^[0-9A-Z]{26}$/.test(v)), true);
  check("未闭合名字逐条进 unresolved", fresh.unresolved.map((u) => u.name).join(","), "hash_password");
  check("绑定表键都是「种类|名字」形状", Object.keys(fresh.binding.names).every((k) => /^[A-Za-z*]+\|[a-z][A-Za-z0-9_.]*$/.test(k)), true);
}

// —— 6. 码表：11 支 E_TEXT_* 都登记在册且走共用白名单（归口待 PM 裁决）——
{
  const codes = cli(["codes"]);
  check("ahuav codes 退出码", codes.exit, 0);
  check("codes 零缺口", /缺口 0 个/.test(codes.stdout), true);
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "diagnostics.json"), "utf8"));
  const owner = new Map((reg.codes || []).map((d) => [d.code, d.owner]));
  for (const code of ["E_TEXT_SYNTAX", "E_TEXT_UNSUPPORTED_VERSION", "E_TEXT_BAD_ESCAPE", "E_TEXT_DUPLICATE_ITEM",
    "E_TEXT_POLICY_COUNT", "E_TEXT_NAME_REDEFINED", "E_TEXT_NAME_AMBIGUOUS", "E_TEXT_MISSING_CAPABILITY",
    "E_TEXT_BINDING_MALFORMED", "E_TEXT_BINDING_MISMATCH", "E_TEXT_UNPROJECTABLE"]) {
    check(code + " 已在注册表 " + reg.version + " 登记", owner.has(code), true);
    check(code + " 的注册表归口是 ahuac（ahuav 借用，待改判）", owner.get(code), "ahuac");
    check(code + " 在共用白名单待改归口名单里", new RegExp("共用白名单待改归口[^\\n]*" + code + "→ahuac").test(codes.stdout), true);
  }
  const used = new Set();
  for (const name of caseNames) for (const d of meta.cases[name].expect || []) used.add(d.code);
  check("台账里出现的每一支码都在注册表在册", [...used].every((code) => owner.has(code)), true);
  check("台账覆盖到全部 11 支 E_TEXT_*", [...used].filter((c) => c.startsWith("E_TEXT_")).length, 11);
}

const bad = results.filter((r) => !r.ok);
for (const r of bad) console.log(`不一致 ${r.name}: got=${r.got} want=${r.want}`);
console.log(`C8 文本层断言 ${results.length} 条，不一致 ${bad.length} 条`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(bad.length ? 1 : 0);
