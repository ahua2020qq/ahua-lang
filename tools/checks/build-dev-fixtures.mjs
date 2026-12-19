#!/usr/bin/env node
// Ahua T09：dev 夹具生成器（确定性）——把夹具内容与哈希一起算出来，避免手写哈希与内容漂移。
// 只生成 conformance/dev/ 下的自测夹具；这些夹具仅供检查器/实现自证用，不是门禁集（门禁集 held-out 由 guardian 主写并冻结，实现方不得修改）。
// 用法：node tools/checks/build-dev-fixtures.mjs
// 退出码：0 = 生成完成
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const DEV = path.join(ROOT, "conformance", "dev");
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
function w(rel, content) {
  const p = path.join(DEV, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content.endsWith("\n") ? content : content + "\n");
  return p;
}
function stat(rel) {
  const b = fs.readFileSync(path.join(DEV, rel));
  const s = b.toString("utf8");
  let cp = 0; for (const _ of s) cp++;
  return { sha256: crypto.createHash("sha256").update(b).digest("hex"), bytes: b.length, codepoints: cp, utf16_units: s.length, LF_count: (s.match(/\n/g) || []).length };
}
const row = (file, m) => `| \`${file}\` | \`${m.sha256}\` | ${m.bytes} | ${m.codepoints} | ${m.utf16_units} | ${m.LF_count} |`;
const LEDGER_HEADER = `# 台账（夹具）\n\n口径：\`sha256 | bytes | codepoints | utf16_units | LF_count\`。\n\n| 文件 | sha256 | bytes | codepoints | utf16_units | LF_count |\n| --- | --- | ---: | ---: | ---: | ---: |\n`;

for (const d of ["ref", "ledger", "peg"]) rm(path.join(DEV, d));

// ---------- ① 规范内部引用完整率夹具 ----------
const RULES_DEFINED = `# 诊断码与规则注册表（夹具 A：完整）\n\n## 诊断码注册表\n\n- \`E_PATCH_BASE_MISMATCH\` — 补丁 base 哈希与目标当前哈希不符。\n- \`E_TARGET_ABSENT\` — 补丁目标节点 ID 不存在。\n- \`E_ROLE_UNAUTHORIZED\` — 签名角色不在授权槽位表内。\n- \`E_EVIDENCE_REPLAY\` — 证据绑定的 subject hash 与被验对象不符（旧证据重放）。\n\n## 检查项\n\n- \`C1\` — schema 合法、未知字段拒绝。\n- \`C2\` — 节点 ID 唯一、补丁目标存在、补丁最小性。\n- \`C5\` — secret 污点流未脱敏跨界。\n`;
const RULES_REFS = `# 引用方（夹具 A：所有引用都有定义）\n\n合并前须过 C1、C2、C5；命中 \`E_PATCH_BASE_MISMATCH\` 即拒；\`E_ROLE_UNAUTHORIZED\` 与 \`E_EVIDENCE_REPLAY\` 属策略类，零容忍。\n`;
w("ref/pass/rules.md", RULES_DEFINED);
w("ref/pass/references.md", RULES_REFS);

w("ref/undef-code/rules.md", RULES_DEFINED);
w("ref/undef-code/spec.md", `# 引用了未注册诊断码\n\n冲突时返回 \`E_PATCH_CONFLICT\`；谓词未绑定时返回 \`E_UNBOUND_IN_PREDICATE\`。\n另见 E_PATCH_CONFLICT 的处理流程。\n`);
w("ref/undef-code/prose-registry.md", `# 诊断码注册表（夹具 A：散文正文，无登记行）\n\n本文件标题命中注册表口径，但正文是散文、没有列表/表格形状的登记行，因此其中的引用不得被免检为定义。\n\n命中 \`E_UNDECLINED_FALLBACK\` 时应拒绝合并。\n`);
w("ref/undef-symbol/spec.md", `# 引用了未声明符号\n\n本方案要求 C42 与 C99 同时通过，回退链见 C7。\n`);
w("ref/range-spec/spec.md", `# 区间引用\n\n门禁须过 C1–C8（端点展开为 C1、C8）。另见 M1–M3。\n`);
w("ref/range-spec/rules.md", `# 检查项与指标表\n\n## 检查项\n\n- \`C1\` — schema 合法。\n- \`C8\` — 补丁最小性。\n\n## 指标\n\n- \`M1\` — 规范自洽。\n- \`M3\` — 诊断修复。\n`);
w("ref/missing-production/spec.md", `# 文法缺产生式\n\n\`\`\`peg\nnode <- kind ident body\nkind <- [a-z]+\n\`\`\`\n`);
w("ref/deferred-ok/spec.md", `# 文法完整（deferred 显式标记）\n\n\`\`\`peg\nnode <- kind ident body\nkind <- [a-z]+\nident <- [a-zA-Z_][a-zA-Z0-9_]*\n# deferred: body — 实现体留在宿主语言 blob，0.2 定形\n\`\`\`\n`);
w("ref/deferred-no-reason/spec.md", `# deferred 无理由\n\n\`\`\`peg\nnode <- kind impl\nkind <- [a-z]+\n# deferred: impl\n\`\`\`\n`);
w("ref/unreachable/spec.md", `# 存在死产生式\n\n\`\`\`peg\n# start: node\nnode <- kind\nkind <- [a-z]+\ndangling <- [0-9]+\n\`\`\`\n`);
w("ref/dup-production/spec.md", `# 文法重复产生式\n\n\`\`\`peg\nnode <- kind\nnode <- ident\nkind <- [a-z]+\nident <- [a-zA-Z_]+\n\`\`\`\n`);

// ---------- ①b 诊断码注册表（.json 权威源）夹具 ----------
const REG_DOC = { registry: "fixture.diagnostics", version: "0", pattern: "^E_[A-Z][A-Z0-9_]*$", codes: [
  { code: "E_FOO_MISSING", description: "夹具码：引用了缺失对象。" },
  { code: "E_BAR_STALE", description: "夹具码：证据已过期。" },
] };
w("ref/registry-pass/diagnostics.json", JSON.stringify(REG_DOC, null, 2));
w("ref/registry-pass/spec.md", `# 引用注册表中的码\n\n冲突时返回 \`E_FOO_MISSING\`；证据过期时返回 \`E_BAR_STALE\`。\n`);
w("ref/registry-reject/diagnostics.json", JSON.stringify(REG_DOC, null, 2));
w("ref/registry-reject/spec.md", `# 引用了注册表里没有的码\n\n降级时返回 \`E_BAZ_UNREGISTERED\`。另见 E_BAZ_UNREGISTERED 的处理。\n`);
w("ref/registry-unparseable/diagnostics.json", `{ "registry": "fixture.diagnostics", "codes": [ {"code": "E_FOO_MISSING", }\n`);
w("ref/registry-unparseable/spec.md", `# 只有散文\n\n本夹具不含任何规范符号，用于钉住"注册表解析失败"这一条独立诊断。\n`);

// ---------- ①c Peggy 文法文件（.pegjs）通道夹具 ----------
// normative 文法 spec/grammar/ahua-0.1.pegjs 用的是"规则名行首无缩进 + 缩进 = / 分支"形状，
// 围栏内 EBNF 通道抓不到，故单开一条通道并用下面 6 个夹具三向钉住。
w("peg/pass/g.pegjs", `// peg 夹具：完整文法\nprogram\n  = item _ EOF\nitem        = "a" ident\nident       = [a-z]+\n_           = ws*\nws          = [ \\t]\nEOF         = !.\n`);
w("peg/undef/g.pegjs", `program\n  = item missing_nt\nitem        = "a"\n`);
w("peg/dup/g.pegjs", `program  = item\nitem     = "a"\nitem     = "b"\n`);
w("peg/unreachable/g.pegjs", `// start: program\nprogram  = item\nitem     = kind\nkind     = [a-z]+\ndangling = [0-9]+\n`);
w("peg/deferred/g.pegjs", `program\n  = item tail\nitem        = "a"\n// deferred: tail — 尾部语法 0.2 定形，先由宿主扩展承载\n`);
w("peg/deferred-noreason/g.pegjs", `program\n  = item tail\nitem        = "a"\n// deferred: tail\n`);
w("peg/empty/notes.pegjs", `// 只有注释，没有任何规则\n`);

// ---------- ② 台账核验夹具 ----------
for (const f of ["a.txt", "b.txt"]) w(`ledger/pass/files/${f}`, `${f} 夹具内容\n第二行\n`);
for (const caseDir of ["reject/hash-drift", "reject/missing-file", "reject/wrong-bytes", "reject/self-ref", "reject/legacy-caliber", "reject/excluded"]) {
  for (const f of ["a.txt", "b.txt"]) w(`ledger/${caseDir}/files/${f}`, `${f} 夹具内容\n第二行\n`);
}
w("ledger/reject/excluded/files/secret.txt", "门禁集替身夹具：按 --exclude 跳过，不读字节\n");
const mPassA = stat("ledger/pass/files/a.txt"), mPassB = stat("ledger/pass/files/b.txt");
w("ledger/pass/HASHES.md", LEDGER_HEADER + row("files/a.txt", mPassA) + "\n" + row("files/b.txt", mPassB) + "\n");

const driftB = { ...mPassB, sha256: crypto.createHash("sha256").update("被改过的内容").digest("hex") };
w("ledger/reject/hash-drift/HASHES.md", LEDGER_HEADER + row("files/a.txt", mPassA) + "\n" + row("files/b.txt", driftB) + "\n");
w("ledger/reject/missing-file/HASHES.md", LEDGER_HEADER + row("files/a.txt", mPassA) + "\n" + row("files/ghost.txt", mPassB) + "\n");
w("ledger/reject/wrong-bytes/HASHES.md", LEDGER_HEADER + row("files/a.txt", mPassA) + "\n" + `| \`files/b.txt\` | \`${mPassB.sha256}\` | ${mPassB.bytes + 7} | ${mPassB.codepoints} | ${mPassB.utf16_units} | ${mPassB.LF_count} |\n`);
w("ledger/reject/self-ref/HASHES.md", LEDGER_HEADER + row("files/a.txt", mPassA) + "\n" + row("HASHES.md", mPassA) + "\n");
w("ledger/reject/legacy-caliber/HASHES.md", `# 旧口径台账（夹具）\n\n口径：sha256 + bytes + 行数。\n\n| 文件 | sha256 | bytes | 行数 |\n| --- | --- | ---: | ---: |\n` + `| \`files/a.txt\` | \`${mPassA.sha256}\` | ${mPassA.bytes} | 99 |\n`);
const mSecret = stat("ledger/reject/excluded/files/secret.txt");
w("ledger/reject/excluded/HASHES.md", LEDGER_HEADER + row("files/a.txt", mPassA) + "\n" + row("files/b.txt", mPassB) + "\n" + row("files/secret.txt", mSecret) + "\n");

// ---------- ③ 清单（与夹具同件生成，防止"夹具改了、期望没改"的漂移） ----------
const refCase = (id, dir, extra) => ({
  id, tool: "spec-ref-completeness",
  argv: [`conformance/dev/ref/${dir}`, "--strict", "--json", `tools/checks/out/fx-ref-${extra.out}.json`],
  expect_exit: extra.exit, expect_codes: extra.codes, expect_warns: extra.warns, forbid_codes: extra.forbid,
});
const ledCase = (id, dir, extra) => ({
  id, tool: "hash-ledger-audit",
  argv: [`conformance/dev/ledger/${dir}/HASHES.md`, "--root", `conformance/dev/ledger/${dir}`, "--json", `tools/checks/out/fx-led-${extra.out}.json`],
  expect_exit: extra.exit, expect_codes: extra.codes, expect_warns: extra.warns, forbid_codes: extra.forbid,
});
const pegCase = (id, dir, extra) => ({
  id, tool: "spec-ref-completeness",
  argv: [`conformance/dev/peg/${dir}`, "--strict", "--json", `tools/checks/out/fx-peg-${extra.out}.json`],
  expect_exit: extra.exit, expect_codes: extra.codes, expect_warns: extra.warns, forbid_codes: extra.forbid,
});
const manifest = {
  caliber: {
    判等: "exit code + FAIL 码集 + WARN 码集（各自排序去重，顺序无关），依 docs/tasks.md 交叉测试条",
    expect_exit: "0 = 无 FAIL；1 = 有 FAIL；工具自身错误为 2",
    expect_codes: "该用例的 FAIL 码集，须与实测 FAIL 集逐项相等（多出现也算失败）",
    expect_warns: "该用例的 WARN 码集，须与实测 WARN 集逐项相等；缺省＝不得出现任何 WARN",
    forbid_codes: "即使形状正确也不得出现的码（用于「不误抓」一侧的钉子）",
    artifact_check: "除 exit/码集外还须落盘的出件（相对仓库根）。执行器跑前先删同名残件，缺件即 FAIL——钉的是「开关代码写了但清单没落盘」这类结果件形状正确、出件却缺失的漏检。",
    清残件: "每个用例执行前删除本次将写的 --json 结果件与 artifact_check 件，避免上一轮残件把「工具没出件」伪装成通过。",
    通道: "spec-ref-completeness 三条通道：md/txt 符号引用、.pegjs/.peggy 文法（PEG-*）、带 registry 键的 json 诊断码注册表（REF-*REGISTRY*）；hash-ledger-audit 的 --exclude 用于跳过门禁集字节（LED-SKIP-EXCLUDED 钉住）",
    纪律: "本目录是 dev 自测夹具，不是门禁集。门禁集在 conformance/held-out/（guardian 主写、kimi/cubex 会签、冻结后实现方不得修改）。实现方（本席）不读 held-out 未冻结草稿：核验台账时对 conformance/held-out 一律 --exclude，被跳过的行记 L_TARGET_EXCLUDED，不算通过。",
  },
  cases: [
    refCase("REF-PASS-01", "pass", { out: "pass", exit: 0, codes: [], warns: [], forbid: ["E_REF_UNDEFINED_CODE", "E_REF_UNDEFINED_SYMBOL", "G_UNDECLARED_NONTERMINAL"] }),
    refCase("REF-PASS-RANGE", "range-spec", { out: "range", exit: 0, codes: [], warns: [], forbid: ["E_REF_UNDEFINED_SYMBOL"] }),
    // --list-md（PM m-d42c09fb761e 第 5 条的逐行清单开关）：开关取值若被当成扫描根目录 → "输入路径不存在" exit 2；
    // 清单件若没落盘 → artifact_check 失败。两条都能被本用例抓到，故它是开关类改动的回归钉。
    {
      id: "REF-PASS-LISTMD", tool: "spec-ref-completeness",
      argv: ["conformance/dev/ref/pass", "--strict", "--json", "tools/checks/out/fx-ref-listmd.json", "--list-md", "tools/checks/out/fx-ref-listmd.md"],
      expect_exit: 0, expect_codes: [], expect_warns: [],
      forbid_codes: ["E_REF_UNDEFINED_CODE", "E_REF_UNDEFINED_SYMBOL", "G_UNDECLARED_NONTERMINAL"],
      artifact_check: "tools/checks/out/fx-ref-listmd.md",
    },
    refCase("REF-REJECT-UNDEF-CODE", "undef-code", { out: "undefcode", exit: 1, codes: ["E_REF_UNDEFINED_CODE"], warns: [], forbid: [] }),
    refCase("REF-REJECT-UNDEF-SYMBOL", "undef-symbol", { out: "undefsym", exit: 1, codes: ["E_REF_UNDEFINED_SYMBOL"], warns: [], forbid: [] }),
    refCase("REF-REJECT-MISSING-PROD", "missing-production", { out: "missprod", exit: 1, codes: ["G_UNDECLARED_NONTERMINAL"], warns: [], forbid: ["G_UNREACHABLE_PRODUCTION"] }),
    refCase("REF-PASS-DEFERRED", "deferred-ok", { out: "deferred", exit: 0, codes: [], warns: [], forbid: ["G_UNDECLARED_NONTERMINAL", "G_UNREACHABLE_PRODUCTION"] }),
    refCase("REF-WARN-DEFERRED-NOREASON", "deferred-no-reason", { out: "deferrednr", exit: 0, codes: [], warns: ["G_DEFERRED_NO_REASON"], forbid: ["G_UNDECLARED_NONTERMINAL"] }),
    refCase("REF-WARN-UNREACHABLE", "unreachable", { out: "unreach", exit: 0, codes: [], warns: ["G_UNREACHABLE_PRODUCTION"], forbid: ["G_UNDECLARED_NONTERMINAL"] }),
    refCase("REF-REJECT-DUP-PROD", "dup-production", { out: "dupprod", exit: 1, codes: ["G_DUPLICATE_PRODUCTION"], warns: [], forbid: ["G_UNDECLARED_NONTERMINAL", "G_UNREACHABLE_PRODUCTION"] }),
    refCase("REF-PASS-REGISTRY", "registry-pass", { out: "regpass", exit: 0, codes: [], warns: [], forbid: ["E_REF_UNDEFINED_CODE", "R_REGISTRY_UNPARSEABLE", "R_REGISTRY_LINE_MISS"] }),
    refCase("REF-REJECT-NOT-IN-REGISTRY", "registry-reject", { out: "regreject", exit: 1, codes: ["E_REF_UNDEFINED_CODE"], warns: [], forbid: ["R_REGISTRY_UNPARSEABLE"] }),
    refCase("REF-REJECT-REGISTRY-BROKEN", "registry-unparseable", { out: "regbroken", exit: 1, codes: ["R_REGISTRY_UNPARSEABLE"], warns: [], forbid: ["E_REF_UNDEFINED_CODE"] }),
    pegCase("PEG-PASS", "pass", { out: "pass", exit: 0, codes: [], warns: [], forbid: ["G_UNDECLARED_NONTERMINAL", "G_UNREACHABLE_PRODUCTION", "G_EMPTY_GRAMMAR"] }),
    pegCase("PEG-REJECT-UNDEF", "undef", { out: "undef", exit: 1, codes: ["G_UNDECLARED_NONTERMINAL"], warns: [], forbid: ["G_UNREACHABLE_PRODUCTION", "G_DUPLICATE_PRODUCTION"] }),
    pegCase("PEG-REJECT-DUP", "dup", { out: "dup", exit: 1, codes: ["G_DUPLICATE_PRODUCTION"], warns: [], forbid: ["G_UNDECLARED_NONTERMINAL"] }),
    pegCase("PEG-WARN-UNREACHABLE", "unreachable", { out: "unreach", exit: 0, codes: [], warns: ["G_UNREACHABLE_PRODUCTION"], forbid: ["G_UNDECLARED_NONTERMINAL"] }),
    pegCase("PEG-PASS-DEFERRED", "deferred", { out: "deferred", exit: 0, codes: [], warns: [], forbid: ["G_UNDECLARED_NONTERMINAL", "G_DEFERRED_NO_REASON"] }),
    pegCase("PEG-WARN-DEFERRED-NOREASON", "deferred-noreason", { out: "deferrednr", exit: 0, codes: [], warns: ["G_DEFERRED_NO_REASON"], forbid: [] }),
    pegCase("PEG-WARN-EMPTY", "empty", { out: "empty", exit: 0, codes: [], warns: ["G_EMPTY_GRAMMAR"], forbid: [] }),
    ledCase("LED-PASS-01", "pass", { out: "pass", exit: 0, codes: [], warns: [], forbid: ["L_HASH_MISMATCH", "L_FILE_MISSING"] }),
    ledCase("LED-REJECT-HASH-DRIFT", "reject/hash-drift", { out: "drift", exit: 1, codes: ["L_HASH_MISMATCH"], warns: [], forbid: [] }),
    ledCase("LED-REJECT-MISSING-FILE", "reject/missing-file", { out: "missing", exit: 1, codes: ["L_FILE_MISSING"], warns: [], forbid: [] }),
    ledCase("LED-REJECT-WRONG-BYTES", "reject/wrong-bytes", { out: "bytes", exit: 1, codes: ["L_VALUE_MISMATCH"], warns: [], forbid: [] }),
    ledCase("LED-WARN-SELF-REF", "reject/self-ref", { out: "self", exit: 0, codes: [], warns: ["L_SELF_HASH_ROW"], forbid: ["L_HASH_MISMATCH"] }),
    ledCase("LED-REJECT-LEGACY-CALIBER", "reject/legacy-caliber", { out: "legacy", exit: 1, codes: ["L_LINES_MISMATCH"], warns: ["L_LINES_CONVENTION_UNDEFINED"], forbid: [] }),
    { id: "LED-SKIP-EXCLUDED", tool: "hash-ledger-audit",
      argv: ["conformance/dev/ledger/reject/excluded/HASHES.md", "--root", "conformance/dev/ledger/reject/excluded", "--exclude", "files/secret.txt", "--json", "tools/checks/out/fx-led-excluded.json"],
      expect_exit: 0, expect_codes: [], expect_warns: ["L_TARGET_EXCLUDED"], forbid_codes: ["L_HASH_MISMATCH", "L_FILE_MISSING"] },
  ],
  report_only: [
    { id: "REAL-DOCS-REF", tool: "spec-ref-completeness", argv: ["docs", "--json", "tools/checks/out/ref-docs.json"], note: "对现行 docs/ 的真实扫描：结果如实登记，不作为通过/失败判据" },
    { id: "REAL-SPEC-SCHEMA-REF", tool: "spec-ref-completeness", argv: ["spec", "schema", "docs", "--strict", "--json", "tools/checks/out/ref-spec-schema-docs.json"], note: "M1 文法+引用完整率的真实扫描面（含 spec/grammar/ahua-0.1.pegjs 与 schema/diagnostics.json）" },
    { id: "REAL-LEDGER", tool: "hash-ledger-audit", argv: ["docs/file-hashes-20261219.md", "--root", ".", "--exclude", "conformance/held-out", "--json", "tools/checks/out/ledger-audit.json"], note: "对现行 PM 台账的真实扫描；held-out 行按 --exclude 跳过并记 L_TARGET_EXCLUDED（不可评 ≠ 通过）" },
  ],
};
w("manifest.json", JSON.stringify(manifest, null, 2));

console.log("dev 夹具与清单已生成于", path.relative(ROOT, DEV).replace(/\\/g, "/"), "用例", manifest.cases.length, "个");
process.exit(0);
