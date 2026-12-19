# 威胁模型（v0.1 草案，随实现与红队更新）

> 对应决策方案 v0.2 D3/D4/D9/D12。本文件为初稿骨架，F5 强制点表由 qoder 补齐后合入。

## 1. 信任根与假设

- 账本（`ahuad`）为 append-only 签名账本 + 定期签名 checkpoint + 独立 witness/外部锚定；合并门控在指定 checkpoint 哈希上求值。
- 证据/状态/置信度不在可编辑源文件中声明；"作者可声明期望，不可声明事实"。
- 证据分级：E0 机械、E1 独立 runner 执行、E2 LLM 判断（不得单独满足义务）。
- 独立性硬判据：密钥身份 + 不同席位/进程；模型族记 `attested/self_reported/unknown`。
- 高风险合并：≥2 模型族（可行时）+ 非作者 runner + 人类 Warden。

## 2. 主要威胁与防线

| 编号 | 威胁 | 防线/测试 |
| --- | --- | --- |
| T-EVID | 作者自写证据、旧证据复用、伪造/篡改证据、整链重写 | 证据移出源文件；hash 绑定；checkpoint + witness；篡改/重放 100% 检出；不可豁免清单 |
| T-SECRET | secret 通过格式串/异常/日志/诊断/上下文/缓存/metrics/容器/跨模块派生泄漏 | 污点传播 + 受限 declassify（目标 sink/用途/范围/有效期 + policy_id 哈希）；7 类 conformance |
| T-CAP | 能力越权、`deny net` 被等价通道绕过、宿主逃逸（eval/Function/动态 import/native addon/FFI/child_process/worker/原型链） | 默认拒绝；capability 绑定；效果×强制点×逃逸面表（F5，MVP-1 前置）；运行时沙箱/子进程隔离 |
| T-PATCH | 越权修改治理字段、旧证据配新代码、base 冲突、并发合并、`close_counterexample` 伪造 | Builder 仅改实现字段；治理动作仅账本；补丁原子性；base=图根哈希；失效矩阵；三方合并冲突拒绝 |
| T-STATE | 源文件 status 自改、waive 伪装关闭、风险自标低风险 | 状态由账本派生；counterexample `open/refuted_by/waived_by`；不可豁免清单；机械风险推导表进 conformance |
| T-FALLBACK | 空壳 fallback、无 classical baseline、非确定性调度 | C6 图级静态检查；classical_baseline 定义；回退触发与计划无关契约；plan hash+seed 重放 100% |
| T-TEST | 测试与实现同谋、弱测试、测试套件篡改、self_asserted 测试 | 测试作者≠Builder；隐藏/oracle 测试或 mutation score 阈值；测试套件由 Specifier 先冻结签名（B15）；runner 校验 test_suite_hash |
| T-FIXTURE | 实现者写门禁夹具自我认证 | dev/held-out 双轨；held-out 由 guardian 主写、kimi/cubex 补充，实现前冻结签哈希；实现方无权改 |
| T-CONTEXT | 切片漏依赖导致局部正确全局错误 | 宿主静态 import 图 + 声明依赖构建闭包；closure_complete=false 禁止编辑；应用时检查越切片符号 |
| T-CAND | 候选在测试集上挑选过拟合、事后修改规则 | 选择/确认分离；预注册规则/样本量/多重比较；确定性规则选择；红队候选冻结后生成 |
| T-STAT | 统计自报、事后挪阈值、样本量不足 | 预注册单一阈值与聚合口径；点估计门 + CI 下界宣称规则；Holm–Bonferroni；试点估 σ_t |

## 3. 强制点表（F5，待补）

见 `docs/enforcement-matrix.md`（qoder 负责示例与脚本；完成前对外仅称"显式 sink 静态检查"，不称"能力沙箱"）。
已实测缺口：Node v24.14.1 `--permission --allow-fs-read='*'` 不阻断 `fetch`（对本地 8788 返回 200）；`net` 强制点需 undici GlobalDispatcher 拦截 / 白名单代理 / 独立 broker 进程记账。
