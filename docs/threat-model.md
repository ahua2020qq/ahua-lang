# 威胁模型（v0.1 草案，随实现与红队更新）

> 对应决策方案 v0.2 D3/D4/D9/D12。本文件为初稿骨架，F5 强制点表由 qoder 补齐后合入。

## 1. 信任根与假设（目标设计；B13/B14 决策与实现验收前未生效）

> 以下为**目标设计**，在 B13（账本写入模型/checkpoint/witness）与 B14（密钥生命周期）定稿并实现验收前**不构成既有保证**；未完成前不得对外宣称"抗整体重写"或"已验证独立性"。

- 账本（`ahuad`）拟为 append-only 签名账本 + 定期签名 checkpoint + 独立 witness/外部锚定；合并门控在指定 checkpoint 哈希上求值。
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
| T-STAT | 统计自报、事后挪阈值、样本量不足 | 预注册单一阈值与聚合口径；统计宣称与点估计门槛分离；配对差值 + Holm–Bonferroni；预定公式定样（n∈{20,24,28,32} 上限 32） |
| T-RUNNER | 恶意测试/依赖执行任意代码、网络外联、写工作区、fork/内存/日志炸弹、超时与资源逃逸 | 默认无网；最小文件权限；独立低权用户/容器；CPU/内存/进程/输出上限与超时；test_suite_hash 校验；套件文件不得由被验方提交 |
| T-PARSE | 重复 JSON key、Unicode 规范化、裸浮点/大整数、深递归、blob 超限、路径穿越、符号链接、ULID 重号与 redirect 环 | 全部 fail-closed；JCS 规范 + 数值约束；ULID 唯一性/引用完整性检查；路径白名单与大小上限 |
| T-ADMIN/TIME | PM/管理员改决策、替换 key registry、回滚时钟、伪造 timestamp、witness 合谋/不可用 | 签名校验不能替代权限与可信时间；决策日志版本化公开；key registry 由 B14 定稿；timestamp 与 checkpoint 绑定；witness 不可用时 fail-closed 策略待 B13 定 |
| T-DISCLOSURE | 原始 prompt、日志、证据 artifact、反馈邮件、路径中含 secret/PII/内部地址/第三方受限材料 | 公开前扫描凭据/PII/内部拓扑/客户数据/许可；secret/PII 不得进入公开原始数据 |

## 3. 强制点表（F5：qoder 已交付初版，sha256 `86801d10…`）

- 文档：`docs/enforcement-matrix.md`；复现探针：`tools/checks/f5-host-enforcement-probe.mjs`（21 探针，exit 0；结果 `tools/checks/out/f5-probe-20261219.json`）。
- 已实测：Node v24.14.1 `--permission` 不拦 `net`（fetch/裸 net/DNS 放行）；`fs`/`child_process`/`worker`/`wasi` 是真实强制点；`eval`/`Function` 需 `--disallow-code-generation-from-strings`；`env` 不在权限模型；`--permission` 非沙箱（同进程隔离为零）；`--allow-child-process` 是扩权棘轮，可致 fs 白名单失效。
- 三条待写入 `spec/0.1-core.md` 硬约束：① runner 必须带 `--disallow-code-generation-from-strings`，flag 组合计入 `environment_components_hash`；② 授予 `--allow-child-process` 的进程不得同时持有敏感 fs 读白名单；③ 无网络 broker 前 `net` 只能声明"未强制"，不得称"能力受控"。
- 对外口径保持：**不称"能力沙箱"，只称"显式 sink 静态检查"**。

## 4. 对手、信任域与明确不防（k3 T13 P1-1）

- **对手**：恶意 Builder、与被验方同谋的 Tester、同主体多席位、恶意/误操作 PM、密钥失窃者、宿主/总线管理员、重写或回滚账本者、恶意测试代码与依赖、侧信道泄密者。
- **信任域**：宿主持钥进程、runner、key registry、checkpoint 签名人、witness、PM、人类 Warden、操作系统/容器、时钟。
- **明确不防/边界**：宿主与私钥同时被控时可伪造签名；witness 与账本写者合谋不能证明唯一历史；E0 工具本身有 bug 时签名不保证语义正确；模型判断不是事实；不防全部侧信道与硬件攻击。
- **高风险模型族**：`unknown` 不得计入模型族数量；不足 2 模型族时须记录原因、独立 runner + 人类 Warden 双签，对外只能说"跨席位/独立执行与人审"，不得说"跨模型族独立验证"。
- **E1 变异测试**：若以 mutation score 替代隐藏/oracle 测试，阈值见 preregistration；变异算子、等价变异体处理、最低测试数与工具哈希须在主实验前单独冻结；MVP 优先隐藏/oracle 测试。
