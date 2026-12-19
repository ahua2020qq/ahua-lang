# held-out 门禁夹具冻结记录（2026-12-19 17:33 CST）

- 冻结对象：`conformance/held-out/MANIFEST.sha256`
- MANIFEST sha256：`722877c9b9df599fc01d8c4cbb70d18b35e0f25a46492023189edc62456e7df5`（50,892 bytes；内部 `status` 字段为冻结前占位 `guardian_frozen_pending_kimi_cubex_cosign`，为保持哈希不改写，以本冻结记录 + 双签消息为准）
- `index.json` sha256：`7ade2d124ef2482ecd97610f6cddd1d77ff7df1f373957d54f31acaa1daaca75`（12,950B）
- 规模：50 例（valid=10 / invalid=40；distinct graph/patch/ledger = 50/50/50）；files=229；调参集 38 例 / 最终一次性确认集 12 例；execution_count=0
- 附加：kimi K01 + cubex CUBEX01–05 补充件入册；schema 锚定 `schema_v0`：ahuair `c964d1d4…`、ahuapatch `ebd70c8a…`、ahuadiag `3b0ebff2…`、ahuacontext `fdedb301…`
- 双签：
  - kimi：`会签通过 722877c9…`（m-4c23deeabafe，并以其取代对 ed26ac03 的会签）
  - cubex：`会签通过 722877c9…`（m-00f0564188b3）
- 冻结前实现声明（原文，来自 MANIFEST）：
  `{"tools_ahuav_absent": true, "tools_ahuac_absent": true, "tools_ahuad_absent": true, "tools_runner_absent": true, "evidence": "docs/pre-freeze-inventory.md (2026-12-19 16:49 CST)"}`
  PM 于 2026-12-19 17:33 CST 再次核验 `tools/ahuav|ahuac|ahuad|runner` 均不存在，符合"实现前冻结"。
- 纪律：冻结后实现方不得修改 `conformance/held-out/` 任何文件（改夹具=改规范，需 kimi/cubex 双评审）；CI 只认 held-out；**最终一次性确认集 12 例仅用于 R1 门禁评测时运行一次，不得用于日常 CI 调参**；调参集 38 例可供开发期运行，但须记录执行次数。实现方（qoder/zcode）自本记录起获准读取 held-out 以对齐实现。

## 冻结暂缓修正（2026-12-19 17:55 CST）

zcode 开工对齐发现 v1（722877c9）存在实质缺陷（m-883532cff007）：`patch.base`/`expect` 哈希为占位值、部分期望诊断码未登记、V05/M01/M02 与 DESIGN 不一致、`ledger.jsonl` 为简化视图而非签名账本。**本冻结暂缓，v1 仅作调参参考；待 guardian 使用 ahuac 规范化哈希重算并修正后出 v2，由 kimi/cubex 复验重签，PM 更新本记录为 v2 冻结。** 期间 qoder/zcode 继续实现但不得运行最终确认集、不得宣称通过门禁。

## v2 冻结前置条件（2026-12-19 18:10 CST，kimi `m-8b6e1ba87a97` / cubex `m-915c703a5b47`、`m-c3a6f793743f`）

- 中间锚点 `bf65ff59…` 仅作中间态，不作冻结依据；其含 M06 三重违规、旧最终 12 例且基于未修订 ahuac。
- **最终确认集轮换（强制）**：旧最终 12 例（V09,V10,C05–C08,X01–X04,P04,P05）退役并标 `retired_after_design_exposure`；调参 38 例保留；guardian 新造 12 个新 ID 最终例，保持 50=38+12、valid=10/40、50/50/50 唯一、40 码唯一；新最终集设计/夹具不得进入实现方可读范围（详见 `docs/incident-20261219-final-set-probe.md`）。
- **canonicalization 修订**：见 `spec/canonicalization.md` 修订 1（impl body 裸 hex 公式；nodes 按 id、edges 按 (from,to,kind) 排序并入 base；重复节点 ID 以 `E_GRAPH_DUPLICATE_NODE_ID` 拒绝）与 `tools/ahuac` 0.2.0；guardian 用更新 ahuac 重算全部 base/expect。
- **ledger-view v0.3.3 / 选项 A 外部绑定**：`ledger-view.json` 单 JSON 文档，字段级约定见 `docs/ledger-view-field-conventions.md`；harness 执行记录放外部 `execution-log.jsonl`，不进 MANIFEST；fixture 可省略/置 null `attestation`；valid 与大多数 invalid 例必须携带有效绑定 evidence，证据类负例标 `evidence_exception:true`。
- **M06 隔离、证据类独立覆盖、V02/V03 宿主规范化状态**：见 PM 内部记录（不随公开仓发布）；具体轮换设计与新最终集信息仅 guardian/PM/kimi/cubex 可见。
- 完成上述后 guardian 发新 MANIFEST（标"修订重签 + 最终集轮换"、新最终集 execution_count=0、记录探针事件但不得写"从未接触"、访问规则），kimi/cubex 全量复验后重签；未重签前不视为冻结。

## v2 冻结记录（2026-12-19 19:35 CST）

- 公开 MANIFEST：`conformance/held-out/MANIFEST.sha256`
  - sha256 `85d5cc059d90a27e529b2b690d7a1ba6fcbaa705919fc2d74f7a5b6a20a917b4`（43,846 B / 1,465 LF；181 files，metadata 0 mismatch）
  - 内容：调参 38 例明细 + 最终集 opaque IDs `R01–R12`、`count:12, valid:2, invalid:10`、sealed vault hash；无最终 behavior/code/oracle/逐文件哈希。
- 受限 vault（不随公开仓发布）：`D:/zhipu/nextcoding/ahua-heldout-final-vault/MANIFEST.private.json`
  - sha256 `c1faa62c3353b89f4c470a4449daf21641cbcff3c90577f2c886335390ab7b1c`（11,282 B / 366 LF；51 files，metadata 0 mismatch；含 `new-v2/R01–R12`、private index/DESIGN、`coverage-change.private.md`；`retired-v1` 保留旧最终 12 例归档）
- 结构：50 = 38 调参 + 12 最终；valid=10（active_valid=10, pending_valid=0）/ invalid=40；graph/patch/ledger-view 50/50/50 唯一；40 reject 码唯一；新最终集 execution_count=0；旧最终 12 例标 `retired_after_design_exposure` 不再用于 R1。
- 覆盖变化已如实记录：旧 `E_COUNTEREXAMPLE_FORGED_CLOSE`（P05）退役，新增独立 `E_EVIDENCE_REVOKED`（R03）；属**覆盖取舍非等价**，详情密封于 vault `coverage-change.private.md`；`schema/diagnostics.json` 保留旧码。
- V02/V03 为 IR 层有效正例（V02 仅目标 Transform `note` 变化；V03 仅 `graph.id` 变化），`active_valid=10, pending_valid=0`；宿主语言规范化未实现，M6/R1 前须另补 v0.1 宿主变体与绑定感知证明并经 kimi/cubex 双评审（缺口另立记录）。
- 双签（修订后静态重签，不代表 ahuav/runner 最终运行验收）：
  - cubex：`m-2f6562c45ad0`，会签公开 `85d5cc05…` + vault `c1faa62c…`；`m-d86430fa5ff6` 确认 vault 恢复后继续有效。
  - kimi：`m-4ce906bdecf7`，按修正锚点重签公开 `85d5cc05…` + vault `c1faa62c…`（替代此前误写旧锚点的签文；kimi 误将签文写入 vault manifest 文件，guardian 已精确恢复 `c1faa62c…`）。
- 访问日志（写入 MANIFEST `access_log`）：探针+DESIGN 案例级暴露（触发轮换）；zcode 未过滤 `git status` 仅列出旧/退役目录名（不触发）；qoder 全仓 Grep 命中旧 DESIGN/tuning M08 三行（不触发）。
- 纪律：自本记录起 v2 夹具冻结；实现方仅可读调参 38 例；不得修改夹具/最终集；最终集仅在 R1 受控 harness 运行一次并追加外置执行记录；任何后续修改须按 B16 经 kimi/cubex 双评审、重生成 MANIFEST 并重签。
