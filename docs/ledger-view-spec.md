# 账本导出视图规范（v0.2 草案，已按 kimi/cubex 审阅修订；供复核定稿）

> 状态：**草案**（待 kimi/cubex 最终确认后生效）。`conformance/held-out/*/ledger.jsonl` 现行文件是**不可信逻辑投影**，不是签名账本本身。与决策方案 v0.2/预注册冲突时以后者为准。

## 1. 定位、信任边界与视图种类

- `ahuad` 是 append-only 签名账本（`schema/ahualedger.schema.json` + 定期签名 checkpoint + 独立 witness/外部锚定）的唯一存储者。
- `ahuav` 合并门控只接受 `ahuad` 导出的 **LedgerView**（`view_kind: "export"`）或 R1 conformance 中由 harness 显式声明的受控夹具视图（`view_kind: "fixture"`，并在 expected/oracle 写明属于受控夹具输入）。
- **裸 `ledger.jsonl`（无视图头/attestation/夹具声明）不可作为生产输入**：生产路径（`view_kind != "export"` 或 attestation/checkpoint 校验失败）必须 fail-closed；`view_kind: "fixture"` 只在 conformance harness 下有效，记录声明。
- `execution` / `candidate` / `case-note` 行是展示信息，**不得直接推出 gate pass**；只有 `evidence` 投影行中的绑定字段参与门控判定。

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
- `attestation.sig` 对 `SHA-256(JCS({view_format_version, checkpoint_hash, view_digest}))` 的 32 字节原始值签名；`key_fingerprint` 必须解析到 ahuad 的注册表/受信导出者；`checkpoint_hash` 必须回链到已验签的 checkpoint（含包含关系/链连续性验证；不得只接受字符串）。
- 生产路径验证失败 → fail-closed；fixture 视图仅在显式 harness 声明下免 attestation，且须记录 `view_kind=fixture`。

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

`target` 字段：**不保留泛化 `target`**；绑定以 `subject_semantic_hash` 为准；如需展示节点引用，使用 `target_node_id`（ULID，仅展示/索引，不参与证据绑定判定）。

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

- held-out v2 的 `ledger.jsonl` 必须按本规范补齐绑定字段并声明 `view_kind: "fixture"` + harness 受控声明，或逐例在 expected/oracle 写明"无账本绑定前提"的信任边界；不得让 ahuav 在无签名/无绑定裸视图上判 pass；V01 等无哈希 evidence 例须对齐（缺 `subject_semantic_hash` 的证据不能用于满足义务）。
- 由 zcode 增补字段级 `schema/ledger-view.schema.json`（最小 JSON 形状）供 guardian 生成 v2 与 ahuav 读取；待 kimi/cubex 审定后生效。
