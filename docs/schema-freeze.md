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

## v3 落盘记录（2026-12-20 14:41 CST 初版；15:24 CST 更新至 0.0.14-seed 最终冻结，schema diff v2）

- 依据：设计表 v2.3-r1（sha256 `8b309511…`，cubex 签收 `m-7b3d1bc5a394`，kimi-backup 复核 `m-0e6576ab6795`）与 PM `m-9eb6e54e4df6`。
- **四份锚定 schema JSON 全部未变**：`ahuair` `c964d1d4…`、`ahuapatch` `ebd70c8a…`、`ahuadiag` `3b0ebff2…`、`ahuacontext` `fdedb301…`；held-out v2 `schema_v0` 锚点仍有效。
- 记录哈希更新（非锚定项，按盘面实算对齐）：
  - `schema/README.md` `84cb587e854fdf426634aed2ed0b84b82445caee370b80f497e75c31ba16dd79`（`0.0.14-seed` 注记、两种视图条目、规则 27、`secret<T>` 登记）
  - `schema/diagnostics.json` `966eff6133df7c1bca1127c46688ee7b21659da985cd4646d73e312465a818a4`（`0.0.14-seed`，91 码；`E_PATCH_NON_ATOMIC`/`E_SECRET_ARTIFACT_PATH`/`E_SECRET_EXCEPTION`/`E_EVIDENCE_MISSING` 释义更新）。v3 收尾前注册表最终冻结在 `0.0.14-seed`，不再动版本号/释义。
