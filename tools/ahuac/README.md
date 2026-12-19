# tools/ahuac — 规范化、三类哈希与 0.1 文本（参考实现）

> 状态：DRAFT，v0.2.0 · 许可 Apache-2.0 · 作者 `zcode-next-coding-coder`
> 规范是 `spec/canonicalization.md`（哈希）与 `spec/0.1-core.md`（文本）。本目录是它们的参考实现。两者不一致时以规范为准，并修实现。

v0.2.0 对应规范的修订 1（2026-12-19）。相对 v0.1.0：

- `base` 改为对"顶层 `nodes` 按 `id`、`edges` 按 `(from, to, kind)` 排序后"的图求值，书写次序不再影响 `base`。**v0.1.0 算出的 `base` 全部作废，必须重算。**
- `nodes` 里 `id` 重复，整份图拒绝（`E_GRAPH_DUPLICATE_NODE_ID`）。
- 测试向量换成 v2，v1 向量已删除。
- 修了 v0.1.0 的四处缺陷：经命令行读入的带 BOM 文件曾被悄悄接受（`TextDecoder` 默认去掉 BOM）；JSON 语法错误的诊断里 `actual` 是数字，不合 `ahuadiag` schema；无值开关会吞掉紧跟的参数；拒绝时写完标准错误就强制退出，输出走管道时在 Windows 上可能被截断。现在只设置退出码，让进程自己结束。
- 三类节点哈希的规则与标签没变。v1 向量里五个节点的十个哈希，在 v2 向量里逐位相同。

2026-12-19 增补 `tools/ahuac/text/`：`.ahua` 文本的读入与写回（见下面"0.1 文本"一节）。文本工具在 0.2.0 内交付，版本号没有动。作为 v2 冻结依据的文件逐字节未变：`cli.ts`、`src/hash.ts`、`src/jcs.ts`、`src/strict-json.ts`、`src/diag.ts`、三份 v2 向量。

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

## 0.1 文本：读入与写回

`tools/ahuac/text/` 把 `spec/grammar/ahua-0.1.pegjs` 逐条转写成一个不依赖外部库的解析器，再按 `spec/0.1-core.md` §8 把名字绑成 ULID；反方向把图写回文本。

```bash
node tools/ahuac/text/cli.ts parse --in <file.ahua> [--binding <file.json>] [--out <file>]
node tools/ahuac/text/cli.ts project --graph <file.json> [--binding <file.json>] [--out <file>]
```

| 命令 | 作用 | 标准输出 |
| --- | --- | --- |
| `parse --in <file.ahua> [--binding <file.json>] [--out <file>]` | 读入文本。给 `--binding`（一次读入写出的绑定）时，同名得到同一个 ULID | `{"ahua_text": "0.1", "text_sha256": …, "base": …, "graph": {…}, "binding": {"graph": …, "names": {…}}, "unresolved": […]}` |
| `project --graph <file.json> [--binding <file.json>] [--out <file>]` | 把图写回文本。给 `--binding` 时用原来的名字；不给时，自带 `name` 的节点用 `name`，其余节点用 `<kind>_<id>` | 文本，UTF-8，换行只有 LF，文件以一个 LF 结尾 |

约定同上：JSON 结果、诊断文档（`tool.name` 为 `ahuac`）、退出码。`parse` 结果里的 `base` 是所得图的规范图哈希，同时是"这张图有规范化形式"的检查。

规则与边界：

- **名字按引用位置的种类解析。** 每个引用位置都有固定的允许种类（`spec/0.1-core.md` §8 第 1 条的表）：变换的 `contract` 只能是 Contract，`stat` 的 `metric` 只能是 Metric，`target`、`candidates`、`merge` 的 `targets`、`depends` 与边的 `from` 端只能是 Transform，等等。唯一开放给多个种类的是边的 `to` 端：它可以指向任意节点，但不取 `from` 端已经指向的节点。所以契约与变换可以同名：§9 示例里 `accepts get_user` 是契约，`target get_user` 是变换，`edge from get_user to get_user` 从变换到契约。恰好找到一个就用它；一个也没有，绑一个新的 ULID 并列入 `unresolved`，由验证器裁决；`to` 端找到两个以上，拒绝（`E_TEXT_NAME_AMBIGUOUS`），不猜。
- **绑定表。** `binding.names` 的键是 `种类|名字`（授权是 `Grant|名字`，引用了未声明名字的位置是 `*|名字`），值是 ULID；`binding.graph` 是图自己的 ULID。名字只存在绑定表里：IR 里不带 `name` 的五种节点（Hypothesis、Counterexample、Obligation、CandidateSet、Merge）和授权，`project` 时靠绑定表找回名字。同一个文本配同一个绑定表，读出的 IR 逐字节相同；重读时沿用已有的 ULID，新名字的 ULID 按首次出现的顺序铸造。
- **投影不丢东西。** 0.1 文本写不出来的 IR 一律拒绝（`E_TEXT_UNPROJECTABLE`）：`stat`、`budget` 条款上的 `note`，图级 `note`，三元及以上的 `and`，名为 `true`、`false` 的引用，没有对应声明的节点种类，以 `;` 结尾而后面还有别的记号的 URL，等等。写出的文本在返回之前会按它自己的绑定读回来；读不回来，或读回的图哈希与原图不同，同样拒绝，诊断的 `path` 指向第一处差异。不静默丢弃任何字段。
- **A5**（`spec/0.1-core.md` §8 第 4 条）：对任一合法文本 T，`IR(T)` 写回文本再读入，规范图哈希不变。向量 `tests/vectors/text.v2.json` 记着 `conformance/corpus/text/valid/all_declarations.ahua` 在确定性 id 下的整张图、绑定与 `base`，`all_declarations.projected.ahua` 把版式冻结；同一份向量还冻结了 `spec/0.1-core.md` §9 示例的图哈希与投影文本（`permission_api.projected.ahua`）。
- **字符串转义恰有五种。** `\"`、`\\`、`\n`、`\r`、`\t`（§4）。反斜杠后接别的字符一律拒绝（`E_TEXT_BAD_ESCAPE`），`path` 指向那个反斜杠。注释里的反斜杠不算。
- **`true`、`false` 是字面量。** 文法先于名字尝试它们，所以 `true(x)`、`true.x` 不是文本（`E_TEXT_SYNTAX`）。
- **变换必须绑定 capability。** 没有 `capability` 行的变换拒绝（`E_TEXT_MISSING_CAPABILITY`）：IR schema 里它是必填的。
- **URL 路径里的 `;`。** 允许，与 IR 的 URL 模式一致。后接空白、`}` 或文件末尾的 `;` 是条目的结束符，不属于 URL。所以以 `;` 结尾、后面还有别的记号的 URL 写不出来（例如套件行 `… external https://example.org/a; oracle true;`），投影器对它拒绝。
- **不做的事。** 不做 schema 校验，不查日历日期，不查引用种类是否恰当，这些归 ahuav。带未解析引用的图可以算 `base`，但节点哈希会被拒绝（`E_GRAPH_REF_UNRESOLVED`）。

## 2026-12-19 裁定落地

文本工具交付后 PM 裁定八项（总线消息 `m-ef9e09441e85`），都已落到规范与实现：

| 裁定 | 落在哪 |
| --- | --- |
| 1 同名跨种类：名字按声明种类作用域唯一，引用位置按允许种类解析 | `spec/0.1-core.md` §8 第 1 条；解析器每个引用位置的允许种类表。§9 示例无需改名，整份读通 |
| 2 `true`、`false` 是字面量，以 §7 为准 | 文法 `atom` 的顺序；语料 `invalid/boolean-called.ahua`、`valid/operator_symbols.ahua` |
| 3 `stat`、`budget` 的 `note` | 文本不表达；IR 字段保持可选；投影器遇到即 `E_TEXT_UNPROJECTABLE` |
| 4 变换的 `capability` | 文法读得通，解析层拒绝：`E_TEXT_MISSING_CAPABILITY`；§6 措辞改为"未绑定 capability 的变换不合法" |
| 5 URL 路径允许 `;` | 文法 `url`；语料 `valid/url-semicolon.ahua` |
| 6 名字只存在绑定表里 | §8 第 1 条写明绑定表与它的确定性、稳定性 |
| 7 字符串转义冻结为五种，未知转义拒绝 | 文法 `string`；解析层 `E_TEXT_BAD_ESCAPE`；语料 `valid/string-escapes.ahua`、`invalid/string-escape-unknown.ahua` |
| 8 版本号保持 `ahuac 0.2.0` | 本文；`spec/canonicalization.md` §10 的旧哈希按冻结不动 |

交叉核对顺带修掉一处与裁定无关的文法缺陷：闭合 `)`、`>`、`}` 之前原先不允许空白与注释（文法四处、解析器一处），语料 `valid/delimiter-space.ahua` 覆盖。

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
  cli.ts                 命令行入口：规范化与哈希
  src/strict-json.ts     严格 JSON 读取：拒绝重复键、孤立代理项、非 NFC 字符串等
  src/jcs.ts             JCS（RFC 8785）规范化
  src/hash.ts            orderGraph、base、semantic_hash、interface_closure_hash、rehashPatch
  src/ids.ts             ULID 铸造
  src/diag.ts            诊断文档的形状
  text/peg.ts            小型 PEG 组合子库：有序选择、回溯、`!` 的语义与 Peggy 一致
  text/parse.ts          0.1 文本 → IR：文法逐条转写，名字绑成 ULID
  text/project.ts        IR → 0.1 文本，写出的文本读回自检
  text/cli.ts            命令行入口：parse、project
  text/tsconfig.json     文本工具单独做类型检查用
  tests/core.test.ts     解析、JCS、ULID、哈希的性质测试
  tests/vectors.test.ts  规范里的测试向量与改动向量
  tests/cli.test.ts      命令行：输出格式、退出码、诊断文档
  tests/text.test.ts     文本：语料、A5 向量、映射、每个拒绝码、投影拒绝、与 Peggy 的交叉核对
  tests/text-leak.ts     检查"读进来的值一个没丢"
  tests/vectors/         graph.v2.json、graph.v2.sorted.json、expected.v2.json；text.v2.json、all_declarations.projected.ahua、permission_api.projected.ahua
  tsconfig.json          tsc --noEmit 用
  package.json           只有 "type": "module"，没有依赖
```

`src/hash.ts` 可以作为模块被别的工具导入：`graphBase`、`nodeHashes`、`semanticView`、`interfaceView`、`orderGraph`、`rehashPatch`、`blobHash`。`text/parse.ts` 导出 `parseText`、`TextError`、`TEXT_VERSION`，`text/project.ts` 导出 `printExpr`、`projectText`。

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

文本工具（`tools/ahuac/text/`）另外发出十一个：

| 码 | 含义 |
| --- | --- |
| `E_TEXT_SYNTAX` | 不是 0.1 文本，不合 `spec/grammar/ahua-0.1.pegjs`。`path` 是 `/offset/<n>`，消息说明该处期望什么。BOM 不算空白，被拒；调用字面量（`true(x)`）也是它 |
| `E_TEXT_UNSUPPORTED_VERSION` | 文件头的版本不是 `0.1`，唯一映射到 IR 0.2 的文本版本 |
| `E_TEXT_DUPLICATE_ITEM` | 只能写一次的条目在同一个块里写了两次，比如 intent 里两行 `goal` |
| `E_TEXT_NAME_REDEFINED` | 同一种类的两个声明同名。名字在同一种类内唯一；契约与变换可以同名 |
| `E_TEXT_NAME_AMBIGUOUS` | 边的 `to` 端的引用名匹配到两个以上不同种类的声明。这是唯一开放给多个种类的位置，文本没说是哪一个。拒绝而不猜；消息按声明次序列出它们，`path` 指向那条 `edge` |
| `E_TEXT_POLICY_COUNT` | 文件不是恰好一个 `policy` 声明 |
| `E_TEXT_MISSING_CAPABILITY` | 变换没有 `capability` 行。IR 里 capability 必填，所以这种变换不合法；`path` 指向那条 `transform` 声明 |
| `E_TEXT_BAD_ESCAPE` | 字符串里出现五种（`\"` `\\` `\n` `\r` `\t`）之外的转义。`path` 指向那个反斜杠 |
| `E_TEXT_BINDING_MISMATCH` | 绑定对不上：两个名字绑到同一个 id，一个 id 既是图的 id 又是某名字的 id，或新铸的 id 已经在绑定里 |
| `E_TEXT_BINDING_MALFORMED` | 绑定不是绑定：不是"带 `graph` ULID 与 `names` 对象的对象"，或其中的 id 不是 ULID |
| `E_TEXT_UNPROJECTABLE` | 图没有 0.1 文本：文本写不出来的字段、没有对应声明的节点种类、不是名字的名字、名为 `true` 的引用、指向图外又没有名字的引用。写出的文本读不回来，或读回来与原图不同，也是它；后一种情况 `path` 是第一处差异的 JSON 指针 |

ahuac 不做 schema 校验。`id` 是不是 ULID、`kind` 在不在枚举里、`edges` 与 `depends` 是否一致，这些由 ahuav 检查。

## 测试与类型检查

```bash
node --test tools/ahuac/tests/core.test.ts tools/ahuac/tests/vectors.test.ts tools/ahuac/tests/cli.test.ts tools/ahuac/tests/text.test.ts
tsc -p tools/ahuac/tsconfig.json          # noEmit，erasableSyntaxOnly，需要 @types/node
```

`text.test.ts` 最后一项拿规范文法交叉核对解析器，需要 Peggy 5.1.1：把 `NODE_PATH` 指向装有它的 `node_modules`。没有 Peggy 时这一项跳过，其余照跑。

2026-12-19 20:53 实测：56 个测试全部通过（文本 28 个，含与 Peggy 在 1600 个随机单点编辑上的逐个对账；另有各 6000 个的冒烟对账）；TypeScript 7.1.2 的 `tsc --noEmit` 退出码 0（`tsconfig.json` 与 `text/tsconfig.json` 各一次）；30 条拒绝路径（哈希层 15、文本 15）的诊断文档都通过 `ahuadiag` schema，发出的码全部已登记（注册表 `0.0.8-seed`，81 个，其中 `E_TEXT_*` 11 个）；JCS 与参考实现（npm `canonicalize` 5.1.0）在 5 万份随机文档上逐字节一致；文本语料 22/22。

## 尚未实现

- 实现的宿主语言规范化摘要（规范 v0.1）。v0 把实现的 blob 哈希原样算进 `semantic_hash`，所以只改格式或注释也会改 `semantic_hash`。见规范 §9。
