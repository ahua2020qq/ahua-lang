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
