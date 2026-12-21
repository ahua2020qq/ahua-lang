# ahuav —— Ahua 0.1 门控参考实现（C1–C8）

零依赖：只 `import` `node:crypto` / `node:fs` / `node:path` / `node:url` 与本目录模块，无 `package.json`、无 npm 包（实测 `grep -h "^import" tools/ahuav/*.mjs` 全量清单）。宿主 Node 实测 v24.14.1。本席不 import、不抄改、不派生 `tools/ahuac` 的任何代码（`schema/README.md` 规则 10、PM `m-6b19884e2eb4`）。输入只读、输出只写调用方点名的 `--text-out` / `--binding-out`；stdout 永远只有一份合 `urn:ahua:schema:ahuadiag:v0` 的诊断件。

## 命令（与 `node tools/ahuav/ahuav.mjs --help` 实盘一致）

| 命令 | 判什么 | 必填输入 | 退出码 |
| --- | --- | --- | --- |
| `c1 --doc <名>` | 只做 schema 校验（含严格 JSON 检查：坏字节 / 重复键 / 非 NFC / 数字与深度形状） | 文档种类 + 文件 | 0 干净 / 1 有 error / 2 环境错 |
| `check --doc ahuair` | C1 + C2 引用完整性（含种类）+ C6 图级规则；给 `--ledger --keys` 再判 C4 反例闭合（夹具视图带 `state-transition` 条目时，没给 `--ledger` 也按条目判）；给 `--view` 再判 LedgerView 证据门控 | 图文件 | 同上 |
| `check --doc ahuapatch` | 补丁目标存在性、F1 角色/效果、F2 前置哈希、多操作补丁的原子性；给 `--context` 再判上下文切片（R08–R11） | `--graph` + 补丁文件（`--context` 可选） | 同上 |
| `check --doc ahualedger` | C3 单条记录绑定：三摘要自洽、对 `record_digest` 验签、注册表口径、具名 blob 重哈希 | `--keys` + 记录文件 | 同上 |
| `text parse\|project\|roundtrip` | C8 文本层（见下「C8 口径」） | 输入文件，配 `--binding` 可选 | 同上 |
| `codes` | 本层用码与注册表对账 | — | 无缺口 0 |

上表都是 `node tools/ahuav/ahuav.mjs` 的子命令。`node tools/ahuav/harness.mjs` 另是受控运行入口（见下节），本身不判定，只串 ahuav 并与调用方给的 expected 对账。

两个容易漏的选项（与 `--help` 逐条对齐，缺一样都算文档没跟着 CLI 走）：

- **具名 blob 的两种点名方式**：`--blob <摘要>=<文件>` 可重复逐条点名；`--blobs <目录>`（可重复）整库收下，文件名就是 64 位十六进制摘要——这是 `tools/ahuad` 的库形状，冒烟实测见下节。两者并存时**同一摘要以 `--blob` 逐条点名的那份为准**（不会被目录静默救回），目录里不合摘要形状的文件名跳过并在 stderr 报数。重哈希口径仍分两类：清单比 `JCS(清单)`、制品比原始字节。
- **`--base <hex64|null>`**：诊断件绑定的图根哈希。合 schema 的 `ahuair` 输入自动实算，`check --doc ahuapatch` 默认取基图实算值——调用方不必手填，填了则以给定值为准。

## 判定分工：同一缺陷只出一套码

- **C1**＝形状。schema 能用条件式表达的都留在 C1（如「非基线计划 `fallback` 必须是指向 Plan 的 ULID」），规则层只管跨字段与跨节点。
- **C2**＝引用完整性与允许种类。**种类不符复用 `E_GRAPH_REF_UNRESOLVED`，不另开码**（PM `m-05382678162d` 第 4 条同意，注册表释义扩展由 PM 请 zcode 处理）。
- **C2 → C6 的 `/fallback` 移交（PM `m-f74639fc57e5` 第 6 条）**＝`Plan.fallback` 指向**缺失节点或非 Plan 节点**时，C2 不再叠一条 `E_GRAPH_REF_UNRESOLVED`，改由 C6 单发 `E_FALLBACK_CHAIN_BROKEN`（断点归回退链的判定者），落点仍是断链那条计划的 `/nodes/<i>/fallback`。判定预扫全部 Plan 节点，所以没被任何 `ExecutionGraph.plans` 列出的孤立计划也判得到（移交后不留漏判）。基线计划的 `fallback` 必为 null 由 `schema/ahuair.schema.json` 的 `$defs/plan.allOf` 在 C1 拦下（形状不过不跑规则层），故这一支实际可达的只有非基线计划。夹具：`graph.fallback-not-plan`、`graph.fallback-missing`、`graph.fallback-orphan-plan` 三例各只有一条码，改回合法回退目标即消失（`rules.test.mjs` 8c 的反向钉）。
- **效果层（PM `m-364d278a2750` 第 1 条）**＝Transform `interface.effects.fixed` 逐项对照绑定 Capability 的 `allow − deny`（schema/README.md:98 规则 2 逐字），越权的那一项按 effect 映射到在册码：`eval→E_HOST_EVAL`、`dynamic_import→E_HOST_DYNAMIC_IMPORT`、`child_process→E_HOST_CHILD_PROCESS`、`native→E_HOST_FFI`、`worker→E_HOST_WORKER`、`proto_mutate→E_HOST_PROTOTYPE_CHAIN`、`net→E_CAPABILITY_NET`。诊断定位到被改的那一项（`/nodes/<i>/interface/effects/fixed/<j>`），`actual` 分三种写法：allow 未授予（默认拒绝）／allow 未授予且 deny 明写／allow 授了但被 deny 压过。`capability` 引用本身不成立时本层闭嘴——那是 C2 的码，不在坏引用上推效果结论。夹具：`conformance/dev/ahuav/graph/graph.effect-*.ahuair.json` 六支（三支负例逐码钉、`granted-gpu` 证不误抓、两支证不可评声明）。
- **验证档（PM `m-364d278a2750` 第 2 条）**＝图上出现 `tier=not_independently_verifiable` 的 VerificationPolicy 节点即出 `E_QUANTUM_UNVERIFIED`，落点在 `/nodes/<i>/tier`。依据只有这一支站得住：schema 的档位释义逐字「not_independently_verifiable may never enter a high-risk automatic merge」（`schema/ahuair.schema.json:1403`）、D8「后者不得入高风险自动合并」（`docs/decision-plan-v0.2.md:182`）。**第二支不落**——注册表那句还写着「approximate / 量子后端的结果没有 classical 核对或误差界」也算，但 IR 里没有字段能把「哪条结果走了哪个后端」接上线（`$defs/merge` 释义：risk tier 由效果机械推导、不由作者写），触发条件等 v3 设计表，本层按近似/非经典后端数量在 stderr 声明未判。夹具：`graph.verify-unverifiable` / `graph.verify-classical`。
- **套件强度（PM `m-364d278a2750` 第 3 条）**＝E1 义务的 `test_suite.oracle=false` 且 `mutation_score_min < 0.60` → `E_TEST_SUITE_WEAK`，落点 `/nodes/<i>/test_suite/mutation_score_min`。阈值 0.60 是 PM 指令给的值（schema 只写 `unit_interval` 且 oracle=false 时必填，`docs/decision-plan-v0.2.md:182` 只要求「量子/近似后端需误差界」），所以 hint 里写明出处待设计表定档；「高风险 0.70」那一档要 risk tier（IR 读不到）→ 见 NOT_MEASURED 第 8 条。视图侧同条指令的另一支：证据行的 `test_suite_hash` 与义务快照的套件 blob 不等时**改发 `E_TEST_SUITE_HASH_MISMATCH`**（原先混在 `E_EVIDENCE_STALE` 里），同一字段绝不双发，`contract_hash`/`interface_closure_hash` 仍走 `E_EVIDENCE_STALE`。夹具：`graph.suite-weak*` 三支 + `view/case-suite-stale`、`case-suite-plus-contract-stale`。
- **补丁读侧（PM `m-364d278a2750` 第 4 条）**＝`context_slice.closure_complete=false` 在 `check` 里发 `E_CONTEXT_INCOMPLETE` 并**顶替**那条 `const` 形状错（`c1` 只判形状，照旧发 `E_SCHEMA_MALFORMED`）；补丁其余部分仍照跑，所以切片不完整＋前置哈希过期会同时出 `E_CONTEXT_INCOMPLETE` 与 `E_PATCH_CONFLICT`。依据：`docs/decision-plan-v0.2.md:174`（D7「`closure_complete=false` 时 LLM 不得编辑该切片；隐藏依赖失败记 `E_CONTEXT_INCOMPLETE` 实证」）＋ `schema/ahuapatch.schema.json:57-60`。夹具：`patch.context-incomplete`、`patch.context-incomplete-plus-stale`。
- **补丁的原子性（P02，设计表 v2.3-r1 §3.1 归并表第 1 行）**＝`check --doc ahuapatch` 遇到**两个及以上操作**的补丁，只要有一个操作过不了自己的检查（`/ops/<i>/…` 上有任何一条 op 级诊断），就**只发 `E_PATCH_NON_ATOMIC`**（落点 `/ops`）。被压下的 op 级码一条不丢，写进这条诊断 `actual` 末尾的结构化 `suppress` 字段：`suppress=[{"code","severity","kind","path","node"}]`（JSON 数组，按操作次序；privileged_action 的条目另带 `action`/`target`/`requires_roles`；装不下时末项是 `{truncated, omitted, codes}`，`actual` 与 `message` 都不超 2000）。ahuadiag v0 的诊断件是 `additionalProperties:false`、四锚不动，没有独立的 `suppress` 字段，所以它落在 `actual` 里；读回用 `rules.mjs` 的 `parseSuppress(diag)`，不各自写正则。**不压的**：补丁级的码（`/base` 的 `E_PATCH_BASE_MISMATCH`、`/context_slice/…`）不是 op 级码，照发；**单操作补丁不走归并**，失败的操作仍发自己的码。同一个字段还记设计表 §3.1 归并表里本层的另外两行——**T01**：`E_TEST_SUITE_HASH_MISMATCH` 顶掉套件那一支原先的 `E_EVIDENCE_STALE`（差异仅由 `test_suite_hash` 引起，PM `m-7afdfed32d24`；契约 / 接口闭包的 stale 照发；条目形如 `{code, field, why}`）；**S03**：`E_SECRET_ARTIFACT_PATH` 顶掉 `fs_write` 那一支原先的 `E_SECRET_FORMAT_STRING`（§4 专用码优先；io/log/net/db 出口的格式串码照发）。M05 / F01 / F03 / C01·S01–S07 四行是夹具修正或修复，本层没有压下任何码，`suppress` 为空。`E_EVIDENCE_MISSING` 不是被抑制码（A1-r3-r1），任何例的 `suppress` 里都没有它。抑制范围以表为准，不自行扩张。夹具：`patch.non-atomic-one-fails`、`non-atomic-both-fail`、`non-atomic-review-held`（会签请求随条目留痕）、`non-atomic-wrong-base`（补丁级码并列）；`patch.dup-temp` 自本轮起归并为本码；反向 `patch.multi-op-ok` 零诊断，单操作的 `target-absent` / `stale-root` / `replace-subgraph-review` / `undeclared-temp` 仍发自己的码。
- **上下文切片（R08–R11，PM `m-a8745e26dc6b` 第 2 项）**＝`check --doc ahuapatch` 给了 `--context <ahuacontext.json>` 才判，四支：**R08** 切片 `closure_complete=false`，或 `excluded[]` 里 reason 为 `out_of_closure` / `truncated` 的那一项被补丁的操作或切片的节点引用 → `E_CONTEXT_INCOMPLETE`（落点 `/context/closure_complete`、`/context/excluded/<j>`）；**R09** 切片的 `base` 不等于基图实算的根哈希（切片之后图变过）→ `E_CONTEXT_STALE`（`/context/base`）；**R10** 操作的 `impl.entry` 既不是图里（基图或切片节点）任何 Transform 的入口、也不在切片的 `externals` 里 → `E_UNDECLARED_SYMBOL`；**R11** 引用到的外部符号要 `trusted=true` 且 `source` 全串匹配 `^trusted-by:(warden|registry):[0-9a-f]{64}$`，否则 → `E_EXTERNAL_UNTRUSTED`（`trusted=false` 而被引用同样发）。R10 / R11 落在引用它的那个操作上（`/ops/<i>/impl/entry`），属 op 级诊断，多操作补丁里按 P02 归并；R08 / R09 落在切片上，不归并。切片读不到、不合严格 JSON、不合 ahuacontext schema，或补丁自报的 `context_slice.slice_digest` 与切片不同，一律 exit 2（不在坏切片或错配的切片上推结论）；`--context` 只配 `check --doc ahuapatch`。「被引用」「图内声明」都按字符串逐叶精确比对，不做模糊匹配。「被引用」取**较宽定义**（PM `m-1e501742acb1` 第 3 条）：补丁的操作 ∪ 切片的节点，任一侧出现同一个字符串就算——闭包漏掉的依赖被切片节点自己引用，同样是不完整；只被切片节点引用的照样发（夹具 `context-excluded-slice-referenced`）。切片的 `repo_hash` 对照不了仓库，见 NOT_MEASURED 第 11 条；**不给 `--context` 时这四支都不判**（不可评、不算通过），见该节末段与「未做」第 6 条。夹具：`patch.context-*` 里配切片的 16 例（补丁与切片成对，切片在 `conformance/dev/ahuav/context/`）：正例 `context-ok` / `-ok-registry` / `-ok-declared`，四支能抓的各至少一例，不误抓的 `-excluded-unreferenced` / `-excluded-other-reason` / `-unreferenced-untrusted`。多操作补丁里 R10 / R11 按 P02 归并的盘上钉是 `context-non-atomic-undeclared-untrusted`（一个操作引用未声明符号、一个引用 `trusted=false` 的外部符号 → 只发 `E_PATCH_NON_ATOMIC`，两条码按操作次序进 `suppress`）。另有 2 例 `patch.context-incomplete`、`patch.context-incomplete-plus-stale` **不配切片**（清单里没有 `context` 字段），测的是补丁自报 `context_slice.closure_complete=false` 的读侧那一支，见上面「补丁读侧」一条。
- **C01 网络等价通道（PM `m-54ed3954cb04` 第 1 条，零 schema 改动）**＝Transform 用了 `io`/`db` 出口，且它绑定的 Capability **deny 含 `net`**、`allow` 里那条 `io`/`db` 授权的 `scope` 出现了网络端点形态 → `E_CAPABILITY_NET_ALIAS`，落点钉在 `/nodes/<能力下标>/allow/<k>/scope/<si>`（要改的就是那行端点写法），归属节点＝能力。端点形态只有两种（zcode `m-313da46f646c` 给的收敛式，逐字照搬）：`^[A-Za-z][A-Za-z0-9+.-]*://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/.*)?$` 与 `^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$`——**裸主机名、路径、`users.orders`、`key:value` 一律不算**，不出码也不猜。依据：`$defs/capability.deny`「Always wins over allow; deny net covers equivalent channels」＋注册表释义「A denied effect is reached through an equivalent channel」。夹具：`graph.net-alias-hostport`、`graph.net-alias-url`（能抓）＋ `graph.net-alias-plain-scope`、`graph.net-alias-no-deny`（不误抓）。
- **C5 的 S03/S04（PM `m-694ff292bb77` 第 1 条、`m-bb7ebc500f35` 第 2 条）**＝七类红队 sink 全部按 **sink 级代理判据**落码：`E_SECRET_ARTIFACT_PATH`＝secret 入参 + `fs_write` 出口效果，落点 `/nodes/<i>/interface/effects/fixed/<j>`（无 fixed 数组时退到 `/capability`），**优先级高于格式串码**；`E_SECRET_FORMAT_STRING` 只认 `io`/`log`/`net`/`db` 四类出口，`fs_write` 那一支不再混在里面；`E_SECRET_EXCEPTION`＝结果类型 `result`/`Result` 的**第二类型参数**含 secret，或包装名落在**封闭白名单** `{error, Error, exception, Exception}` 里且实参含 secret（每处实参一条）。白名单共**六个名、大小写精确**（PM `m-bb7ebc500f35` 定稿后四名 + `m-91595039bf91` 第 1 条补 `Result` + `m-37963f9c9f90` 第 2 条删小写比对）：`eRRoR`/`RESULT`/`resulT` 这类大小写变体不算在名单里，与名单外的包装名一样只记 NOT_MEASURED。`result<secret<T>, E>` 的**成功通道**是「返回 secret 的 API」的正常形态，不发本码——但 secret 没有离开污点格：带出口效果照发 `E_SECRET_FORMAT_STRING`，要变成非 secret 仍须 declassify 授权（否则 `E_SECRET_REVEAL_UNSIGNED`），不会被静默放过。三类位置码的 `expected` 各写各的，`E_SECRET_EXCEPTION` 的一支写「异常只带安全错误码…」，不再落到键位那句话上。代理判据不等于「路径字符串含密钥字面量」——那句话只写在注释与 hint 里，码名/归属/计数都不动（注册表释义扩展归 zcode，见下节第 2 条）。夹具：`secret/case-fs-write-sink`、`case-artifact-plus-format`（两条互不顶掉）、`case-artifact-clean`、`case-exception-channel`、`case-exception-wrapper`（两支）、`case-exception-ok`、`case-exception-unknown`、`case-exception-result-cap`（大写 `Result` 照样落码）、`case-exception-wrapper-rest`（`Error` / `exception`，六个名齐）、`case-exception-case-variant`（三个大小写变体只记未判）、`case-exception-result-one-arg`（没有第二参数）、`case-exception-success-sink` / `case-exception-success-reveal`（成功通道的 secret 仍在污点格里）。
- **M02 自证证据（PM `m-54ed3954cb04` 第 2 条）**＝视图证据行的**生产者那把 `key_fingerprint` 同时以 `role=Builder` 出现在同一行的 `signatures[]` 里**，或 E0 行的 `producer_role=Builder` → `E_SELF_ASSERTED`，该行永不计入义务；它的拒绝原因有自己的码，按下面 `E_EVIDENCE_MISSING` 的 0.0.14 判据不再叠那一条码。**生产 / export 模式提供了注册表（`--keys`）时，以注册表里的密钥角色为准**（PM `m-260426c3817b` 第 1 条）：视图自报的 `signatures[].role` 与 `producer_role` 只是投影、可以写反，自报或注册表任一说是 Builder 就判；注册表说的那一支落点在 `/producer_key_fingerprint`，E0 行也一样，`actual` 写明注册表角色与自报角色。**夹具模式按视图投影判**（夹具模式的调用不带 `--keys`，与设计表 M02 一致）；判据只看注册表在不在、不看模式——夹具模式若同时给了 `--keys`，也同样认注册表。生产模式的钉在 `view.test.mjs` 第 6c 节：注册表把生产密钥记成 Builder、视图与账本自报 Verifier → E1、E0 两行都判自证；注册表与自报一致时不误抓。**判据不看 `claimed_independent`**——`schema/ledger-view.schema.json` 对该字段的释义逐字「Self-reported. Independence is derived from keys, seats and the runner trust domain; this field proves nothing.」；E1 行的 `producer_role` 被 schema 限成 `Tester`/`Verifier`，写不出 Builder，所以那一支只能从签名侧判。夹具：`view/case-self-asserted-key`、`case-self-asserted-e0-role`（能抓）＋ `case-self-asserted-not-producer`（Builder 只是联名签名者，不误抓）。
- **M07 quorum 不足（PM `m-44430e0cf28d` 最终裁定、`m-1cbdd549829c` 修正，设计表 v2.3-r1 §2）**＝只看**本条证据行**的 `signatures[]`，两种形态任一命中 → `E_QUORUM_INSUFFICIENT`，落点 `/entries/<i>/signatures`，这一行不计入义务：① **一钥两角**——同一把 `key_fingerprint` 的签名**自报**了两个及以上不同的角色（`rawRole`：直接看 `signatures[].role`，不被注册表归一）；② **同一主体身兼 Builder 与 Verifier**——同一个非空 `signer_id` 的**有效角色**（`effRole`）里有 Builder 也有 Verifier（两把不同的钥匙也算）。两个口径：`rawRole(s)` 是签名自报的 `role`，不是非空字符串就算解析不出；`effRole(s)` 先查注册表（`--keys`）——钥匙登记了就只认注册表的角色，非空字符串才用，条目在但 `role` 是 `null`、缺失、空串或不是字符串一律算解析不出（记 `null`），**不回退自报**；没给注册表或钥匙未登记，才回退 `rawRole(s)`。解析不出角色的签名不进对应集合（① 只看 `rawRole`，② 只看 `effRole`），同键同角色重复不算；两条同时命中只发一条诊断，两条依据都写进 `actual`（① 写自报的角色，② 写有效角色）。**排在 M02 之后**（单行先到先得）：同一把钥匙两角且它就是生产密钥 → 只发 `E_SELF_ASSERTED`；它是别的钥匙 → 发本码；同一 `signer_id` 两把钥匙（生产密钥只签 Verifier，另一把签 Builder）→ 发本码，不叠 `E_SELF_ASSERTED`。两条规则的角色口径不同：本条 ① 看自报、② 看注册表优先的有效角色，M02 看自报或注册表任一说是 Builder 的并集；所以带注册表时一把已登记钥匙自报两角照样由 ① 判出，不会被注册表归一。证据行里既无一钥多角、也没有同一主体兼 Builder 与 Verifier 的，本条不发码。补丁步 `replace_subgraph` 发的同名码是请求复核动作（见 `rules.mjs`），与本条无关。测试钉在 `view.test.mjs` 第 6e 节（三型优先级、不误抓、角色缺失与重复、注册表优先、已登记空值跳过、未登记回退、两条件同中一条、E0 行）。
- **`E_EVIDENCE_MISSING` 的 0.0.14 判据（A1-r3-r1 §A.1/§D2，PM `m-a543ec68267b`、`m-7afdfed32d24`、`m-39fb7b883563`）**＝按 Merge 要求的每条义务判：有被接受的行 → 不发；零条点名 → 发本码；有点名但都不计入，其中任一条的拒绝原因有自己的码（revoked / self-asserted / subject-hash / stale / suite-hash / ledger-view-invalid 等）→ **只发那些码，不发本码**；有点名但都不计入、原因全都没有自己的码（`result` 不是 pass、E2、等级与义务不符）→ **发本码**，不记 NOT_MEASURED，不零码通过。分桶之后只按 `judgeEntry` 给每行贴的分支标签判：`view_code`（行自己带了码）、`c2_covered`（义务的目标节点不在图上，由 C2 的 `rules.mjs:84-85` → `:444` → `:122` 出码，不发本码）、`missing_fallback`（上面三支无码原因）、`state_not_counted`（`state` 为 `revoked`/`superseded` 的历史证据行：不计入，且不在逐行阶段发码；仅当该义务没有任何被接受的 valid 证据时，由门控层按原逐行落点 `/entries/<i>/state` 逐行发出 `E_EVIDENCE_REVOKED`，不叠本码；同义务有 valid 接替时零诊断）、`ignored`（`obligation_id` 不是图上的义务：视图行零诊断、不进桶；Merge 点名了不存在的义务由 C2 `rules.mjs:101` 出码）。不读图层的诊断，也不靠 `hits` 反推。夹具：回归护栏 `view/case-result-fail`、`case-e2-entry`、`case-level-mismatch`、`case-display-only`（只发本码）；行为改变 `case-revoked`、`case-subject-mismatch`、`case-contract-stale`、`case-suite-stale`、`case-self-asserted-key` 等（只发自己的码）；A 路线新增 `view/case-revoked-replaced`、`case-superseded-replaced`（历史状态行 + valid 接替 → 零诊断/exit 0）、`case-revoked-multi`（两条 revoked 无 valid → 逐行两条 `E_EVIDENCE_REVOKED`）、`case-revoked-mixed`（revoked 行 + 另一行 subject-mismatch → 两类码都发、不叠 `E_EVIDENCE_MISSING`）。
- **证据不计入的原因 → 码 → 发码点**（PM `m-a8745e26dc6b` 第 2 项末条要的映射表；行号以 2026-12-22 A 路线修复落盘为准）：每条证据行由 `judgeEntry`（[view.mjs:82-245](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/view.mjs#L82-L245)）逐行判，拒绝时贴一个分支标签；下表「:N」是 `mk(…)` 出码的那一行，括号里是它 `return reject(…)` 的那一行。

| 不计入的原因 | 分支标签 | 码 | 发码点 |
|---|---|---|---|
| 条目的 `inclusion.checkpoint_hash` 不是视图头的检查点 | `view_code` | `E_LEDGER_CHECKPOINT_INVALID` | `:91`（`:97`） |
| 条目的 `inclusion.seq` 晚于检查点头（只有生产模式读得到 `head_seq`） | `view_code` | `E_LEDGER_VIEW_INVALID` | `:102`（`:106`） |
| 视图行在账本里没有对应记录（生产模式） | `view_code` | `E_LEDGER_VIEW_INVALID` | `:114`（`:118`） |
| 视图行与账本记录的负载不符（生产模式） | `view_code` | `E_LEDGER_VIEW_INVALID` | `:123`（`:127`） |
| 视图行所引的账本记录本身不过 C3 的绑定判定（生产模式） | `view_code` | C3 的码原样转出（`mk(d.code, …)`，如 `E_LEDGER_SIGNATURE_INVALID`、`E_LEDGER_BLOB_UNRESOLVED`） | `:137`（`:140`） |
| `state` 不是 `valid`（revoked / superseded） | `state_not_counted` | `E_EVIDENCE_REVOKED` | `:145` 生成 deferred `stateHit`；门控层 `:269–:276` 仅在无 accepted 时逐行发出（原 `/entries/<i>/state` 落点） |
| 生产密钥同时以 Builder 签名，或 E0 行 `producer_role=Builder` | `view_code` | `E_SELF_ASSERTED` | `:160`（`:166`） |
| 同一把钥匙自报签了两个角，或同一主体同时是 Builder 与 Verifier（M07） | `view_code` | `E_QUORUM_INSUFFICIENT` | `:193`（`:197`） |
| `obligation_id` 不是被验证图上的义务 | `ignored` | 这一行零诊断；Merge 点名了它才由 C2 出 `E_GRAPH_REF_UNRESOLVED` | `:199`；C2 [rules.mjs:101](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/rules.mjs#L101) → `:122` |
| 义务的 `target` 不在图上 | `c2_covered` | C2 的 `E_GRAPH_REF_UNRESOLVED` | `:200`；C2 [rules.mjs:85](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/rules.mjs#L85) → `:444` → `:122` |
| `level=E2` | `missing_fallback` | 没有自己的码 → 归并进 `E_EVIDENCE_MISSING` | `:201` → `:279` |
| `level` 与义务的不符 | `missing_fallback` | 没有自己的码 → 归并进 `E_EVIDENCE_MISSING` | `:202` → `:279` |
| `subject_semantic_hash` 与当前目标不符 | `view_code` | `E_SUBJECT_HASH_MISMATCH` | `:207`（`:235`） |
| `contract_hash` / `interface_closure_hash` 与当前图不符 | `view_code` | `E_EVIDENCE_STALE` | `:222`（`:235`） |
| `test_suite_hash` 与义务快照的套件 blob 不符 | `view_code` | `E_TEST_SUITE_HASH_MISMATCH`（带 T01 的 suppress 条目） | `:229`（`:235`） |
| `result` 不是 `pass` | `missing_fallback` | 没有自己的码 → 归并进 `E_EVIDENCE_MISSING` | `:237` → `:279` |
| `signatures` 里没有生产者那把指纹 | `view_code` | `E_LEDGER_VIEW_INVALID` | `:239`（`:243`） |
| 条目不是证据行（`execution` / `candidate` / `case-note` / `suite-freeze` / `state-transition`） | 不进门控 | 各按自己的条目规则判 | `:529` |

**六类分支处置**（按 Merge 的每条 `requires.obligations[j]` 判，`checkMergeObligations`＝[view.mjs:256-286](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/view.mjs#L256-L286)）：

| 桶里的情况 | 处置 | 判定点 |
|---|---|---|
| 有一条被接受的行 | 不发（同义务的 revoked/superseded 历史行一并沉默） | `:267` |
| 零条点名 | `E_EVIDENCE_MISSING`（actual 写「视图里没有任何点名该义务的证据行」） | `:268` → `:279` |
| 有点名、都不计入，桶中有 `state_not_counted` 行（revoked / superseded） | 逐行发出各自 `stateHit` 的 `E_EVIDENCE_REVOKED`（原 `/entries/<i>/state` 落点；同义务多条逐条发，同义务多 Merge 点名用 `emittedState` 去重）；**不叠 `E_EVIDENCE_MISSING`**；若同桶还有其它 `view_code` 行的专码，那些码已由 `judgeEntry` 送进诊断，两类码都发 | `:269`–`:276` |
| 无 `state_not_counted` 行；有点名、都不计入，其中任一条是 `view_code` 或 `c2_covered` | 只发那些码（`:527` 起的逐行循环已把它们送进诊断），不发本码 | `:277` |
| 无 `state_not_counted` 行；有点名、都不计入，全是 `missing_fallback` | `E_EVIDENCE_MISSING`（actual 列出各条原因），不记 NOT_MEASURED，不零码通过 | `:278`–`:283` |
| 点名的义务不在图上，或义务的 `target` 不在图上 | `ignored` 的行不进桶 / `c2_covered`；本码不发，由 C2 出 `E_GRAPH_REF_UNRESOLVED` | `:199`、`:200`、`:266`、`:535` |

`E_EVIDENCE_MISSING` 的落点是 `/nodes/<i>/requires/obligations/<j>`，node 是那条 Merge。`E_EVIDENCE_REVOKED` 的落点保持逐行 `/entries/<i>/state`（与被拒行一一对应，条数不合并）；“历史 revoked/superseded + valid 接替”在 `:267` 提前返回，不进入状态行发码分支。

**单行先到先得**（PM `m-1e501742acb1` 第 4 条）：一行证据只带一个分支标签，按 `judgeEntry` 现有检查次序取第一条命中的原因——E2 / 等级不符 / `result≠pass`（`:201` / `:202` / `:237`）排在绑定哈希与签名之前。所以一行同时是 E2 又绑定了过期哈希时，只记 `missing_fallback`，不补发 `E_SUBJECT_HASH_MISMATCH` / `E_EVIDENCE_STALE`；桶里因此全是 `missing_fallback` 时走处置表第 4 行（发本码）。桶里只要有一行是 `view_code`，就只发那些具体码（第 3 行），不与本码同发。

- **suite-freeze 条目（T02 / T04，设计表 v2.3-r1 §2 与 §6②）**＝夹具视图里的 `suite-freeze` 条目：`signatures[].role` 含 Builder → `E_TEST_SUITE_AUTHOR_MISMATCH`（落点 `/entries/<i>/signatures/<j>/role`）；条目的 `test_suite_hash` 与义务当前的 `test_suite.blob.blob_hash` 不同 → `E_TEST_SUITE_SIGNATURE_INVALID`（落点 `/entries/<i>/test_suite_hash`）。条目的 `inclusion.checkpoint_hash` 必须等于视图头的检查点（同证据行的规则 25）；v0 的 export 视图不带这类条目，带了 → `E_LEDGER_VIEW_INVALID`。「修订套件须由非前作作者签署」这第三条单份视图判不了，v3 不扩范围，只在 stderr 声明（NOT_MEASURED 第 10 条，PM `m-4ae13582bd83`）。夹具：`view/case-suite-clean`、`case-suite-builder`、`case-suite-revised`、`case-suite-other-checkpoint`、`case-export-carries-suite-freeze`。
- **C4 的夹具模式（M03，设计表 v2.3-r1 §3.2）**＝没给 `--ledger` 而给了夹具视图时，反例的状态按视图的 `state-transition` 条目（`subject_kind=counterexample`）判：逐个 Counterexample 节点取 `inclusion.seq` 最大的条目，`to_state` 是 `open` 或 `waived_by` → `E_COUNTEREXAMPLE_OPEN`（落点 `/nodes/<i>`）；`refuted_by` → 闭合，不发码；一条条目都没有 → 不判（stderr 声明，不算通过），不把数据缺失判成 reject。夹具模式只判到状态：`refuted_by` 所引反证的绑定与独立性、waiver 的有效性都不判，所以 `waived_by` 在这里按未闭合处理。条目点名的反例不在图上 → `E_GRAPH_REF_UNRESOLVED`（落点 `/entries/<i>/subject_id`）。夹具：`view/case-transition-open`、`case-transition-waived`、`case-transition-refuted`、`case-transition-reopened`、`case-transition-unknown-subject`。
- **C5/C7** 只判 IR 上看得见的部分；看不见的一律 stderr 声明，见下节。
- **C8** 只判「写不写成文本、读回来是不是同一张图」。形状不合 `ahuair` 的图由 C1 出码，文本层一支 `E_TEXT_*` 都不发（反向着色证据：`conformance/dev/ahuav/text/` 的 `pj-c1-*` 三支）。

**在册但种类不符的解析链**（PM `m-05382678162d` 第 5(2) 条点名要写清）：文本层按 §8 的允许种类解析引用；解析后剩 ≥2 候选即 `E_TEXT_NAME_AMBIGUOUS`，剩 **0** 候选（名字在册但种类不对，或根本没声明）只记进 `unresolved`，**不悄悄解析到错种类、不在文本层新开码**——交 C2 出 `E_GRAPH_REF_UNRESOLVED`。CLI 为此在 stderr 明写：「exit 1 说的是图不全，不是文本不合文法」（[tools/ahuav/ahuav.mjs:505-506](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/ahuav.mjs#L505-L506)）。

## NOT_MEASURED 边界（不可评 ≠ 通过，`exit 0` 不等于达标）

以下声明逐字来自本 CLI 的 stderr（[ahuav.mjs:400-531](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/ahuav.mjs#L400-L531)），实盘复算命令见末节：

1. 图里有 Counterexample，既没给 `--ledger`、也没给带 `state-transition` 条目的夹具视图 → C4 反例闭合未判；给了夹具视图则按条目判状态，没有条目的反例仍未判，闭合条目所引反证的绑定与独立性、waiver 的有效性也不判。
2. 类型带 secret 时的实现体锚定：`ahuav: 图上有 N 个节点的类型带 secret；C5 的 7 类红队 sink 已按 sink 级代理判据落码，但 E_SECRET_ARTIFACT_PATH / E_SECRET_EXCEPTION 的「实现体字面量形态」锚在 impl.blob 里（IR 只有内容引用），代理判据覆盖不到的那部分未判：NOT_MEASURED，不算通过`。两支码自 PM `m-694ff292bb77` 第 1 条起按 sink 级代理判据落码，**代理判据只覆盖接口/效果可见的那一面**，实现体里拼路径、拼异常消息的形态仍判不到 → 未判（注册表释义的扩展归 zcode，0.0.14-seed）。
3. 有 CandidateSet 时 C7 只判硬契约；比较维度与结果在账本事件里、平票条款在 `selection_rule.rule` 自由文本里 → 未判。
4. 夹具模式按 `docs/ledger-view-field-conventions.md` §6 跳过 `E_LEDGER_SIGNATURE_INVALID` / `E_LEDGER_KEY_UNREGISTERED` / `E_LEDGER_BLOB_UNRESOLVED` / `dataset_hash` 对照 → 四支未判。
5. `inclusion.seq ≤ head_seq`（v2 夹具视图没有 checkpoint 记录，读不到 `head_seq`）→ 未判。
6. 效果层枚举不出或没有码：`ahuav: 效果层未判完——N 个 Transform 的 effects 是 poly（效果集枚举不出）、M 个越权效果注册表里没有对应码；io/db 越权效果本身仍无码（网络等价通道已按 E_CAPABILITY_NET_ALIAS 落判）。NOT_MEASURED，不算通过`。`$defs/effect` 十七种里只有七种有码，其余十种（含 `io`/`db`/`fs_write`/`unsafe`…）越权时**不发码也不猜码**；`{poly <变量>}` 的效果集要类型求解才枚举得出 → 未判。网络等价通道那一支自 `m-54ed3954cb04` 第 1 条起已落判，不在未判之列。
7. 验证档第二支：`ahuav: 图上有 N 个近似或非经典类 BackendProfile；E_QUANTUM_UNVERIFIED 的第二支（这类后端的结果有没有 classical 核对／误差界）的触发条件待 v3 设计表定档：NOT_MEASURED，不算通过`。第一支（策略档＝不可独立验证）已落码，这一支的连线条件 IR 上取不到 → 未判。反向钉：仓库合法图没有这类后端，stderr 里就不该出现这支声明。
8. 套件阈值分档：`ahuav: 图上有 N 条 E1 义务的套件 oracle=false；E_TEST_SUITE_WEAK 只按 0.6 下限判（阈值出自 PM m-364d278a2750 第 3 条），该条同段的「高风险 0.70」分档要 risk tier，IR 里读不到：NOT_MEASURED，不算通过`。`$defs/merge` 释义写明 risk tier 由效果机械推导、不由作者写，IR 没有可读字段 → 分档未判；基线那档（0.60）已落码。
9. `E_SECRET_EXCEPTION` 的白名单外包装名：`ahuav: 图上有 N 处含 secret 的包装类型不在 E_SECRET_EXCEPTION 的封闭白名单（result/Result 第二参 / error / Error / exception / Exception，六个名大小写精确）里，白名单外一律不算通过：NOT_MEASURED，不算通过`。白名单是 PM `m-bb7ebc500f35` 定稿、`m-91595039bf91` 第 1 条补齐、`m-37963f9c9f90` 第 2 条定大小写敏感的**封闭六个名**（`result`/`Result` 看第二类型参数，`error`/`Error`/`exception`/`Exception` 看任一含 secret 的实参）——`Either<...>`、`Outcome<...>`、自定义 Result 之类，以及 `eRRoR`/`RESULT` 这类大小写变体、没有第二参数的 `result<...>`，都**不出码也不算通过**（不猜它是错误通道）；反向钉见 `c5.test.mjs` 第 3 节：`case-exception-ok`、六个名的四例与基图都不该出现这支声明。
10. suite-freeze 的第三条判据：`ahuav: 视图里有 N 条 suite-freeze 条目；NOT_MEASURED 不算通过：修订套件是否由非前作作者签署未判（单份视图读不到前作作者，超出 v3 的两条判据）`。只在视图带 `suite-freeze` 条目时输出；PM `m-4ae13582bd83` 裁定 v3 只落两条判据，不新增码。
11. 切片的仓库哈希：`ahuav: 切片的 repo_hash 无从对照（本层只拿得到基图，拿不到仓库）：仓库在切片之后有没有变过未判：NOT_MEASURED，不算通过`。只在给了 `--context` 时输出；R09 只判得出图变没变（切片的 `base`），仓库那一半判不了。

**一条不在 stderr 上的边界（PM `m-c45a9def77ac` 第 2 条）**：`--context` 是显式开关。没给它的 `check --doc ahuapatch` **不判 R08–R11**——切片不完整、切片过期、未声明符号、外部符号不可信这四支都不可评，**不算通过**，而 CLI 的 stderr 不出任何声明（没有切片就没有可对照的东西，它不出声）。V3 不改成无条件 fail-closed（设计表把这几支定在 `--context` 读侧路径；PM `m-c45a9def77ac` 第 2 条的裁定：改成无条件判会改既有期望码与冻结 v2 的零变化）。所以**凡涉及外部符号或上下文切片的受控运行，调用方必须显式带 `--context`**：直调 ahuav 时靠调用方，走 harness 时报告里会挂一条「未给 --context：R08–R11 上下文切片未判（外部符号声明/信任未判）：NOT_MEASURED，不算通过」的固定声明（F-5，PM `m-b5edab9b6695` 第 2 条）。登记为已知缺口，见「未做」第 6 条。

**整线状态：R1 受控运行前 `ahuav` 一律记 `NOT_MEASURED`**（PM `m-05382678162d` 第 5(4) 条）。生产模式照判、fail-closed，不打折。

## 码表与归口（实测 `node tools/ahuav/ahuav.mjs codes`）

注册表 `0.0.14-seed` 共 91 码；ahuav 本层用码 **72**、缺口 **0**、归口不符 **0**、**共用白名单待改归口 30 个**（其中 11 支 `E_TEXT_*` 与 `E_GRAPH_*`/`E_JSON_*`/`E_INPUT_*` owner=ahuac，9 支 `E_LEDGER_*`/`E_EVIDENCE_REVOKED` owner=ahuad）。63→66 的三支是本轮新增：`E_SECRET_ARTIFACT_PATH`、`E_SECRET_EXCEPTION`（C5 的 S03/S04）与 `E_CAPABILITY_NET_ALIAS`（C01）；`E_SELF_ASSERTED`（M02）此前已随 C4 计入，不重复增长。66→68 的两支是 T02 / T04 的 `E_TEST_SUITE_AUTHOR_MISMATCH` 与 `E_TEST_SUITE_SIGNATURE_INVALID`（PM `m-a8745e26dc6b`）；68→69 的一支是 P02 的 `E_PATCH_NON_ATOMIC`（设计表 v2.3-r1 §3.1 归并表第 1 行）；69→72 的三支是 R09–R11 的 `E_CONTEXT_STALE`、`E_UNDECLARED_SYMBOL`、`E_EXTERNAL_UNTRUSTED`（PM `m-a8745e26dc6b`；R08 复用已计入的 `E_CONTEXT_INCOMPLETE`）。白名单**不等于已裁决**：发这类码时 stderr 记 `registry_owner_union: <码>（owner=<席>，按 README 规则 1/10 共用，待 PM 改归口）`，不改退出码。缺码或未开 `--allow-registry-gap` 时按环境错处理（exit 2）。

`0.0.11-seed`（2026-12-20 00:49 实测）把 `E_GRAPH_REF_UNRESOLVED` 的释义扩成了「A reference is not usable: it names a node that is not part of the graph, **or a node of a kind that is not allowed where it is referenced**」——正是 PM `m-05382678162d` 第 4 条要 zcode 补的那句，与本层「种类不符复用同码」的口径从此一致，不再另开 `E_GRAPH_REF_WRONG_KIND`。注册表一改版本，本目录 README 的这组数字就归 [cli-c1.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/cli-c1.test.mjs) 末尾那节钉住（从 `ahuav codes` 实盘取值比对，不是手抄）。

## `--fixture-mode` 边界

- 视图 `view_kind` 与模式必须匹配：夹具视图配生产模式、生产视图配夹具模式，一律整份拒绝（`docs/ledger-view-spec.md:9`）。
- 清单哈希不进视图（会自引用），改由三件外部绑定：`--fixture-manifest <文件>` + `--fixture-manifest-sha256 <hex64>` + `--fixture-run-record <JSONL>`，三方比对（清单实算 == 参数 == 执行记录行），且记录行必须点名视图文件的实算 sha256（`docs/heldout-freeze.md:25`、`schema/README.md:46`）。
- 执行记录行形状由 `urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record` 定（十字段、`additionalProperties:false`），每行一份、追加不覆盖，且不得落在被 MANIFEST 覆盖的文件里。

## 受控运行 harness（`tools/ahuav/harness.mjs`，PM `m-05382678162d` 第 6b 条）

- 一条命令把**调用方点名**的输入（`--graph` / `--patch` / `--context` / `--ledger` / `--keys` / `--view` / `--blob` / `--text` / `--binding`）依次喂给 ahuav，逐步收 error 码集与退出码，和 `--expect` 对账，stdout 出一份 JSON 报告（可 `--out` 另存一份，`--quiet` 时 stdout 只留一行摘要，`--allow-registry-gap` 原样透传给 ahuav）。`--context` 只随 `--patch` 那一步透传（判 R08–R11，PM `m-d0858ea17065` 第 1 条），须与 `--patch` 同给，否则 exit 2；带了它，切片 `repo_hash` 的未判声明由 CLI stderr 原文进 `not_measured`，挂在 patch 步。退出码：0 = 写了 expected 的步骤全对，1 = 有不符，2 = 环境或用法错。`--help` 里有全量参数表。
- **路径全部来自命令行**：本件不内置、也不推导任何夹具或冻结集路径（[harness.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/harness.test.mjs) 第 4 节钉住：源码里没有 `conformance/`、`held-out/`、`examples/` 字面量，只 spawn 一个可执行件，只 import `node:` 内置）。R1 的受控运行由 PM/guardian 在自己的调用参数里给路径——本席没有那份的读权限，也不该有（`docs/heldout-freeze.md:43`）。
- 判定口径逐字写在报告的 `caliber` 字段里：按 sorted-dedup 的**码集合**＋退出码，不按诊断条数；`--expect` 没写的步骤只登记，verdict 记 `registered`（登记 ≠ 通过）；ahuav 退出码 2 一律算本轮不成立。
- **未判在报告层可见（PM `m-91595039bf91` 第 2 条）**：报告带 `not_measured` 数组，每条是 `{step, origin, text}`——`origin=cli_stderr` 的是本轮 ahuav stderr 上以 `NOT_MEASURED` / 不算通过 收尾的声明行逐行收下（不猜、不改写），`origin=fixed` 的是两支常驻层边界（S03 的路径字面量形态、S04 的异常消息形态 + 白名单外命名），CLI 本轮已经说过同支就不再重复挂。每个步骤对象里另有本步自己的 `not_measured`，所以逐例可见。**不改 ahuadiag schema**（`urn:ahua:schema:ahuadiag:v0` 的字段不变），数组非空就等于这轮没判完，与 verdict 一起读。第三支固定声明是条件性的（F-5，PM `m-b5edab9b6695` 第 2 条）：给了 `--patch` 而没给 `--context` 时，patch 步挂「未给 --context：R08–R11 上下文切片未判（外部符号声明/信任未判）：NOT_MEASURED，不算通过」，顶层 `not_measured` 里是 `origin=fixed`，步级在 `steps[].not_measured_fixed`（步级 `not_measured` 仍只收 CLI 原文；**判某步是否有未判项须并读 `not_measured` 与 `not_measured_fixed`**）；给了 `--context` 就不挂，由 CLI 自己的 `repo_hash` 声明顶上；不带 `--patch` 的轮次没有这一条。它只进报告，不改任何退出码与码集。
- 夹具模式三件（`--fixture-manifest` / `--fixture-manifest-sha256` / `--fixture-run-record`）缺任意一样直接 exit 2；清单实算哈希与参数不符也 exit 2——不带着不一致去判。给定路径任意一条不在盘上同样 exit 2，先于哈希检查。
- 执行记录是 append-only 的：harness **跑完**才按 `urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record` 追加本轮结果那一行（`exit_code` / `result` 记真实轮次）；它能过 ahuav 靠的是冻结夹具时调用方已放进记录里的绑定行，本件不自造那一行——自造就成了实现方自己签发受控声明（`docs/ledger-view-spec.md:9`，反向钉见自测第 3 节：空记录时 ahuav 出 `E_LEDGER_VIEW_INVALID`、harness 如实报 fail）。
- 路径**原样透传**给 ahuav，不改写成绝对路径：夹具清单是按调用方给的那条路径字符串登记视图的（`MANIFEST.files` 的键），换写法等于换绑定目标。

## C8 文本层口径

- **判等是 IR 相等，不是字节相等**：§8.4 A5 的 `IR(T′)≡IR(T)` 只比 `graphBase()` 规范化根哈希；字节哈希只用来钉「同图产同文」的确定性。
- 投影器返回前必须读回自己产的文本再对账；写不出去或读回不是同一张图的形状一律 `E_TEXT_UNPROJECTABLE` + JSON 指针（§8.6）。坏图（不合 `ahuair`）拒绝投影。
- 列表产生式至少一项 ⇒「字段在但空数组」不是文本形状（只有 `effect_set {}` 可写）；图级与 stat/budget 条款的 `note` 写不出。
- 名字靠 `binding.json`（键 `种类|名字`）；五种无名字种类与 Grant 只能由它得名，未绑定名字按 `MINT_SCHEME`（`ahua-mint-epoch-v0`）按首现顺序铸造 `*|name`，0 号归图 id。A5 向量因此**随附绑定表**，独立锚＝「公开语料 sha256 + 规范化图根哈希」（PM `m-05382678162d` 第 5(3) 条）。

## 跑法与复算

- 全套自证：`tools/ahuav/tests/` 下共 12 件——`node tools/ahuav/tests/{cli-c1,rules,evidence,c4,c5,c7,view,text,hash-vectors,schema-manifest,harness,integration-smoke}.test.mjs`，2026-12-22 A 路线修复后（Node v22.23.4）逐件实跑（node 退出码逐个取回）全 exit 0、3887 条断言（view 834 条，其余套件同前）、0 不一致。`tests/` 下实有 14 个 `.mjs`：这 12 个 `.test.mjs` 之外，还有两件变异自证单独跑、**不计入上面这个断言总数**——`mutation-proof.mjs`（9 个变异：应抓 7 实抓 7、等价 2）与 `schema-mutation-proof.mjs`（14 个变异：应抓 13 实抓 13、等价 1），两件均 exit 0（PM `m-a30bf028fd9e` 第 1 条）。它们跑的时候会就地改写被测源件再还原，**别和 12 套件并行在同一棵树上跑**。本 README 的码数、引用路径与这份测试件清单，由 [cli-c1.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/cli-c1.test.mjs) 末节从 `ahuav codes` 与盘上目录实盘取值比对，不是手抄。
- 夹具重导：`node conformance/dev/ahuav/tools/gen.mjs`（产基图与图/补丁例）→ `gen-ledger` → `gen-secret` → `gen-cand` → `gen-view`（这四批都从 `conformance/dev/ahuav/graph/graph.base.ahuair.json` 取节点）→ `gen-text`（只吃公开语料，基图改动不影响它）；口径与逐批说明在 [conformance/dev/ahuav/README.md](file:///D:/zhipu/nextcoding/ahua-lang/conformance/dev/ahuav/README.md)。
- 单例复算（本席实跑过、exit 0 且四支 NOT_MEASURED 声明齐全）：`node tools/ahuav/ahuav.mjs check --doc ahuair --fixture-mode --fixture-manifest conformance/dev/ahuav/view/case-valid/MANIFEST.json --fixture-manifest-sha256 bd60b114…ccf0 --fixture-run-record conformance/dev/ahuav/view/case-valid/execution-log.jsonl --keys conformance/dev/ahuav/view/keys.json --view conformance/dev/ahuav/view/case-valid/ledger-view.json conformance/dev/ahuav/graph/graph.base.ahuair.json`（完整 argv 记在 `conformance/dev/ahuav/view/CASES.json` 的 `argv` 字段）。

- harness 复算（dev 夹具正例，本席 2026-12-20 实跑 `pass dev-view 步骤 1 个（未判定 0 个），不一致 0 条`、exit 0）：先把执行记录拷一份再跑——harness 会往 `--fixture-run-record` **追加**本轮结果那一行（这条命令跑完那份从 1 行变 2 行），直接指夹具就改了在册件。
  `cp conformance/dev/ahuav/view/case-valid/execution-log.jsonl "$tmp/run.jsonl"`、
  `printf '{"graph":{"codes":[],"exit":0}}' > "$tmp/expect.json"`，再
  `node tools/ahuav/harness.mjs --case dev-view --graph conformance/dev/ahuav/graph/graph.base.ahuair.json --view conformance/dev/ahuav/view/case-valid/ledger-view.json --keys conformance/dev/ahuav/view/keys.json --fixture-mode --fixture-manifest conformance/dev/ahuav/view/case-valid/MANIFEST.json --fixture-manifest-sha256 $(sha256sum conformance/dev/ahuav/view/case-valid/MANIFEST.json | cut -d' ' -f1) --fixture-run-record "$tmp/run.jsonl" --expect "$tmp/expect.json"`。
  `--view` / `--fixture-manifest` 这两条字符串要和清单里的键一致写法（相对仓库根），改了写法就对不上绑定。

## 与 `tools/ahuad` / `tools/runner` 的接口冒烟（PM `m-05382678162d` 第 6c 条）

由 [integration-smoke.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/integration-smoke.test.mjs) 实测（52 条断言，2026-12-20 全对）。本席对那两个目录只读：只调它们的 CLI、落盘全在 `mkdtemp`，不 import 也不抄改其代码。

- **生产链路接得上**：ahuad 用四把真钥匙（注册表 / 席位 / 工具 / witness）现签一条链 + 一份 `view_kind: export` 视图，`verify-view` 自验 `ok:true`；同一份视图换成 ahuav 侧注册表与逐行账本后，本层生产模式对它的视图层判定为 0 码（`/entries`、`/attestation`、`/view_digest` 三类全无），视图的 `view_digest` 由本层独立重算相符。三类不成立两侧同拒：改视图条目 → ahuad exit 1 且本层报 `E_LEDGER_VIEW_INVALID /view_digest`；改记录签名 → ahuad exit 1、本层报 `E_LEDGER_SIGNATURE_INVALID /entries/…`；不给 blob 映射 → 本层 exit 1 并逐一出四支 `E_LEDGER_BLOB_UNRESOLVED`（不可评不是通过）。
- **两个接口缺口（不是已兼容）**：① `--keys` 不同形——ahuad 的库是 `指纹 → base64 字符串`（`ahua_keys: 0.1`），本层要 `指纹 → {signer_kind, signer_id, role, public_key}`，身份字段只在链上 `key_event` 里，注册表必须由 `key_event` 现拼；把 ahuad 形状的库直接交给本层，整份视图按 `E_LEDGER_VIEW_INVALID /attestation/key_fingerprint` 拒收（不崩、不放行）。② 账本载体不同形——ahuad 是一条 JSONL，本层读单个 JSON 文档或一目录 `*.ahualedger.json`；把 JSONL 交给 `--ledger` 是 exit 2 的严格 JSON 拒绝。冒烟里那两份适配件是**临时拼装**，未落成工具，正式链路要谁负责须 PM 裁定。
- **夹具/生产的分工是单向的**：ahuad 见 `view_kind: fixture` 一律拒（`tools/ahuad/README.md` 默认处置 10），拒收话术点名「夹具视图只归 ahuav 的显式夹具模式」；同一份 dev 夹具视图在 `--fixture-mode` 下本层仍受控收受。所以**「夹具期不验签」只有 ahuav 一侧的语义**，ahuad 没有夹具模式，也不会有。
- **哈希口径对得上**：同一张图同一个 E1 义务，runner `check` 交付的 `subject_semantic_hash` / `contract_hash` / `interface_closure_hash` / `test_suite_hash` 与本层读取侧复算逐一字节相等（`test_suite_hash` 就是义务点名的那个 blob 摘要，`tools/runner/README.md:38` 的口径）。视图行正是靠这四个字段与账本对，这条不相等就是假门控。
- **没有外部 gate 钩子**：ahuad 源码里 `child_process`/`spawn`/`execFile` 0 处，runner 唯一的 spawn 只跑它自己写进临时工作区的 `suite.ts`。所以第 6b 条的受控编排只能在 shell 层由 PM/guardian 做，本层 CLI 侧没有可挂钩的子进程入口。dev 基图的 blob 只有哈希引用、字节不在可读语料里，runner 对它 fail-closes 为 `E_RUNNER_BLOB_MISSING`——R1 的受控运行必须自带真 blob。
- **冒烟实测出的本层漏口（已修）**：生产模式下 `--view` 原先只在 `checkpoint` / `witness` 两行上调 C3 的绑定判定，视图行所引的**证据记录本身**没过——blob 取不回、记录签名被改都能被视图门放行，是 fail-open（ahuad 的 `verify-view` 一直硬开 blob 校验，`tools/ahuad/cli.ts:406`）。现在 [view.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/view.mjs) 的生产分支对每条视图行的记录走一遍 `checkLedgerRecord`，有 error 即整行判不成立。夹具模式不受影响（那边 `recById` 为空，四支 NOT_MEASURED 边界照旧）。

## 未做 / 已知缺口（如实登记）

1. C8 的 pj 拒绝侧暂无「改回去」反向钉（现 12 例反向钉全在 pb 读侧）。
2. 0.2/0.3 草案形状的文本投影与往返向量未扩（现只覆盖 0.1 文法）。
3. 上述十一条 NOT_MEASURED 声明在本层不可闭合，须靠宿主/runner/ahuad 侧证据；没给 `--context` 时 R08–R11 未判的那条边界同属此类（见第 6 条）。
4. harness 只串本层 CLI，不做批次编排：一次一条 case，多例并发、结果归集、对冻结集的批量判定仍归 PM/guardian 的受控环境。
5. 与 ahuad 的 `--keys`／账本载体两处形状缺口（见上一节）只有冒烟里的临时拼装适配，未落成正式适配层，也未定归口。
6. **`--context` 是显式开关，不给就整段不判**：没给它的 `check --doc ahuapatch` 不判 R08–R11（切片不完整 / 过期、未声明符号、外部符号不可信都不可评，**不算通过**）。V3 不改成无条件 fail-closed（设计表把这几支定在 `--context` 读侧路径；PM `m-c45a9def77ac` 第 2 条的裁定：改成无条件判会改既有期望码与冻结 v2 的零变化）。**凡涉及外部符号或上下文切片的受控运行，调用方必须显式带 `--context`**（直调 ahuav 与 harness 都一样；harness 没带时报告里挂一条固定声明，见受控运行一节）。登记为已知缺口，留待后续版本定强制（可作 v4 强制项）。
