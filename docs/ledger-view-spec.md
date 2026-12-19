# 账本导出视图规范（v0 草案，供 kimi/cubex 审定；D5/D3/ahualedger 配套）

> 状态：**草案**，待 kimi/cubex 审定后生效。`conformance/held-out/*/ledger.jsonl` 现行文件是**不可信逻辑投影**，不是签名账本本身。

## 1. 定位与信任边界

- `ahuad` 是 append-only 签名账本（`schema/ahualedger.schema.json` + 定期签名 checkpoint + 独立 witness/外部锚定）的唯一存储者。
- `ahuav` 的合并门控输入是 **ahuad 导出的逻辑视图（LedgerView）**；视图必须可由 `ahuav` 回链校验到指定 checkpoint（导出头含 `checkpoint_hash`、`view_digest` 与 ahuad 签名/attestation）。**无 attestation 的裸视图只能用于测试夹具/展示，不得作为生产合并依据**；在 R1 conformance 中 harness 显式声明夹具视图为受控输入并记录。
- `execution` / `candidate` / `case-note` 行是展示信息，**不得直接推出 gate pass**；只有 `evidence`/`transition`/`checkpoint` 投影中的绑定字段参与门控。

## 2. 证据行必需绑定字段（缺任一 → fail-closed / unbound）

每条 evidence 必须绑定：
- `obligation_id`
- `target`（至少 `semantic_hash`；按义务类型需 `interface_closure_hash`）
- `contract_hash`、`test_suite_hash`、`dataset_hash`（不适用时按约定 64 个 0，但仍需字段存在）
- `environment_components`（执行相关组件清单/摘要）
- `level`（E0/E1/E2；E2 永不满足义务）
- `subject_semantic_hash`（证据目标对象哈希）
- `revoked` 状态（含撤销/过期/重放判定）
- `checkpoint`（证据所属/最近的签名 checkpoint 引用，或包含关系可回链）
- 签发者签名身份（公钥指纹）与角色；来源 `attested`/`self_reported` 标记

**强制规则**：
- 缺 `subject_semantic_hash` 的证据为 **unbound，不能满足任何义务**（不能默认为已绑定）；
- 缺关键绑定字段（obligation/target/contract/test/dataset/相关环境/level/checkpoint/status）一律 fail-closed；
- `independent: true` **只是自报标签**，验证器不得据此判定独立性；独立性必须由 ahuad 可验的签名身份、runner 信任域、作者/审核者关系及 checkpoint 证明推导；无证明时按不独立处理；
- 证据新鲜度按 semantic_hash/interface_closure_hash/契约/测试/相关环境组件比较；`blob_hash` 仅重放定位，不作新鲜度比较；
- 同一证据跨任务/跨义务/跨轮次重放报 `E_EVIDENCE_REPLAY`；目标 semantic hash 不匹配报 `E_SUBJECT_HASH_MISMATCH`；契约/测试/数据集/执行相关环境变化报 `E_EVIDENCE_STALE`（三者可并集检测，但必须分别可定位）。

## 3. 过渡与夹具适配

- 现行 held-out v1 的 `ledger.jsonl`（`execution/candidate/counterexample/case-note` 简化形状）不满足上述绑定要求；v2 夹具须要么补齐必需绑定字段并声明为受控 harness 输入，要么由 guardian 说明每个用例的信任前提；不得让 ahuav 在无绑定/无签名的裸视图上放行。
- `ahuad` 负责导出 LedgerView 与 attestation；`ahuav` 只读导出视图（或受控夹具视图）。字段级 JSON Schema 待 kimi/cubex 审定后由 zcode 增补 `schema/ahuacontext`/新 `ledger-view` schema。
- 本规范与 `docs/evidence-model.md`、`schema/ahualedger.schema.json`、`docs/preregistration.md` 冲突时以决策方案 v0.2 与预注册为准，并回报 PM 修订。
