# Ahua 规范化与哈希（v0，修订 1）

> 状态：DRAFT（参考算法。ahuav 按本文独立实现并交叉检验；guardian 用参考实现重算 held-out 的 `base` 与 `expect`）· 许可 CC-BY-4.0 · 作者 `zcode-next-coding-coder` · 2026-12-19
> 对应决策方案 v0.2 的 D2、D5，即 `spec/0.2-draft.md` §3 所指的规范化算法。
> 参考实现在 `tools/ahuac`（v0.2.0）。本文是规范，实现服从本文；两者不一致时以本文为准，并修实现。
>
> **修订 1**（2026-12-19。kimi m-f0ba01289d15；cubex m-4e6976737eb0、m-579de83d1b9c；PM m-b152bd3e22d9、m-30eff12cedb7）：
> 1. §5.1 的 `impl` 摘要公式改成与实现、向量一致的写法。算法没变，是原文写错了。
> 2. `base` 改为对"`nodes` 按 `id`、`edges` 按 `(from, to, kind)` 排序后"的图求值（§4.2）。**旧 `base` 算法与 v1 向量自本版起作废。**
> 3. 重复的节点 `id` 整份图拒绝（§3 第 7 条，`E_GRAPH_DUPLICATE_NODE_ID`）。
>
> 三类节点哈希的规则与标签都没有变。v1 向量里五个节点的十个哈希，在 v2 向量里逐位相同。

## 1. 范围与三条原则

本文定义四件事：严格 JSON 的输入规则、规范化字节、节点的规范化视图、三类哈希。字段含义仍以 `schema/` 为准。

1. **可独立复算。** 只依赖本文写明的规则，不依赖某个实现、某个运行环境或某个库。
2. **过度失效优于漏失效。** 拿不准的改动一律让哈希变。只在能明确证明语义不变的地方才让哈希不变。
3. **域标签带版本。** 每种节点摘要前面都有一个带版本号的标签。规则一变就换标签，新旧摘要不会相撞。

## 2. 记号

- `UTF-8(x)`：字符串的 UTF-8 字节。
- `SHA-256(b)`：字节串的 SHA-256，写成 64 位小写十六进制。
- `JCS(x)`：x 的规范化 JSON 文本，规则见 §4.1。
- `H(tag, x) = SHA-256(UTF-8(tag + "\n" + JCS(x)))`。x 先做 JCS。x 是字符串时，结果里带着 JSON 的两个引号。
- 实现的摘要不用 `H`。它是 `SHA-256(UTF-8("ahua-impl-v0\n" + blob_hash))`：`blob_hash` 是 64 位小写十六进制，原样接在标签后面，不加引号，也不做 JCS。这是全文唯一的例外，见 §5.1。
- 比较两个字符串：按 UTF-16 码元逐个比较，大小写敏感，与区域设置无关。

## 3. 严格 JSON 输入

任何图、补丁或账本记录在进入规范化之前，必须先通过下面六条。违反任何一条都整体拒绝，不猜测、不修补。拒绝时用括号里的码。

1. 字节必须是合法 UTF-8；文本是合法 JSON；开头没有 BOM；顶层值之后没有多余内容；空白只有空格、制表、LF、CR（`E_JSON_MALFORMED`）。
2. 同一个对象里没有重复的键。用不同转义写出的同名键也算重复，例如 `"a"` 与 `"\u0061"`（`E_JSON_DUPLICATE_KEY`）。
3. 字符串是合法的 Unicode：没有孤立的高位或低位代理项，原样写的和 `\u` 转义的都算；没有原始控制字符（小于 U+0020）；转义只有 `\"` `\\` `\/` `\b` `\f` `\n` `\r` `\t` `\uXXXX`（`E_JSON_INVALID_STRING`）。
4. 数值符合 JSON 文法 `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`，并且作为双精度数是有限的（`E_JSON_NUMBER_INVALID`）。
5. 数组与对象的嵌套不超过 64 层（`E_JSON_DEPTH_EXCEEDED`）。
6. 每个字符串都是 NFC（`E_JSON_NON_NFC`）。

数值的取值范围（±1e15、安全整数）属于 schema，由 ahuav 的 C1 检查，不在这一层。

对图另有两条。它们只保证图能被确定地排序和定位；字段是否齐全、取值是否合法，仍由 schema 和 ahuav 检查。

7. 顶层 `nodes` 里没有重复的 `id`。同一个 `id` 出现两次，整份图拒绝，既不取前一个，也不取后一个（`E_GRAPH_DUPLICATE_NODE_ID`）。
8. 图是 JSON 对象；`nodes` 是数组；每个节点是带字符串 `id` 的对象。`edges` 可以没有；有则必须是数组，每条边是带字符串 `from`、`to`、`kind` 的对象（`E_GRAPH_MALFORMED`）。

## 4. 规范化字节

### 4.1 JCS

采用 JCS，RFC 8785。为了能独立实现，逐条写明：

- 对象的键按 UTF-16 码元升序排列。`"10"` 排在 `"2"` 前面；补齐代理对的字符按其码元参与排序，所以 U+1F600 排在 U+FB33 前面。
- 字符串里只有 `"`、`\` 和控制字符被转义。控制字符用最短写法：`\b` `\f` `\n` `\r` `\t`，其余写成 `\u00XX`。非 ASCII 字符原样输出，不转义。
- 数值按 ECMAScript 的 `Number::toString`：能还原的最短十进制。绝对值在 10⁻⁶ 到 10²¹ 之间用小数点写法，否则用指数写法，指数里的加号要写、前导零不写。负零写成 `0`。
- 数组保持原顺序。没有空白。图根的 `nodes` 与 `edges` 是唯一的例外，见 §4.2。

### 4.2 图的次序

```
canonical_bytes(graph) = UTF-8(JCS(order_graph(graph)))
base = SHA-256(canonical_bytes(graph))
```

`order_graph(graph)` 只调换顶层两个数组的元素次序。节点与边的内容不动，其余数组一律保持原顺序，包括 `depends`、`allow`、`deny`。

- `nodes` 按 `id` 升序（§2 的字符串比较）。`id` 重复见 §3 第 7 条。
- `edges` 按 `(from, to, kind)` 升序：先比 `from`，相同再比 `to`，再相同比 `kind`。元组相同的重复边保留，次序保持原样。按 `schema/ahuair.schema.json`，一条边只有这三个字段，所以元组相同的边完全相同。
- 两处排序都是稳定的。
- 没有 `edges` 字段的图，排序后也没有，不补空数组。

`base` 覆盖整份文档，包括 `note`，但不再包括 `nodes` 与 `edges` 的书写次序。它与 `spec/0.2-draft.md` §3 的定义相同，没有域标签。

**旧算法作废。** 修订 1 之前是 `base = SHA-256(UTF-8(JCS(graph)))`，对 `nodes`、`edges` 的书写次序敏感。那套算法和它的向量（`graph.v1.json`，`base = 17ac7f013a335f094b5e97c201a8c2ddabc974009589cf018b0cfa65d0995e22`）自本版起作废，向量文件已从 `tools/ahuac/tests/vectors/` 删除。`base` 没有域标签，新旧值从形式上分不出来，所以修订 1 之前算出的每一个 `base` 都必须重算，包括各夹具的 `patch.base` 与 `expect.root_hash`。已经按本节排好序的图，新旧算法的结果相同。

### 向量

键的顺序（RFC 8785 §3.2.3 的例子）。输入：

```
{"\u20ac":"Euro Sign","\r":"Carriage Return","\ufb33":"Hebrew Letter Dalet With Dagesh","1":"One","\ud83d\ude00":"Emoji: Grinning Face","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis"}
```

输出的键依次是 `"\r"`、`"1"`、`"\u0080"`、`"\u00f6"`、`"\u20ac"`、`"\ud83d\ude00"`、`"\ufb33"`。实际输出里 U+0080 是原样字符，这里为了可读写成转义。

数值（RFC 8785 的例子）。输入：

```
{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"€$\u000f\nA'B\"\\\"/"}
```

输出：

```
{"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\"/"}
```

其他：

| 输入 | 输出 |
| --- | --- |
| `{"10":1,"2":2,"1":3}` | `{"1":3,"10":1,"2":2}` |
| `{"a":-0,"b":1.0,"c":1000000000000000000000,"d":0.0000001}` | `{"a":0,"b":1,"c":1e+21,"d":1e-7}` |

## 5. 规范化视图

节点是它的本体加 `id`。对节点做一次自底向上的遍历，得到两种视图。节点在文档里的位置不影响任何一个视图。

### 5.1 语义视图 `semantic_view(node)`

1. 删掉所有名为 `note` 的属性。注释不是语义。
2. 删掉所有值为空数组的属性。"没有"与"空列表"是同一件事。空数组如果本身是数组的元素，保留为 `[]`。
3. 对每个数组，在它的元素都处理完之后：元素全是字符串，就按码元排序；元素全是带字符串 `id` 的对象，就按 `id` 排序；其余情况保持原顺序。元素不去重，也不删除。
4. 节点是 Transform 且 `impl` 是对象时，把 `impl` 换成 `{lang, entry, body}`。`body = SHA-256(UTF-8("ahua-impl-v0\n" + blob_hash))`，其中 `blob_hash` 就是 `impl.blob.blob_hash` 的 64 位小写十六进制，原样拼接，不做 JCS，不加引号（§2）。`impl` 为 `null` 时保持 `null`。

第 4 步在 v0 是保守的：实现的任何一个字节变了，`body` 就变。宿主语言的规范化留到 v0.1，届时换 `ahua-impl-v1` 标签。v0.1 的范围已由评审定下：固定 TypeScript 版本，按语法树规范化打印，去掉格式与注释的差异；内部的改名必须给出绑定感知的证明，证明只动了不可导出的局部绑定、所有引用同步更新、导出接口与导入关系不变；`eval`、动态 `import`、反射、计算属性、以字符串引用符号这类动态依赖，一律按语义变更处理；解析不了就退回 v0 的过度失效。v0.1 不阻塞 v2 夹具冻结，但阻塞 M6 与 R1 的结论。

第 3 步只排序两类列表。`allow`、`deny`、契约条款这类没有 `id` 的对象列表保持顺序，重排它们会改哈希。这属于过度失效。

### 5.2 接口闭包视图 `interface_view(node)`

节点不是 Transform 时，接口闭包视图就是它的语义视图。

节点是 Transform 时：

1. 取语义视图，删掉 `impl` 和 `calibration`。实现与校准要求不属于接口。
2. 解析直接引用，每个引用换成 `[被引用节点的 id, 被引用节点的哈希]`：
   - `contract` → `[id, semantic_hash(契约节点)]`
   - `capability` → `[id, semantic_hash(能力节点)]`
   - `depends` 里的每一项 → `[id, X]`。被引用节点是 Transform 时 `X` 是它的接口闭包哈希，否则是它的语义哈希。结果按 id 排序，重复项只算一次。
3. 引用指向图里不存在的节点，拒绝（`E_GRAPH_REF_UNRESOLVED`）。`depends` 成环，拒绝（`E_GRAPH_DEPENDENCY_CYCLE`）。

第 2 步只检查被引用的节点在图里存在。它究竟是不是 Contract 或 Capability，由 ahuav 的规则 1 检查（`schema/README.md`）。

只解析直接依赖就够了：间接依赖的接口变了，直接依赖的接口闭包哈希随之变，一路传上来。

## 6. 哈希

| 名称 | 定义 |
| --- | --- |
| `blob_hash` | `SHA-256(制品的原始字节)` |
| `base` | `SHA-256(canonical_bytes(graph))`，`graph` 先按 §4.2 排序 |
| `semantic_hash(node)` | `H("ahua-sem-v0", semantic_view(node))` |
| `interface_closure_hash(node)` | `H("ahua-ifc-v0", interface_view(node))` |
| 证据里的 `contract_hash` | `semantic_hash(目标的 contract 节点)` |
| 证据里的 `subject_semantic_hash` | `semantic_hash(目标节点)` |

`semantic_hash` 里包含 `id`。节点删掉再建，即使内容一样，也是另一个主体，旧证据不跟过去。

## 7. 哪些改动改哪个哈希

| 改动 | `base` | 目标的 `semantic_hash` | 目标的 `interface_closure_hash` |
| --- | --- | --- | --- |
| 改一个 `note` | 变 | 不变 | 不变 |
| 调换 `nodes` 数组里节点的顺序 | 不变 | 不变 | 不变 |
| 调换 `edges` 数组里边的顺序 | 不变 | 不变 | 不变 |
| 调换 `depends` 里两项的顺序 | 变 | 不变 | 不变 |
| 把空数组写成缺省，或反过来 | 变 | 不变 | 不变 |
| 两个节点写成同一个 `id` | 拒绝 | 拒绝 | 拒绝 |
| 调换接口里两个参数的顺序 | 变 | 变 | 变；依赖它的 Transform 也变 |
| 改契约的条件 | 变 | 契约节点变；Transform 不变 | 契约节点变；Transform 变 |
| 改能力的 `allow` 或 `deny` | 变 | 能力节点变；Transform 不变 | 能力节点变；绑定它的 Transform 变 |
| 改实现的 blob | 变 | 变 | 不变 |
| 增删一个依赖 | 变 | 变 | 变 |
| 实现只改格式或注释 | 变 | v0 变（见 §9） | 不变 |

调换 `nodes` 与 `edges` 的次序不影响任何哈希。这是修订 1 的变化，以前它会改 `base`。`depends` 是节点自己的数组，不在排序之列，所以调换它仍然改 `base`。

改契约、改能力、改依赖的接口这三类改动里，目标的 `subject_semantic_hash` 不变，但 `interface_closure_hash` 变了。按失效矩阵，绑定在目标上的证据照样失效。

## 8. 测试向量

### 8.1 图向量

输入是 `tools/ahuac/tests/vectors/graph.v2.json`：一个策略、一个能力、两个契约、三个 Transform。`list_users` 与 `delete_user` 都依赖 `get_user`。这份图通过了 `ahuair` schema。它的两个数组故意不按次序书写（节点记 `id` 的末三位）：

| 数组 | 书写次序 |
| --- | --- |
| `nodes` | 007, 003, 005, 001, 006, 004, 002 |
| `edges` | (007 → 004 depends)，(005 → 004 depends) |

`graph.v2.sorted.json` 是同一份图的排序孪生：内容相同，只有 `nodes` 与 `edges` 的次序不同。两份图的 `base` 相同。

排序后的规范化文本如下，一行，末尾没有换行。它的 SHA-256 就是 `base`：

```
{"ahua":"0.2","edges":[{"from":"01HF7YAT000000000000000005","kind":"depends","to":"01HF7YAT000000000000000004"},{"from":"01HF7YAT000000000000000007","kind":"depends","to":"01HF7YAT000000000000000004"}],"id":"01HF7YAT000000000000000000","kind":"Graph","nodes":[{"data":{"max_classification":"confidential","pii_allowed":false},"human_review_floor":"warden_on_high_risk","id":"01HF7YAT000000000000000001","kind":"Policy","license":"Apache-2.0","license_allowlist":["Apache-2.0","MIT"],"name":"policy.default"},{"allow":[{"effect":"io"},{"effect":"db","scope":["users"]}],"deny":[{"effect":"net"}],"id":"01HF7YAT000000000000000002","kind":"Capability","name":"cap.api"},{"id":"01HF7YAT000000000000000003","interface":{"effects":{"fixed":["io","db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Contract","name":"get_user","note":"callers must be authenticated","pre":[{"args":[{"ref":"ctx.principal"},{"lit":"anonymous"}],"cmp":"ne"}]},{"capability":"01HF7YAT000000000000000002","contract":"01HF7YAT000000000000000003","id":"01HF7YAT000000000000000004","impl":{"blob":{"blob_hash":"789e4140fc759c416d0a37b8c0295e59204d27dacff77103f958aa1f5384931b","size":40},"entry":"getUser","lang":"typescript"},"interface":{"effects":{"fixed":["io","db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"get_user","note":"v1"},{"capability":"01HF7YAT000000000000000002","contract":"01HF7YAT000000000000000003","depends":["01HF7YAT000000000000000004"],"id":"01HF7YAT000000000000000005","impl":{"blob":{"blob_hash":"b617a16d55de25d481f6edd1a32be143d8b0106d41388a4f7df007e8e00f8451","size":42},"entry":"getUser","lang":"typescript"},"interface":{"effects":{"fixed":["db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"list_users"},{"id":"01HF7YAT000000000000000006","interface":{"effects":{"fixed":["db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Contract","name":"delete_user","pre":[{"args":[{"ref":"ctx.principal"},{"lit":"anonymous"}],"cmp":"ne"}]},{"capability":"01HF7YAT000000000000000002","contract":"01HF7YAT000000000000000006","depends":["01HF7YAT000000000000000004"],"id":"01HF7YAT000000000000000007","impl":{"blob":{"blob_hash":"d17eb2684d885948d735d41cd28f9719bf28ebe697473e83f7a78ebc070108ba","size":46},"entry":"deleteUser","lang":"typescript"},"interface":{"effects":{"fixed":["db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"delete_user"}],"policy":"01HF7YAT000000000000000001"}
```

- `base` = `e3bc161d0862f69924baab9c4cc07e93827a8a655d23c189edbc688cda872b0b`

期望结果也保存在 `tools/ahuac/tests/vectors/expected.v2.json`，其中的 `canonical` 字段就是上面这段文本：

| 节点 | 末尾序号 | `semantic_hash` | `interface_closure_hash` |
| --- | --- | --- | --- |
| Policy | …001 | `38a9435a64cab4c0f4d2f99fe0bc41aef9a78eace99ea68221b51927fdf641f1` | `a80edad2c93df0ea1918de355452c4da0bee984b62e3fb40204f9b5910ab65e3` |
| Capability | …002 | `a589585eac977db6ce2d365a4a6bc38ab03e9131a776c43d3530c3213537eca6` | `043a0fb84b4c4a3bfbba580f14b2788705138c754283d319d15325f2d9c51756` |
| Contract `get_user` | …003 | `162dcb278d865aa3f0b9aa50cdff32a8a60fd522b0c1df89bdb482e29d8eb1c7` | `2658316dccae48d80c1ff2a22dba941df792be3c9823d9c61d1e250ad00422dc` |
| Transform `get_user` | …004 | `164c0f50e09977969d9f0ddc517aa5fe4bb89dcfd769c1697acb1a7e8a7f0167` | `30e422c73f3fbca73067e2c314009c0b3e386ff5a9fbbb2d1f59f2d4daadf688` |
| Transform `list_users` | …005 | `a0ad04198496b4069f96a0256bec18daa50ddf9b5b486a03bba17e0b575420ad` | `934e89a88ef04b7051554062fb9d0c048f09f12b0ba073e2c93b5ca22da21edc` |
| Contract `delete_user` | …006 | `5c9d0a12696953a14d04a4eeced76afdccea60247f8538d834e6f7264fba34ff` | `6f378cb253ac93c01e6ae4bea8b2d6900b732cdb1d6afdcdbf057d4bf8be2af0` |
| Transform `delete_user` | …007 | `64b4b60db5c11ddbc4c2ea0a32d0306fde429d14c597f814e7db7676f39f77c2` | `aff1910aa1343664fcdedc92957f76b92cf47b3e911fdf28356832d5825c8baf` |

节点的 id 是 `01HF7YAT00` 加 16 位数字。…001 到 …005 就是 v1 向量的五个节点，内容没有变，十个哈希也逐位相同。

### 8.2 两个视图的实例

`get_user` 的语义视图。`note` 没了，`impl` 换成了摘要，`effects.fixed` 排了序：

```
{"capability":"01HF7YAT000000000000000002","contract":"01HF7YAT000000000000000003","id":"01HF7YAT000000000000000004","impl":{"body":"80e555c01fc6bdbb7cc341c0d08aedc4d03c52ce35c754966dbda35d8cabe8f6","entry":"getUser","lang":"typescript"},"interface":{"effects":{"fixed":["db","io"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"get_user"}
```

`delete_user` 的语义视图。换了一个实现 blob，`body` 随之不同：

```
{"capability":"01HF7YAT000000000000000002","contract":"01HF7YAT000000000000000006","depends":["01HF7YAT000000000000000004"],"id":"01HF7YAT000000000000000007","impl":{"body":"7543890dbc0025918c7d56678ff233f69fd194f3de78f1a6c337dd1af46ac50d","entry":"deleteUser","lang":"typescript"},"interface":{"effects":{"fixed":["db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"delete_user"}
```

`get_user` 的接口闭包视图。`impl` 没了，`contract` 与 `capability` 换成了 `[id, 语义哈希]`：

```
{"capability":["01HF7YAT000000000000000002","a589585eac977db6ce2d365a4a6bc38ab03e9131a776c43d3530c3213537eca6"],"contract":["01HF7YAT000000000000000003","162dcb278d865aa3f0b9aa50cdff32a8a60fd522b0c1df89bdb482e29d8eb1c7"],"id":"01HF7YAT000000000000000004","interface":{"effects":{"fixed":["db","io"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"get_user"}
```

`list_users` 的接口闭包视图。`depends` 换成了 `[id, get_user 的接口闭包哈希]`：

```
{"capability":["01HF7YAT000000000000000002","a589585eac977db6ce2d365a4a6bc38ab03e9131a776c43d3530c3213537eca6"],"contract":["01HF7YAT000000000000000003","162dcb278d865aa3f0b9aa50cdff32a8a60fd522b0c1df89bdb482e29d8eb1c7"],"depends":[["01HF7YAT000000000000000004","30e422c73f3fbca73067e2c314009c0b3e386ff5a9fbbb2d1f59f2d4daadf688"]],"id":"01HF7YAT000000000000000005","interface":{"effects":{"fixed":["db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"list_users"}
```

`delete_user` 的接口闭包视图。它绑的是另一个契约：

```
{"capability":["01HF7YAT000000000000000002","a589585eac977db6ce2d365a4a6bc38ab03e9131a776c43d3530c3213537eca6"],"contract":["01HF7YAT000000000000000006","5c9d0a12696953a14d04a4eeced76afdccea60247f8538d834e6f7264fba34ff"],"depends":[["01HF7YAT000000000000000004","30e422c73f3fbca73067e2c314009c0b3e386ff5a9fbbb2d1f59f2d4daadf688"]],"id":"01HF7YAT000000000000000007","interface":{"effects":{"fixed":["db"]},"params":[{"name":"ctx","type":{"name":"context","ty":"ref"}},{"name":"user_id","type":{"name":"string","ty":"ref"}}],"result":{"args":[{"name":"user","ty":"ref"},{"name":"error","ty":"ref"}],"name":"result","ty":"ref"}},"kind":"Transform","name":"delete_user"}
```

`SHA-256(UTF-8("ahua-sem-v0\n" + 前两段之一))` 等于表里对应节点的 `semantic_hash`，`"ahua-ifc-v0"` 配后三段之一，等于对应的 `interface_closure_hash`。

实现的摘要可以单独复算。`get_user` 的实现是 `export function getUser() { return 1; }` 加一个换行，共 40 字节，`blob_hash = 789e4140fc759c416d0a37b8c0295e59204d27dacff77103f958aa1f5384931b`。于是

```
SHA-256(UTF-8("ahua-impl-v0\n789e4140fc759c416d0a37b8c0295e59204d27dacff77103f958aa1f5384931b")) = 80e555c01fc6bdbb7cc341c0d08aedc4d03c52ce35c754966dbda35d8cabe8f6
```

如果把哈希先写成 JSON 字符串再拼接，得到的是 `48df6dbb08d5a51e0b0f0327c3af81f6a619b1f4db87a3ba1c09494f33ccc3dd`。那是修订 1 之前原文的读法，不是算法。

### 8.3 改动向量

在 8.1 的图上做一处改动，观察哪些值变了。"变"包括 `base`。

| 编号 | 改动 | 结果 |
| --- | --- | --- |
| M1 | 改 `get_user` 的 `note` | 只有 `base` 变 |
| M2 | 调换 `get_user` 接口里两个参数的顺序 | `get_user` 的两个哈希都变；`list_users` 与 `delete_user` 只有接口闭包哈希变 |
| M3 | 给 `get_user` 的契约加一条 `post` | 契约的两个哈希变；三个 Transform 的接口闭包哈希变，语义哈希不变 |
| M4 | 换 `get_user` 的实现 blob | 只有 `get_user` 的语义哈希变 |
| M5 | 给 `list_users` 两个依赖，再调换顺序 | 两个顺序的哈希相同；`base` 不同 |
| M6 | 把 `nodes` 数组倒过来 | 全部不变 |
| M7 | 去掉 `list_users` 的 `depends` | `list_users` 的两个哈希都变 |
| M8 | 把 `edges` 数组倒过来 | 全部不变 |

### 8.4 拒绝向量

| 输入 | 码 |
| --- | --- |
| `{"a":1,"a":2}`、`{"a":1,"\u0061":2}` | `E_JSON_DUPLICATE_KEY` |
| `"\ud800"`、`"\udc00"`、`"\ud800x"` | `E_JSON_INVALID_STRING` |
| `"a<TAB>b"`（字符串里有原始制表符） | `E_JSON_INVALID_STRING` |
| `{} x`、`[1,]`、`01`、`+1`、`.5`、`1.`、空输入、`\ufeff{}` | `E_JSON_MALFORMED` |
| `1e999` | `E_JSON_NUMBER_INVALID` |
| 65 层嵌套的数组 | `E_JSON_DEPTH_EXCEEDED` |
| 含 `"e\u0301"` 的文档 | `E_JSON_NON_NFC` |
| `nodes` 里有两个 `id` 相同的节点 | `E_GRAPH_DUPLICATE_NODE_ID` |
| 没有 `nodes` 数组的图；节点没有 `id`；`edges` 里的边没有 `kind` | `E_GRAPH_MALFORMED` |
| Transform 的 `contract` 指向不存在的节点 | `E_GRAPH_REF_UNRESOLVED` |
| `get_user` 依赖 `list_users`，而 `list_users` 依赖 `get_user` | `E_GRAPH_DEPENDENCY_CYCLE` |

### 8.5 复算办法

```
node tools/ahuac/cli.ts hashes --graph tools/ahuac/tests/vectors/graph.v2.json
node tools/ahuac/cli.ts canonicalize --in tools/ahuac/tests/vectors/graph.v2.json --sort-graph | sha256sum
node tools/ahuac/cli.ts canonicalize --in tools/ahuac/tests/vectors/graph.v2.sorted.json | sha256sum
node --test tools/ahuac/tests/core.test.ts tools/ahuac/tests/vectors.test.ts tools/ahuac/tests/cli.test.ts
```

第一条输出里的 `base`，与第二、第三条的 SHA-256，三者相同。第三条做的是普通 JCS：排序孪生图已经排好序，不需要开关。ahuav 的独立实现必须对 8.1 给出同样的 `base` 和十四个哈希，对 8.3、8.4 得出同样的结论。

## 9. 已知限制与待定

1. **实现的规范化还没做。** v0 只改格式或注释也会改 `semantic_hash`，这类改动的证据会被过度失效。v0.1 的范围见 §5.1。
2. **`base` 没有域标签。** 修订 1 改了它的算法，新旧值只能靠重算来区分（§4.2）。
3. **没有 `id` 的对象列表保持顺序。** 重排 `allow`、`deny`、契约条款会改哈希。
4. **闭包只看声明的 `depends`。** 决策方案 D7 要求闭包还包含宿主语言的静态 import 图，这部分要等宿主分析器。
5. **参考实现不做 schema 校验。** `id` 是不是 ULID、`kind` 在不在枚举里、`edges` 与 `depends` 是否一致，由 ahuav 检查。ahuac 只拒绝无法排序或无法定位的输入。

## 10. 引用文件

| 文件 | sha256 | (bytes, codepoints, utf16_units, LF_count) |
| --- | --- | --- |
| `schema/ahuair.schema.json` | `c964d1d47f80a2d32dc646146ad4d82d9bedaa18160bbd199b99149cd00007f8` | (45031, 45031, 45031, 1817) |
| `tools/ahuac/tests/vectors/graph.v2.json` | `ddd2cfea5e4601405643cee00435cf25523747b1412cdb1f3e71c9b0c61f826e` | (6916, 6916, 6916, 332) |
| `tools/ahuac/tests/vectors/graph.v2.sorted.json` | `1557297dcda79a54703fa82eff311c6110692261dfc9d135dbd5bd3335addfe4` | (6916, 6916, 6916, 332) |
| `tools/ahuac/tests/vectors/expected.v2.json` | `dcbcf59c8f07cd7579794302e312d33f4a5f1415aaa8b3a2e7c27a7938a3120f` | (13993, 13993, 13993, 365) |
| `tools/ahuac/src/hash.ts` | `fe7fcea88a48864e58bd82d405259939336c3d4067d3a549acd00dc841275afd` | (12844, 12843, 12843, 328) |
| `tools/ahuac/src/jcs.ts` | `a8fb4c465172c680b3858d1b3eb8e27b1395fcfe9a15eb7575734f529f7a1cb8` | (3265, 3265, 3265, 97) |
| `tools/ahuac/src/strict-json.ts` | `a15b2ddc786deece1991e5cf47e44b8c4c53837b56c305bbf6ed384e76a03667` | (9781, 9781, 9781, 278) |
| `tools/ahuac/cli.ts` | `aaf452b3b6e959c5368cd35708f6765a21e1cf201ce6b01fdca9858b9fdd81f5` | (7418, 7418, 7418, 185) |
| `spec/0.2-draft.md` | `8e4207db46e00a09c272e23d4119200cb0c10cffe58a45bca6e85ec8150c1c31` | (11346, 6732, 6732, 133)，T04 修订中，修订后以新哈希为准 |
