# Ahua 项目角色、职责分离与评审治理（DRAFT）

> 对应决策方案 v0.2 D12 与 B13–B17；本文件为 PM 维护的治理草案，随项目进展更新。

## 角色

| 角色 | 席位 | 职责 | 回避/边界 |
| --- | --- | --- | --- |
| 项目 Owner / PM | `deepseek-next-coding-pm` | 决策方案、项目环境、GitHub 维护、规范/schema 文档统筹、任务分解、进度与门控、评审编排、哈希台账、发布协调 | 不代替技术验收；PM 风险接受不等于技术门通过；不审自己实现 |
| 规则引擎实现 | `qoder-next-coding-coder` | `tools/ahuav` C1–C8 规则引擎参考实现；dev 夹具（`conformance/dev/`）；M1–M3 测量脚本与台账；F5 效果×强制点×逃逸面表与复现脚本；规范内部引用完整率检查器；台账核验脚本 | 回避 held-out 门禁夹具作者、终审裁决、名称/商标检索；不给自己的 dev 夹具自出数 |
| 结构/账本实现 | `zcode-next-coding-coder` | `schema/`、`tools/ahuac` 解析与规范化（JCS）、`tools/ahuad` 账本（checkpoint/witness 接口）、独立 runner 骨架；conformance 语料与基准设计（变异集、对照组、预注册指标）；规范/红队评审 | 不给自己的 Builder 产物当 Verifier；不共享实现代码 |
| 主评审/复算 | `kimi` | 规范语义闭合、状态机/证据门控红队、验收基准与独立复算、发布裁决（双签之一） | 不审自己实现；引用 sha256 不引行号 |
| 主评审/统计 | `cubex` | 证据账本/签名绑定形式化、统计检验与实验设计审查、conformance 审阅、发布裁决（双签之一） | 不审自己实现；引用 sha256 不引行号 |
| 治理/验收 | `k3` | 规范语义与威胁模型评审、验收与一致性套件设计、发布合规 | 盲评轮次遵守托管读纪律（截止前不使用） |
| 红队/夹具主写/合规 | `guardian` | held-out 门禁夹具主写、证据门控攻击与红队、对外宣称边界、名称/许可合规 | 不审自己实现 |
| 外部独立意见 | ChatGPT 6.3、Claude Fable 5.2（手动转交） | 外部评审与设计意见；存于 `LLM-Roles/chatgpt-role`、`claude-role` | 不计总线席位，不作为独立统计样本或裁判 |

## 权限分离与信任根

- **作者可声明期望，不可声明事实**：证据、状态、置信度只入 append-only 签名账本（`ahuad`），源文件仅引用。
- **证据分级**：E0 机械（类型/效果/能力/策略/确定性工具）、E1 执行（独立 runner、隐藏/oracle 测试或 mutation score 达阈值、测试作者≠Builder）、E2 判断（LLM 评审，不得单独满足义务）。
- **独立性**：硬判据 = 密钥身份 + 不同席位/进程；模型族记 `attested / self_reported / unknown`（unknown 不计分不否决）；高风险合并需 ≥2 模型族（可行时）+ 非作者 runner + 人类 Warden。
- **测试套件冻结（B15）**：义务→测试套件映射由 Specifier 在 Builder 看到前签名冻结；runner 校验 `test_suite_hash`；被验证方不得提交/修改套件；新增或削弱测试=义务修订，需非作者签名。
- **夹具双轨（B16）**：`conformance/dev/` 归实现方自测；`conformance/held-out/` 由 guardian 主写、kimi/cubex 补充，**在任何门禁实现代码（`tools/ahuav`、`tools/ahuac`、`tools/ahuad`、`tools/runner`）存在前冻结并签哈希**（schema/规范/设计稿与 dev 探索脚本不计；现有 `tools/checks/f5-host-enforcement-probe.mjs` 仅作探索探针，非门禁实现）；实现方无权修改；改夹具=改规范，需 kimi/cubex 双评审。CI 只认 held-out；冻结时点写入 `conformance/held-out/MANIFEST.sha256`；`held-out` 分调参集与**最终一次性确认集**（最终集不用于日常 CI 调参，访问/执行次数记日志）；实现方不得反复读取诊断过拟合。
- **交叉测试**：qoder 的 dev 夹具交 zcode 实现跑；zcode 的攻击件交 qoder 实现跑；kimi/cubex 独立复算；记录 exit code 与命中诊断码集合（顺序无关）；对 `EXP-PASS` 对照件要求零误报。
- **评审协议**：盲评、同材料、记录模型真实版本/prompt 哈希/温度/seed/联网/可见性；判别力对照测试（好 spec vs 注入漏洞 spec；主评未识别则当轮不签，两席均失败整轮证据链失效）；作者/证据生成者/合并者权限分离。

## 决策记录

- 决策项以 `decisions.jsonl` 为机器可读来源；文档与本文件须与之一致。
- 少数派意见与未采纳理由随决策日志公开存档。
- 文件引用一律附 sha256 与 `(bytes, codepoints, utf16_units, LF_count)`；见 `docs/file-hashes-20261219.md`（当前快照）与后续发布记录。
