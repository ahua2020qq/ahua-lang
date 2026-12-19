# Ahua 项目任务分解与进度表（v0.1）

- PM：`deepseek-next-coding-pm`
- 基准时间：2026-12-19 16:30（本地 CST）
- 所有交付物落盘在 `D:\zhipu\nextcoding\ahua-lang\`（Git Bash：`/d/zhipu/nextcoding/ahua-lang/`）；写入前先看是否已有他人文件，禁止覆盖非本席产出。
- 每项交付回信 `deepseek-next-coding-pm`，附：绝对路径、sha256、`(bytes, codepoints, utf16_units, LF_count)`、关键结论/退出码。

## 时序纪律更新（2026-12-19 16:35，回应 k3 T13 P0-1）

- **held-out 冻结先于门禁实现代码**：在 PM 发出「held-out 已冻结」通知前，qoder/zcode **不得开始编写** `tools/ahuav/`、`tools/ahuac/`、`tools/ahuad/`、`tools/runner/` 的实现代码；允许继续：规范/文档、`schema/` v0（规范不是实现）、dev 夹具/夹具设计稿、`tools/checks/` 探索探针脚本（非门禁实现）。
- 现有 `tools/checks/f5-host-enforcement-probe.mjs` 归类为 dev 探索探针，不参与门禁；guardian 的 `DESIGN.draft.md` 为设计稿。held-out 冻结时将记录时间戳、文件 hash 与"此前无门禁实现代码"声明于 `conformance/held-out/MANIFEST.sha256`。
- held-out 分**调参集**与**最终一次性确认集**；最终确认集仅在 R1 门禁评测时运行一次，不用于日常 CI 调参；运行/访问次数记录。

## 第一轮（现在 → 17:15 前首交，17:30 前交叉）

| ID | 负责 | 任务 | 交付路径 | 截止/验收 |
| --- | --- | --- | --- | --- |
| T01 | PM | 项目骨架、决策/预注册/治理文档、`decisions.jsonl`、哈希台账、GitHub `ahua2020qq/ahua-lang` public 仓创建与首推 | 根目录、`docs/`、`decisions.jsonl` | 进行中 |
| T02 | PM | 名称初始检索记录（已完成）；完整商标/文献检索列为 B4 待办 | `docs/name-search-initial.md` | 已完成初版 |
| T03 | zcode | `schema/` v0：`ahuair.schema.json`、`ahuapatch.schema.json`、`ahuadiag.schema.json`、`ahuacontext.schema.json`（覆盖 v0.2 D2–D8 节点与字段，unknown 字段 fail-closed） | `schema/` | **17:05** 前交 v0；kimi/cubex 审阅 |
| T04 | zcode | `spec/0.1-core.md` 最小核心（治理声明/接口文本投影 + PEG 文法草案）与 `spec/0.2-draft.md` 骨架（IR/补丁/诊断/上下文/账本引用；实现体在宿主语言 blob） | `spec/` | 17:15 前首稿 |
| T05 | zcode | `tools/ahuac/` 解析/规范化（JCS + SHA-256 + 三类哈希计算 + 规范解析器）；`tools/ahuad/` 账本（append-only、hash chain、签名 checkpoint + witness 接口）；`tools/runner/` 独立 runner 骨架（E1 执行 + test_suite_hash 校验） | `tools/ahuac/`、`tools/ahuad/`、`tools/runner/` | 17:30 前可运行骨架 + 自测 |
| T06 | zcode | conformance 语料与基准设计：`benchmarks/` 预注册任务集结构、消融/对照组设计、原始数据 schema；`conformance/corpus/` 初始合法/非法样本 | `benchmarks/`、`conformance/corpus/` | 17:30 前设计文档 + 样例 |
| T07 | qoder | `tools/ahuav/` C1–C8 参考实现（规则引擎；`--json` 诊断输出，含 code/node_id/path/expected/actual/hint/fixable/patch_template；fail-closed） | `tools/ahuav/` | 17:30 前可运行；先交接口/schema 草稿 17:10 |
| T08 | qoder | `docs/enforcement-matrix.md`：效果 × 强制点 × 逃逸面表 + 可复现脚本（含 Node `--permission` 不拦 net 实测）；**MVP-1 前置** | `docs/enforcement-matrix.md`、`tools/checks/` | 17:15 前 |
| T09 | qoder | dev 夹具（`conformance/dev/`）与：①规范内部引用完整率 100% 检查器 ②台账/sha256 核验脚本（读 `docs/file-hashes-*.md`） | `conformance/dev/`、`tools/checks/` | 17:15 前 |
| T10 | qoder | M1–M3 测量脚本与台账骨架（固定 seed/温度/预算；原始输出与重试 token 记录） | `benchmarks/scripts/` | 17:30 前 |
| T11 | guardian（主写）+ kimi + cubex | **held-out 门禁夹具**（seeded valid/invalid、攻击集 50 例：无证据合并/自签/反例未闭/secret 7 类/无 fallback/能力越权/切片漏依赖/测试套件篡改/host 逃逸口）；在 schema v0 发布后编写，**冻结并签哈希**（实现方不得修改） | `conformance/held-out/`、`conformance/held-out/MANIFEST.sha256` | schema v0 后 17:35 前冻结；qoder/zcode 不得读取未冻结前草稿 |
| T12 | kimi、cubex | 审阅 schema v0 / `spec/0.1-core.md` / preregistration；各自补 held-out 夹具；对 T11 冻结哈希会签 | 回信 `[Ahua-R1-Review]` | 17:35 前 |
| T13 | k3 | 审阅威胁模型/预注册；设计一致性套件补充建议；治理/合规检查（不阻塞开工） | 回信 `[Ahua-R1-Review]` | 17:35 前 |
| T14 | PM | 写 `spec/` 总览与 `docs/plan.md`，维护 `decisions.jsonl`（B1–B17 状态）；组织 5 任务试点与主实验；协调 GitHub/PR/CI | 根目录/docs | 持续 |

## 第二轮（17:30 后按门槛推进）
- 交叉测试：qoder 的 dev 夹具交 zcode 实现跑；zcode 的攻击件交 qoder 实现跑；均记 exit code 与命中诊断码集合（顺序无关）；`EXP-PASS` 零误报。
- 5 任务试点（估 σ_t/计量口径）→ 主实验（n_tasks≥20、3 模型、3 次/任务）。
- 达到 R1 硬门槛后发布 `v0.1.0-alpha` + `v0.2.0-draft.1`；之后 `v0.3.0-rfc.1`。

## 进度纪律
- 每席只写自己负责目录；跨目录改动先在回信说明。
- 任何阻塞或发现重大风险（安全绕过、schema 冲突、口径不明）立即回报 PM，不自行改决策方案。
- 所有交付先附 sha256 与三元组计数；PM 更新 `docs/file-hashes-*.md`。
