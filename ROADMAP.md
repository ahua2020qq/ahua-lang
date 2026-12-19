# Roadmap（证据门槛驱动，不按日历硬发）

## P0 准备期（当前）
- 规范文档：`spec/0.1-core.md`、`spec/0.2-draft.md`、`spec/0.3-rfc.md`
- Schema：ahuair / ahuapatch / ahuadiag / ahuacontext / evidence / backendprofiles
- 工具：`ahuav` C1–C8 确定性验证器、`ahuac` 解析/规范化、`ahuad` 账本（含 checkpoint + witness 接口）、独立 runner
- 治理：`decisions.jsonl`、哈希台账、角色与利益冲突声明、名称检索记录
- 夹具：dev 夹具（实现方）与 held-out 门禁夹具（guardian 主写、kimi/cubex 补充，实现存在前冻结并签哈希）
- 实验：5 任务试点（估 σ_t 与计量口径）→ 20+ 任务 × 3 模型 × 3 次主实验预注册
- F5 效果 × 强制点 × 逃逸面表（MVP-1 前置）

## R1 `v0.1.0-alpha` + `v0.2.0-draft.1`（同一发布列车）
硬门槛（全部满足）：
- 示例可解析率 100%；规范内部引用完整率 100%
- `ahuav` C1–C8 实现并通过；conformance/攻击集严重绕过 0
- seeded valid/invalid 配对：valid 接受率 ≥95%、false-reject ≤5%、invalid 拒绝率 ≥95%（策略类 100%）
- 投影一致性 100%；fallback 静态拦截 100%
- A2 宏平均 ≥75%（每模型 ≥60%，≥0.8× 宿主基线）
- A3 ≤3 轮修复 ≥80% 且 +15pp
- A4 误合并 < 自审基线 ×0.5 且绝对 <3%（策略类 0）
- M5 作弊检出 ≥90%；M6 语义变更 100% 失效、语义保持抽检保留 ≥95%
- A1 为叙事切换门（未达标则 0.2 叙事转为"IR 作为校验与审计层"）
- 发布物含：spec + schema + validator + 1 个示例 + conformance + 原始实验数据 + SHA256SUMS + signed tag

## R2 `v0.3.0-rfc.1`
- 0.3 研究议程 RFC：ExecutionGraph/BackendProfile/VerificationPolicy schema、C6 静态检查、C9/C10
- “金扁担”本义（B9 已由老板澄清）：不把人类键盘/鼠标/串行交互假设强加给 AI 助手，探索 AI 原生编程抽象；classical baseline 仍作当前工程防线
- 量子仅作示例配置；不承诺可用运行时；含先前工作对照

## 长期研究线
- 语义上下文闭包、时间感知程序语义、Semantic Drift Rate、跨模型/跨席位接手成功率、消融实验（no_IR / no_CONTEXT / no_PATCH / no_EVIDENCE / no_MEMORY / no_MULTIAGENT）
