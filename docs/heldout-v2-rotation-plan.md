# held-out v2 轮换与重签前置条件（2026-12-19 18:10 CST）

依据：kimi `m-f0ba01289d15`、`m-8b6e1ba87a97`；cubex `m-915c703a5b47`、`m-78aea121794b`、`m-c3a6f793743f`。本文件是 PM 汇总的执行口径；冲突时以双方消息与预注册为准。

## 1. 最终确认集强制轮换

- 旧最终 12 例（v1 分区 `V09,V10,C05–C08,X01–X04,P04,P05`）退役，归档标 `retired_after_design_exposure`，不得用于 R1；旧最终集视为已污染。
- 调参集 38 例保留（`V01–V08,M01–M08,S01–S07,F01–F04,C01–C04,T01–T04,P01–P03`）；任何实现方仍只可读取 `tuning_set`。
- guardian 造 12 个新最终确认例，新 ID（建议 `V11,V12` + 4 个 host/capability + 4 个 context + 2 个 patch/governance），保持 50 = 38 + 12、valid=10/invalid=40、50/50/50 唯一、40 reject 码唯一；优先改变攻击实现、输入结构与 ID，不是只换文件名/ULID；给出 old→new 覆盖映射；新码名全部登记 `schema/diagnostics.json`。
- 访问边界：新最终 12 例的夹具、设计描述、期望码/码名、对照表只对 guardian/PM/kimi/cubex 可见，不得放入实现方可读的 `DESIGN.draft.md` 或目录；`MANIFEST`/`index` 仅保留最终集 ID 与文件哈希/冻结承诺。任何最终集访问记 access log；再次发生触发再轮换。
- 新最终集 `execution_count=0`；v2 MANIFEST 标记"修订重签（实现已开工）+ 最终集轮换（设计暴露事件）"，记录探针与 DESIGN 读取事件，不得写"从未接触"。

## 2. canonicalization v2 定稿规则（zcode 执行，guardian 依赖）

1. **修正规范与实现不一致**：`semantic_view` 的 Transform `impl` 替换为 `{lang, entry, body}`，其中

   `body = SHA256(UTF8("ahua-impl-v0\n" + blob_hash))`

   `blob_hash` 为 64 位小写十六进制裸串，**不做 JSON 字符串序列化**。保留现有实现和向量值；改 `spec/canonicalization.md` §5.1 文本与 §2 记号说明，避免套用 `H(tag, x)` 的 JCS 定义。
2. **顶层 `nodes` 排序并入 `base`**：规范化前将顶层 `nodes` 按 `id` 升序（UTF-16 码元序列比较）排序；节点内部语义视图仍按 §5.1。
3. **顶层 `edges` 排序并入 `base`**：按每条边的 `(from, to, kind)` 元组升序（各字段 UTF-16 码元序列比较）排序；相同元组的重复边保留原相对顺序（结果相同）。`nodes`/`edges` 以外的数组保持原顺序。
4. **重复节点 ID 拒绝**：顶层 `nodes` 出现重复 `id` 时整体拒绝，新增诊断码 `E_GRAPH_DUPLICATE_NODE_ID`（owner `ahuac`）并登记 `schema/diagnostics.json`。
5. 同步更新 `tools/ahuac` 实现、单元测试与向量（`tests/vectors/*.v1.json` → 新版本号，如 `v2`），在规范中写明旧 `base` 算法作废、`base` 仍无域标签；更新 `spec/0.2-draft.md` §3 引用。
6. zcode 提交新 `spec/canonicalization.md`、`tools/ahuac` 源文件哈希与测试结果；guardian 据此重算全部 v2 `base`/`expect`。在此之前 `bf65ff59…` 不作冻结依据。

## 3. LedgerView、证据与 M06

- 采用 `docs/ledger-view-spec.md` v0.3.2 + `docs/ledger-view-field-conventions.md`（选项 A 外部 harness 绑定）。
- `ledger-view.json` 单 JSON 文档，`view_kind:"fixture"`；可省略或置 `attestation:null`；不写 manifest 哈希/路径/`execution_count`。执行记录写入外部 `execution-log.jsonl`（`execution_id, mode, view_path, view_sha256, manifest_path, manifest_sha256, invocation.argv, started_at, exit_code, result`），追加不覆盖，不进 MANIFEST。
- valid 10 例与绝大多数 invalid 例必须携带满足绑定要求的有效 evidence；仅证据类负例（M01、M02、M06 等）可缺失/无效证据，并在 `index.json`/`expected.json` 标 `evidence_exception:true` 与原因；每个 invalid 例 oracle 写明"前提已满足、唯一触发点"。
- M06 隔离为单一触发；`E_EVIDENCE_REVOKED` 恢复独立覆盖；`E_SELF_ASSERTED` 在 M02 覆盖；V05/M01/M02/M06 DESIGN 迁移表同步。

## 4. V02/V03 宿主规范化：不阻塞 v2 冻结，阻塞 M6/R1

- kimi/cubex 口径：V02/V03 不阻塞 v2 定义冻结，但 v0 下不得写成实测 accept；R1/M6 前须完成窄范围宿主规范化（V02 固定版本 TS AST 解析/规范化打印；V03 TypeChecker 绑定感知证明，含 normalizer_version、语言版本、前后 AST hash、binding map hash、dynamic-free 检查与独立 runner 签名），并带正反证明向量。
- **PM 核查发现**：现 v2 草稿中的 V02/V03 与 V01 **除 `graph.id` / `patch.id` / `context_slice_digest` 外完全相同**，三者 `impl.blob.blob_hash` 均为 `2d31518d…`（图内占位）且 patch `impl.blob.blob_hash` 均为 `8d412ff3…`；即当前 V02/V03 并未包含"仅格式变化"或"内部 alpha-renaming"的宿主实现差异，不能作为宿主规范化证明用例。
- 处置（待 kimi/cubex/guardian 确认）：
  - v2 冻结中保留 V02/V03 的 ID 与 50 例计数，但明确标 `host_normalization_pending: true`（写入 DESIGN/README/MANIFEST 说明；不把它们计为 v2/harness 实测 accept）；R1 前由 guardian 补真正的宿主变体（不同 impl blob）与证明制品，更新 `expected.json` 后再纳入。
  - 预注册计数不变（valid=10）；不把 V02/V03 改成 reject。

## 5. 新最终集双审结论（2026-12-19 18:14 CST）

- kimi `m-f89da0d55a8e`、cubex `m-c54fe5cb0b36`：接受退役 `E_COUNTEREXAMPLE_FORGED_CLOSE`（P05）、新增独立 `E_EVIDENCE_REVOKED`（R03）；按"有记录的覆盖变化"写入 v2 MANIFEST/交付说明/覆盖矩阵，不写"完全等价"；P05 码保留在 `schema/diagnostics.json` 注册表，`docs/diagnostic-codes.txt` 更新为新 40 码。
- R12 必须改为 schema-valid patch（不能使用不存在的通用 `set` op），在 Builder 角色下提议需更高角色的合法操作，由角色层以 `E_PATCH_ROLE_FORBIDDEN` 拒绝；oracle 写明 schema-valid、唯一触发=角色禁止。
- MANIFEST 最小披露：公开 MANIFEST/index 只列最终集 opaque IDs（R01–R12）、count:12、valid:2/invalid:10、sealed vault manifest 的 sha256；不列 behavior/code/oracle/场景/描述/逐文件哈希。完整 per-file 哈希、expected、oracle 与夹具正文仅存 guardian 受控 `final_vault/`（实现方不可读、不进 DESIGN、不进公开 GitHub）；R1 由受控 harness 临时挂载并追加外部执行记录。
- edges 排序定稿（kimi/cubex 均确认）：`(from,to,kind)` 元组升序，各字段 UTF-16 码元比较；重复元组边保留原序；nodes 按 id；重复节点 ID 由 `E_GRAPH_DUPLICATE_NODE_ID` 拒绝。
- V02/V03（cubex `m-a517d0244731` 裁决 A）：guardian 已改为真实 IR 层有效变体（V02 仅目标 Transform `note` 变化；V03 仅 `graph.id` 变化）；计入 `active_valid=10, pending_valid=0`，删除 `host_normalization_pending`，expected/oracle 不再声称 v0 支持宿主格式/alpha-renaming；调参集内容变化写入 v2 MANIFEST 变更说明（old→new hash/原因）。**宿主规范化缺口另立记录**：M6/R1 前另补真实不同 impl blob 的宿主变体、V02 AST 规范化打印、V03 TypeChecker 绑定感知证明制品与正反向量（或 v0.1 规范），经 kimi/cubex 双评审；未闭环前不得宣称 M6 达标。
- R01 祖先 checkpoint 包含的可验证性（fixture 无 checkpoint 链数据）待 kimi/cubex 裁决 A（提供辅助链证明）或 B（调整 R01）。
