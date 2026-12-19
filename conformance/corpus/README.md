# conformance/corpus/ — 规范语料（zcode 负责）

> 许可：语料文件 CC0-1.0；文法文件随规范为 CC-BY-4.0。本文 DRAFT。

## 作用与边界

- 本目录是**公开的规范语料**：规范示例与针对已知规则的合法、非法样例。任何人可读、可改（走评审）。
- 它不是门禁夹具。门禁夹具在 `conformance/held-out/`（guardian 主写、冻结签哈希，实现方不得读取未冻结草稿、不得修改）；实现方自测夹具在 `conformance/dev/`（qoder）。
- 语料通过不代表门禁通过：跨字段与语义规则由验证器检查，清单见 `schema/README.md`。

## 结构

```
conformance/corpus/
  README.md                    本文
  text/                        0.1 文本语料（.ahua）
    valid/permission_api.ahua  合法示例，与 spec/0.1-core.md 的唯一代码块逐字节一致
    valid/extension.ahua       同上，末尾多一条 extension 声明
    valid/all_declarations.ahua  每种声明、每个条目各写一次；tools/ahuac/text 的 A5 向量
    valid/blob_external.ahua   带 external URL（路径里有字母 s）的 blob 引用
    valid/function_type.ahua   函数类型的参数
    valid/operator_symbols.ahua  `!a`、`a&&b`、`a||b`；`true`、`false` 是字面量
    valid/string-escapes.ahua  字符串的五种转义
    valid/url-semicolon.ahua   URL 路径里的 `;`
    valid/delimiter-space.ahua 闭合 `}`、`)` 之前的空白与注释
    invalid/*.ahua             13 个非法样例
    MANIFEST.json              每个文件的期望结果与所考查的规则
    SHA256SUMS
  tools/check-text-corpus.mjs  dev 检查脚本（需 Peggy 5.x），非门禁实现
```

IR、补丁、诊断、上下文的 JSON 样例在 `examples/schema-v0/`（27 个，含 `MANIFEST.json` 与 `SHA256SUMS`），用 `examples/schema-v0/tools/gen-and-validate.mjs` 校验（需 ajv 8）。

## 运行

```bash
node conformance/corpus/tools/check-text-corpus.mjs        # 文本语料：合法必须解析，非法必须被拒
node examples/schema-v0/tools/gen-and-validate.mjs         # JSON 样例：按 MANIFEST 的期望结果对账
```

2026-12-19 20:50 实测：文本 22/22、JSON 27/27，退出码均为 0。

`extension` 的 id 有专用词法 `extension_id = [a-z0-9]+ ("-" [a-z0-9]+)*`，与 `schema/ahuair.schema.json` 里 `extensions[].id` 的 pattern 一致。2026-12-19 在长度不超过 4 的 2800 个候选 id 上核对过：文法与 pattern 的判定没有分歧。在此之前这条语句借用 `name`，会放行带下划线、大写或点的 id。

### 2026-12-19 文法修正

参考解析器 `tools/ahuac/text/` 开工时补了全覆盖样例 `all_declarations.ahua`，并与 Peggy 在两份合法样例各 4000 个随机单点编辑上逐个对账，文法由此暴露出六处缺陷，均已修正并各有一个样例：

| 缺陷 | 后果 | 样例 |
| --- | --- | --- |
| `url` 在字符类里写 `\s`；Peggy 把它读成字母 `s` | URL 路径里一出现 `s` 就被拒，空白反而放行 | `valid/blob_external.ahua` |
| `url` 的路径贪婪匹配且包含 `;` | `external` 后面只要带路径，分号就被吞掉，条目无法结束 | `valid/blob_external.ahua` |
| `type = type_ref / fn_type` | `fn` 也是合法的 `type_name`，函数类型永远匹配不到 | `valid/function_type.ahua` |
| `!idchar` 写在 `("not" / "!")`、`("and" / "&&")`、`("or" / "||")` 之后 | `!a`、`a&&b`、`a||b` 被拒，与 §7 不符 | `valid/operator_symbols.ahua` |
| `"poly"`、`"size"`、`"external"` 缺 `!idchar` | `{polyx}` 被读成效果变量 `x`，`size300` 被接受 | `invalid/poly-runon.ahua` |
| `metric_item` 含 `note` | IR 的 Metric 节点没有 note，写进去的内容无处安放 | `invalid/metric-note.ahua` |

### 2026-12-19 裁定落地

文本工具交付后 PM 裁定八项（总线消息 `m-ef9e09441e85`），落到文法与语料的是这五项：

| 变更 | 样例 |
| --- | --- |
| `atom` 里 `true`、`false` 先于名字尝试：它们是字面量（§7），不能被调用 | `invalid/boolean-called.ahua` |
| 字符串转义冻结为 `\"` `\\` `\n` `\r` `\t` 五种，其余转义一律非法 | `valid/string-escapes.ahua`、`invalid/string-escape-unknown.ahua` |
| URL 的路径允许 `;`（与 IR 的 URL 模式一致）；只有后接空白、`}` 或文件末尾的 `;` 才结束 URL | `valid/url-semicolon.ahua`（原先的负例 `invalid/url-semicolon.ahua` 删除） |
| 同名跨种类：引用处按该位置的允许种类解析（§8 第 1 条），§9 示例无需改名 | `valid/permission_api.ahua` 整份读通 |
| 闭合 `)`、`>`、`}` 之前允许空白与注释：文法四处、参考解析器一处原先拒绝，由两份合法样例各 6000 个随机单点编辑的对账发现 | `valid/delimiter-space.ahua` |

变换缺 `capability`（`E_TEXT_MISSING_CAPABILITY`）是参考解析层的拒绝，文法读得通，所以不是文法语料的负例；它由 `tools/ahuac/tests/text.test.ts` 覆盖。

`permission_api.ahua` 里 `get_user` 同时是契约与变换的名字：`accepts`、变换里的 `contract` 指契约，`target`、`candidates`、`merge` 的 `targets`、`depends` 与边的 `from` 端指变换，边的 `to` 端可指任意节点但不取 `from` 端已指的节点，所以 `edge from get_user to get_user` 落在契约上。A5 向量 `tools/ahuac/tests/vectors/text.v2.json` 同时冻结 `all_declarations.ahua` 的整图和这份示例的图哈希与投影文本。

仓库不自带依赖：先 `npm install --no-save peggy@5.1.1 ajv@8`，或把 `NODE_PATH` 指向已有的 `node_modules`。文本检查脚本缺依赖时退出码 2 并给出提示。

## 维护规则

1. **规范里的每个 `ahua` 代码块必须在语料里有一份逐字节相同的文件**；CI 对账。
2. **每个非法样例在 MANIFEST 里写明考查的规则**；修复缺陷时同步补一个当时会被误放行的负例（例：`graph.invalid-type-path.ahuair.json` 对应 `type_name` 分隔点未转义；`invalid/extension-underscore.ahua` 与 `invalid/extension-dotted.ahua` 对应 extension id 曾借用 `name` 词法）。
3. 语料文件不包含任何真实密钥、令牌、内部地址或个人信息；哈希一律用全零加序号的占位值。
4. 修改语料走评审并重算 `SHA256SUMS`；规范变更须同时更新语料与 MANIFEST。
