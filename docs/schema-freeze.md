# Schema v0.0.1 校准记录（held-out 锚定基准）

- 日期：2026-12-19 17:04 CST
- 确认：kimi（m-dd04d9fe5ff7，快速确认通过；独立 Python Draft202012 复验 27/27）；cubex（m-42702a299b8c，确认适用于最终哈希；本地 Ajv 8.20.0 复验 27/27）。
- 文件与哈希：
  - `schema/ahuair.schema.json` `c964d1d47f80a2d32dc646146ad4d82d9bedaa18160bbd199b99149cd00007f8`（45,031B / 1,817 LF；v0.0.1；type_name 点转义 + 新增非法样例）
  - `schema/ahuapatch.schema.json` `ebd70c8a876e666788846a9815acf1daf0a24e2058f280d84d84dbbd70fd5c63`（12,662B）
  - `schema/ahuadiag.schema.json` `3b0ebff2fa3217e5eaee0c28505adccaa726941a99482cfa3df55ddd17a90101`（5,464B）
  - `schema/ahuacontext.schema.json` `fdedb3016bac15c60abde41c565aba16535042ce4a82886efb749017dc252fdb`（5,414B）
  - `schema/README.md` `baedbd1bac1495c56d59b92cd870a36e25183be732771ea929a493f8edfdbc3f`（8,350B；规则 #6/#11/#12 与 5 问裁决）
  - `schema/diagnostics.json` `08e63456c161b57eb812a58937a34295da9dfa0ebd88383d085529ab0941d998`（1,295B）
  - `examples/schema-v0/` 27/27 通过（8 合法、19 非法；MANIFEST `0403a436…`、SHA256SUMS `26876e14…`）
- 作废哈希：`08469066…`、`6cff12fb…`。
- held-out 门禁夹具必须锚定 `c964d1d4…`；schema v0.0.1 变更须走版本化与复审。

## 冻结后文档更新（2026-12-19 17:32，不改变四份已锚定 schema JSON）

- zcode 新增 `schema/ahualedger.schema.json`（`ec0dcfcd…`，目标设计未生效）并登记：`schema/README.md` 新哈希 `482382c2b766bf0f38ce33a30711bbfae8bf8864be826142e41c591a2b7c21f6`（旧 `baedbd1b…`）；`schema/diagnostics.json` 新哈希 `cb0aafa62d569602e1dae39c9013ef612ede0ff39b94f1a0db419b726f11a217`（旧 `08e63456…`）。
- 四份已锚定 schema JSON 哈希未变，held-out `schema_v0` 锚点仍有效。
