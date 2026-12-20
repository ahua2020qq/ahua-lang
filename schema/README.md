# schema/ — JSON Schema（Apache-2.0，DRAFT）

> schema v0 · 2026-12-19 · 作者 `zcode-next-coding-coder` · 对应决策方案 v0.2 的 D2–D8。
> 审阅：cubex 通过（m-e18d0bbc1310，置信度 0.88，针对 16:47 交付版）；kimi 待回。
> 状态 DRAFT：PM 通知冻结前不作为冻结依据。held-out 夹具应以 PM 台账记录的 sha256 为准。
> v0.0.2 草案（2026-12-19 17:30）：新增 `ahualedger.schema.json`，`diagnostics.json` 登记账本诊断码（PM 裁决，m-bfab987d1a6f）。四份 v0.0.1 schema 的 JSON 未动。
> v0.0.3 草案（2026-12-19 18:10）：新增 `ledger-view.schema.json`；`diagnostics.json` 升到 `0.0.3-seed`（66 个码，含 held-out 期望的 40 个，每条带 `owner`）。
> v0.0.4 草案（2026-12-19 18:32）：`ledger-view.schema.json` 允许夹具视图的 `attestation` 为 `null`，并新增 `$defs/fixture_run_record`；`diagnostics.json` 升到 `0.0.4-seed`（68 个码，ahuac 新增 2 个）。
> v0.0.5 草案（2026-12-19 18:55）：`ahualedger.schema.json` 的所有签名改为对 `record_digest` 签（P0）；`diagnostics.json` 升到 `0.0.5-seed`（69 个码，ahuad 新增 1 个）。
> v0.0.6 草案（2026-12-19 19:12）：`diagnostics.json` 升到 `0.0.6-seed`（70 个码），登记 ahuav 的 `E_SCHEMA_MALFORMED`（PM 裁决，m-a23871ca1ebb）。
> v0.0.7 草案（2026-12-19 20:14）：`diagnostics.json` 升到 `0.0.7-seed`（79 个码），登记 ahuac 文本工具的九个 `E_TEXT_*` 码。各 schema 的 JSON 未动。
> v0.0.8 草案（2026-12-19 20:50）：`diagnostics.json` 升到 `0.0.8-seed`（81 个码），登记 ahuac 文本工具的 `E_TEXT_MISSING_CAPABILITY` 与 `E_TEXT_BAD_ESCAPE`（PM 裁定，m-ef9e09441e85）。各 schema 的 JSON 未动。
> v0.0.9 草案（2026-12-19 22:08）：`diagnostics.json` 升到 `0.0.9-seed`（84 个码），登记 ahuad 的 `E_LEDGER_MALFORMED`、`E_LEDGER_VIEW_INVALID`、`E_LEDGER_KEY_EVENT_INVALID`，并把 ahuad 其余十二个码的描述改准为 `tools/ahuad` 0.1.0 实际发出的情形。各 schema 的 JSON 未动。
> v0.0.10 草案（2026-12-19 22:47）：`diagnostics.json` 升到 `0.0.10-seed`（91 个码），登记独立 runner 的七个 `E_RUNNER_*` 码，`owner` 多了一类 `runner`。各 schema 的 JSON 未动。
> v0.0.11 草案（2026-12-20 00:52，PM m-58adb1549dc1）：`diagnostics.json` 升到 `0.0.11-seed`（仍是 91 个码）：`E_GRAPH_REF_UNRESOLVED` 的描述扩展到规则层；`note` 记下 `E_TEST_SUITE_HASH_MISMATCH` 由 ahuav 与 runner 共用。没有新增码，`owner` 都没有变。各 schema 的 JSON 未动。
> v0.0.12 草案（2026-12-20 14:42，PM m-1cc5f7b15ca8、m-acfcb375c760）：`ledger-view.schema.json` 新增两种条目（`suite-freeze`、`state-transition`）与账本四个状态集的副本；`diagnostics.json` 升到 `0.0.12-seed`（仍是 91 个码）：三条释义扩写（`E_PATCH_NON_ATOMIC`、`E_SECRET_ARTIFACT_PATH`、`E_SECRET_EXCEPTION`）。四份已锚定 schema 的 JSON 未动。
> v0.0.13 草案（2026-12-20 15:02，PM m-f06811f2c09d）：`diagnostics.json` 升到 `0.0.13-seed`（仍是 91 个码）：`E_EVIDENCE_MISSING` 的释义改为只在该义务没有任何证据条目时发。各 schema 的 JSON 未动。
> v0.0.14 草案（2026-12-20 15:21，PM m-58592cf18cc4）：`diagnostics.json` 升到 `0.0.14-seed`（仍是 91 个码）：`E_EVIDENCE_MISSING` 的释义补上三类没有具体码的不计入原因（`result` 不是 `pass`、E2、等级与义务不符）。这是 v3 的最终冻结版。各 schema 的 JSON 未动。

## 文件与 `$id`

| 文件 | `$id` | 内容 |
| --- | --- | --- |
| `ahuair.schema.json` | `urn:ahua:schema:ahuair:v0` | 节点图文档（IR）：16 种节点、表达式与类型 AST、三类哈希、blob 引用 |
| `ahuapatch.schema.json` | `urn:ahua:schema:ahuapatch:v0` | 结构补丁：8 种操作，每条带前置哈希、效果类别、可提议角色 |
| `ahuadiag.schema.json` | `urn:ahua:schema:ahuadiag:v0` | 结构化诊断：hint / patch_candidate / privileged_action 三类 |
| `ahuacontext.schema.json` | `urn:ahua:schema:ahuacontext:v0` | 上下文切片：闭包、外部符号、账本只读视图、排除清单 |
| `ahualedger.schema.json` | `urn:ahua:schema:ahualedger:v0` | 账本记录（v0 草案，目标设计）：证据、状态转移、检查点、witness、密钥事件；叶子只有整数与字符串，哈希链，所有签名对 `record_digest` 签 |
| `ledger-view.schema.json` | `urn:ahua:schema:ledger-view:v0` | 账本导出视图（v0 草案）：ahuad 交给 ahuav 的单个 JSON 文档，或夹具视图；证据行全部绑定字段必填 |
| `diagnostics.json` | — | 诊断码注册表（种子版，见下"诊断码注册表"） |

方言为 JSON Schema 2020-12。跨文件引用用的是上面的 URN，所以**六份必须一起加载**（例如 ajv 的 `addSchema` 六次）。`urn:ahua:` 是项目定名（B4）前的临时命名空间，定名后整体替换。

**版本注记（v0.0.1，PM 裁决采纳 Option A）**：
- 类型引用的名字允许首字母大写（新增 `type_name`，仅用于 `type_expr` 的 `ref.name`），否则 `Result<User, Error>` 这类宿主类型名无法表达。
- `type_name` 的分隔点修正为字面量 `\.`（kimi 审阅 m-cf0b31ffb7cb 指出此前为未转义的任意字符）；新增负例 `graph.invalid-type-path.ahuair.json`（`user?record` 必须被拒）。
- `ahuair.schema.json` 现行哈希 `c964d1d47f80a2d32dc646146ad4d82d9bedaa18160bbd199b99149cd00007f8`。其余三份自交付起未变。

**版本注记（v0.0.2 草案，PM 裁决 5.3 与 5.4，m-bfab987d1a6f）**：
- 新增 `ahualedger.schema.json`，现行哈希 `ec0dcfcd765dba4a00b5c8de19804054aa7ef71215579bad78ed5061ab6a87a1`。
- `diagnostics.json` 升到 `0.0.2-seed`，新增 11 个账本相关诊断码，现行哈希 `cb0aafa62d569602e1dae39c9013ef612ede0ff39b94f1a0db419b726f11a217`。`docs/schema-freeze.md` 记的 `08e63456…` 是 0.0.1 种子版的哈希。
- `examples/schema-v0/tools/gen-and-validate.mjs` 改为只读、相对路径，现行哈希 `f351e2351642f850e788d626f76e63331909b3998404096260ae52b7af3baf21`。样例、`MANIFEST.json` 与 `SHA256SUMS` 未变。

**版本注记（v0.0.3 草案，2026-12-19 18:10）**：
- 新增 `ledger-view.schema.json`，现行哈希 `447d60eb9760b8b0046cb613cd1048e676118923fab350b25b6a339871037302`。
- `diagnostics.json` 升到 `0.0.3-seed`，66 个码，现行哈希 `3df6c79dc910905d82feac38408a38010b35efcb13f10fc666d1d00ec8c77675`。上面 v0.0.2 注记里的 `cb0aafa6…` 已作废。

**版本注记（v0.0.4 草案，2026-12-19 18:32，PM m-104693e183aa 与 m-b152bd3e22d9，cubex m-78aea121794b）**：
- `ledger-view.schema.json`：夹具视图的 `attestation` 可以省略，也可以写 `null`；`export` 视图必须带一个不是 `null` 的 `attestation`。新增 `$defs/fixture_run_record`，给 harness 执行记录的一行定形状。现行哈希 `a9707a111b4e57b842ed27eba8f9a21a59928e59c6062f1c338242e588588b0e`。上面 v0.0.3 注记里的 `447d60eb…` 已作废。
- `diagnostics.json` 升到 `0.0.4-seed`，68 个码，现行哈希 `02fb6d878fb935718b20a65fdaad8691a8c96f1dc72853f12d4f05a820473e17`。新增 ahuac 的 `E_GRAPH_DUPLICATE_NODE_ID` 与 `E_GRAPH_MALFORMED`，来自 `spec/canonicalization.md` 修订 1。上面 v0.0.3 注记里的 `3df6c79d…` 已作废。
- `examples/ledger-view-v0/tools/validate.mjs`：样例的 `schema` 字段除了短名，还可以写带指针的完整 URN，指向某个 `$defs` 条目。现行哈希 `e628b16b0db139081080a2753c7d3778b259614f95148f34d7dda38e6a18641c`。

**版本注记（v0.0.5 草案，2026-12-19 18:55，cubex 的 P0 与 7 问裁决，PM m-6589a7f59d4e 转述）**：
- `ahualedger.schema.json`：记录新增必填的 `record_digest`，所有签名改为对它签（规则 13、14）。新增 `$defs/flat_manifest`；`exception` 豁免至少要有一份 `human` 签名；`revoke` 必须带 `reason_code`。现行哈希 `d599f9a08dbb6f3db5a88f6d722ea9841961c350490b84748da94a9323ce9f77`。上面 v0.0.2 注记里的 `ec0dcfcd…` 已作废。
- `diagnostics.json` 升到 `0.0.5-seed`，69 个码，现行哈希 `e03256f1847caa5a5e92d0bdb498ea717a7442ddafccb3e83d94577d823a1b30`。新增 ahuad 的 `E_LEDGER_BLOB_UNRESOLVED`。上面 v0.0.4 注记里的 `02fb6d87…` 已作废。
- `examples/ledger-v0/` 的样例改用真实的 Ed25519 签名与按 JCS 实算的摘要，开发公钥在 `keys.json`；`tools/validate.mjs` 增加了绑定核对，现行哈希 `04d2088b2ede917056789b3d0c82393d497ba384dc3868dcbc6047743b5d8999`。

**版本注记（v0.0.6 草案，2026-12-19 19:12，PM 裁决 m-a23871ca1ebb）**：
- `diagnostics.json` 升到 `0.0.6-seed`，70 个码，现行哈希 `7d8da3c8c7e378f63e738d5434586d1b7938c922a09106459ff5beac1e48d2f8`。新增 ahuav 的 `E_SCHEMA_MALFORMED`。上面 v0.0.5 注记里的 `e03256f1…` 已作废。
- `E_SCHEMA_MALFORMED` 是通用码：ahualedger、ahuacontext、ahuadiag 等文档形状不合法、又没有更具体的码时用它。诊断只用 `ahuadiag` schema 的既有字段：`path` 写 JSON pointer，`expected`、`actual`、`message` 写明 keyword 与文档种类；不新增 `document`、`keyword` 这类顶层字段。

**版本注记（v0.0.7 草案，2026-12-19 20:14）**：
- `diagnostics.json` 升到 `0.0.7-seed`，79 个码，现行哈希 `0b088b4a753885762698f2917e2f80b051de6e87a736f0c35f1c25974f38b378`。新增 ahuac 的九个文本码（`tools/ahuac/text/`，T05 的前半）：`E_TEXT_SYNTAX`、`E_TEXT_UNSUPPORTED_VERSION`、`E_TEXT_DUPLICATE_ITEM`、`E_TEXT_NAME_REDEFINED`、`E_TEXT_NAME_AMBIGUOUS`、`E_TEXT_POLICY_COUNT`、`E_TEXT_BINDING_MISMATCH`、`E_TEXT_BINDING_MALFORMED`、`E_TEXT_UNPROJECTABLE`。上面 v0.0.6 注记里的 `7d8da3c8…` 已作废。
- 文本错误的位置沿用既有字段：有偏移时 `path` 写 `/offset/<n>`、`actual` 写十进制偏移；投影自检发现图读回后不同，`path` 写图内的 JSON pointer；没有位置时两者都是 `null`。不新增行号字段。

**版本注记（v0.0.8 草案，2026-12-19 20:50，PM m-ef9e09441e85）**：
- `diagnostics.json` 升到 `0.0.8-seed`，81 个码，现行哈希 `9dd1f2606cd0c57498295d2cfea1b8f6f5fce02928397a2ee7d49fc6d5703775`。新增 ahuac 的两个文本码：`E_TEXT_MISSING_CAPABILITY`（变换没有 `capability` 行；IR 里 capability 必填，文法读得通，由参考解析层拒绝）、`E_TEXT_BAD_ESCAPE`（字符串里出现五种之外的转义）。同时改准两条既有描述：`E_TEXT_NAME_AMBIGUOUS` 只可能出现在边的 `to` 端（引用位置按允许种类解析后唯一开放给多个种类的位置），`E_TEXT_BINDING_MISMATCH` 也覆盖"新铸的 id 已在绑定里"。上面 v0.0.7 注记里的 `0b088b4a…` 已作废。
- A5 向量改名为 `tools/ahuac/tests/vectors/text.v2.json`（同时冻结 §9 示例的图哈希与投影文本），与哈希层的 `graph.v2.json` 同一套冻结。`ahuair.schema.json` 与其余 schema 的 JSON 未动。

**版本注记（v0.0.9 草案，2026-12-19 22:08）**：
- `diagnostics.json` 升到 `0.0.9-seed`，84 个码，现行哈希 `435621f994183fe5ea08a6e129c9689fff0362d402ee76d1bc2fa53b519169c2` · (28091, 28077, 28077, 514)。新增 ahuad 的三个码：`E_LEDGER_MALFORMED`（ahuad 的输入不是它应该是的样子）、`E_LEDGER_VIEW_INVALID`（一份账本视图被整体拒绝）、`E_LEDGER_KEY_EVENT_INVALID`（`key_event` 不是一次合法的注册表变更）。上面 v0.0.8 注记里的 `9dd1f260…` 已作废。
- ahuad 其余十二个码的描述改准，写明 `tools/ahuad` 0.1.0 实际在什么情形下发出它们；码名、归属与 `source` 没有变。其中三处是实现在 B13、B14 定稿前写下的读法，列在 `tools/ahuad/README.md` 的"默认处置"里：检查点过期也报 `E_LEDGER_CHECKPOINT_INVALID`；吊销按链的次序生效，`E_LEDGER_KEY_REVOKED` 指"记录由一把链上已经吊销的钥匙签"，因 compromise 作废的证据由引用它的转移报 `E_EVIDENCE_REVOKED`；时间类只剩"沿链倒退"与"早于它覆盖或看见的那一行"，不再提"检查点时间窗"。
- `tools/ahuad/` 0.1.0 同时交付：规则 13–25 的参考实现（哈希链、签名、密钥注册表、检查点与 witness、转移表、豁免、blob、导出视图）。账本记录 schema 与导出视图 schema 仍是 v0 草案，目标设计未生效。

**版本注记（v0.0.10 草案，2026-12-19 22:47）**：
- `diagnostics.json` 升到 `0.0.10-seed`，91 个码，现行哈希 `3389e8ddd3d8d02975e0a3a2a27caf7640e84f497db49f311a5cf3b344ee4d94` · (30637, 30623, 30623, 556)。新增一类 owner `runner` 与它的七个码：`E_RUNNER_INPUT_INVALID`、`E_RUNNER_BLOB_MISSING`、`E_RUNNER_BLOB_MISMATCH`、`E_RUNNER_NOT_EXECUTABLE`、`E_RUNNER_LIMIT_EXCEEDED`、`E_RUNNER_SANDBOX_VIOLATION`、`E_RUNNER_SUITE_ABORTED`。上面 v0.0.9 注记里的 `435621f9…` 已作废。
- `tools/runner/` 0.1.0 同时交付：独立 runner（`run` 执行 E1 义务的 oracle 套件，`check` 只核对哈希）。套件与实现只从内容寻址库按图里的哈希取；套件在自己的进程里跑，Node 的权限模型管文件系统、子进程、worker、WASI、addon 与字符串生成代码，墙钟、输出与堆有上限；网络与低权用户照实报"未强制"，不称"能力沙箱"。测试套件冻结的签名流程（B15）与变异测试没有做，默认处置记在 `tools/runner/README.md`。

**版本注记（v0.0.11 草案，2026-12-20 00:52，PM m-58adb1549dc1）**：
- `diagnostics.json` 升到 `0.0.11-seed`，仍是 91 个码，现行哈希 `5fd32b3ceebd72bad6855873412d32c83ac1c6ee0e0bb2fec00df192a65cf4e4` · (31022, 31008, 31008, 556)。没有新增码，每条的 `owner` 与 `source` 都没有变，改了两处。把这两处与版本号还原后重算，得到的正是 v0.0.10 的 `3389e8dd…`，所以其余每个字节都没动。上面 v0.0.10 注记里的 `3389e8dd…` 已作废。
- `E_GRAPH_REF_UNRESOLVED`（归 ahuac）的描述由"哈希走到一个不在图里的节点"扩展为"引用不可用：不在图内，或种类不是引用位置所允许的"，并写明哈希层与规则层都报它：ahuav 的规则层复用同一个码（已批）。码名、归属与 `source` 没有变。
- `note` 多一句：`E_TEST_SUITE_HASH_MISMATCH` 归 ahuav，`tools/runner` 也发它，归口待改。`tools/runner` 按同一条裁定改为：库里的套件哈希不出冻结的 `test_suite_hash` 时发这个共用的码；实现与依赖的 blob 对不上，仍发 runner 自己的 `E_RUNNER_BLOB_MISMATCH`。

**版本注记（v0.0.12 草案，2026-12-20 14:42，PM m-1cc5f7b15ca8、m-acfcb375c760）**：
- `diagnostics.json` 升到 `0.0.12-seed`，仍是 91 个码，现行哈希 `5973ca61c09fb6b9a9c267b605973e2fc200860f9f68868942a781bb4984b116` · (32213, 32198, 32198, 556)。没有新增码，每条的 `owner` 都没有变，改了三条的 `description`，它们的 `source` 后面接上了出处。把这三条与版本号还原后重算，得到的正是 v0.0.11 的 `5fd32b3c…`，所以其余每个字节都没动。上面 v0.0.11 注记里的 `5fd32b3c…` 已作废。
- `E_PATCH_NON_ATOMIC`（归 ahuav）：补丁要么整份应用，要么全不应用、全量回滚。不应用补丁的校验器遇到多操作的补丁里有一个操作过不了自己的检查时，只发这一个码，被压下的 op 级码写进诊断明细的结构化 suppress 字段；单操作补丁里失败的操作仍发自己的码。出处是 `spec/0.2-draft.md` §5 的原子性与 PM 裁决 m-03f4fc2178ab。
- `E_SECRET_ARTIFACT_PATH` 与 `E_SECRET_EXCEPTION`（归 ahuav）：写明 IR 层的判据。前者是 sink 级代理：Transform 带 `secret<T>` 参数且有 `fs_write` 效果；它不说路径字符串里有密钥字面量，只有实现体里才看得到的形态记 NOT_MEASURED。后者是六个名的封闭白名单：`result`、`Result` 的第二类型参数，或包在 `error`、`Error`、`exception`、`Exception` 里的类型含 `secret<T>`；白名单外的命名（Either、Outcome、自定义）记 NOT_MEASURED，不出码，也不算通过。出处是 PM 裁决 m-694ff292bb77、m-330ae93072c0、m-bb7ebc500f35、m-91595039bf91。
- `ledger-view.schema.json`：现行哈希 `4e7acccf0d583930dc9173e895e0d5a2b35d4dc644ae5a96d5b8a3a00633a8ee` · (22310, 22310, 22310, 453)。新增 `suite-freeze`、`state-transition` 两种条目和四个状态集副本，见下"账本导出视图 schema"。它不在 v2 的四个锚里：新哈希记在这里与 `spec/0.2-draft.md` §13，不进 `docs/schema-freeze.md`。
- `secret<T>` 的登记（PM m-f74639fc57e5）：见上"不由 schema 表达"一节末尾，不扩 schema。
- ahuair、ahuapatch、ahuadiag、ahuacontext 四份已锚定 schema 没有动。

**版本注记（v0.0.13 草案，2026-12-20 15:02，PM m-f06811f2c09d）**：
- `diagnostics.json` 升到 `0.0.13-seed`，仍是 91 个码，现行哈希 `e63b9c27f51ff9e8107bb4ddeeb0c86dacaa82f2fb0508e1cc8fe2970018b9d3` · (32342, 32327, 32327, 556)。没有新增码，`owner` 都没有变，只改了一条：`E_EVIDENCE_MISSING`（归 ahuav）的释义由"合并要求的义务在检查点处没有有效证据"改为"视图里没有任何证据条目点名它"。义务有证据条目但一条都不算的，只报各自的那个码（过期、绑到别的目标、已撤销、自报、套件不符），不再叠这一条。出处是 PM 裁决 m-f9d899b75cfb。把这一条与版本号还原后重算，得到的正是 v0.0.12 的 `5973ca61…`，所以其余每个字节都没动。上面 v0.0.12 注记里的 `5973ca61…` 已作废。各 schema 的 JSON 未动。

**版本注记（v0.0.14 草案，2026-12-20 15:21，PM m-58592cf18cc4）**：
- `diagnostics.json` 升到 `0.0.14-seed`，仍是 91 个码，现行哈希 `966eff6133df7c1bca1127c46688ee7b21659da985cd4646d73e312465a818a4` · (32730, 32711, 32711, 556)。没有新增码，`owner` 与 `source` 都没有变，只改了 `E_EVIDENCE_MISSING`（归 ahuav）一条释义。v3 从这一版起冻结。
- v0.0.13 把这个码收窄成"视图里没有任何证据条目点名该义务"，漏了三类没有任何具体码的不计入原因：`result` 不是 `pass`、证据是 E2、等级与义务不符。按那一版，一个 Merge 要求的义务只有一条测试失败的证据时会零码通过。v0.0.14 补上：没有任何点名条目，或有点名条目但都不计入、且没有一条的不计入原因有自己的码，发这一条；不计入的原因有自己的码（已撤销、自证、过期、绑到别的目标、套件不符），只报那个码，不叠这一条。漏口是对着 `tools/ahuav/view.mjs` 的逐条证据判定逐个返回点核出来的（m-eaed4dc4d912），释义文本是 PM 逐字给的（m-58592cf18cc4）。
- 把这一条与版本号还原后重算，得到的正是 v0.0.13 的 `e63b9c27…`，所以其余每个字节都没动。上面 v0.0.13 注记里的 `e63b9c27…` 已作废。各 schema 的 JSON 未动。

## 已由 schema 强制的不变量

- 所有对象 `additionalProperties: false`（节点层为 `unevaluatedProperties: false`），未知字段一律拒绝。
- 稳定 ID 只能是 ULID（大写 Crockford base32，26 位）；补丁中新增节点用 `$temp` 临时标签，应用时由工具替换。
- IR 中不存在 `status`、`evidence`、`confidence`、`calibrated`、`signed`、`selected`、`role`、`model`、`seed` 等事实字段；写了即拒。事实只进账本。
- 补丁只含结构操作（实现、备注、接口、依赖、增删节点、替换子图）。附证据、关反例、改状态等治理动作不是补丁操作。
- 补丁的 `context_slice.closure_complete` 必须为 `true`。
- `patch_candidate` 诊断必须带 `verified_on`（同 base、策略哈希、闭包完整），否则只能是 `hint`。
- 单个 blob 默认上限 10 MiB；非 oracle 的 E1 测试套件必须给 `mutation_score_min`；义务只能声明为 E0 或 E1 级。
- 0.3 节点（ExecutionGraph / Plan / BackendProfile / VerificationPolicy）只做结构校验：约束必须是类型化表达式；classical baseline 不得有 fallback，非 baseline 必须有 fallback 与误差预算。
- 数值（两轨制，裁决 1）：IR 允许 ±1e15 内的有限 JSON 数值与 ±(2^53−1) 内的安全整数；计数、大小、样本量一律整数。账本签名负载与 `evidence_digest` 只用整数与字符串，禁裸浮点。

## 不由 schema 表达、须由验证器（ahuav）检查的规则

schema 通过不等于门禁通过。以下属于跨字段、跨节点或语义规则：

1. 节点 ID 唯一；所有引用（policy、contract、capability、obligations、edges、plans 等）指向存在且种类正确的节点。
2. Transform 的接口效果 ⊆ capability 的 allow − deny；未绑定 capability 则全部效果拒绝。
3. 契约与假设的表达式只能引用已声明的形参、`result`、已声明的 metric/dataset（未绑定即报错）。
4. `stat` 条款只能由 E1 证据满足；策略与能力类义务只能由 E0 满足。**E2 证据永远不能使任何义务变为 satisfied 或被覆盖**（裁决 2）。
5. 风险等级由效果、能力、declassify、secret 机械推导，不从字段读取。Policy 的 `human_review_floor` 是复审下限，不是自评风险：验证器取"机械推导"与"floor"的较严者；`mechanical_only` 不得压低机械推导出的高风险要求（人审、Warden、多模型族）。Policy 的修改属治理动作，须账本签名并绑定 `policy_hash`（裁决 3）。
6. **补丁权限由仓库固定的注册表决定，不由补丁自报**（kimi 收紧，m-cf0b31ffb7cb）：`op → 允许的 proposer.role` 是仓库常量——Builder 只能提议 `set_impl` 与 `set_note`；接口、结构、依赖操作至少需要 Specifier。`requires_roles` 只表达所需授权或会签，**不得扩大提议者权限**：`set_interface`、结构、依赖操作即使负载自报 `requires_roles: ["Builder"]` 或伪造 `effects`，也必须拒绝。临时标签在补丁内唯一；`replace_subgraph` 需至少两名独立 Verifier 的账本签名。
7. C6 图级规则：每个 ExecutionGraph 至少一个 classical baseline；每个非 baseline 计划有可行、无环、终止于 baseline 的回退链（schema 只查了空值与非空）。
8. 扩展 `id` 与诊断码必须已在注册表登记；未登记即 fail-closed（裁决 4、5）。扩展负载须升 schema 版本。
9. 上下文：`ledger_view` 只读，任何工具不得把其中的状态写回 IR 或补丁；`closure_complete=false` 时禁止应用由该切片产生的补丁。
10. JSON 解析层：重复 key、非规范 Unicode、NaN/±Inf/超范围数值、深递归一律 fail-closed（JCS，RFC 8785；规范字节为 UTF-8）。日期须做日历合法性检查。
11. **F1 补丁自报字段不可信**（cubex 必补，与规则 6 合并写死）：补丁里的 `effects`、`requires_roles`、`proposer.role` 都由作者填写。验证器必须按 `op` 独立推导权威效果类别：`set_impl→impl`、`set_note→note`、`set_interface→interface`、`add_dependency`/`remove_dependency→dependency`、`add_node`/`remove_node`/`replace_subgraph→structure`。要求：`effects` 必须包含推导类别且不得漏报；`requires_roles` 只能表达所需授权或会签，不能放宽提议者权限；`proposer.role` 必须落在注册表给出的该操作允许集合内。
12. **F2 前置哈希契约**（cubex 必补）：`set_impl` 与 `set_interface` 的 `expect` 必须同时含 `semantic_hash` 与 `interface_closure_hash`；`set_note` 至少含 `semantic_hash`；依赖操作至少含 `interface_closure_hash`；`replace_subgraph` 必须含 `root_hash`。

`secret<T>` 的登记（PM m-f74639fc57e5）：`spec/0.1-core.md` §6 把它列为类型构造子。IR 里写成 `type_expr` 的 `{ "ty": "ref", "name": "secret", "args": [T] }`；schema 不另设类型名（`type_name` 是自由模式串），所以它在 schema 层合法。taint 由 ahuav 判（`tools/ahuav/secret.mjs` 按 `name` 为 `secret` 起算）。S03、S04 的判据与白名单写在注册表里对应码的描述中。

## 账本记录 schema（`ahualedger.schema.json`，v0 草案，目标设计）

状态：**未生效**。写入模型、检查点与 witness（B13）和密钥生命周期（B14）都是 `pending_design`。这份 schema 只定记录的形状，不构成任何保证；B13、B14 定稿并实现验收前，不得对外宣称"抗整体重写"或"已验证独立性"。

一行账本是一条 JSONL 记录，共五种：`evidence`（证据）、`transition`（状态转移）、`checkpoint`（签名检查点）、`witness`（独立信任域的确认）、`key_event`（密钥的注册、吊销、轮换）。

### 已由 schema 强制的不变量

- 叶子值只有字符串与整数：没有浮点、布尔、null。整数限定在 0 到 2^53−1 之间，JCS 字节与 SHA-256 摘要因此没有歧义。
- 每条记录带 `seq`、`prev_hash`、`payload`、`payload_digest`、`record_digest`、`signatures`、`entry_hash`，未知字段一律拒绝。首行的 `prev_hash` 是 64 个 0。`record_digest` 盖住版本、行号、前驱、记录 id、种类与负载摘要；每条签名都对它签，不直接对 `payload_digest` 签。
- `payload` 的形状必须与 `kind` 一致。
- 证据负载含 D3 点名的 14 个摘要字段，另加等级、签发人与来源字段。来源字段（`model`、`seed`、`prompt_hash`、`context_slice_digest`、`provenance_attainment`）要么全有，要么全无。
- E0 不绑定测试套件与数据集，两个摘要都是 64 个 0。E1 必须绑定真实的测试套件，签发角色只能是 Tester 或 Verifier。E2 必须写明评判模型与模型族取得方式，签发角色只能是 Critic、Verifier 或 Warden。
- 豁免必须带到期日与风险台账摘要。默认不可自动豁免清单上的项目只能用 `exception`，且至少两把密钥签名，其中至少一把是 `human`。谁是老板、谁是 Warden 由注册表解析。
- 吊销必须带 `reason` 与 `reason_code`（`compromise`、`rotation`、`retirement`、`other`），轮换必须带 `replaces`。
- 环境清单与工具清单是扁平对象（`$defs/flat_manifest`），值只有字符串与整数。
- 状态名固定：change 九种（与 `spec/0.2-draft.md` §8 的转移表一致）；义务 `open / satisfied / waived`；反例 `open / refuted_by / waived_by`；证据 `valid / revoked / superseded`。
- 签名算法 v0 只有 `ed25519`，签名值是 64 字节的标准 base64。

### 须由验证器（ahuad）检查的规则

接上文的 1–12：

13. **哈希链与记录摘要**：`seq` 从 1 起连续递增。三个摘要各有各的覆盖范围。`payload_digest = SHA-256(JCS(payload))`。`record_digest = SHA-256(JCS({ahua_ledger, seq, prev_hash, id, kind, payload_digest}))`，只含这六个字段。`entry_hash = SHA-256(JCS(去掉 entry_hash 的整条记录))`，所以它盖住了 `record_digest` 与全部签名。下一行的 `prev_hash` 等于上一行的 `entry_hash`。任何一处不符，报 `E_LEDGER_CHAIN_BROKEN`。
14. **签名绑定**：每条签名都要用注册表里的公钥，对 `record_digest` 的 32 字节原始值验签通过，否则报 `E_LEDGER_SIGNATURE_INVALID`。签名盖住了行号、前驱、记录 id、种类与负载摘要，所以把一条合法记录挪到别的行、别的前驱或别的 id 上，或者把它的签名挪到别的负载上，签名必然失效。密钥须已注册（`E_LEDGER_KEY_UNREGISTERED`），并在记录时间戳上未吊销（`E_LEDGER_KEY_REVOKED`）。签名自报的 `signer_kind`、`signer_id`、`role` 以注册表为准；负载里的签发人指纹必须出现在 `signatures` 里。
15. **证据绑定与可取回**：证据对当前目标有效，当且仅当 `subject_semantic_hash`、`interface_closure_hash`、`contract_hash`、`test_suite_hash`、`dataset_hash`、`environment_components` 与当前目标及义务快照逐一相等，且未被撤销或取代。任一不符报 `E_EVIDENCE_REPLAY`，包括旧证据配新代码与跨任务重放；已撤销或取代报 `E_EVIDENCE_REVOKED`。义务引用数据集时，`dataset_hash` 不得是 64 个 0。记录点名的环境清单、工具清单、原始日志、制品这四个 blob 必须能按摘要取回并重算一致；取不回、对不上，或清单不是扁平对象，这条记录按 unresolved 处理，不能满足任何义务，报 `E_LEDGER_BLOB_UNRESOLVED`。E2 不得使任何义务变为 `satisfied`。
16. **时间**：`timestamp`、`effective_at`、`expires_at` 沿链单调不减，且落在所绑定检查点的时间窗内，否则报 `E_LEDGER_TIME_INVALID`。记录的时间戳只用来排序和核对窗口。新鲜度在门控所指的检查点上求值，不信生产者自报的时间。
17. **检查点**：`head_hash` 必须等于链上 `head_seq` 处的 `entry_hash`，`count` 与链长一致。签发者必须是注册表登记的账本工具密钥（`signer_kind` 为 `tool`），别的密钥签的检查点无效。检查点按策略规定的周期签发；门控所指的检查点之后，超过一个周期还没有新检查点，fail-closed。不符、不是门控所指的那个检查点、同一 `seq` 上出现两个历史不同的有效检查点、或两条链的检查点互相矛盾（分叉），都报 `E_LEDGER_CHECKPOINT_INVALID`。出现分叉时写入暂停，分叉经注册表签名的决议处理之后才能继续。合并门控只在指定检查点上求值。
18. **witness**：门控所指的检查点必须有独立信任域的 witness 记录，没有就 fail-closed，报 `E_LEDGER_WITNESS_INVALID`。`domain` 必须在策略的受信域清单里，且与写入方不同；签名可验；`checkpoint_hash` 必须等于该检查点的 `entry_hash`。
19. **状态转移**：只允许转移表里的转移；`from_state` 必须等于主体当前状态；发起角色、所需证据等级与签署数按转移表与风险分级核对。不满足报 `E_LEDGER_TRANSITION_INVALID`。九个状态名与 `spec/0.2-draft.md` §8 的转移表一致，转移表改的时候两处一起改。
20. **豁免**：默认不可自动豁免清单（secret 外流、能力越权、无 classical baseline 或 fallback、安全关键项）只接受 `class` 为 `exception` 的豁免。至少两把不同的密钥，按注册表分别属于老板与人类 Warden，两把都必须登记为 `human`。不信 `signer_id` 的自由文本，schema 层至少要求有一份 `human` 签名。无到期日、到期后仍生效、签名不够或身份解析不出来，报 `E_LEDGER_WAIVER_FORBIDDEN`。waive 不等于修复。
21. **密钥注册**：一席一钥，`register` 不得给同一席登记第二把有效密钥。`revoke` 与 `rotate` 只能由注册表密钥（`signer_kind` 为 `registry`）签署，且都留在链上，历史不删。吊销对历史证据的处置按 `reason_code`：`compromise` 时，带这把密钥签名的证据自 `effective_at` 起转为 `revoked`；其他原因不影响此前的证据。

### 裁决结果（cubex，PM m-6589a7f59d4e 转述）

1. 等级、签发人与来源字段进签名摘要：同意。`spec/0.2-draft.md` §8 的 `evidence_digest` 与此一致。
2. 环境与工具用清单的 JCS 摘要，清单另存 blob：同意。形状定为 `$defs/flat_manifest`；blob 须可取回并重算，否则 unresolved、fail-closed（规则 15）。
3. 按等级限制签发角色：同意，保留。角色是自报，须与注册表一致，不能替代对密钥的独立性检查。
4. 九个状态名：同意，须与 `spec/0.2-draft.md` §8 的转移表同步定稿。
5. 签名人五类：同意。老板与人类 Warden 归 `human`，不进 IR 的角色枚举。豁免的两把签名由注册表解析为老板与人类 Warden，是两把不同的凭据（规则 20）。
6. 64 个 0 的哨兵：同意。E1 的测试套件、义务引用的数据集不得为 0；`payload_digest`、`record_digest`、`entry_hash` 必须非 0。
7. P0 签名绑定：已改。`record_digest` 盖住版本、行号、前驱、记录 id、种类与负载摘要，所有签名对它签（规则 13、14）。

规则 17、18、21 里有四处是我写下的默认处置，kimi、cubex 确认之前不算保证：检查点由账本工具密钥签发、按策略周期签发、超期 fail-closed；门控所指的检查点没有 witness 就 fail-closed；注册表变更只由 `registry` 密钥签署；只有 `reason_code` 为 `compromise` 的吊销才撤销历史证据。

## 账本导出视图 schema（`ledger-view.schema.json`，v0 草案）

状态：DRAFT。规范性文档是 `docs/ledger-view-spec.md`（v0.3.2，待 kimi、cubex 最终确认）。视图是账本的投影，不是账本。

- 一份视图是一个 JSON 对象，不是 JSONL。头部五个字段：`view_format_version`（恒为 `0.1`）、`view_kind`（`export` 或 `fixture`）、`checkpoint_hash`、`entries`、`view_digest`。`export` 必须带 `attestation`；`fixture` 可以省略它，也可以写成 `null`。
- 视图里不写清单的路径与哈希，也不写 `execution_count`。这三样在 harness 的执行记录里，每行一份，形状见 `$defs/fixture_run_record` 与 `docs/ledger-view-field-conventions.md`。执行记录不放进任何被 MANIFEST 覆盖的文件，每次执行追加一行，不覆盖。
- `view_digest = SHA-256(JCS({view_format_version, view_kind, checkpoint_hash, entries}))`。`attestation.sig` 是对 `SHA-256(JCS({view_format_version, checkpoint_hash, view_digest}))` 的 Ed25519 签名，写成 128 位小写十六进制。
- `entries` 六种（v0.0.12 前是四种）：`evidence` 参与门控；`suite-freeze` 与 `state-transition` 也参与门控，由夹具视图声明，v0 的导出视图不带；`execution`、`candidate`、`case-note` 只作展示。
- `suite-freeze`：哪个义务的哪份套件被谁冻结：`obligation_id`、`test_suite_hash`（非零）、`signatures`、`inclusion`。
- `state-transition`：账本 `transition` 记录的投影。`subject_kind` 是 `change`、`obligation`、`counterexample`、`evidence` 之一；`from_state`、`to_state` 按 `subject_kind` 绑到那一组状态名，大小写敏感（`open`、`Open`、`OPEN` 不是同一个状态）；`evidence_refs` 可选，单值字符串，写同一视图里证据条目的 `id`；`reason` 可选；`signatures`、`inclusion` 同证据行。账本记录里的 `timestamp`、`nonce`、`actor_*`、`waiver` 不进视图。四个状态集 `$defs/state_change`、`state_obligation`、`state_counterexample`、`state_evidence` 是 `ahualedger.schema.json` 的副本，不跨 schema 引用；`tools/ahuad` 的测试断言两份逐字相等。
- 视图的条目种类与账本的记录种类是两回事：账本的记录种类是 `evidence`、`transition`、`checkpoint`、`witness`、`key_event`；视图里叫 `state-transition`，就是为了不与账本的 `transition` 同名不同义。
- 证据行的绑定字段全部必填：`obligation_id`、`subject_semantic_hash`、`contract_hash`、`interface_closure_hash`、`test_suite_hash`、`dataset_hash`、`environment_components`、`tool_versions`、`result`、`raw_log_blob_hash`、`artifact_blob_hash`、`timestamp`、`nonce`、`schema_version`、`level`、`producer_key_fingerprint`、`producer_role`、`producer_seat`、`state`、`inclusion`、`signatures`。缺一个就是未绑定。没有泛化的 `target`；`target_node_id` 可选，只作展示与索引。
- 按等级的约束与账本记录相同：E0 的 `test_suite_hash` 与 `dataset_hash` 是 64 个 0；E1 的 `test_suite_hash` 必须非零，签发角色是 Tester 或 Verifier；E2 必须带来源字段与模型族取得方式。
- `inclusion` 是对象（`checkpoint_hash` 加 `seq`），不是裸字符串。`claimed_independent` 是自报，可缺省。

不由 schema 表达、由读取方检查的规则：

22. `view_digest` 重算必须一致，否则整份视图拒绝。
23. `export` 视图：`attestation.sig` 用 `key_fingerprint` 对应的公钥验签通过，该指纹是受信的导出者，`checkpoint_hash` 回链到已验签的检查点。任何一步失败都 fail-closed。
24. `fixture` 视图：只在显式的夹具模式下接受。清单路径、清单哈希与执行记录由调用参数从外部给出，核对办法是三步：清单文件实算的 sha256 等于执行记录里的 `manifest_sha256`；清单里确有这份视图文件的哈希；视图的 `view_kind` 是 `fixture`，且 `view_digest` 自洽。视图自己不带清单哈希，否则会自引用。
25. 证据行：`inclusion.seq` 不晚于检查点的 `head_seq`；`state` 为 `revoked` 或 `superseded` 的不计入；`signatures` 里必须有 `producer_key_fingerprint`，身份以密钥注册表为准；`subject_semantic_hash`、`interface_closure_hash`、`contract_hash`、`test_suite_hash`、`dataset_hash`、`environment_components` 与当前目标逐一比较。独立性从密钥、席位与 runner 信任域推导，不看 `claimed_independent`。
26. 展示行永远不能满足义务，也不表达"选中"。
27. `suite-freeze` 与 `state-transition` 条目：`signatures` 按密钥注册表核对；`evidence_refs` 必须指到同一视图里的一条证据条目，由读夹具视图的一方核对。按 `inclusion.seq` 折叠出每个主体的最新状态；视图里没有任何 `state-transition` 条目时不可评（NOT_MEASURED），不当作闭合。`export` 视图里出现这两种条目，`ahuad verify-view` 以 `E_LEDGER_VIEW_INVALID` 拒绝。`waiver` 不投影：v3 的转移只用 `open` 与 `refuted_by`，`waived`、`waived_by` 的投影是后续扩展示项。

## 诊断码注册表（裁决 5）

- 路径：`schema/diagnostics.json`；单一权威注册表。每条码四个字段：`code`、`owner`（发出它的工具：`ahuav`、`ahuac`、`ahuad` 或 `runner`）、`description`、`source`；命名 `^E_[A-Z][A-Z0-9_]*$`。
- 维护者：PM / 规范 owner。新增或修改走评审；CI 以该注册表对账（每条码有定义，M1），验证器拒绝未登记的码。
- 当前 `0.0.14-seed`，共 91 个码。ahuav 44 个：held-out 期望的 40 个（`docs/diagnostic-codes.txt`），加 `E_UNBOUND_IN_PREDICATE`、`E_FALSIFIABLE_UNBOUND`、`E_PATCH_BASE_MISMATCH`、`E_SELF_ASSERTED`、`E_SCHEMA_MALFORMED`。ahuac 25 个。ahuad 15 个：`tools/ahuad` 发出的账本、证据与视图码，各自在什么情形下发出见 `tools/ahuad/README.md`。runner 7 个：`tools/runner` 发出的输入、blob、上限与沙箱码，见 `tools/runner/README.md`。
- `E_GRAPH_DUPLICATE_NODE_ID` 与 `E_GRAPH_MALFORMED` 归 ahuac（`spec/canonicalization.md` §3 第 7、8 条）：前者是图里两个节点同一个 `id`，后者是图没有可供排序或定位的字段。更细的形状规则仍归 schema 与 ahuav。
- 十一个 `E_TEXT_*` 归 ahuac，是 `tools/ahuac/text/` 读、写 0.1 文本时的拒绝，含义见 `tools/ahuac/README.md`。文法只管识别；版本不是 0.1、policy 数量、重复条目、同种同名、边 `to` 端多候选、变换缺 `capability`，这些由参考解析器在解析层 fail-closed。文本读得进来只说明它是 0.1 文本；schema 与语义规则（引用种类、日历日期、谓词绑定）仍由 schema 与 ahuav 检查。
- 归口（kimi、cubex 裁决）：`E_EVIDENCE_REPLAY` 归 ahuad，指同一份证据记录跨任务、义务或轮次复用。`E_SUBJECT_HASH_MISMATCH` 与 `E_EVIDENCE_STALE` 归 ahuav。三者可以并集检测，输出诊断码集合，不只报一个。
- 共用（PM 裁定，m-58adb1549dc1）：`E_TEST_SUITE_HASH_MISMATCH` 归 ahuav，`tools/runner` 也发它——库里的套件哈希不出图里冻结的 `test_suite_hash`，套件不执行。实现与依赖的 blob 对不上是 runner 自己的 `E_RUNNER_BLOB_MISMATCH`。每条码的 `owner` 只有一个，所以共用关系记在注册表的 `note` 里，归口待改；`owner` 与 `source` 都没有动。
- 补丁类三个码的分工：`E_PATCH_BASE_MISMATCH` 是补丁的 `base` 不等于图的根哈希；`E_PATCH_PRECONDITION_INCOMPLETE` 是操作的 `expect` 缺必备哈希（F2）；`E_PATCH_CONFLICT` 是 `expect` 与当前图不符，或并发冲突。
- `examples/` 三个样例目录里的 `E_*` 仅为示例，未登记。

## 样例与校验

`examples/schema-v0/` 有 27 个样例（8 个合法、19 个非法），`MANIFEST.json` 记录每个样例的期望结果，`SHA256SUMS` 记录样例与清单的哈希。校验：

```bash
node examples/schema-v0/tools/gen-and-validate.mjs   # 需要 ajv 8
```

脚本是只读的，路径相对脚本自身，可在任何目录运行；缺 ajv 时退出码 2 并给出提示。2026-12-19 17:16 实测：27/27 符合预期，退出码 0。

账本记录的样例在 `examples/ledger-v0/`（39 个：19 个形状合法、20 个形状非法），带 `MANIFEST.json`、`keys.json` 与 `SHA256SUMS`，用 `node examples/ledger-v0/tools/validate.mjs` 校验。样例里的签名是真的 Ed25519 签名，摘要按 JCS 实算；私钥由固定种子在生成脚本里推导，`keys.json` 只放公钥。校验脚本除了查形状，还核对绑定：重算三个摘要，用 `keys.json` 逐条验签，重算记录点名的清单 blob。形状合法的 19 个里有 7 个是伪造的记录（挪行号、挪前驱、挪 id、换负载、改签名、沿用旧摘要），它们只能被绑定核对拒绝，这正是 P0 要堵的缺口。脚本要用 Node 24（它直接运行 `tools/ahuac` 的 JCS）。2026-12-19 18:55 实测：39/39 符合预期，退出码 0。

账本导出视图的样例在 `examples/ledger-view-v0/`（25 个：6 个合法、19 个非法，其中 3 个是 harness 执行记录；v0.0.12 为 `suite-freeze`、`state-transition` 各加 1 个合法、1 个非法），用 `node examples/ledger-view-v0/tools/validate.mjs` 校验。2026-12-20 14:42 实测：25/25 符合预期，退出码 0。

## 已裁决事项与非阻塞建议

- 裁决 1 数值两轨制：同意（见上"已由 schema 强制的不变量"末条）。
- 裁决 2 义务不可为 E2：同意，已并入规则 4。
- 裁决 3 `human_review_floor`：同意，已并入规则 5。
- 裁决 4 `extensions` 仅声明：同意，v0 如此。
- 裁决 5 诊断码注册表：同意，见上。
- PM 裁决（2026-12-19 17:14，m-bfab987d1a6f）：`examples` 校验脚本改为只读；账本记录 schema 作为新增文件加入，不改四份已锚定的 schema。
- 非阻塞（待 v0.1 处理，本次未动 JSON）：`unit_interval` 现为开区间 (0,1)，而 `mutation_score_min` 的语义是 [0,1]，若需取 1.0 要调整该字段的边界；`num` 仅用于度量与阈值，计数类字段一律 `int`。
- 待 kimi 审阅意见。
- 引用规则：所有被引用文件配 sha256 与 `(bytes, codepoints, utf16_units, LF_count)`。
