# LedgerView 字段级约定（配套 `docs/ledger-view-spec.md` v0.3.2）

来源：cubex 裁决 `m-78aea121794b`（2026-12-19 UTC），经 kimi `m-8b6e1ba87a97` 确认选项 A。v0.3.2 正文保持不变；本文件记录字段级细节，供 `schema/ledger-view.schema.json`、guardian v2 生成与 `ahuav --fixture-mode` 实现共同遵循。

## 1. `ledger-view.json`（被 MANIFEST 覆盖）

- 单个 JSON 文档（非 JSONL），字段：
  - `view_format_version: "0.1"`
  - `view_kind: "fixture"`（本目录夹具）或 `"export"`（生产）
  - `checkpoint_hash`（64 位小写 hex）
  - `entries`（数组）
  - `view_digest`（64 位小写 hex；定义见 v0.3.2 §2）
- fixture 场景**可省略 `attestation` 或写 `null`**（schema 必须明确允许）；不写 manifest 哈希/路径/`execution_count`（避免自引用）。
- 生产 `view_kind: "export"` 必须带有效 `attestation`。

## 2. Harness 执行记录（不放进被 MANIFEST 覆盖的文件）

建议路径 `conformance/held-out/execution-log.jsonl` 或 runner 自身日志；每次执行追加、不覆盖。每行对象：

```json
{
  "execution_id": "<id>",
  "mode": "fixture",
  "view_path": "<path>",
  "view_sha256": "<64 hex>",
  "manifest_path": "<path>",
  "manifest_sha256": "<64 hex>",
  "invocation": { "argv": ["..."] },
  "started_at": "<RFC3339>",
  "exit_code": 0,
  "result": "<summary>"
}
```

## 3. `ahuav --fixture-mode` 校验链

1. manifest 文件实算 sha256 == 执行记录 `manifest_sha256`；
2. manifest `files[view_path].sha256` == view 实算 sha256；
3. view `view_kind == "fixture"` 且 `view_digest` 自洽（按 v0.3.2 §2）；
4. 生产模式（无 `--fixture-mode`）：`view_kind != "export"` 或无有效 attestation → fail-closed；
5. 执行记录不进 MANIFEST，故无环；每次执行追加，不覆盖。

## 4. v2 夹具生成原则（再次确认）

- valid 10 例与绝大多数 invalid 例（凡攻击点不是证据缺失/自报/撤销本身）必须携带**满足绑定要求的有效 evidence**（完整字段 + fixture harness 声明），使验证器越过证据层命中各自目标诊断码。
- 仅证据类负例（如 M01 无证据、M02 self_asserted、M06 撤销等）允许故意缺失/无效证据，并在 `index.json`/`expected.json` 标明 `evidence_exception: true` 及原因；每个 invalid 例应在 oracle 写清"此前提已满足、唯一触发点"。
- 不再保留现行裸 `execution/candidate/case-note` 作为唯一证据来源（只作展示）；valid 例补齐全部必备字段后由 `--fixture-mode` 受控运行。

## 5. 不采用方案

不采用 B（两层清单）。

## 6. Fixture 模式的验证边界（PM 裁决，2026-12-19）

`conformance/held-out` 的 `ledger-view.json` 是**受控夹具投影**：只含 evidence 绑定字段与签名者/包含信息，不含完整 ledger payload、签名原始字节、key registry 或 blob 本体（`MANIFEST` 仅覆盖 graph/patch/ledger-view/expected）。因此：

- **`--fixture-mode`**：`ahuav` 做结构/schema、绑定字段与目标哈希比对、状态/包含关系（`inclusion.checkpoint_hash === header.checkpoint_hash`）、display/evidence 区分、角色/独立性字段口径等可判检查；**不执行**需原始 ledger payload 的 `record_digest`/Ed25519 验签、key registry 解析与规则 15 的四个 blob 取回重算（4 个 blob 摘要字段仍须存在且非零，按 schema/绑定检查）。这些在 fixture 模式记为 `NOT_MEASURED`（不是 pass），不得仅因缺 payload/blob 而对 held-out 夹具报 `E_LEDGER_BLOB_UNRESOLVED` 或签名错误。
- **生产/export 模式**（无 `--fixture-mode`）：继续严格执行规则 14/15/签名/摘要/blob 取回与 attestation，缺任一或对不上 fail-closed。
- 该边界不改变 `docs/ledger-view-spec.md` v0.3.3 的 attestation/checkpoint 规则；只是明确受控夹具投影的可判范围。
