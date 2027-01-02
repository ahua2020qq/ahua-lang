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
- 覆盖方案存在取舍（**非等价**）：详细码位变化与矩阵密封于 vault `coverage-change.private.md`，公开文档不列新最终码名；`schema/diagnostics.json` 保留旧码。
- V02/V03 为 IR 层有效正例，`active_valid=10, pending_valid=0`；宿主语言规范化未实现，M6/R1 前须另补 v0.1 宿主变体与绑定感知证明并经 kimi/cubex 双评审（缺口另立记录）。
- 双签（修订后静态重签，不代表 ahuav/runner 最终运行验收）：
  - cubex：`m-2f6562c45ad0`，会签公开 `85d5cc05…` + vault `c1faa62c…`；`m-d86430fa5ff6` 确认 vault 恢复后继续有效。
  - kimi：`m-4ce906bdecf7`，按修正锚点重签公开 `85d5cc05…` + vault `c1faa62c…`（替代此前误写旧锚点的签文；kimi 误将签文写入 vault manifest 文件，guardian 已精确恢复 `c1faa62c…`）。
- 访问日志（写入 MANIFEST `access_log`）：探针+DESIGN 案例级暴露（触发轮换）；zcode 未过滤 `git status` 仅列出旧/退役目录名（不触发）；qoder 全仓 Grep 命中旧 DESIGN/tuning M08 三行（不触发）。
- 纪律：自本记录起 v2 夹具冻结；实现方仅可读调参 38 例；不得修改夹具/最终集；最终集仅在 R1 受控 harness 运行一次并追加外置执行记录；任何后续修改须按 B16 经 kimi/cubex 双评审、重生成 MANIFEST 并重签。

## V3 冻结记录（2026-12-21 rev4 双签；2026-12-22 PM 原子切换完成）

> 双签已完成；老板第 1 问已批准原子切换，PM 已于 2026-12-22 完成单次原子切换：V3 为唯一现役，V2 已原样封存至回滚区。未运行 R1；`execution_count=0`。

### 人话版

现在用的 V2 一个字节不动。先把 V3 新文件放进候选区，公开调参材料与受限最终材料分开摆放；把文件哈希、每例绑定、公开/私有清单、访问与事故留痕一次算齐，再由 **cubex 和 kimi-backup** 两席独立全面复核并签字。签完由 PM 一次性整体换成 V3，V2 原样封存随时可退回。公开仓库只放文档和代码，不放 held-out 夹具/清单。

### 冻结对象与清单

- 公开 MANIFEST：`conformance/held-out/MANIFEST.sha256`
  - sha256 `56a8ea9bb06fa4144399e1ac6a34a067c908fe8405bdc715302435cf3cca10a8`
  - 调参 38 例明细 + supplement + 最终集 opaque IDs/count + 私有承诺 + 公开安全访问摘要；公开 181 files。
- 公开 `index.json`：`conformance/held-out/index.json`
  - sha256 `aba74462a721145ce671e28aa02775cfe8339bbc7df1e6feb5e3a5edcde03fc3`
- 受限私有 MANIFEST：`D:/zhipu/nextcoding/ahua-heldout-final-vault/MANIFEST.private.json`
  - sha256 `8b03f8d5dc1b13f72118b461722b750ac5b3ec2e447b8f0b0ee300993f7868a4`
  - 受限最终 52 件 + `index.private.json` + `D:/zhipu/nextcoding/ahua-heldout-final-vault/coverage-change.private.md` = 54 files；完整访问留痕仅在受限域。
- 结构：50 = 38 调参 + 12 最终；valid=10 / invalid=40；40 个 reject 码唯一；最终集 `execution_count=0`。

### 私有清单承诺：字段形状与读者核法

`final_confirmation_set.sealed_vault_manifest_sha256` 是受限 `D:/zhipu/nextcoding/ahua-heldout-final-vault/MANIFEST.private.json` **精确文件字节的 SHA-256**，不是从公开数据计算的 Merkle root。获准读取受限域的读者对该文件实算 SHA-256，必须与上述 64 位小写十六进制值相等；再逐项核该清单 `files[path].sha256`、bytes、LF_count。公开读者只能核字段形状、公开承诺一致性与计数，不能据公开数据重建受限内容。

### 工具 / schema 版本

- 工具/schema 提交基准：`1a741aa`（3829 证据采集时；本记录合入的文档提交不改工具/schema）；diagnostics `0.0.14-seed`（91 码，出处：公开仓 README.md L5、schema/diagnostics.json L3）。
- 12 套件：**3829 断言 / 0 不一致 / 全 exit 0**。这是 12-21 批12 在 Windows Node v22.23.4 的独立实跑记录；`tools/ahuav/README.md` L134 为前次记录，本次证据在 `D:/zhipu/nextcoding/ahua-heldout-v3-work/candidate-v3/freeze-evidence-v3/suite-3829-evidence.json`。
- `schema_v0` 四锚不变：ahuair `c964d1d4…`、ahuapatch `ebd70c8a…`、ahuadiag `3b0ebff2…`、ahuacontext `fdedb301…`。
- 公开工具、schema、文档版本锚以 `1a741aa` 提交对象为基准；held-out 清单/index 不在该提交对象中，须对候选副本实算，不能冒充提交对象。工作树 dev run-record 的探针追加不混入公开候选证据。
- `not_measured` 判据模板 rev2 `dea29d81…`、脚本 `85b6cf24…`、报告 `b95ec0bf…`、PROVENANCE `47f1eae6…` 纳入冻结证据。

### V3 变更（公开尺度）

仅披露：夹具表达/结构修复、元数据修正、context 载体纳入。最终例的具体字段、反例细节和逐文件变化均密封于受限 `D:/zhipu/nextcoding/ahua-heldout-final-vault/coverage-change.private.md` 与私有清单，公开文本不列新最终码名或字段细节。

每例 fixture 三方绑定（manifest 实算 sha = 参数 = 预绑定行，视图 sha 三方一致）入 `D:/zhipu/nextcoding/ahua-heldout-v3-work/candidate-v3/bindings/`。 唯一 active R1 参数锁为 `D:/zhipu/nextcoding/ahua-heldout-v3-work/candidate-v3/bindings/r1-param-lock-rev3.json`（sha256 `f15e213205a98dbb3b9345baffe5bbedf80eee5d53146578d038806e5a66e890`）；`r1-param-lock.json` 与 rev2 仅留痕，不用于 R1。expected-harness 的 graph 步只放 ahuair/视图码，patch 步放 ahuapatch/context 码；final 12 的 expected-harness 步骤已按源码归位（逐例映射仅见受限 R1 参数锁与私有清单），此为源码语义核验，未运行 final 12。密钥注册表为**声明式身份参考**，不是可验公钥；签名/密钥身份校验属 fixture 模式声明的 NOT_MEASURED 边界。

### 访问与事故留痕（公开安全摘要）

1. 12-19 既有探针与设计暴露事件，旧最终集轮换；公开指针 `docs/incident-20261219-final-set-probe.md`。
2. 未过滤状态输出与全仓检索事件：仅既有/退役材料，不触发新轮换；完整记录见受限 access_log。
3. 误抄事件：含最终共性设计信息，细节仅见受限 access_log；涉及席位及读态如实登记，未知不写成未读。实现提交于 13:11:08Z；误抄函 13:11:55Z 发出时 PM 已自述 push。**老板裁定不轮换 final 12（原文）**。
4. 调参副本误导入事故及恢复：仅涉及 tuning，完整记录与复盘见受限 access_log；恢复后逐字节验收通过。
5. 探针出处链演进与中间报告改写披露：见受限 PROVENANCE。

### R1 验收口径（老板第 4 问选 b，不改 harness）

```text
12 例逐步 expected 码集/exit 全符
∧ mismatches 空 ∧ unasserted 空 ∧ 无环境/绑定失败
∧ rev2 双向判据：每条命中 allow + 每例恰 6 条 + 预期类别集合各恰一次 + 精确 case id
```

- 允许 7 类：3 条 fixture cli_stderr、S03、S04、CONTEXT 类、repo_hash 类（逐例适用表密封于受限 R1 参数锁 rev3/私有清单，公开不列逐例映射）；C4 数字归一化，其余 exact sha256。
- 六类额外声明与 C4 未覆盖分支出现即 fail；清单外任何条 fail。空、缺、多、重复、错 case id 均 fail。
- R1 报告须附 matcher 实际运行结果与模板运行时哈希断言，保留全部 not_measured 原文与归类，不只看 exit 0。
- 当前 harness 文档「非空=未判完」与 verdict/exit 只看 mismatches 的口径不一致如实记录；选 b 是预批准清单，不是静默放宽。

### 双签（真实顶班署名）

- 老板第 2 问原话：「仍然 kimi + cubex 双签，kimi-backup活了。」
- 双签席：**cubex + kimi-backup**。签文写明老板 2026-12-22 指示「kimi-backup活了」，由 kimi-backup 作为 kimi 侧复核席顶班会签；原 kimi 席位当时离线（总线 last_seen 2026-12-19T11:50Z），未冒签原 kimi。
- cubex 签文 `m-a21cb149b928`（UTC 2026-12-21T17:35:11Z）与 kimi-backup 签文 `m-46f7d986470c`（UTC 2026-12-21T17:36:21Z）均独立全量复验通过、不符项=无。k3 只做合规/结构复核，不充 B16 双签席；PM 与 guardian 不签。
- kimi-backup 的 rev3 签文 `m-800702a6b18b` 已撤回，仅作留痕，不作双签依据。
- 老板第 1 问已批准候选域晋升与双签后原子切换；由 PM 执行单次切换，V2 原样封存。

### 回滚锚

- 公开 V2：MANIFEST `85d5cc05…`（43846 B）、index `c71630ea…`（13169 B）、`docs/heldout-freeze.md` `de159672…`（6563 B）；公开 main `1a741aa`。
- 私有 V2 承诺 `c1faa62c…`（沿用公开承诺，未重读私有件）。
- 切换前 V2 为唯一现役；2026-12-22 PM 已完成单次原子切换，V2 公开目录与 vault 整体封存于 `D:/zhipu/nextcoding/ahua-heldout-v2-rollback-20261222/{public-held-out,final-vault}/`，可按切换计划核锚切回；切换后 V3 为唯一现役。

### 停点

PM 已于 2026-12-22 完成原子切换并保持停点：须 PM 报老板并等老板单独一句「启动 R1」再执行唯一一次 R1（`execution_count 0→1`；失败保留原样计数）。

## V3 R1 受控运行结果（2026-12-22，失败/中止）

- 老板「启动R1」后，PM 按冻结的 R1 参数锁 rev3（`f15e2132…`）、Node v22.23.4（sha256 `dccc52de…`）执行**唯一一次**受控 R1；执行前硬门预检全过（`preflight.json` `cab2a7d5…`），12 套件在隔离副本重跑 3829 断言/0 不一致。
- 结果：**FAILED_OR_ABORTED**。本次尝试共执行 2 例：1 例通过、1 例不通过（实测诊断码集/退出码与冻结 `expected-harness` 不符；`mismatches` 非空）；按冻结方案 §6.3 遇不符即停，其余 10 例未执行，失败原样保留，不修改夹具/工具，不重跑。
- `execution_count`：0→1（本次尝试已消耗）。详细受限报告、逐例日志与原始 run-record 行仅存受限证据域；公开只披露聚合结果（1 通过 / 1 不符 / 10 未执行）。
- 后续：需复盘确定根因与修复方案（若改工具或夹具，须重新冻结、双签）并经老板另批新的受控轮次；在此之前不再运行最终 12 例。

## 附注（清单 status 字段口径）

- 公开/私有清单内的 `status` 等字段保留的是冻结时点字面（如候选待签/候选）；为保持双签哈希（公开 `56a8ea9b…`、私有 `8b03f8d5…`）不被改写，未在切换后编辑。现役/冻结状态以本记录与双签签文为准（沿用 V2 先例）。

## V4 冻结记录（2026-12-22，已双签并切换）

### 人话版

V3 与封存 V2 一个字节不动、原样可退回。老板选定 A 路线（修工具）后，公开仓工具基线 `c03552e`（父 `c789f0e`）已合入 main 并推送，12 套件 3887 断言全过。V4 逐字节复用 V3 已签候选的受验夹具，从干净夹具重建全部绑定与参数锁 rev4，公开/受限新清单按新工具重算；经 cubex 与 kimi-backup 两席独立全量复验并双签（均不符项=无）、k3 合规复核通过后，PM 已完成 V3→V4 单次原子切换，V3 原样封存于回滚区。R2 仍未启动，须老板单独下令。

### 冻结对象与清单

- 公开 MANIFEST：`candidate-v4/public/MANIFEST.sha256` sha256 `34ec15c7e64bdeacf222055b9ac400e98928a15cc9f81dc33e6c31acaafcad9f`（36716 B，公开 181 files，调参 38 例明细 + supplement + 最终集 opaque IDs/count + 私有承诺 + 公开安全访问摘要）
- 公开 `index.json`：`candidate-v4/public/index.json` sha256 `6140bf3eebca6d58b08398d7bb710ba453ab12ce4771216db035a0292a3a9212`（11662 B）
- 受限私有 MANIFEST：`candidate-v4/private/MANIFEST.private.json` sha256 `406a7e62585d04091a2909a9b8fa7686f0365632abaf104337235d20756da2c3`（14398 B，受限最终 52 件 + index + coverage = 54 files；完整访问留痕仅在受限域）
- 受限私有 index：`candidate-v4/private/index.private.json` sha256 `e46d0d86d29e27f743d7e53f46be8b5fbd4ec65fff1c0cda7922f1f7417cce8d`
- 结构：50 = 38 调参 + 12 最终；valid=10 / invalid=40；`execution_count=1`（V3 R1 失败已消耗一次；R2 尝试后记 2）
- 锚点集：`freeze-evidence-v4/cosign-anchor-set-v4.json` sha256 `c48b120c367c681d8a9a5cfcc2f66b8cbbcf5ee273ad58e9152240facd0bc36f`
- 现役位置：公开 `ahua-lang/conformance/held-out/`（182 件）、受限 `ahua-heldout-final-vault/`（55 件）；候选 `candidate-v4/` 407 件只读留档。

### 私有清单承诺：字段形状与读者核法

`final_confirmation_set.sealed_vault_manifest_sha256` 是受限 `candidate-v4/private/MANIFEST.private.json` **精确文件字节的 SHA-256**，不是从公开数据计算的 Merkle root。公开 MANIFEST、公开 coverage_change 与公开 index 三处承诺值一致（均为 `406a7e62…`）。获准读者实算该文件哈希并逐项核 `files[path].sha256`/bytes/codepoints/LF_count；公开读者只能核字段形状、公开承诺一致性与计数。

### 工具 / schema 版本与 A 路线修复

- V4 工具基线：`c03552eeff20ae08312b365d122fb3e0db4fe645`（切换前 main，docs 提交后仍为工具/schema 基准；父 `c789f0e`，其父 `00cf92d`；c03552e 只改 gen-view.mjs 与 4 个新 dev 夹具/CASES.json，tools/ 与 schema/ 相对 c789f0e 零差异）；diagnostics `0.0.14-seed`（schema 11 件未动）。
- 12 套件：**3887 断言 / 0 不一致 / 全 exit 0**（Windows Node v22.23.4 `dccc52de…` 独立实跑）。
- `schema_v0` 四锚不变：ahuair `c964d1d4…`、ahuapatch `ebd70c8a…`、ahuadiag `3b0ebff2…`、ahuacontext `fdedb301…`。
- A 路线修复口径：历史状态证据行不计入且不在逐行阶段发码；仅同义务无有效接替时由门控层按原逐行落点逐条发码。
- **O3 记录（dormant 精确版）**：**未被任何 Merge 点名的义务（含图外 oid）** 的状态拒绝行（revoked/superseded）观测为零诊断；逐行阶段走 `state_not_counted` 分支把 `stateHit` 暂存 skipped 桶（**不是 ignored 分支、也不是不进桶**），仅因门控 `checkMergeObligations` 只遍历图上 Merge 点名的义务、该 oid 未被点名而**未被消费（dormant）**。精确复活条件：若日后图上有 Merge 点名该义务（图外 oid 须先成为图上的 Obligation 节点），且该义务没有 accepted 行，暂存的状态拒绝诊断才按原落点发出（多个 Merge 点名只发一次）；有 accepted 行则仍不发。非缺陷，不改代码。
- **A4 已知测试缺口**：`emittedState` 多 Merge 去重无套件回归保护（现有套件夹具只有一个 Merge，去掉去重仍全绿；zcode 探针证明当前实现有效）；V4 不改代码，仅记录。新夹具历史行与接替行 inclusion.seq 相同，不影响 fixture 模式判定，知悉。
- `not_measured` rev2 四件原样复用：模板 `dea29d81…`、脚本 `85b6cf24…`、报告 `b95ec0bf…`、PROVENANCE `47f1eae6…`；已用 dev/同形夹具复核声明与哈希不变。

### V3→V4 变更与历史轮次

- 公开尺度：A 路线工具修复、全量级联重算、干净 bindings 重建；受验夹具逐字节复用，不重写 final-12。
- **V4 候选源口径**：源 = V3 已签候选/现役（`candidate-v3/public` 182 件含 kimi 5 件 + cubex、`candidate-v3/private` 55 件，逐字节等于 V3 锚 `56a8ea9b…`/`aba74462…`/`8b03f8d5…`）；**调参 38 相对 V3 签名源零变化**。`frozen-v2-compare-binding` `30cb8660…` **只适用于 V2 回滚件**；V3 已按受验 staging 更新调参视图，V2 绑定与现役 V3/V4 **不可互对**（38/38 不符是预期口径差，非夹具漂移/事故损坏）；V2 原字节完整保存在回滚区且与 V2 绑定相符。
- V3 R1 唯一一次执行失败（1 例通过、1 例与冻结期望不符、10 例未执行，`execution_count=1`），失败记录与报告原样保留，不重跑、不抹除。V4 已双签并切换，未运行 R2。
- 唯一 active 参数锁 `candidate-v4/bindings/r1-param-lock-rev4.json`（sha256 `2fadf778313ffa32937be6b4e62cfe3cf4be53de47e7d6d5460b4cd591d2a7dc`）；旧 rev1–rev3 与 V3 锚标 superseded，仅留痕。密钥注册表为声明式身份参考，不是可验公钥。

### 双签与合规（真实顶班署名）

- 双签席：**cubex + kimi-backup**（kimi 侧由 kimi-backup 真实顶班，不冒签原 kimi）。两席各自独立全量复验后出真实署名签文，结论均为**通过**、不符项=无：
  - kimi-backup 签文 `m-f8dcb86ca19b`（UTC 2026-12-22T13:37Z；锚点集 `c48b120c…`）；
  - cubex 签文 `m-29424e7b9fc8`（UTC 2026-12-22T13:41:53Z；锚点集 `c48b120c…`）。
- r1 候选（`7dfd67e1…`）因公开清单两处旧 `candidate-v3` 路径与候选 ACL 未收紧被 cubex 暂缓打回；kimi-backup r1 签文 `m-7fcdae9d58b8` 已声明作废仅留痕；r2 通告 `m-354f1c4fa859` 与中间版被 rev3 正式定稿 `m-05dc4e06265b`（guardian，停写信封 2026-12-22T13:35:48Z）取代；r3 正式版修复两处路径、清单四字段、私有陈旧句、草稿措辞与报告笔误，并入 INC-2026-12-22-02 access_log 条目与 `o3_note` 精确英文，ACL 经 PM 裁定 (A) 规范化为三主体显式、0 继承项、0 越权主体。r1/r2/pre 留档均保留不回改。
- k3 合规复核 V4 rev3：135 项相符、0 不符（观察项：ACL 文件层重复 ACE 已由规范化消除；finalization 报告 `tree_diff.v4_file_count` 写 405 而实盘 407 属描述性元数据笔误，非锚、非哈希链、非承诺，不重开候选；公开清单 `retired_final_confirmation_set.archive` 为继承历史字段）。PM 与 guardian 不签。
- 非阻塞笔误记录：`freeze-evidence-v4/candidate-finalization-v4-report.json` 的 `tree_diff.v4_file_count` 405 为描述性元数据笔误，实际 407 件；不改变任何锚/哈希链/承诺，候选字节未改。

### 访问与事故留痕（V4 增补）

- 新增 INC-2026-12-22-02：cubex 的 V4 r1 复验函误抄 zcode，正文含最终集 accept/reject 汇总条数、若干最终例 context 结构核对结论（base/stale 类别）与最终集 L8 结论；**无夹具内容、无逐例期望码、无索引条目**。zcode 读入后未使用、未复用，该件已改名封存（sha256 `7329d2c8…`）、不再打开、未写入其日志/脚本。PM 裁定：如实登记 public（通用脱敏）/private（完整）access_log；因暴露仅汇总/结构描述，不额外触发 final-12 轮换（沿用老板既有不轮换口径，已报老板复核）；zcode 不参与 R1；cubex 整改最终集复验函收件人纪律（仅授权席）。
- 此前 V3 访问留痕继续保留于公开/私有清单与受限 access_log；12-19 探针旧最终集轮换等历史记录不变。

### 回滚锚

- **V3 回滚**（2026-12-22 切换时原样封存于 `D:/zhipu/nextcoding/ahua-heldout-v3-rollback-20261222/{public-held-out,final-vault}/`）：公开 182 件，MANIFEST `56a8ea9b…`、index `aba74462…`；私有 55 件，MANIFEST.private `8b03f8d5…`、index.private `0fe5afe8…`；active lock `f15e2132…`。
- **V2 回滚**（`D:/zhipu/nextcoding/ahua-heldout-v2-rollback-20261222/{public-held-out,final-vault}/`）：公开 182 件，MANIFEST `85d5cc05…`、index `c71630ea…`；私有 139 件，MANIFEST.private `c1faa62c…`。
- **V4 现役**：公开 MANIFEST `34ec15c7…`、index `6140bf3e…`；私有 MANIFEST `406a7e62…`、index `e46d0d86…`；`execution_count=1`。
- 双级回滚：V4→V3 用上述 V3 回滚目录；V3→V2 用 V2 回滚目录；回滚只恢复目录与文档，不自动撤销已发生的 R1 执行计数。

### 切换与停点

- PM 已按先例完成单次原子切换：前置快照 → 现役 V3 整个改名入 V3 回滚区并核 182/55 与锚 → candidate-v4 复制到同卷临时目录全量校验后改名现役 → 私有 vault 重施三主体显式 ACL（0 继承、0 越权）与当前用户读写探针 → 切换后核验通过。公开/受限 held-out 不入公开 git；docs 提交后 `main` 将前移，工具/schema 基准仍为 `c03552e`。
- **停点**：`execution_count=1` 保持；R2 须老板单独一句「启动 R2」再执行受控轮次（`execution_count 1→2`）；在此之前不运行 final 12、不重跑 R1；V4 已冻结，不宣称正式门禁验收或实测通过。

## V4 R2 受控运行结果（2026-12-23，失败/中止）

- 老板启动令后，PM 按 V4 参数锁 rev4（`2fadf778…`）、工具基线 c03552e、Node v22.23.4（sha256 `dccc52de…`）执行**唯一一次**受控 R2；执行前硬门预检全过（`preflight.json` `b6e39e3f…`，V4/V3/V2 锚与 12 例预绑定状态均符）。
- 结果：**FAILED_OR_ABORTED**。本次尝试共执行 4 例：3 例通过、1 例不通过（实测诊断码集/退出码与冻结 `expected-harness` 不符；`mismatches` 非空）；按冻结方案 §6.3 遇不符即停，其余 8 例未执行，失败原样保留，不修改夹具/工具，不重跑。
- `execution_count`：1→2（本次尝试已消耗）。详细受限报告、逐例日志与原始 run-record 行仅存受限证据域 `ahua-heldout-v3-work/r2-20261223/`；公开只披露聚合结果（3 通过 / 1 不符 / 8 未执行）。
- V4 已签锚（公开 MANIFEST `34ec15c7…`、私有 `406a7e62…`、锁 `2fadf778…`、锚点集 `c48b120c…`）与 V3/V2 回滚锚保持不变；R2 失败记录原样保留，不重跑。后续：进行失败复盘，若需改工具/夹具或重新冻结，按协议重新双签并须老板另批新轮次；在此之前不再运行最终 12 例。

## V5 冻结记录（2027-01-01，已双签并切换）

### 人话版

V4 与 V3/V2 回滚区一个字节不动。老板 2027-01-01 批准 B 路线：按冻结设计表 §8.1，仅对最终集四个 host/capability 例把结构化效果声明改为设计表规定的违规项（此前危险语义只写在说明文本与实现入口，工具按声明式判据正确输出空码），并整链重算图根、补丁基准与目标哈希、视图哈希、50 绑定与参数锁 rev5；新增 12/12 静态一致性预检。经 cubex 与 kimi-backup 两席独立全量复验双签（均通过、不符项=无）、k3 合规复核通过后，PM 完成 V4→V5 单次原子切换，V4 原样封存回滚。R3 仍未启动，须老板单独下令。

### 冻结对象与清单

- 公开 MANIFEST：`candidate-v5/public/MANIFEST.sha256` sha256 `35c368c3b464aefaddf3381d2de838d6994d21f229103598db067eaaf90a84e5`（37034 B，公开 181 files，调参 38 例明细 + supplement + 最终集 opaque IDs/count + 私有承诺 + 公开安全访问摘要）
- 公开 `index.json`：`candidate-v5/public/index.json` sha256 `54c21acb692741922457145160166130bbafe986a2f84b55569ded70cd714da4`（11665 B）
- 受限私有 MANIFEST：`candidate-v5/private/MANIFEST.private.json` sha256 `f11083bc10376b066acbd138d4e0ac77db01bb8ade3dcaf0ca19caaffcbf0cb4`（15319 B，受限最终 52 件 + index + coverage = 54 files；完整访问留痕仅在受限域）
- 受限私有 index：`candidate-v5/private/index.private.json` sha256 `4cc856af53236394f0546b013e387082fb161a56e24b502c3417c4ece37c6c09`（2213 B）
- 结构：50 = 38 调参 + 12 最终；valid=10 / invalid=40；`execution_count=2`（V3 R1 失败记 1、V4 R2 失败记 2；R3 尝试后记 3）
- 锚点集：`freeze-evidence-v5/cosign-anchor-set-v5.json` sha256 `0b4752592dafab52b4085e9aaf2c76f87b41da02e77a1502204bd23aa797c874`（15 锚，execution_count=2）
- 现役位置：公开 `ahua-lang/conformance/held-out/`（182 件）、受限 `ahua-heldout-final-vault/`（55 件）；候选 `candidate-v5/` 409 件只读留档。

### 私有清单承诺：字段形状与读者核法

`final_confirmation_set.sealed_vault_manifest_sha256` 是受限 `candidate-v5/private/MANIFEST.private.json` **精确文件字节的 SHA-256**，不是从公开数据计算的 Merkle root。公开 MANIFEST、公开 coverage_change 与公开 index 三处承诺值一致（均为 `f11083bc…`）。获准读者实算该文件哈希并逐项核 `files[path].sha256`/bytes/codepoints/LF_count；公开读者只能核字段形状、公开承诺一致性与计数。

### 工具 / schema 版本与 B 路线修复

- 工具基线：`c03552eeff20ae08312b365d122fb3e0db4fe645`（V4/V5 不变；父 `c789f0e`）；diagnostics `0.0.14-seed`（schema 11 件未动）。
- 12 套件：**3887 断言 / 0 不一致 / 全 exit 0**（Windows Node v22.23.4 `dccc52de…` 独立实跑）；V5 未运行 harness/final 12。
- `schema_v0` 四锚不变：ahuair `c964d1d4…`、ahuapatch `ebd70c8a…`、ahuadiag `3b0ebff2…`、ahuacontext `fdedb301…`。
- B 路线修复口径：四例的 `Transform.interface.effects.fixed` 由通用效果声明按设计表 §8.1 整项替换为结构化违规效果声明（**整项替换，不是追加**）；能力与期望语义（reject / exit 1 / 层位）完全不变，补丁步期望仍空码/exit 0；逐例前后对照与触发理由见受限参数锁 `b_route_fixture_fix`。静态一致性预检 `preflight-static-audit-v5.json` 全 12 例通过（sha256 `8f84a383…`）。其余 46 例夹具与 4 件 context 逐字节复用 V4。
- A 路线修复口径沿用：历史状态证据行不计入且不在逐行阶段发码；仅同义务无有效接替时由门控层按原逐行落点逐条发码。
- **O3 记录（dormant 精确版）**：**未被任何 Merge 点名的义务（含图外 oid）** 的状态拒绝行（revoked/superseded）观测为零诊断；逐行阶段走 `state_not_counted` 分支把 `stateHit` 暂存 skipped 桶（**不是 ignored 分支、也不是不进桶**），仅因门控 `checkMergeObligations` 只遍历图上 Merge 点名的义务、该 oid 未被点名而**未被消费（dormant）**。精确复活条件：若日后图上有 Merge 点名该义务（图外 oid 须先成为图上的 Obligation 节点），且该义务没有 accepted 行，暂存的状态拒绝诊断才按原落点发出（多个 Merge 点名只发一次）；有 accepted 行则仍不发。非缺陷，不改代码。
- **A4 已知测试缺口**：`emittedState` 多 Merge 去重无套件回归保护（现有套件夹具只有一个 Merge，去掉去重仍全绿；zcode 探针证明当前实现有效）；V5 不改代码，仅记录。新夹具历史行与接替行 inclusion.seq 相同，不影响 fixture 模式判定，知悉。
- `not_measured` rev2 四件原样复用：模板 `dea29d81…`、脚本 `85b6cf24…`、报告 `b95ec0bf…`、PROVENANCE `47f1eae6…`；哈希不变。

### V4→V5 变更与历史轮次

- 公开尺度：四例结构化效果声明整项替换、全量级联重算、干净 bindings 重建、新增 12/12 静态一致性预检；其余 46 例夹具与全部公开文档逐字节复用 V4。
- **V5 候选源口径**：源 = V4 已签候选/现役（`candidate-v4/public` 182 件、`candidate-v4/private` 55 件，逐字节等于 V4 锚 `34ec15c7…`/`6140bf3e…`/`406a7e62…`）；**调参 38 相对 V4 零变化**。`frozen-v2-compare-binding` `30cb8660…` **只适用于 V2 回滚件**；V2 绑定与现役 V3/V4/V5 **不可互对**；V2 原字节完整保存在回滚区且与 V2 绑定相符。
- V3 R1（1 例通过、1 例与冻结期望不符、10 例未执行）与 V4 R2（共执行 4 例：3 例通过、1 例不通过、8 例未执行）失败记录原样保留，不重跑、不抹除。V5 已双签并切换，未运行 final 12/R3。
- 唯一 active 参数锁 `candidate-v5/bindings/r1-param-lock-rev5.json`（sha256 `945335aad01ad34f70930a253cfa256f8ac47fec4b30c2d7d7e2bf91ff79c7f6`）；V4 rev4 及以下全部标 superseded，仅留痕。密钥注册表为声明式身份参考，不是可验公钥。
- 候选修订留痕：V5 rev1 定稿 `m-80d32f638145` 因私有清单两处陈旧字段（`v4_basis` 现行口径、dev-probe 证据路径）被 PM 判 rev2；rev1 盘 `candidate-v5-r1-20270101/`（409 件）留档不回改；rev2 定稿 `m-b5a0f837e3c9`（停写信封 2027-01-01T14:23:15Z）为唯一正式版，仅修私有清单两处 + 模板「15 锚」措辞，重算全链锚与 15 锚；rev2 整盘重建使 50 条 `prebind-v5` 运行记录的 `started_at` 统一更新（语义与登记哈希未变，仍单行、零执行行）。

### 双签与合规（真实顶班署名）

- 双签席：**cubex + kimi-backup**（kimi 侧由 kimi-backup 真实顶班，不冒签原 kimi）。两席各自独立全量复验后出真实署名签文，结论均为**通过**、不符项=无：
  - kimi-backup 签文 `m-97edf7550cc7`（UTC 2027-01-01T14:25Z；锚点集 `0b475259…`）；
  - cubex 签文 `m-dae19de4097c`（UTC 2027-01-01T14:27:17Z；锚点集 `0b475259…`）。
- 旧签/旧版处置：kimi-backup 对 V5 rev1 锚集的签文 `m-07f74e257798` 已声明作废仅留痕（`m-95fd2ef2567f`）；rev1 定稿 `m-80d32f638145` 与锚点集 `3b59ffbd…` 仅留痕不生效；旧 V4/V3/V2 锚不变。
- k3 合规复核 V5 rev2：`m-930a0da6be86`，13 项清单通过、0 不符（82 项通过；1 项「补入」负向判据为预期非候选缺陷）；两条观察如实记录：① 四例 `effects.fixed` 为整项替换而非追加（与设计表判据一致）；② rev2 整盘重建使 50 条运行记录 `started_at` 由 14:03:11Z 更新为 14:17:05Z，仍全 `prebind-v5` 单行零执行行、三方哈希未变；均非不符、不改签、已记入切换记录。PM 与 guardian 不签。
- ACL：`candidate-v5/private`、`bindings`、`freeze-evidence-v5` 291 个对象三主体（Administrators/SYSTEM/AHUA_CN\ahua）显式、0 继承、0 越权；现役 vault 68 对象同样 0 `(I)`/0 越权。

### 回滚锚

- **V4 回滚**（2027-01-01 切换时原样封存于 `ahua-heldout-v4-rollback-20270101/{public-held-out,final-vault}/`）：公开 182 件，MANIFEST `34ec15c7…`、index `6140bf3e…`；私有 55 件，MANIFEST.private `406a7e62…`、index.private `e46d0d86…`；旧 active lock `2fadf778…`（R2 失败记录保留）。
- **V3 回滚**（`ahua-heldout-v3-rollback-20261222/`）：公开 182 件，MANIFEST `56a8ea9b…`、index `aba74462…`；私有 55 件，MANIFEST.private `8b03f8d5…`。
- **V2 回滚**（`ahua-heldout-v2-rollback-20261222/`）：公开 182 件，MANIFEST `85d5cc05…`、index `c71630ea…`；私有 139 件，MANIFEST.private `c1faa62c…`。
- **V5 现役**：公开 MANIFEST `35c368c3…`、index `54c21acb…`；私有 MANIFEST `f11083bc…`、index `4cc856af…`；`execution_count=2`。
- 多级回滚：V5→V4 用 V4 回滚目录；V4→V3 用 V3 回滚目录；V3→V2 用 V2 回滚目录；回滚只恢复目录与文档，不自动撤销已发生的 R1/R2 执行计数。

### 切换与停点

- PM 已按先例完成单次原子切换：前置快照 → 现役 V4 公开/受限整体改名入 V4 回滚区并核 182/55 与锚 → candidate-v5 复制到同卷临时目录全量校验后改名现役 → 私有 vault 重施三主体显式 ACL（0 继承、0 越权）→ 切换后核验 PASS。公开/受限 held-out 不入公开 git；docs 提交后 `main` 前移，工具/schema 基准仍为 `c03552e`。
- **停点**：`execution_count=2` 保持（V3 R1 与 V4 R2 失败均原样保留，不重跑）；**R3 须老板单独一句「启动 R3」** 再执行受控轮次（`execution_count 2→3`）；在此之前不运行 final 12、不重跑 R1/R2；V5 已冻结，不宣称正式门禁验收或实测通过。

## V5 R3 受控运行结果（2027-01-01，失败/中止）

- 老板启动令（终端 2027-01-01「那看来可以启动R3了」）后，PM 按 V5 参数锁 rev5（`945335aa…`）、工具基线 c03552e、Node v22.23.4（sha256 `dccc52de…`）执行**唯一一次**受控 R3；执行前硬门预检全过（`preflight.json` `1ab0666b…`，V5/V4/V3/V2 锚与 12 例预绑定状态、5 项 evidence_refs、静态审计均符）。
- 结果：**FAILED_OR_ABORTED**。本次尝试共执行 7 例：6 例通过、1 例不通过（实测诊断码集/退出码与冻结 `expected-harness` 不符；`mismatches` 非空）；按冻结方案 §6.3 遇不符即停，其余 5 例未执行，失败原样保留，不修改夹具/工具，不重跑。
- `execution_count`：2→3（本次尝试已消耗）。详细受限报告、逐例日志与原始 run-record 行仅存受限证据域 `ahua-heldout-v3-work/r3-20270101/`；公开只披露聚合结果（6 通过 / 1 不符 / 5 未执行）。
- V5 已签锚（公开 MANIFEST `35c368c3…`、私有 `f11083bc…`、锁 `945335aa…`、锚点集 `0b475259…`）与 V5 现役、V4/V3/V2 回滚锚保持不变；R3 失败记录原样保留，不重跑。后续：进行失败只读复盘；若需改工具/夹具或重新冻结，按协议重新双签并须老板另批新轮次；在此之前不再运行最终 12 例。

## V6 冻结记录（2027-01-01，已双签并切换）

### 人话版

现役 V5 与 V4/V3/V2 回滚区一个字节不动。老板 2027-01-01 批准四席一致建议的 V6 最小修：按冻结设计表既有操作语义映射，仅修正最终集一处补丁操作的结构化效果声明（该问题自 V3 起遗留，工具按规则正确发码），并整链重算 50 绑定与新参数锁 rev6；静态一致性预检新增「逐操作推导效果必含 + 角色检查」，覆盖全部 12 例。经 cubex 与 kimi-backup 两席独立全量复验双签（均通过、不符项=无）、k3 合规复核通过后，PM 独立审计并完成 V5→V6 单次原子切换，V5 原样封存回滚。R4 仍未启动，须老板单独下令。

### 冻结对象与清单

- 公开 MANIFEST：`candidate-v6/public/MANIFEST.sha256` sha256 `abeef5a4b2c4e11690ed78c6cea2191c532a1193f3e7f4407716d2e208234354`（37340 B，公开 181 files，调参 38 例明细 + supplement + 最终集 opaque IDs/count + 私有承诺 + 公开安全访问摘要）
- 公开 `index.json`：`candidate-v6/public/index.json` sha256 `cd727b5d9ddca52632dee7c94bcd59f7cd44ed581838d46735fa1086f6408b1b`（11668 B）
- 受限私有 MANIFEST：`candidate-v6/private/MANIFEST.private.json` sha256 `14070ad62efb97e3b717526c458ff269db1edd247f2d8ea6c2384c13f7c2a5bc`（16246 B，受限最终 52 件 + index + coverage = 54 files；完整访问留痕仅在受限域）
- 受限私有 index：`candidate-v6/private/index.private.json` sha256 `82344b833a870bfe9da6664485490a608adaba421f5eb087262c5eb19a8a75d2`（2197 B）
- 结构：50 = 38 调参 + 12 最终；valid=10 / invalid=40；`execution_count=3`（V3 R1 记 1、V4 R2 记 2、V5 R3 记 3；R4 尝试后记 4）
- 锚点集：`freeze-evidence-v6/cosign-anchor-set-v6.json` sha256 `e1f2578182c5cace915a6b68b98b03e77b11568a6b21ae591522bdecacd9ddb3`（15 锚，execution_count=3）
- 现役位置：公开 `ahua-lang/conformance/held-out/`（182 件）、受限 `ahua-heldout-final-vault/`（55 件）；候选 `candidate-v6/` 409 件只读留档；rev1 留档 `candidate-v6-r1-20270101/`（409 件，不回改）。

### 私有清单承诺：字段形状与读者核法

`final_confirmation_set.sealed_vault_manifest_sha256` 是受限 `candidate-v6/private/MANIFEST.private.json` **精确文件字节的 SHA-256**，不是从公开数据计算的 Merkle root。公开 MANIFEST、公开 coverage_change 与公开 index 三处承诺值一致（均为 `14070ad6…`）。获准读者实算该文件哈希并逐项核 `files[path].sha256`/bytes/codepoints/LF_count；公开读者只能核字段形状、公开承诺一致性与计数。

### 工具 / schema 版本与最小修

- 工具基线：`c03552eeff20ae08312b365d122fb3e0db4fe645`（V4/V5/V6 不变；父 `c789f0e`）；diagnostics `0.0.14-seed`（schema 11 件未动）。
- 12 套件：**3887 断言 / 0 不一致 / 全 exit 0**（Windows Node v22.23.4 `dccc52de…` 独立实跑）；V6 未运行 harness/final 12。
- `schema_v0` 四锚不变：ahuair `c964d1d4…`、ahuapatch `ebd70c8a…`、ahuadiag `3b0ebff2…`、ahuacontext `fdedb301…`。
- 最小修复口径：仅按既有操作语义映射修正最终集一处补丁操作的结构化效果声明；patch.base 与前置哈希不参与该字段计算，保持不变；其余 49 例夹具、expected、expected-harness 与 4 件 context 逐字节复用 V5。静态一致性预检 `preflight-static-audit-v6.json` 全 12 例通过（sha256 `5a6a5a3f3a099eaa1d594233792239642002d6dc7076bdf775f6f1a2d6e0869f`），新增逐操作推导效果必含、禁提角色/会签角色、expect 字段齐全与 base/节点哈希匹配检查。
- 级联重算证据 `cascade-recompute-v6.json`（sha256 `359ddb6b…`）；唯一 active 参数锁 `candidate-v6/bindings/r1-param-lock-rev6.json`（sha256 `03056e673e9a84da290cc8577af77737e5f5336ae5b29a856d8e7be5d1f431fe`）；`bindings/keys.fixture.json`（sha256 `6bcd691e…`）；50 bindings 全 `prebind-v6` 单行、零执行行。
- B 路线历史口径（V5）：四例 `Transform.interface.effects.fixed` 结构化声明修复，V6 完整继承，逐例对照见受限参数锁 `b_route_fixture_fix`；A 路线修复口径沿用：历史状态证据行不计入且不在逐行阶段发码；仅同义务无有效接替时由门控层按原逐行落点逐条发码；公开/独立复核见 `m-d8ba374775f8`、`m-8b517038d92d`、`m-e6e43f2361b9`。
- **O3 记录（dormant 精确版）**：**未被任何 Merge 点名的义务（含图外 oid）** 的状态拒绝行（revoked/superseded）观测为零诊断；逐行阶段走 `state_not_counted` 分支把 `stateHit` 暂存 skipped 桶（**不是 ignored 分支、也不是不进桶**），仅因门控 `checkMergeObligations` 只遍历图上 Merge 点名的义务、该 oid 未被点名而**未被消费（dormant）**。精确复活条件：若日后图上有 Merge 点名该义务（图外 oid 须先成为图上的 Obligation 节点），且该义务没有 accepted 行，暂存的状态拒绝诊断才按原落点发出（多个 Merge 点名只发一次）；有 accepted 行则仍不发。非缺陷，不改代码（PM m-2e192793d1af；kimi m-d322c9c0394e/m-30538e2c98c0；zcode small item 2）。
- **A4 已知测试缺口**：`emittedState` 多 Merge 去重无套件回归保护（现有套件夹具只有一个 Merge，去掉去重仍全绿；zcode 探针证明当前实现有效）；V6 不改代码，仅记录（zcode 小项 1、kimi 四）。新夹具历史行与接替行 inclusion.seq 相同，不影响 fixture 模式判定，知悉（zcode 小项 3）。
- `not_measured` rev2 四件原样复用：模板 `dea29d81…`、脚本 `85b6cf24…`、报告 `b95ec0bf…`、PROVENANCE `47f1eae6…`；已用 dev/同形夹具复核声明与哈希不变。
- INC 留痕沿用：INC-2026-12-22-02（V4 r1 复验函误抄 zcode，见受限访问留痕）、V4 rev3 stop-write 时序与 V5 rev2 私有清单陈旧字段，均在受限记录与公开聚合摘要中留痕，不再展开。

### V5→V6 变更与历史轮次

- 公开尺度：一处补丁效果字段修复、全量联动重算、干净 bindings 重建、静态审计加强；其余 49 例与全部公共文档逐字节复用 V5。
- **V6 候选源口径**：源 = V5 已签候选/现役（`candidate-v5/public` 182 件含 kimi 5 件 + cubex、`candidate-v5/private` 55 件，逐字节等于 V5 rev2 锚 `35c368c3…`/`54c21acb…`/`f11083bc…`/`4cc856af…`）；**调参 38 相对 V5 零变化**。`frozen-v2-compare-binding` `30cb8660…` **只适用于 V2 回滚件**；V2 绑定与现役 V3/V4/V5/V6 **不可互对**；V2 原字节完整保存在回滚区且与 V2 绑定相符（PM m-2e192793d1af）。
- V3 R1（1 例通过、1 例与冻结期望不符、10 例未执行）、V4 R2（3 例通过、1 例与冻结期望不符、8 例未执行）与 V5 R3（共执行 7 例：6 例通过、1 例与冻结期望不符、5 例未执行）失败记录原样保留，不重跑、不抹除。V6 已双签并切换，未运行 final 12/R4。
- 候选修订留痕：V6 rev1 定稿 `m-8eb9fbb7b036`（锚点集 `4057519f…`）未获双签，已作废留痕；`candidate-v6-r1-20270101/`（409 件）只读留档不回改。rev2 定稿 `m-e002e1006542`（停写信封 2027-01-01T16:25:17Z）为唯一正式版，修正公开草稿脱敏/事实口径、私有清单 V5 历史访问留痕、finalization 报告 tree_diff 与 ACL 计数，并整盘重建联动重算 15 锚与 50 条 `prebind-v6` 运行记录（语义与登记哈希未变、单行、零执行行）。

### 双签与合规（真实顶班署名）

- 双签席：**cubex + kimi-backup**。两席各自独立全量复验后出真实署名签文，结论均为**通过**、不符项=无：
  - kimi-backup 签文 `m-a37eacb719bd`（UTC 2027-01-01T16:31:38Z；锚点集 `e1f25781…`）；
  - cubex 签文 `m-ab04bfc5b7eb`（UTC 2027-01-01T16:32:21Z；锚点集 `e1f25781…`）。
- k3 合规复核 V6 rev2：`m-e38ffe3f1af5`（UTC 2027-01-01T16:55:30Z），95 项核对全部相符、不符 0、记录 14 项（均非阻塞）；其中公开草稿两处泛称经 PM 裁定属聚合口径允许，不改签、不阻塞切换。PM 与 guardian 不签。
- ACL：`candidate-v6/private`、`bindings`、`freeze-evidence-v6` 291 个对象三主体（Administrators/SYSTEM/AHUA_CN\ahua）显式、0 继承、0 越权；现役 vault 68 对象同样 0 `(I)`/0 越权。候选域 409 件、最晚 mtime `2027-01-01T16:24:34Z` ≤ 停写信封 `16:25:17Z`。

### 回滚锚

- **V5 回滚**（2027-01-01 切换时原样封存于 `ahua-heldout-v5-rollback-20270101/{public-held-out,final-vault}/`）：公开 182 件，MANIFEST `35c368c3…`、index `54c21acb…`；私有 55 件，MANIFEST.private `f11083bc…`、index.private `4cc856af…`；旧 active lock `945335aa…`（R3 失败记录保留）。
- **V4 回滚**（`ahua-heldout-v4-rollback-20270101/`）：公开 182 件，MANIFEST `34ec15c7…`、index `6140bf3e…`；私有 55 件，MANIFEST.private `406a7e62…`、index.private `e46d0d86…`；旧 active lock `2fadf778…`（R2 失败记录保留）。
- **V3 回滚**（`ahua-heldout-v3-rollback-20261222/`）：公开 182 件，MANIFEST `56a8ea9b…`、index `aba74462…`；私有 55 件，MANIFEST.private `8b03f8d5…`、index.private `0fe5afe8…`；旧 active lock `f15e2132…`（R1 失败记录保留）。
- **V2 回滚**（`ahua-heldout-v2-rollback-20261222/`）：公开 182 件，MANIFEST `85d5cc05…`、index `c71630ea…`；私有 139 件，MANIFEST.private `c1faa62c…`。
- **V6 现役**：公开 MANIFEST `abeef5a4…`、index `cd727b5d…`；私有 MANIFEST `14070ad6…`、index `82344b83…`；`execution_count=3`。
- 多级回滚：V6→V5 用 V5 回滚目录；V5→V4 用 V4 回滚目录；V4→V3 用 V3 回滚目录；V3→V2 用 V2 回滚目录；回滚只恢复目录与文档，不自动撤销已发生的 R1/R2/R3 执行计数。

### 切换与停点

- PM 已按先例完成单次原子切换：前置快照（`pre-switch-snapshot.json` sha256 `ef861c2046d928e33179e7e1e05303457ba7997ce23ff93bf0c4681e44476272`）→ 现役 V5 公开/受限整体改名入 V5 回滚区并核 182/55 与锚 → candidate-v6 复制到同卷临时目录全量校验后改名现役 → 私有 vault 重施三主体显式 ACL（0 继承、0 越权）→ 切换后核验 PASS（21 项：V6 现役 182/55 与四锚、三方承诺、V5/V4/V3/V2 回滚锚、V6 公开 180 件夹具与 V5 逐字节同、私有仅一处补丁变更、现役 vault ACL 0 `(I)`）。公开/受限 held-out 不入公开 git；docs 提交后 `main` 前移，工具/schema 基准仍为 `c03552e`。
- **停点**：`execution_count=3` 保持（V3 R1、V4 R2、V5 R3 失败均原样保留，不重跑）；**R4 须老板单独一句「启动 R4」** 再执行受控轮次（`execution_count 3→4`）；在此之前不运行 final 12、不重跑 R1/R2/R3；V6 已冻结，不宣称正式门禁验收或实测通过。

## V6 R4 受控运行结果（2027-01-02，通过）

- 老板启动令（终端 2027-01-02「好，继续跑」，紧接 PM 的 R4 计划说明）后，PM 按 V6 参数锁 rev6（`03056e67…`）、工具基线 `c03552e`、Node v22.23.4（sha256 `dccc52de…`）执行**唯一一次**受控 R4；执行前硬门预检全过（`preflight.json` sha256 `2eb5c1acea21a7c2565deff3ce4efc2a3b2e76043fefd27e574370035f0ce801`，47 项检查、12 例预绑定状态、V6/V5/V4/V3/V2 锚与 V6 静态审计均符）。
- 结果：**PASS**。最终 12 例全部通过（12 例通过、0 例不符、0 例未执行）；`not_measured` 双向允许清单门 12/12 通过；`execution_count`：3→4（本次尝试已消耗）。
- 详细受限报告、逐例日志、原始 run-record 与结果件仅存受限证据域 `ahua-heldout-v3-work/r4-20270102/`（结果目录 48 个对象三主体显式 ACL、0 继承）；公开只披露聚合结果。
- V6 已签锚（公开 MANIFEST `abeef5a4…`、私有 `14070ad6…`、锁 `03056e67…`、锚点集 `e1f25781…`）与 V6 现役、V5/V4/V3/V2 回滚锚保持不变；本次仅向受限候选 bindings 的 12 份 run-record 追加执行行（各由 `prebind-v6` 单行变为两行），并在受限证据域留存结果。
- 停点：`execution_count=4`；不重跑 R1–R4，不再运行最终 12 例；后续动作（产品化包装、外部验收等）须老板另行决定。V6 保持 Draft / pre-alpha，不宣称生产可用。
