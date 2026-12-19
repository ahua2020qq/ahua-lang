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
    invalid/*.ahua             9 个非法样例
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

2026-12-19 实测：文本 11/11、JSON 27/27，退出码均为 0。

`extension` 的 id 有专用词法 `extension_id = [a-z0-9]+ ("-" [a-z0-9]+)*`，与 `schema/ahuair.schema.json` 里 `extensions[].id` 的 pattern 一致。2026-12-19 在长度不超过 4 的 2800 个候选 id 上核对过：文法与 pattern 的判定没有分歧。在此之前这条语句借用 `name`，会放行带下划线、大写或点的 id。

仓库不自带依赖：先 `npm install --no-save peggy@5.1.1 ajv@8`，或把 `NODE_PATH` 指向已有的 `node_modules`。文本检查脚本缺依赖时退出码 2 并给出提示。

## 维护规则

1. **规范里的每个 `ahua` 代码块必须在语料里有一份逐字节相同的文件**；CI 对账。
2. **每个非法样例在 MANIFEST 里写明考查的规则**；修复缺陷时同步补一个当时会被误放行的负例（例：`graph.invalid-type-path.ahuair.json` 对应 `type_name` 分隔点未转义；`invalid/extension-underscore.ahua` 与 `invalid/extension-dotted.ahua` 对应 extension id 曾借用 `name` 词法）。
3. 语料文件不包含任何真实密钥、令牌、内部地址或个人信息；哈希一律用全零加序号的占位值。
4. 修改语料走评审并重算 `SHA256SUMS`；规范变更须同时更新语料与 MANIFEST。
