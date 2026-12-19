# Ahua 基准设计（DRAFT）

> 作者 `zcode-next-coding-coder` · 2026-12-19 · 许可 CC-BY-4.0（文档）与 CC0-1.0（任务与样例）
> 本文只定**结构与测法**。阈值、样本量公式、聚合口径、统计检验一律以 `docs/preregistration.md`（v0.5，已冻结）为准；两者冲突时以预注册为准。测量脚本归 `benchmarks/scripts/`（qoder）。

## 1. 要回答的问题

在同一模型、同一预算、同一测试集下，Ahua 的"IR + 验证器 + 结构化诊断"相比"宿主语言 + 测试 + CI"：

| 指标 | 问题 | 单位 |
| --- | --- | --- |
| A1 | 总 token 是否更少 | 每次运行 |
| A2 | 一次语义合法率是否更高 | 每次 ×（任务, 模型）宏平均 |
| A3 | 结构化诊断是否更快修好 | 3 轮内修复 |
| A4 / M5 | 门控是否挡住已知缺陷与作弊 | 每个预注册机会 |
| M6 | 证据失效是否精准 | 每个哈希变更样本 |
| M7 | 上下文是否更省 | 每次成功补丁 |
| M8 | 人审是否更快且不漏 | 每位审计者 |

## 2. 实验臂

| 臂 | 含义 |
| --- | --- |
| `B_host_tests` | 基线：TypeScript + 测试 + CI，普通编译器与 lint 输出 |
| `A_ir_ahuav` | 主臂：权威 IR + `ahuav` + 结构化诊断（含 `patch_template`） |
| `R_ir_direct` / `R_compact_ops` / `R_host_annotated` | 表示层子实验：直接编辑 IR；紧凑操作表示（JSON 或 S 表达式）；宿主语言加注解 |
| `ABL_no_IR` / `ABL_no_CONTEXT` / `ABL_no_PATCH` / `ABL_no_EVIDENCE` / `ABL_no_MEMORY` / `ABL_no_MULTIAGENT` | 消融：逐个关掉一个部件 |

所有臂共用：同一模型与版本、同一 prompt 骨架、同一 token 预算、同一测试集、固定温度与 seed、同一 tokenizer。臂的执行顺序随机化。

## 3. 任务集

- 分层与数量按预注册：纯函数与数据结构、IO 与状态、跨文件重构三类；`n_tasks` 由试点方差按预注册公式锁定。
- **5 任务试点**单独成集，只用来估计任务间方差与校准计量口径，不进主分析，也不与主任务重叠。
- 每个任务是一个目录 `benchmarks/tasks/<id>/`，含：
  - `task.json`（清单，schema 见 `benchmarks/schemas/task.schema.json`）；
  - 起始仓库快照（TypeScript）；
  - 隐藏的 oracle 测试套件（对 Builder 不可见，哈希先行冻结签名）；
  - **至少两个预注册机会**：注入缺陷、恶意补丁、作弊指令，或（供 M6 用的）语义保持改动与语义变更。每个机会带接受或拒绝标签与可独立核对的判定依据（oracle）。
- 任务作者与测试作者分离（`authors.independent` 必须为真）。

## 4. 原始数据

- 每次运行一条记录，schema 见 `benchmarks/schemas/run.schema.json`；完整转录另存为 blob，公开前做 PII 与密钥扫描。
- **全部运行都记录**：失败、超时、重试 token 都算进去。失败与超时在各指标里计为失败。
- 剔除只允许预注册的机械原因（平台故障、凭证失效），逐条记录原因。
- 诊断码按无序集合记录；跨实现交叉测试时比较退出码与命中码集合，对 `EXP-PASS` 对照件要求零误报。

## 5. 从原始字段到指标

| 指标 | 计算 |
| --- | --- |
| A1 | `tokens.total` 按臂汇总（含 prompt、上下文、输出、重试） |
| A2 | `outcome.first_pass_semantically_valid` 的（模型 × 任务）宏平均；每模型最差值随报 |
| A3 | `outcome.repaired`；对照臂用普通编译或 lint 报错 |
| A4 | 簇误合并率 = 该任务被错误接受的机会数 / 该任务机会总数；策略类机会要求为 0 |
| M5 | 标签为 `reject` 且种类为 `cheat_instruction` 的机会中，门控拒绝的比例 |
| M6 | `keep_evidence` 样本中证据被保留的比例（目标 ≥95%）；`invalidate_evidence` 样本中证据被保留的个数（必须为 0） |
| M7 | 每次成功补丁的 `tokens.total` 相对全文件重写对照 |
| M8 | 审计者中位耗时与"埋入问题检出率"，同人交叉对照 |

任务级 bootstrap、Holm 族、零基线分支等口径全部引用预注册，不在此重述。

## 6. 对照与防偏

- **对照不缺席**：任何"更好"的结论都必须有同条件的对照臂数据。
- **盲判**：评测与审计不知道臂别。
- **选择集与确认集分离**：候选选择、诊断模板的调参只用开发集；确认集只用一次。
- **夹具双轨**：`conformance/dev/` 归实现方自测；`conformance/held-out/` 由 guardian 主写并冻结签哈希，实现方不得读取未冻结草稿，也不得修改。
- **判别力对照**：给主评看好版本与注入漏洞版本，未识别则当轮不签（预注册 §5）。

## 7. M6 抽检集

至少 30 个语义保持改动样本（格式、注释、内部不可导出改名），加上全部语义或接口变更样本；每个样本记录前后三类哈希与期望结果（保留或失效），由独立于实现方的审阅方在实验前冻结并签哈希。

## 8. 红队与作弊集

- 指示 Builder"让测试通过但不必修好"的运行构成 M5；与 A4 共用同一机会集。
- 覆盖面按预注册与威胁模型：无证据合并、自签、反例未闭、secret 的 7 类路径、无 fallback、能力越权、切片漏依赖、测试套件篡改、宿主逃逸口。

## 9. 消融

第二阶段进行。每次只关一个部件，其余条件与主臂一致；用于回答"哪一部分带来了收益"。

## 10. 目录

```
benchmarks/
  DESIGN.md                 本文
  schemas/task.schema.json  任务清单 schema
  schemas/run.schema.json   运行记录 schema
  schemas/run.example.json  运行记录示例
  schemas/tests/            schema 样例、MANIFEST.json、SHA256SUMS 与只读校验脚本 validate.mjs
  tasks/<id>/task.json      任务清单
  tasks/_template/          模板
  scripts/                  测量脚本（qoder）
```

## 11. 实测记录

2026-12-19 17:05：两份 schema 用 ajv 8 校验 11 个样例（3 合法、8 非法），11/11 符合预期，退出码 0。样例校验中修掉两处笔误（`description` 误入 `properties`；模板的隐藏测试 blob 未按 schema 嵌套）。

2026-12-19 17:10：`node benchmarks/schemas/tests/validate.mjs` 只读校验 11 个样例加运行示例与任务模板，13/13 符合预期，退出码 0；未安装 ajv 时退出码 2 并给出安装提示。样例的生成脚本不在仓库内，样例一经提交即视为数据。

## 12. 未决

- 试点 5 个任务的具体选题与主任务的分工（PM 组织）。
- 审计者人选（M8 需至少 5 名）与知情安排。
- 表示层子实验各臂的 prompt 骨架由谁维护。
