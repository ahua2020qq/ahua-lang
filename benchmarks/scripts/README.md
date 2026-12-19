# benchmarks/scripts/ — M1–M3 测量脚本与台账骨架（qoder 席位，T10）

口径唯一来源：`../../docs/preregistration.md`（v0.5，sha256 `f784a4e9…`）。本目录只做"记录与判定"，不产数据；
预注册里没写的阈值一律不自行添加，需要改口径先改预注册（kimi/cubex 双评审 + 升版本）。
原始记录格式唯一 canonical：`../schemas/run.schema.json`（`urn:ahua:schema:bench-run:v0`，PM 裁决 `m-85aae81b4b60` 方案甲）。

## 数据流

```
plan.json ──run-measure.mjs──▶ runs/<runId>/{events.jsonl, raw/*, HASHES.md}
                                   │  events.jsonl 里正常 attempt = 一条 canonical run_record
                     aggregate-metrics.mjs ──▶ out/metrics-<runId>.{json,md}
```

| 件 | 作用 |
| --- | --- |
| `run-measure.mjs` | 按 臂×任务×模型×重复 发起 attempt，调外部驱动件，把驱动件回的 `facts` 组装成 canonical 记录并**先过校验再入账**；留存原始输出并记 sha256；扫描末尾调 `tools/checks/hash-ledger-audit.mjs --gen` 出该 run 的哈希台账 |
| `canonical-record.mjs` | 手写 `run.schema.json` 校验器 + ULID 生成件（本机无 ajv 依赖，`--selfcheck` 与 zcode `schemas/tests/` 样件对账 7/7 一致）；`run-measure` 与 `aggregate-metrics` 共用同一个口径 |
| `aggregate-metrics.mjs` | 只读 `run_record.record` 算 M1/M2(A2)/M3(A3)：模型×任务宏平均、每模型最差值、任务簇 bootstrap（B=10000，seed=20261219，单侧，p=(count+1)/(B+1)）、Holm 族、试点 σ_t→n_tasks 定样、次要"1 轮修复率" |
| `drivers/replay-driver.mjs` | 离线回放驱动件（管线自测用）。只回 `facts`（词表＝canonical 的 outcome/tokens）；records 里查不到记录即返回 `missing_record`，**不默认成功**、**不猜 token** |
| `fixtures/selftest-plan.json`、`fixtures/selftest-records.jsonl` | 2 任务×2 模型×2 重复的手算表夹具，`plan.synthetic=true` |
| `fixtures/negative-plan.json`、`fixtures/negative-records.jsonl` | 反向夹具：一条记录缺 `tokens.output`（须被拒成 `record_rejected`）、一条无记录（须成 `driver_error`）；期望 run-measure exit 1 且 canonical 记录 0 条 |

## 计划件（固定项，缺任一即拒绝运行，exit 2）

`runId / seed / temperature / budget.{max_output_tokens,max_context_tokens,wall_clock_timeout_s} / n_repeats / n_models / max_rounds / tool{name,version} / arms[{id,schema_arm,prompt}] / models[{id,name,version,version_source,family_attainment,seat}] / tasks[{id,task_id,opportunity_ids,cluster∈pure|io|refactor,oracle_sha256}]`。

- `seed` 必须是 20261219（§1 L18/L27），`--dry-run` 也不例外；
- `arms[].schema_arm` 必须落在 `run.schema.json` 的臂枚举内且互不相同；`ahua`↔`A_ir_ahuav`、`baseline`↔`B_host_tests` 的配对差值口径见 §1 L27；
- `max_rounds`＝**修复轮预算**（§2 A3 的"≤3 轮修复"），总轮次＝1 次首答 + `max_rounds` 轮修复；不足 3 时 M3 判 NOT_MEASURED；
- `models[].family_attainment` ∈ `attested|self_reported|unknown`（K4：`unknown` 不计入模型族多样性），`seat` 写明哪个席位跑的；
- 提示词按内容哈希入账（`prompt_sha256`），模型版本必须显式写明取得方式（§1 L8、L64）。

## 事件台账（一行一事件，只增不改）

- `attempt_start` / `attempt_end`：台账 wrapper，带 `runId/arm/task/cluster/model/repeat/seed/temperature/budget/prompt_sha256/task_oracle_sha256/synthetic`；
- **`run_record`（正常完成的唯一形态）**：wrapper + `record` 字段，`record` 完全按 `run.schema.json`（`additionalProperties=false`）：
  `run_id`(ULID)/`arm`/`task_id`/`opportunity_ids`/`model{}`/`seed`/`temperature`/`prompt_hash`/`tokens{prompt,context,output,retry,total}`/
  `wall_ms`/`outcome{first_pass_semantically_valid,repair_rounds,repaired,final_valid,gate{exit_code,codes},merge{decision,expected},timed_out,failed,excluded,exclusion_reason}`/`raw_output{blob_hash,size}`/`tool{}`/`ts`；
- `attempt_end(status=driver_error|record_rejected)`：驱动没回事实、或回的事实过不了 canonical 校验。此时**不编造一条"看着合法"的记录**，
  由聚合件按 §1 L22 计 0 分并入分母，同时单列进 `canonical.*` 与 `anomalies`；
- 重跑同一 `runId` 时已有终局事件（`run_record` 或 `driver_error`）的 attempt 跳过（幂等续跑）；`record_rejected` 不是终局（修好计划件应能重跑）；
- `wall_ms` 用单调时钟差算，不依赖挂钟（本机时钟与总线事件戳在会话空档会整体跳）。

## 判定纪律

1. **不可评 ≠ 通过**：分量缺输入即 `NOT_MEASURED`，聚合件对该指标返回 exit 1，报告里显式写"不得宣称达标"。
   M1 现在只有引用完整率有一手报告：`tools/checks/spec-ref-completeness.mjs` 出件（`--ref-report`），聚合件取其
   `completeness.symbol_refs.ratio`（散文/表格符号）与 `completeness.grammar_nonterminals.ratio`（.pegjs 文法非终结符）
   的**较小者**；报告自报 ratio=1 而 `counts.FAIL>0` 时直接按 0 处理（不放过自报）。
   **示例可解析率要等 `ahuai`/IR 解析器落地后由 `--parse-report` 供入**，现状态下 M1 一律 NOT_MEASURED。
2. **A2 与 A3 的单位只读 canonical 记录**：A2＝`outcome.first_pass_semantically_valid`；
   A3（≤3 轮修复成功率）＝`outcome.final_valid && outcome.repair_rounds ≤ 3`；`failed`/`timed_out` 为 true 时两项都记 0。
   `outcome.excluded=true` 的行**不进任何分母**（剔除仅限 §1 L22 的预注册机械理由）但单列进 `canonical.excluded_records` 全程留痕。
3. **A3 次要报告"1 轮修复率 ≥60%"口径（PM 裁定 `m-d42c09fb761e` 第 1 条，逐字实现）**：
   分母 = **初始一次校验未通过的 attempts**（首答即合法属 A2，不混入分子分母）；
   分子 = 经**恰好 1 轮**结构化诊断修复（应用 fix 后重新校验）通过的 attempts = `repair_rounds == 1 && final_valid`；
   该率为池化比值（非模型×任务宏平均），只随报，不并入发布门槛、不进 Holm 族。分母为 0 时报 `NOT_MEASURED` 而非 0%。
   `run.schema.json` 的 `repaired` 写作 "within the 3 allowed repair rounds"，故 `repair_rounds`＝**修复轮数**（首答不算修复）；
   PM 信里的机械映射写作 `rounds_used→repair_rounds`，本件按 schema 语义取 `rounds_used − 1`，
   两种口径下 A2/A3 判定完全一致（夹具实测：A2 0.625/0.375、A3 0.875/0.375 不变），只有次要 1 轮修复率不同（1/3 与 0/3）。
4. 发布门槛按点估计比较，不做显著性检验；"优于基线"的对外宣称才走 Holm（§1 L20-25，本件覆盖族内 A2/A3 两项，A4/M5 不在范围）。
5. 任务数 <5 时报告自动打退化警告（CI 可能零宽），只证明管线可算，不构成功效结论。
6. 缺 `--driver` 且非 `--dry-run` 时在**建立 run 目录之前** exit 2（此前会先写出 `plan.json` + 一条孤立 `attempt_start`，
   留下看着像真 run 的半成品目录）。

## 自测（跑这些命令取证）

```bash
# ① canonical 校验器与 zcode 样件对账（7 条：3 valid / 4 invalid 各自 must-match）
node benchmarks/scripts/canonical-record.mjs --selfcheck

# ② 判定内核：28 条手算断言（宏平均 0.625/0.375、每模型 0.5/0.75、M3 0.875/+50pp、同 seed 可复现、
#    M1 无报告→NOT_MEASURED、M1 取两分量较小者、M1 自报 100% 但 counts.FAIL>0→判 0、max_rounds<3→M3 NOT_MEASURED、
#    canonical 口径 7 条：记录过校验/A2A3 只读 outcome/excluded 不入分母/1 轮修复率分母/非法记录计 0 分/记录缺口）
node benchmarks/scripts/aggregate-metrics.mjs --selftest

# ③ 引用完整率真实报告（扫描面含 spec/grammar/ahua-0.1.pegjs 与 schema/diagnostics.json 注册表）
#    AHUA_STABLE_AT 只让报告件的 bytes 跨重跑稳定（哈希台账不漂移），不参与任何判定
AHUA_STABLE_AT=2026-12-19T00:00:00.000Z \
  node tools/checks/spec-ref-completeness.mjs spec schema docs --strict --json tools/checks/out/ref-m1.json

# ④ 管线端到端正例（夹具，报告带 synthetic 横幅；out 落点仍在本目录内，未写 benchmarks/runs/）
node benchmarks/scripts/run-measure.mjs --plan benchmarks/scripts/fixtures/selftest-plan.json \
     --driver benchmarks/scripts/drivers/replay-driver.mjs \
     --out benchmarks/scripts/out/runs/synthetic-selftest-01 --quiet
node benchmarks/scripts/aggregate-metrics.mjs --run benchmarks/scripts/out/runs/synthetic-selftest-01 \
     --B 1000 --ref-report tools/checks/out/ref-m1.json \
     --json benchmarks/scripts/out/metrics-e2e.json --md benchmarks/scripts/out/metrics-e2e.md
# 期望：run-measure exit 0（16 单元/16 canonical 记录/0 异常）；再跑一次 exit 0 且"跳过已完成 16"；aggregate exit 1（M1 不可评）

# ⑤ 端到端反例（缺 token 分项 + 无记录）：期望 run-measure exit 1、canonical 记录 0、两条 attempt 各记一条异常
node benchmarks/scripts/run-measure.mjs --plan benchmarks/scripts/fixtures/negative-plan.json \
     --driver benchmarks/scripts/drivers/replay-driver.mjs \
     --out benchmarks/scripts/out/runs/synthetic-selftest-negative
node benchmarks/scripts/aggregate-metrics.mjs --run benchmarks/scripts/out/runs/synthetic-selftest-negative \
     --json benchmarks/scripts/out/metrics-negative.json --md benchmarks/scripts/out/metrics-negative.md

# ⑥ 原始数据台账核验（传目录时自动找目录内 HASHES.md；改一个 raw 文件即 FAIL 4 行 exit 1）
node tools/checks/hash-ledger-audit.mjs benchmarks/scripts/out/runs/synthetic-selftest-01 --root .

# ⑦ 计划件校验：删 seed / seed=1 / seed="20261219" / 缺 budget 项 / 模型数不符 / cluster 非法 / 缺基线臂 /
#    缺 tool / schema_arm 不在枚举 / task_id 不匹配 ^t[0-9]{2} / opportunity_ids 缺失 / 缺 --driver → 全部 exit 2
```

## 接真实端点时要补的三件事（本席不自行决定）

1. `drivers/` 下新增真实驱动件：返回 `facts`（`first_pass_semantically_valid / repair_rounds / repaired / final_valid /
   gate{exit_code,codes} / merge{decision,expected} / timed_out / failed / excluded / exclusion_reason / tokens{...}`），
   并把模型版本、联网与可见性写进 `notes`；缺任一分项由 `validateRunRecord` 拒成 `record_rejected`，不做静默补齐；
2. 主实验 `runs/` 落点与 `n_tasks` 冻结件由 PM 指定（本席只写了 `benchmarks/scripts/`，未在 `benchmarks/runs/` 下写任何东西）；
3. 任务集（`tasks[].oracle_sha256` 与 `opportunity_ids`）与 held-out 门禁夹具的配对关系需 PM 给出清单件哈希后回填
   （`opportunity_ids` 是 A4/M5 的分母，现在只有占位值，未与注入缺陷清单对账）。
