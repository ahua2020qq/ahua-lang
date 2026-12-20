# 账本导出视图规范（v0.3.3 草案，已并入 kimi/cubex 审阅修订、编码注、fixture 外部绑定与 fixture 祖先包含限制）

> 状态：**草案**（待 kimi/cubex 最终确认后生效）。`conformance/held-out/*/ledger.jsonl` 现行文件是**不可信逻辑投影**，不是签名账本本身。与决策方案 v0.2/预注册冲突时以后者为准。

## 1. 定位、信任边界与视图种类

- `ahuad` 是 append-only 签名账本（`schema/ahualedger.schema.json` + 定期签名 checkpoint + 独立 witness/外部锚定）的唯一存储者。
- `ahuav` 合并门控只接受 `ahuad` 导出的 **LedgerView**（`view_kind: "export"`）或 R1 conformance 中由 harness 显式声明的受控夹具视图（`view_kind: "fixture"`，并在 expected/oracle 写明属于受控夹具输入）。
- **夹具模式与生产模式硬隔离**：`ahuav` 必须提供显式 `--fixture-mode`（或等价），其输入须绑定 fixture manifest 路径 + `MANIFEST.sha256` 哈希 + 执行记录；生产默认拒绝无 attestation/`view_kind != "export"` 的视图。不得仅凭 harness 口头声明"受控"而让同一入口接受裸视图。
- **fixture manifest 外部绑定（避免自引用哈希不动点）**：`ledger-view.json` 内**只写** `view_kind:"fixture"` 与视图自身字段（header/entries/view_digest 等），**不写入**当前 `MANIFEST.sha256` 哈希（MANIFEST 覆盖 ledger-view 文件，写入会形成自引用）。fixture manifest 路径 + 其 sha256 + execution_count/fixture-mode 声明放在**不被 MANIFEST 覆盖的外部 harness 执行记录/调用参数**中（如 `--fixture-mode --fixture-manifest <path> --fixture-manifest-sha256 <hex> --fixture-run-record <path>`）；ahuav 校验 ledger-view 文件哈希出现在该 MANIFEST 中，并核对传入的 manifest sha256 与外部记录一致。
- **裸 `ledger.jsonl`（无视图头/attestation/夹具声明）不可作为生产输入**：生产路径（`view_kind != "export"` 或 attestation/checkpoint 校验失败）必须 fail-closed；`view_kind: "fixture"` 只在 conformance harness 下有效，记录声明。
- `execution` / `candidate` / `case-note` 行是展示信息，**不得直接推出 gate pass**；只有 `evidence` 投影行中的绑定字段参与门控判定。2026-12-20 增补（schema v0.0.12，PM m-03c3973eaaf3、m-1cc5f7b15ca8、m-18c5f250b4a5）：`suite-freeze` 与 `state-transition` 条目也参与门控，见下条。
- **视图的条目种类（view entry kind）与账本的记录种类（ledger record kind）不是一回事。** 账本 `schema/ahualedger.schema.json` 的记录种类是 `evidence`、`transition`、`checkpoint`、`witness`、`key_event`；视图 `schema/ledger-view.schema.json` 的条目种类是 `evidence`、`execution`、`candidate`、`case-note`，加上新增的两种：
  - `suite-freeze`：哪个义务的哪份套件被谁冻结——`obligation_id`、`test_suite_hash`、`signatures`、`inclusion`。
  - `state-transition`：账本 `transition` 记录的投影——`subject_kind`（`change`、`obligation`、`counterexample`、`evidence`）、`subject_id`、`from_state`、`to_state`、可选 `reason`、可选 `evidence_refs`、`signatures`、`inclusion`。账本记录里的 `timestamp`、`nonce`、`actor_*`、`waiver` 不进视图，谁做的由 `signatures` 说。视图里叫 `state-transition`，就是为了不与账本的 `transition` 同名不同义。
  - **两层的证据引用**：账本 `transition_payload.cites` 是一个 ULID，指一条账本记录；视图的 `evidence_refs` 是一个 1..64 的字符串，指**同一视图内**证据条目的 `id`。单值，不是数组，也不是账本记录 id；读视图的一方核对它指得到。
  - **状态值**：`from_state`、`to_state` 按 `subject_kind` 绑到账本的状态集（`schema/ledger-view.schema.json` 的 `$defs/state_change`、`state_obligation`、`state_counterexample`、`state_evidence`，是 `ahualedger.schema.json` 的副本），大小写敏感：`open`、`Open`、`OPEN` 不是同一个状态。这条边在转移表里合不合法，由 ahuad 在写入时判，视图不判。
  - **门控怎么读**：按 `inclusion.seq` 折叠出每个主体的最新状态。反例最新为 `open` 或 `waived_by` 时发 `E_COUNTEREXAMPLE_OPEN`；视图里**没有任何** `state-transition` 条目时不可评（NOT_MEASURED），不当作闭合，也不判拒绝。
  - **`waiver` 不投影**：v3 的转移只用 `open` 与 `refuted_by`。`waived`、`waived_by` 的投影，以及"合法豁免在视图层核不了 waiver"，是后续扩展示项。
  - **哪种视图可以带**：夹具视图声明这两种条目。v0 的导出视图只带证据行与展示行，`ahuad` 的 `export` 不产生它们，`verify-view` 遇到它们以 `E_LEDGER_VIEW_INVALID` 拒绝；导出视图以后是否携带，是本规范的未决事项。

## 2. 视图头与 attestation（格式写死）

每份 LedgerView 首行必须是 header 对象：

```json
{
  "view_format_version": "0.1",
  "view_kind": "export" | "fixture",
  "checkpoint_hash": "<sha256 hex>",
  "entries": [ ... ],
  "view_digest": "<sha256 hex>",
  "attestation": { "alg": "ed25519", "key_fingerprint": "<hex>", "sig": "<hex>" } // export 必填；fixture 可缺省但需 harness 声明
}
```

- `view_digest = SHA-256(JCS({view_format_version, view_kind, checkpoint_hash, entries}))`（JCS RFC 8785；覆盖 header 版本/种类/checkpoint 与全部 entries，不含 view_digest/attestation 自身）。
- `attestation.sig` 对 `SHA-256(JCS({view_format_version, checkpoint_hash, view_digest}))` 的 32 字节原始值签名；**编码写死：`attestation.sig` 为 64 字节 Ed25519 签名的 128 位小写十六进制字符串；`key_fingerprint` 为 64 位小写十六进制（SHA-256 指纹）；`checkpoint_hash`/`view_digest` 为 64 位小写十六进制**（与 ahualedger 一致）。`key_fingerprint` 必须解析到 ahuad 的注册表/受信导出者；`checkpoint_hash` 必须回链到已验签的 checkpoint（含包含关系/链连续性验证；不得只接受字符串）。
- **文件格式唯一**：LedgerView 是**单个 JSON 文档**（一个对象，含 header 与 `entries` 数组），不是 JSONL；禁止同一入口接受两种二义格式。v2 夹具请使用 `ledger-view.json`（单 JSON 文档）；旧 `ledger.jsonl` 仅作 v1 历史参考，不进入 v2 门禁。
- 生产路径验证失败 → fail-closed；fixture 视图仅在显式 `--fixture-mode` + manifest 路径/哈希/执行记录下免 attestation，且须记录 `view_kind=fixture`。
- **checkpoint 时序语义**：证据必须包含于门控指定 checkpoint，且在该快照上有效、未撤销；不得用"最近 checkpoint"替代包含关系。`revoked` / `superseded` / `waived` 分开记录；过期、重放、目标不匹配由验证器在该快照上从原始绑定字段推导，不得仅信视图预计算结果。
  - **v2 fixture 限制（cubex `m-8c99421d2a7a`，2026-12-19）**：现有 `schema/ledger-view.schema.json` 的 fixture 视图仅含 header `checkpoint_hash` 与 entry `inclusion.{checkpoint_hash,seq}`，没有 checkpoint 链/父指针/包含证明。因此在 v2 fixture 模式下，`ahuav` **只接受 `inclusion.checkpoint_hash === header.checkpoint_hash`（同一门控 checkpoint）的证据**；对 `inclusion.checkpoint_hash != header.checkpoint_hash` 的条目按不可验证/不绑定（fail-closed）处理，不得凭 `seq <=` 或视图自称接受祖先包含。祖先包含规则待 ahuad 实现（B13/B14）导出可验证 `checkpoint_chain`/inclusion proof 格式并经 kimi/cubex 双评审后再启用；v0.3.2 中"或其祖先"部分在 v2 fixture 中暂不适用。

## 3. evidence 投影行：精确字段（对齐 `ahualedger.schema.json`）

必需字段（缺任一 → fail-closed / unbound）：
- `obligation_id`
- `subject_semantic_hash`（绑定目标语义哈希；**缺失 = unbound，不能满足任何义务，不得补默认值**）
- `contract_hash`、`interface_closure_hash`
- `test_suite_hash`、`dataset_hash`（不适用 64 个 0 哨兵仅允许 E0/E2 且无适用数据集；E1/引用数据集时必须非零）
- `environment_components`、`tool_versions`（清单 JCS 摘要；清单 blob 可取回并重算；缺 blob 摘要按 unresolved/fail-closed）
- `result`
- `raw_log_blob_hash`、`artifact_blob_hash`
- `timestamp`、`nonce`、`schema_version`
- `level`（`E0|E1|E2`；E2 永不满足义务）
- `producer_key_fingerprint`、`producer_role`、`producer_seat`（与签名/注册表一致）
- 可选来源字段（`attested`/`self_reported` 标注，须符合 schema dependentRequired）
- 状态：`state` ∈ `valid|revoked|superseded`（与 `ahualedger` 的 `state_evidence` 对齐），并附 `checkpoint` 引用/包含证明（非裸字符串）
- 角色/签名：`signatures`（或投影等价签名标识）须可由注册表验证；`role`/`key_fingerprint` 与 payload 一致

`target` 字段：**不保留泛化 `target`**；`target_node_id`（可选）明确为节点 ULID；`subject_semantic_hash` 明确为该节点的语义版本哈希（证据绑定以它为准；`target_node_id` 仅展示/索引，不参与绑定判定）。

**64 零哨兵适用类型表**：`test_suite_hash` 仅在 E0/E2 且无适用测试套件时可为 64 个 0（E1 必须非零）；`dataset_hash` 仅在 E0/E2 且无适用数据集时可为 64 个 0（引用数据集/E1 适用数据集时必须非零）；`prev_hash` 首行可为 64 个 0；`payload_digest`/`entry_hash`/`subject_semantic_hash`/`contract_hash`/`interface_closure_hash` 不得全零。用全零逃避应存在的数据/测试绑定按未绑定 fail-closed。

## 4. 独立性、自报与新鲜度

- `independent: true` 只是自报标签；视图字段统一命名 **`claimed_independent`**，验证器必须忽略其作为独立性依据（可作报告字段）。
- 独立性只能由 ahuad 可验的签名身份（注册表）、runner 信任域、作者/审核者关系及 checkpoint 证明推导；同主体多凭据不重叠计数；无法证明时按不独立处理。
- 新鲜度按 `subject_semantic_hash`（目标当前 semantic_hash）、`interface_closure_hash`、契约/测试/数据集/执行相关环境组件比较；`blob_hash` 仅重放定位，不作新鲜度比较。
- 证据错误分工与归并：
  - `E_EVIDENCE_REPLAY`（ahuad 层）：同一 evidence digest/记录被跨任务/义务/轮次复用；
  - `E_SUBJECT_HASH_MISMATCH`（ahuav 层）：证据绑定目标 semantic_hash 与当前目标不符；
  - `E_EVIDENCE_STALE`（ahuav 层）：契约/测试/数据集/执行相关环境组件变化导致过期。
  - 三者可并集检测；若输入同时命中多个，输出诊断码**集合（顺序无关）**；每个 held-out 用例应隔离单一触发。汇总展示时优先级 `E_EVIDENCE_REPLAY > E_SUBJECT_HASH_MISMATCH > E_EVIDENCE_STALE`，但不得只报一个掩盖其他命中。

## 5. 夹具适配（v2）

- held-out v2 的 `ledger-view.json`（单 JSON 文档，替代旧 `ledger.jsonl`）必须按本规范补齐绑定字段并声明 `view_kind: "fixture"`（manifest 路径/哈希/执行记录按 §1 外部绑定），**valid 正例必须补齐全部必备字段**；**生成原则：除证据类负例外，其他 invalid 例也应携带满足绑定要求的有效 evidence，避免全部先撞 `E_EVIDENCE_MISSING` 而无法隔离各自攻击语义**；缺字段的负例按预期 unbound 拒绝；不得让 ahuav 在无签名/无绑定裸视图上判 pass；V01 等无哈希 evidence 例须对齐（缺 `subject_semantic_hash` 的证据不能用于满足义务）。`execution/candidate/case-note` 仍只作展示，不得用来满足义务。
- 由 zcode 增补字段级 `schema/ledger-view.schema.json`（最小 JSON 形状）供 guardian 生成 v2 与 ahuav 读取；待 kimi/cubex 审定后生效。
