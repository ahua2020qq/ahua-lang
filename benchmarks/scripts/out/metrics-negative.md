# M1–M3 判定（runId=synthetic-selftest-negative）

> **数据源＝synthetic 夹具（plan.synthetic=true）：以下数字只证明管线可算，不构成任何指标结论。**

| 指标 | 状态 | 关键值 | 阈值 |
| --- | --- | --- | --- |
| M1 规范自洽 | NOT_MEASURED | 解析率 NOT_MEASURED / 引用完整 NOT_MEASURED | 两项均须 100% |
| M2/A2 一次语义合法率 | FAIL | 宏平均 0（基线 0，每模型 0） | 宏≥0.75、每模型≥0.60、≥0.8×基线 |
| M3/A3 ≤3 轮修复 | FAIL | 0（基线 0，增益 0pp；次要 1 轮修复率 Ahua - / 基线 -） | 主 ≥0.80 且 ≥+15pp；1 轮修复率 ≥0.60 只随报 |

canonical 原始记录 0 条；无可用记录 attempt 2 个（驱动异常/记录被拒 2，均按 §1 L22 计 0 分，不剔分母）；剔除 0，重复 0，身份不符 0；记录缺口 0/2（无终局事件＝不可评，绝不默认通过）。

配对差值 95% CI（任务簇 bootstrap B=1000，seed=20261219）：A2 {"lo":0,"hi":0}，A3 {"lo":0,"hi":0}
Holm 族（α=0.05，仅统计宣称，与发布门槛分离）：[{"id":"A2 优于基线（配对差值>0）","p_raw":1,"p":1,"threshold":0.025,"reject_H0":false},{"id":"A3 增益 ≥+15pp","p_raw":1,"p":1,"threshold":0.05,"reject_H0":false}]
异常 attempt（计入失败）：2 个
token 五分项全部入账。
**任务数 1 < 5：任务簇 bootstrap 分布退化（可能出现 CI 零宽），此处仅证明管线可算，不构成功效结论（§1 L13-17 的定样在 5 任务试点后另定）**
JSON → benchmarks/scripts/out/metrics-negative.json
