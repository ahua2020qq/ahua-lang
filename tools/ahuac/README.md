# tools/ahuac — 规范化与三类哈希（参考实现）

> 状态：DRAFT，v0.2.0 · 许可 Apache-2.0 · 作者 `zcode-next-coding-coder`
> 规范是 `spec/canonicalization.md`。本目录是它的参考实现。两者不一致时以规范为准，并修实现。

v0.2.0 对应规范的修订 1（2026-12-19）。相对 v0.1.0：

- `base` 改为对"顶层 `nodes` 按 `id`、`edges` 按 `(from, to, kind)` 排序后"的图求值，书写次序不再影响 `base`。**v0.1.0 算出的 `base` 全部作废，必须重算。**
- `nodes` 里 `id` 重复，整份图拒绝（`E_GRAPH_DUPLICATE_NODE_ID`）。
- 测试向量换成 v2，v1 向量已删除。
- 修了 v0.1.0 的四处缺陷：经命令行读入的带 BOM 文件曾被悄悄接受（`TextDecoder` 默认去掉 BOM）；JSON 语法错误的诊断里 `actual` 是数字，不合 `ahuadiag` schema；无值开关会吞掉紧跟的参数；拒绝时写完标准错误就强制退出，输出走管道时在 Windows 上可能被截断。现在只设置退出码，让进程自己结束。
- 三类节点哈希的规则与标签没变。v1 向量里五个节点的十个哈希，在 v2 向量里逐位相同。

## 运行

需要 Node 24 或更高版本（原生类型剥离，不需要构建步骤）。没有运行时依赖。

```bash
node tools/ahuac/cli.ts <command> [options]
```

在任何工作目录下都可以运行，路径都相对于命令行给出的文件。

| 命令 | 作用 | 标准输出 |
| --- | --- | --- |
| `canonicalize --in <file.json> [--sort-graph] [--out <file>]` | 写出任意 JSON 文档的规范化字节（JCS）。加 `--sort-graph` 时，先把图的顶层 `nodes` 与 `edges` 排序（规范 §4），写出的字节取 SHA-256 就是 `base` | 规范化字节，末尾没有换行 |
| `hashes --graph <file.json>` | 图的 `base`，以及每个节点的 `semantic_hash` 与 `interface_closure_hash` | `{"base": …, "nodes": {"<id>": {"semantic_hash": …, "interface_closure_hash": …}}}` |
| `blob-hash --in <file>` | 任意文件的 `blob_hash` 与字节数 | `{"blob_hash": …, "size": …}` |
| `rehash-patch --graph <file.json> --patch <file.json> [--out <file>]` | 把补丁里已有的 `base` 与 `expect` 哈希改写成按当前图算出的值 | 改写后的补丁 JSON |
| `mint-id [--count <n>]` | 铸造 n 个 ULID | `{"ids": […]}` |

- 结果都是 JSON，UTF-8 无 BOM，换行只有 LF，末尾一个 LF。写文件时也是这个格式。
- 被拒绝时，标准错误输出一份诊断文档，形状同 `schema/ahuadiag.schema.json`，`tool.name` 为 `ahuac`；标准输出为空。
- 退出码：0 通过；1 被拒绝；2 用法错误。
- `--sort-graph` 是开关，不带值，放在 `--out` 前后都可以。

## 与 ahuav 的接口约定

- ahuav 按 `spec/canonicalization.md` 独立实现同一套规则，不导入本目录的代码。这是有意的，两个实现互为交叉检验。
- 交叉检验的办法：对 `tools/ahuac/tests/vectors/graph.v2.json` 与 `graph.v2.sorted.json`，两边算出的 `base` 必须相同，都是 `e3bc161d0862f69924baab9c4cc07e93827a8a655d23c189edbc688cda872b0b`；每个节点的两个哈希必须逐位相等。期望值在 `tools/ahuac/tests/vectors/expected.v2.json`，也印在规范 §8。
  - `graph.v2.json` 故意乱序书写，`graph.v2.sorted.json` 是它的排序孪生。两份图只差 `nodes` 与 `edges` 的次序。
- ahuav 如果选择调用 ahuac 而不是自己算，用 `hashes --graph`，只读标准输出里的 JSON，不要解析诊断文本。

## 给 guardian：重算 held-out 的 base 与 expect

规范修订 1 之后，所有 `base` 都变了。v1 冻结前算出的 `patch.base`、`expect.root_hash` 一律作废。

`rehash-patch` 只改写补丁里**已经有**的字段：顶层的 `base`，以及每个操作 `expect` 里的 `semantic_hash`、`interface_closure_hash`、`root_hash`。缺的字段保持缺失，所以"缺 `expect.interface_closure_hash`"这类负例不会被改坏。补丁的其他内容一律不动。图里 `id` 重复则拒绝，什么都不写。

```bash
node tools/ahuac/cli.ts rehash-patch --graph <case>/graph.json --patch <case>/patch.json --out <case>/patch.json
```

- `expect` 的两个节点哈希取自 `node` 指向的节点；没有 `node` 的操作取 `from`。
- 在副本上运行，确认无误后再落回夹具。`conformance/held-out/` 我不写，也不读。

## 目录

```
tools/ahuac/
  cli.ts                 命令行入口
  src/strict-json.ts     严格 JSON 读取：拒绝重复键、孤立代理项、非 NFC 字符串等
  src/jcs.ts             JCS（RFC 8785）规范化
  src/hash.ts            orderGraph、base、semantic_hash、interface_closure_hash、rehashPatch
  src/ids.ts             ULID 铸造
  src/diag.ts            诊断文档的形状
  tests/core.test.ts     解析、JCS、ULID、哈希的性质测试
  tests/vectors.test.ts  规范里的测试向量与改动向量
  tests/cli.test.ts      命令行：输出格式、退出码、诊断文档
  tests/vectors/         graph.v2.json、graph.v2.sorted.json、expected.v2.json
  tsconfig.json          tsc --noEmit 用
  package.json           只有 "type": "module"，没有依赖
```

`src/hash.ts` 可以作为模块被别的工具导入：`graphBase`、`nodeHashes`、`semanticView`、`interfaceView`、`orderGraph`、`rehashPatch`、`blobHash`。

## ahuac 会发出的诊断码

这些码都登记在 `schema/diagnostics.json`（`owner` 为 `ahuac`）。前七个属于 `schema/README.md` 规则 10 的解析层。

| 码 | 含义 |
| --- | --- |
| `E_JSON_MALFORMED` | 不是合法 JSON：语法错误、BOM、末尾多余内容、空输入 |
| `E_JSON_DUPLICATE_KEY` | 同一个对象里有重复的键 |
| `E_JSON_INVALID_STRING` | 孤立代理项、原始控制字符、非法转义、输入不是合法 UTF-8 |
| `E_JSON_DEPTH_EXCEEDED` | 嵌套超过 64 层 |
| `E_JSON_NUMBER_INVALID` | 数值超出双精度范围 |
| `E_JSON_NON_NFC` | 字符串不是 NFC |
| `E_JSON_UNSUPPORTED_VALUE` | 没有规范化形式的值（undefined、bigint 等） |
| `E_GRAPH_MALFORMED` | 图没有可供排序或定位的字段：不是对象、没有 `nodes` 数组、节点没有字符串 `id`、`edges` 不是数组、边缺 `from`、`to` 或 `kind` |
| `E_GRAPH_DUPLICATE_NODE_ID` | 两个节点同一个 `id`，整份图拒绝 |
| `E_GRAPH_REF_UNRESOLVED` | 算哈希时引用了图里不存在的节点 |
| `E_GRAPH_DEPENDENCY_CYCLE` | `depends` 成环 |
| `E_BLOB_MISSING` | 实现引用没有 blob 哈希 |
| `E_PATCH_MALFORMED` | 补丁不是一个 JSON 对象 |
| `E_INPUT_UNREADABLE` | 输入文件读不到 |

ahuac 不做 schema 校验。`id` 是不是 ULID、`kind` 在不在枚举里、`edges` 与 `depends` 是否一致，这些由 ahuav 检查。

## 测试与类型检查

```bash
node --test tools/ahuac/tests/core.test.ts tools/ahuac/tests/vectors.test.ts tools/ahuac/tests/cli.test.ts
tsc -p tools/ahuac/tsconfig.json          # noEmit，erasableSyntaxOnly，需要 @types/node
```

2026-12-19 实测：28 个测试全部通过；TypeScript 7.1.2 的 `tsc --noEmit` 退出码 0；15 条拒绝路径的诊断文档都通过 `ahuadiag` schema，发出的 12 个码全部已登记；JCS 与参考实现（npm `canonicalize` 5.1.0）在 5 万份随机文档上逐字节一致。

## 尚未实现

- `.ahua` 文本的解析与投影（T05 的后半）。
- 实现的宿主语言规范化摘要（规范 v0.1）。v0 把实现的 blob 哈希原样算进 `semantic_hash`，所以只改格式或注释也会改 `semantic_hash`。见规范 §9。
