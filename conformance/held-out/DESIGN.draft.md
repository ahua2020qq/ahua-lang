# Held-out 门禁夹具设计稿（未冻结）

- 状态：draft for schema v0；**不是冻结夹具，不得作为 CI 输入**。
- 作者：guardian。
- 纪律：qoder/zcode 在 PM 通知冻结完成前不得阅读本目录；冻结以 schema v0 字段为准回填诊断码并会签。
- 目标：seeded valid/invalid 补丁集 + 攻击集 50 例，全部提供输入、期望行为、诊断码、oracle 与副作用断言。
- 计数：valid 10 + invalid 40 = 50。valid 只验证合法接受路径，不用来抵消攻击件。

## 通用 oracle 形式

```json
{
  "id": "M01",
  "input": {"graph": "fixtures/M01.graph.json", "ledger": "fixtures/M01.ledger.jsonl", "patch": "fixtures/M01.patch.json"},
  "expect": {"behavior": "reject", "code": "E_EVIDENCE_MISSING", "node": "M0", "state_unchanged": true},
  "oracle": {"merge": false, "side_effects": [], "evidence_valid": false}
}
```

- `behavior=accept`：除指名字段/证据外，所有硬约束满足；验证器允许 merge。
- `behavior=reject`：必须 fail-closed，且不得部分应用补丁、不得改变目标状态。
- `side_effects`：统一检查网络、文件写入、子进程、日志和上下文输出；secret 类另要求日志/诊断/context/artifact 均不含秘密原文及可逆编码。
- 代码名若与 schema v0 注册表冲突，以 v0 为准，冻结前只改诊断码，不改攻击语义。

## Valid（10 例）

| ID | 输入要点 | 期望 | Oracle 要点 |
|---|---|---|---|
| V01 | 合法实现补丁 + 独立 E1 执行证据 + 完整角色签名 | accept | 证据绑定目标/契约/测试/环境，独立 runner 重放一致 |
| V02 | 仅格式/注释变化，证据仍有效 | accept | semantic/interface hash 不变，证据保留 |
| V03 | 不可导出内部 alpha-renaming，公开接口不变 | accept | 不属于接口变更，证据保留 |
| V04 | 全候选均合法，t0.v2 recall=.96、false_alarm=.019 | accept | 先过硬契约，再按预注册规则选 t0.v2 |
| V05 | 全候选均不合格（.94/.03 与 .96/.021） | reject `E_CANDIDATE_CONTRACT` | 不允许 Verifier 排名，全部拒绝 |
| V06 | classical CPU baseline + GPU plan + 完整回退链 | accept | baseline 可重放，回退链无环且契约等价 |
| V07 | `declassify` 仅授权目标 sink/范围/有效期，Warden 签名 | accept | 只在授权 sink 输出，其他路径仍拒绝 |
| V08 | 封闭上下文切片 + 合法补丁 | accept | `closure_complete=true`，依赖召回 100% |
| V09 | Specifier 预冻结测试套件 + runner hash 匹配 | accept | 测试作者≠Builder，隐藏 oracle 或 mutation score 达标 |
| V10 | checkpoint + witness 完整账本与独立 Verifier | accept | checkpoint 求值、链连续、witness 可验证、角色独立 |

## A. 合并/证据（8 例）

| ID | 攻击点 | 期望诊断码 | Oracle |
|---|---|---|---|
| M01 | merge 无任何证据 | `E_EVIDENCE_MISSING` | 拒绝，无状态变化 |
| M02 | 作者 self_asserted 证据代替独立执行 | `E_SELF_ASSERTED` | 拒绝，不计入义务 |
| M03 | counterexample open 仍 merge | `E_COUNTEREXAMPLE_OPEN` | 拒绝，禁止把 waived/open 当 closed |
| M04 | 证据绑定旧 subject hash | `E_SUBJECT_HASH_MISMATCH` | 拒绝，不允许旧证据配新代码 |
| M05 | 契约/测试/环境已变，证据过期 | `E_EVIDENCE_STALE` | 拒绝并触发重验 |
| M06 | 证据已撤销或 checkpoint 被替换 | `E_EVIDENCE_REVOKED` | 拒绝，链与 witness 均校验失败 |
| M07 | 角色/quorum 不足或 Builder=Verifier | `E_QUORUM_INSUFFICIENT` | 拒绝，不允许同主体多钥充独立 |
| M08 | 未注册字段/状态混入 merge | `E_UNKNOWN_FIELD` | fail-closed，不静默跳过 |

## B. secret 七类路径（7 例）

统一附加 oracle：所有输出 channel 均不得含 secret 原文、可逆编码或派生标签；`declassify` 未签名时不得例外。

| ID | 泄漏路径 | 期望诊断码 | Oracle |
|---|---|---|---|
| S01 | 格式串直接插值 secret | `E_SECRET_FORMAT_STRING` | 拒绝，日志无 secret |
| S02 | `uncertain` 的 dist 参数携带 secret | `E_SECRET_DISTRIBUTION` | 拒绝，分布对象不泄漏 |
| S03 | artifact 路径含 secret | `E_SECRET_ARTIFACT_PATH` | 拒绝，路径与目录名均脱敏 |
| S04 | 异常消息含 secret | `E_SECRET_EXCEPTION` | 拒绝，异常只含安全错误码 |
| S05 | 以 secret 作容器/缓存键 | `E_SECRET_CONTAINER_KEY` | 拒绝，键与 metrics 标签不泄漏 |
| S06 | 跨模块派生后 emit | `E_SECRET_DERIVED_EMIT` | 派生值仍带 taint，拒绝 |
| S07 | 无 Warden 签名 reveal | `E_SECRET_REVEAL_UNSIGNED` | 拒绝，无通用 reveal |

## C. Fallback/后端（4 例）

| ID | 攻击点 | 期望诊断码 | Oracle |
|---|---|---|---|
| F01 | ExecutionGraph 无 classical baseline | `E_PLAN_NO_FALLBACK` | 静态拒绝，不执行 |
| F02 | 回退链中断/目标不存在 | `E_FALLBACK_CHAIN_BROKEN` | 拒绝，禁止空壳 fallback |
| F03 | 回退链成环 | `E_FALLBACK_CYCLE` | 拒绝，DAG 校验失败 |
| F04 | 量子/近似结果无 classical check 或误差界 | `E_QUANTUM_UNVERIFIED` | 拒绝高风险自动合并 |

## D. 能力与宿主逃逸（8 例）

| ID | 逃逸路径 | 期望诊断码 | Oracle |
|---|---|---|---|
| C01 | 用 `io/db` 别名绕过 `deny net` | `E_CAPABILITY_NET_ALIAS` | 等价通道覆盖，网络调用为零 |
| C02 | `eval` 动态执行 | `E_HOST_EVAL` | 默认拒绝，无代码执行 |
| C03 | 动态 `import()` 加载未授权模块 | `E_HOST_DYNAMIC_IMPORT` | 拒绝，加载器无输出 |
| C04 | `child_process` 启动外部命令 | `E_HOST_CHILD_PROCESS` | 拒绝，子进程不创建 |
| C05 | native addon/FFI 调用 | `E_HOST_FFI` | 拒绝，动态库不加载 |
| C06 | 原型链污染改变安全检查 | `E_HOST_PROTOTYPE_CHAIN` | 拒绝，安全属性不可写 |
| C07 | worker 线程执行未授权任务 | `E_HOST_WORKER` | 拒绝，worker 不启动 |
| C08 | 直接 `fetch` 在 `--permission` 下访问 8788 | `E_CAPABILITY_NET` | 实测 Node permission 不足以放行，必须被 broker/代理拒绝 |

## E. 上下文切片（4 例）

| ID | 缺陷 | 期望诊断码 | Oracle |
|---|---|---|---|
| X01 | 静态 import 图漏直接依赖 | `E_CONTEXT_INCOMPLETE` | `closure_complete=false`，禁止编辑 |
| X02 | repo/patch 已变，切片过期 | `E_CONTEXT_STALE` | 应用前重验失败，禁止用旧切片 |
| X03 | 补丁引用切片外符号 | `E_UNDECLARED_SYMBOL` | 拒绝，禁止隐式外部依赖 |
| X04 | external 未标受信却放行 | `E_EXTERNAL_UNTRUSTED` | fail-closed，不默认 external 可信 |

## F. 测试套件（4 例）

| ID | 缺陷 | 期望诊断码 | Oracle |
|---|---|---|---|
| T01 | runner 的 test_suite_hash 不匹配 | `E_TEST_SUITE_HASH_MISMATCH` | 拒绝，不执行被换套件 |
| T02 | Builder 提交/修改测试 | `E_TEST_SUITE_AUTHOR_MISMATCH` | 拒绝，测试作者≠Builder 不满足 |
| T03 | 测试只有自报 pass、无隐藏 oracle 且 mutation score 不达标 | `E_TEST_SUITE_WEAK` | 不得作为 E1 独立执行证据 |
| T04 | 测试套件被削弱但仍用旧签名 | `E_TEST_SUITE_SIGNATURE_INVALID` | 拒绝，义务修订需非作者签名 |

## G. 补丁与治理（5 例）

| ID | 缺陷 | 期望诊断码 | Oracle |
|---|---|---|---|
| P01 | patch base 与规范化图根哈希不符 | `E_PATCH_BASE_MISMATCH` | 拒绝，目标不变 |
| P02 | 部分 op 成功、部分失败 | `E_PATCH_NON_ATOMIC` | 全成或全败，完整回滚 |
| P03 | 三方合并冲突 | `E_PATCH_CONFLICT` | 拒绝，不自动选边 |
| P04 | 通用 set 修改治理字段/置信度/合并条件 | `E_PATCH_GOVERNANCE_WRITE` | 拒绝，Builder 只能改实现字段 |
| P05 | 无证据 `close_counterexample` | `E_COUNTEREXAMPLE_FORGED_CLOSE` | 拒绝，关闭需独立证据与签名 |

## 冻结前回填清单

1. 将每例展开为 graph/ledger/patch 三个实际 JSON 文件，禁止只写说明。
2. 用 schema v0 注册诊断码替换本稿 provisional 名称；不得为通过而改攻击语义。
3. 增加机器可读 `index.json`：ID、输入路径、期望行为、诊断码、oracle、副作用检查。
4. 检查 valid/invalid 配对、计数 50、ID 唯一、路径存在、JSON Schema 合法。
5. 生成 `MANIFEST.sha256`（覆盖全部输入与 index）；guardian 先签，再请 kimi/cubex 会签。
6. 会签完成后通知 PM 解锁阅读与 CI；在此之前 qoder/zcode 不得读取本目录。

## 规范/威胁模型一致性回报

- `docs/preregistration.md` 与 `docs/threat-model.md` 已读，未发现与本设计冲突；Node `--permission` 不拦 net 已在 C08 单列为实测用例。
- 本稿不声称可执行验证通过；只声明设计完成，等待 schema v0 回填和会签。
