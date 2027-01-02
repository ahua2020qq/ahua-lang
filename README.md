# Ahua（工作仓：ahua-lang）

> [English README](README.en.md)

> **状态：Draft / pre-alpha / not production-ready。** 本仓库当前是协议提案与验证工具链实验仓：已有规范/schema 草案（诊断码注册表 `0.0.14-seed`）、参考实现与验证工具（`tools/ahuac`、`tools/ahuav`、`tools/ahuad`、`tools/runner`）及开发夹具/测试（12 套件、3887 条断言）；v3 调参夹具在 staging 侧 38/38 命中期望诊断码（夹具级协议对账，不是受控评测结果）；V3 held-out 夹具已由 cubex 与 kimi-backup 双签并原子切换冻结（公开调参 38 例 + 受限最终集 12 例私有封存），受限最终集执行唯一一次 R1 结果失败/中止（1 例通过、1 例与冻结期望不符、10 例未执行，`execution_count=1`），失败原样保留、不重跑；A 路线工具修复（公开仓 `c03552e`，12 套件 3887 断言全过）后，V4 held-out 已由 cubex 与 kimi-backup 双签并原子切换冻结，V3/V2 原样封存于回滚区；受限最终集又执行唯一一次 R2，结果失败/中止（3 例通过、1 例与冻结期望不符、8 例未执行，`execution_count=2`），失败原样保留、不重跑；老板 2027-01-01 批准 B 路线后，V5 held-out 已由 cubex 与 kimi-backup 双签并原子切换冻结（B 路线结构化效果声明修复、全链重算、12/12 静态一致性预检，工具基线 `c03552e`，`execution_count=2`，R3 未启动），V4/V3/V2 原样封存于回滚区；受限最终集又执行唯一一次 R3，结果失败/中止（共执行 7 例：6 例通过、1 例与冻结期望不符、5 例未执行，`execution_count=3`），失败原样保留、不重跑；老板 2027-01-01 批准四席一致建议的 V6 最小修后，V6 held-out 已由 cubex 与 kimi-backup 独立全量复验双签并原子切换冻结（按既有操作语义映射修正最终集一处补丁操作的结构化效果声明、全链重算与 50 绑定重建、静态逐操作预检 12/12，工具基线 `c03552e`，`execution_count=3`，R4 须老板另行单独下令），V5/V4/V3/V2 原样封存于回滚区；老板 2027-01-02 启动 R4 后，V6 最终集受控运行唯一一次结果 **PASS**（12 例全部通过、0 例不符、0 例未执行，`execution_count=4`；硬门预检 47 项全过），此前 R1–R3 失败轮次原样保留、不重跑；尚无外部独立验收与生产部署实测，部分边界仍为 `NOT_MEASURED`，所有经验指标仍为预注册门槛口径，不是生产可用声明。

**Ahua** 是一个 **AI 原生编码、验证与合并协议提案（AI-native coding, verification and merge protocol — proposal / draft）**；长期研究线是"面向可验证、可持续演化软件的实验性 AI 原生编程语言 / 语义基底"。

## 为什么做

AI 助手正在成为主要代码生产者，人类逐行审代码不再是可扩展的信任基础。Ahua 的核心主张：

- **实现是候选，证据才通行**：实现、补丁、执行计划都不是天然可信结果；合并必须经过契约、证据、反例与多角色签名门控。
- **作者可声明期望，不可声明事实**：证据、状态、置信度只入 append-only 签名账本，不在可编辑源文件里自证。
- **面向模型的最小上下文**：按契约、依赖闭包与未决义务切片，而不是机械截取文件。
- **机器可修复反馈**：结构化诊断直接给出节点、期望/实际与修复补丁模板。

## 当前可验证状态（如实声明）

- 已完成：第一轮 8 份独立反馈（6 总线席位 + ChatGPT 6.3 / Claude Fable 5.2 外部意见，external manual, self-reported identity）、kimi/cubex 双评审及差异复核；《Ahua 项目决策方案 v0.2》通过（kimi 0.96、cubex 0.88）；预注册 v0.5 冻结；schema 草案迭代至 `0.0.14-seed`（四份锚定 schema JSON 未变，样例 schema-v0 27/27、ledger-v0 39/39、ledger-view 25/25）；`spec/canonicalization.md` 修订 1、`tools/ahuac` 0.2.0、`tools/ahuad`、`tools/runner`、`tools/ahuav`（12 套件、3887 条断言；含 C1–C8 与 ledger-view `--fixture-mode`、ctx 规则、`NOT_MEASURED` 边界）；v3 调参夹具在 staging 侧 38/38 命中期望诊断码（夹具级协议对账，非受控运行）；V3 held-out 已由 cubex 与 kimi-backup 双签并原子切换冻结（公开调参 38 例 + 受限最终集 12 例私有封存），受限最终集执行唯一一次 R1 结果**失败/中止**（1 例通过、1 例与冻结期望不符、10 例未执行，`execution_count=1`），失败原样保留、不重跑；A 路线工具修复（公开仓 `c03552e`）已合入 main，V4 held-out 已由 cubex 与 kimi-backup 独立全量复验双签并原子切换冻结（工具基线 `c03552e`）；受限最终集又执行唯一一次 R2，结果**失败/中止**（3 例通过、1 例与冻结期望不符、8 例未执行，`execution_count=2`），失败原样保留、不重跑；老板 2027-01-01 批准 B 路线后，V5 held-out 已由 cubex 与 kimi-backup 独立全量复验双签并原子切换冻结（B 路线四例结构化效果声明整项替换、全链重算、静态一致性预检 12/12，工具基线 `c03552e`，`execution_count=2`），V4/V3/V2 原样封存于回滚区；受限最终集又执行唯一一次 R3，结果**失败/中止**（共执行 7 例：6 例通过、1 例与冻结期望不符、5 例未执行，`execution_count=3`），失败原样保留、不重跑；老板 2027-01-01 批准四席一致建议的 V6 最小修后，V6 held-out 已由 cubex 与 kimi-backup 独立全量复验双签并原子切换冻结（最终集一处补丁操作结构化效果声明按既有操作语义映射修正、全链重算与 50 绑定重建、静态逐操作预检 12/12，工具基线 `c03552e`，`execution_count=3`），V5/V4/V3/V2 原样封存于回滚区；老板 2027-01-02 启动 R4 后，V6 最终集受控运行唯一一次 **PASS**（12 例全部通过、0 例不符、0 例未执行，`execution_count=3→4`），硬门预检 47 项全过，V6 已签锚与 V5/V4/V3/V2 回滚锚不变。
- 进行中：V6 保持唯一现役，`execution_count=4`；R1–R3 失败留痕原样保留、不重跑；后续产品化（MCP 适配层、WorkBuddy 连接器、GitHub Actions / 内网 CI 插件）与交叉测试/宿主语义规范化 v0.1 待老板决定。
- 尚无：正式 R1 运行验收、实测合法率/修复率/误合并率/审计成本数据；部分边界仍为 `NOT_MEASURED`（见 `tools/ahuav/README.md`）。达到门槛后发布原始实验数据与实测报告。
- 名称初始检索见 `docs/name-search-initial.md`（完整商标检索尚未完成）。

## 目录结构

```text
ahua-lang/
  README.md  LICENSE  LICENSE-SPEC  SECURITY.md  CHANGELOG.md  ROADMAP.md  DCO
  spec/          规范文档（0.1-core / 0.2-draft / 0.3-rfc）
  schema/        JSON Schema（ahuair / ahuapatch / ahuadiag / ahuacontext / evidence / backendprofiles）
  tools/         ahuac（参考实现，0.2.0）；ahuav / ahuad / runner 等（实现中）
  agents/        roles.md：角色、职责分离、评审与夹具治理
  examples/      示例程序（首发：权限敏感 API）
  conformance/   dev 与 held-out 夹具（held-out 由独立评审席冻结并签哈希）
  attacks/       红队攻击用例与生成脚本
  benchmarks/    实验预注册、任务集、测量脚本与原始数据
  rfcs/          0.3 研究议程与后续 RFC
  drafts/        未发布草案（全部标 DRAFT）
  docs/          决策方案、决策日志、威胁模型、证据模型、任务分解、检索记录
  decisions.jsonl 机器可读决策记录（文档由它对账）
  blobs/         内容寻址实现制品（`blobs/<sha256>`；默认单 blob ≤10 MiB）
```

## 关键文档

- 决策方案 v0.2：`docs/decision-plan-v0.2.md`（评审闭环：kimi `m-abdeed40ecfd` 通过 0.96；cubex `m-537f58bc668a` 通过 0.88）
- 非阻塞评审注记与 PM 采纳：`docs/decision-v0.2-addenda.md`
- 实验预注册（唯一阈值、样本量、CI 决策规则）：`docs/preregistration.md`
- 角色与治理：`agents/roles.md`
- 任务分解与进度：`docs/tasks.md`
- 威胁模型与证据模型：`docs/threat-model.md`、`docs/evidence-model.md`
- 名称初始检索记录：`docs/name-search-initial.md`

## 参与与评审

- 提交遵循 `DCO`（Developer Certificate of Origin，`Signed-off-by`）；AI 生成内容须记录 provenance 与责任人。
- 实现者、证据生成者、合并审核者权限分离；作者不得自证通过。
- 安全问题请按 `SECURITY.md` 私下报告，不要在公开 issue 中粘贴敏感数据。

## 许可

- 规范文档（`spec/`、`docs/`）：CC-BY-4.0（见 `LICENSE-SPEC`）
- 代码与工具（`tools/`、`schema/` 等）：Apache-2.0（见 `LICENSE`，含专利授权）

本仓当前名称/标识检索仅为初始版（`docs/name-search-initial.md`），正式发布前将补齐组织名、包名、域名、商标（CNIPA/USPTO/EUIPO/WIPO）与中文近似音检索。
