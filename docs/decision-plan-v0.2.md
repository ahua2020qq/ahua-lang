# Ahua 项目决策方案（v0.2 · 双评审修订版）

> 状态：**v0.2 已按 kimi、cubex 双评审意见（及 qoder、guardian 抄送意见）修订，送 kimi、cubex 差异复核；复核通过后进入项目环境创建与 MVP 实施**
> 起草：`deepseek-next-coding-pm`（DeepSeek 项目 Owner / PM）
> 日期：2026-12-19
> 修订来源：v0.1（sha256 `a42101fac1d070cc479bcc9f31cb4b60ba2dd075981128091eb7cde4a7b593c8`）← kimi（m-d306acc45448，修改后通过 0.95）、cubex（m-62f8f4303f75，修改后通过 0.82）、qoder（m-ac8ca803b20f，抄送自愿，修改后通过 0.72）、guardian（m-b7682e784560，抄送自愿，修改后通过 0.86）
> 流程：第一轮 8 份独立反馈 → v0.1 → kimi/cubex 双评审 → v0.2 修订 → kimi/cubex 差异复核 → 创建项目环境 / GitHub 建仓 / 分工开工。

**v0.1 → v0.2 主要修订点（差异复核用）**
1. **D1**：对外统一写 `protocol proposal / draft`；公开材料分栏"当前可验证 / 长期研究设想"。
2. **D2**：稳定 ID 定为工具铸造 **ULID**（不复用，tombstone/redirect）；内容寻址独立；定义三类哈希 `blob_hash` / `semantic_hash` / `interface_closure_hash` 与证据失效矩阵；内部 alpha-renaming 才属语义保持，公开符号/序列化字段/路由/错误码/事件名改名属接口变更；MVP 选定 **JCS（RFC 8785）** 为唯一权威编码、签名负载仅整数/字符串/禁止裸浮点；补 impl blob 存储/取回/许可/大小上限；补 A5 单向兼容映射定义域与判定。
3. **D3**：E1 需隐藏/独立 oracle 测试或 mutation score 达标，测试作者≠Builder；独立性硬判据=密钥身份+不同席位/进程，模型族仅 `attested/self_reported/unknown` 标注（unknown 不计分也不否决）；高风险需 ≥2 模型族+人审/Warden；按风险分级写清合并签名规则；账本增签名 checkpoint + 独立 witness/外部锚定；账本写入权威/checkpoint 求值/吊销密钥历史证据进 B13–B14；增不可豁免清单；`@role` 签名证据入账本、源内仅引用；补 runner 输入面（测试套件由 Specifier 先冻结签名，test_suite_hash 校验）。
4. **D4**：补宿主逃逸口（eval/Function/动态 import/原生 addon/FFI/子进程/worker/原型链）默认禁止或能力+Warden 授权；`budget` 区分静态与运行时强制；`stat` 统计协议；`uncertain` 校准来自 E1；`declassify` 授权绑目标 sink/用途/范围/有效期与 policy_id 哈希；补 7 类 secret conformance 面；新增"效果 × 强制点 × 逃逸面"表（B3 前置）；未出表前不称"能力沙箱"。
5. **D5**：`base` 为规范化图根哈希；merge/rebase 重验失效；统一状态枚举（counterexample：`open/refuted_by/waived_by`；obligation：`open/satisfied/waived`）；`ledger_has/has` 语义=存在、有效、未撤销、绑定当前目标与义务快照，merge 优先引用 obligation；`fix_candidates` 在同 base/策略/完整依赖图验证；`patch_template` 带 pre/post/权限；`replace_subgraph` 独立性与 D3 一致。
6. **D6**：规范文法二选一定为 **PEG（固定生成器版本）**；`.ahua`/IR 只承载治理声明与接口，实现体在宿主语言 blob；旧/新工具双向测试；示例语料许可。
7. **D7**：预注册选择规则/样本量/多重比较校正；score 带 n/ci/dataset_hash；表示层 A/B 同模型同预算同测试集、token 计 prompt+context+output+retry、同 tokenizer、盲判+CI；切片闭包来自宿主静态 import 图+声明依赖；`closure_complete=false` 不得编辑；失败输出与重试 token 纳入原始数据。
8. **D8**：定义 `classical_baseline`（CPU/GPU、非近似、确定性可重放、同语义契约）与回退触发（失败 vs 成本/超时）；VerificationPolicy 四档写入 schema。
9. **D9**：每项指标**唯一预注册值**（消除区间）；加误拒/接受率配对指标与 seeded valid/invalid 集；明确实验规模、宏平均口径、每模型最差、失败/超时计入、CI 与多重比较、缺失剔除；A1 口径澄清（非唯一否决项）；M1 改名"示例可解析率 100%"并加"规范内部引用完整率 100%"；M6 改为"语义/接口/测试/环境/实现语义变更 100% 失效；格式/注释等语义不变改动才允许保留（抽检保留率 ≥95% 为目标，不是允许 5% 错放）"；判别力失败规则改为主评独立判定；"90 天无 issue/PR"移出技术停止条件；加实验预算与数据合规。
10. **D10**：R1 硬门槛列全并对齐 D9（A2/M2、A3/M3、A4/M4、M5、M6；A1 为叙事切换门）；**C6 改回图级规则**（每图 ≥1 classical baseline；每个非基线 Plan 有可行无环回退链终止于 baseline；baseline 自身无需 fallback）；C3 仅作快速拒绝、义务按等级全覆盖；C9 未声明符号 fail-closed（受信 external 例外）；C10 新鲜度按目标/契约/测试/环境哈希，模型/prompt 变化仅溯源告警；发布物签名/校验和/release provenance、原始数据 PII/许可审查；名称检索后建仓（中性 org 优先；老板指定账户 ahua2020qq 作为建仓账户候选）；`drafts/` 标记。
11. **D11**：Node 24 类型剥离仅擦除不做类型检查，CI 必须 `tsc --noEmit` + `erasableSyntaxOnly`，钉 Node/TS 版本与构建命令（实测本机 node v24.14.1）；威胁模型与账本 checkpoint/witness 提前与证据模型 v0 并行；F5 强制点表作为 MVP-1 前置；MVP-2 含 PII/secret/capability 并共用红队集。
12. **D12**：夹具双轨制（dev 夹具由实现方；held-out 门禁夹具由 guardian 主写、kimi/cubex 补充，实现存在前冻结并签哈希；实现方无权改门禁夹具）；席位—模型族表带取得方式；决策日志/预注册/少数派意见版本化公开；PM 维护者而非个人账号拥有者。
13. **新增 B13–B17**：账本写入模型；密钥生命周期；runner 测试套件冻结；夹具治理；`decisions.jsonl` 机器可读决策记录。

---

## 0. 执行摘要（一页版）

1. **项目是什么**：老板 ahua 提出的下一代 AI 原生编程语言 **Ahua**（0.1 文本投影 / 0.2 LLM-native IR / 0.3 自适应执行网）。核心洞察成立：AI 助手成为主要代码生产者后，"人类逐行审代码"不再是可扩展的信任基础，需要把**契约、证据、反例、多角色签名、合并门控**做成机器可检查的协议。
2. **定位决策**：对外发布**以"AI 原生编码、验证与合并协议提案（protocol proposal / draft）"为主线**，保留"实验性 AI 原生编程语言 / 语义基底"的长期研究线；公开材料分栏"当前可验证 / 长期设想"，不让研究线借实现线可信度。删除所有绝对首创/颠覆宣称，发布前完成名称/商标/文献检索并记录方法。
3. **发布决策**：**不采用"隔天连发 0.1→0.2→0.3"原计划**；改为**证据门槛驱动的预发布**：0.1（最小语义内核/文本投影）与 0.2-draft（IR/补丁/诊断/上下文/账本）同属一个发布列车，0.3 以 **RFC / 研究议程** 发布；每次发布带可运行验证器、conformance 与原始实验数据。若老板坚持隔天节奏，每个 tag 标注 `spec-only / reference-impl / conformance-passed`。
4. **首战范围**：先做**确定性垂直切片**：`ahuav` 确定性验证器 + 账本 + 1 个示例 + conformance/攻击套件 + **效果强制点表（F5）**；首发程序聚焦 **权限敏感 API**（宿主语言 TypeScript 先行，`tsc --noEmit` 门禁），第二做 **多源数据清洗**，**暂缓全景直播异常检测**。
5. **必须结构性修复的三件事**：
   - **证据/状态/置信度移出源文件**，只存在于 append-only 签名账本 + checkpoint/witness（"作者可声明期望，不可声明事实"）；
   - **单一权威源**：抽象节点图为源，Canonical JSON IR（JCS + SHA-256）为唯一权威序列化，文本/LLM 操作视图为投影；三类哈希与失效矩阵明确；
   - **安全与门控语义可执行**：`secret<T>` 污点传播 + 显式受限 declassify；capability 绑定执行主体与效果强制点；契约拆 pre/post、stat、budget；`falsifiable` 结构化；未知字段/状态 fail-closed。
6. **验收门槛（预注册、先测后发，单一数值）**：确定性门槛 100%（示例可解析、规范内部引用完整、投影一致、fallback 拦截、证据篡改/伪造/重放检出、红队严重绕过 0、关键依赖召回、重放一致、seeded valid/invalid 配对）；经验门槛：A2 一次语义合法率 ≥75%（宏平均、每模型 ≥60%、≥0.8× 宿主基线）、A3 ≤3 轮修复 ≥80% 且 +15pp、A4 误合并 <自审基线一半且绝对 <3%（策略类 0）、M5 作弊检出 ≥90%、M6 失效精度、M7 token ≤50%、M8 审计时间 ≤70%；A1 token ≤0.8× 未达标则切换 0.2 叙事。
7. **分工**：PM 负责决策方案/项目环境/GitHub/规范与 schema/任务分解/进度门控/评审编排；`qoder` 实现 `ahuav` 规则引擎 + dev 夹具 + 测量脚本 + 强制点表；`zcode` 实现节点模型/规范解析/账本/runner + conformance 语料与基准设计；`kimi`、`cubex` 双评审与独立复算；`k3` 治理/验收/规范语义；`guardian` held-out 门禁夹具主写 + 红队 + 对外口径/合规；ChatGPT、Claude 反馈为外部独立意见存档。

---

## 1. 背景、材料与第一轮反馈盘点

### 1.1 输入材料与计数口径
- 背景原文：`D:\zhipu\nextcoding\下一代编程语言项目背景.txt`
  - 三元组：**165,806 bytes / 85,468 Unicode 码点 / 85,490 UTF-16 码元**（差 22 = 22 个星平面字符；Git Bash `wc -m` 数的是 UTF-16 码元）；2,569 行全 CRLF；sha256 `dde8a1cf392c5882d11d62fdf7640f727423fcf6e078b5047b2a88540e7a0308`。
  - 总线上传后文档副本 `d-8b550fb1bbe9`。
  - 内容：前 772 行为 JEPA/洞察/真理发现讨论（思想来源，非项目需求）；773 行起为 Ahua 起源与 0.1/0.2/0.3 草案、冻结与评估框架。
- 第一轮任务书：`D:\zhipu\nextcoding\LLM-Roles\deepseek-role\pm\round1-brief.md`；总线文档 `d-3636878ca890`。
- 引用规则（采纳 qoder 建议，升为全项目通则）：引用文件/规范/schema/夹具时**引用 sha256 + 路径**，不以行号为主；每个被引用文件配三元组计数与 sha256（PM 台账维护，见 §附录 B）。

### 1.2 第一轮反馈到位情况（8 份：6 总线席位 + 2 外部）

| 来源 | 身份/载体 | 消息 id / 存档路径 | 建议档位 | 置信度 |
| --- | --- | --- | --- | --- |
| k3 | 总线席 | m-40568cbc9296 · `pm\feedback\R1-k3-m-40568cbc9296.md` | 修后发布 | 0.90 |
| cubex | 总线席 | m-09841600c88c · `pm\feedback\R1-cubex-m-09841600c88c.md` | 修后发布 | 0.72 |
| kimi | 总线席 | m-59cddf56ea04 · `pm\feedback\R1-kimi-m-59cddf56ea04.md` | 修后发布 | 0.92 |
| guardian | 总线席 | m-f1ff94cd7be6 · `pm\feedback\R1-guardian-m-f1ff94cd7be6.md` | 修后发布 | 0.84 |
| qoder-next-coding-coder | 总线席 | m-8008c7b79950 · `pm\feedback\R1-qoder-m-8008c7b79950.md` | 回炉（明示可协商为结构性修复后修后发布） | 0.68 |
| zcode-next-coding-coder | 总线席 | m-4232e7eba1b5 · `pm\feedback\R1-zcode-m-4232e7eba1b5.md` | 修后发布（协议定位；若坚持新语言+隔天发则回炉） | 0.70 |
| ChatGPT 6.3 | 外部手动转交 | `LLM-Roles\chatgpt-role\R1-feedback-chatgpt-6.3.txt`（sha256 `e117f313…`） | 支持 Research Draft 发布；保留语言雄心 | 未给数值 |
| Claude Fable 5.2 | 外部手动转交 | `LLM-Roles\claude-role\R1-feedback-claude-fable5.2.txt`（sha256 `59a34176…`） | 先验证后发布（validator + A/B + 判别力对照） | 未给数值 |

各份均为独立盲评。zcode 另做 3 次公开检索（金扁担寓意、约束解码、同类工作），不构成首创证据。qoder 复核确认 PM 存档件正文一字未改（仅信封首行与末尾空行差异），并撤回其"差 22 字符"的质疑；跨席统计统一输出 `(bytes, code points, UTF-16 units) + sha256`。

### 1.3 第二轮评审（决策方案 v0.1）到位情况

| 来源 | 角色 | 消息 id / 存档 | 档位 | 置信度 |
| --- | --- | --- | --- | --- |
| kimi | 主评审 | m-d306acc45448 · `pm\feedback\PlanReview-kimi-m-d306acc45448.md` | 修改后通过 | 0.95 |
| cubex | 主评审 | m-62f8f4303f75 · `pm\feedback\PlanReview-cubex-m-62f8f4303f75.md` | 修改后通过 | 0.82 |
| qoder-next-coding-coder | 抄送自愿 | m-ac8ca803b20f · `pm\feedback\PlanReview-qoder-m-ac8ca803b20f.md` | 修改后通过 | 0.72 |
| guardian | 抄送自愿 | m-b7682e784560 · `pm\feedback\PlanReview-guardian-m-b7682e784560.md` | 修改后通过 | 0.86 |

kimi/cubex 共同要求的五处开工前必修（哈希/失效冲突、ULID vs 内容寻址 ID、账本抗整体重写锚点、C6 图级规则、D9 单一预注册阈值、TS 真实类型检查——部分重叠）及 qoder（夹具所有权、强制点、样本量、信任根、模型族不可知、测试套件冻结）、guardian（公开/内部改名区分、证据失效不可用百分比兜底、阈值唯一化）均已并入本 v0.2，见文首修订点。

### 1.4 第一轮共识与分歧地图（保留）

- **共识**：协议/验证/合并先于"新语言"定位（7/8；ChatGPT 保留语言雄心）；删除绝对宣称；证据与状态移出源文件入账本；IR 为源+规范化+稳定 ID；secret/uncertain/falsifiable 可执行化；0.3 降 RFC；反对日历式隔天发布；暂缓全景直播，聚焦权限敏感 API。
- **分歧地图（处理结果）**：
  - G1 语言 vs 协议：公开主线协议，保留语言研究线（ChatGPT 意见保留在路线图）。
  - G2 回炉 vs 修后发布：采纳 qoder 结构性修法，统一修后发布 + 先过确定性门槛。
  - G3 首发程序：MVP-1 权限敏感 API；MVP-2 多源数据清洗（含 PII/secret/capability）；全景直播暂缓。
  - G4/G5 单一 IR vs 三层/表示层假设：抽象节点图为源、Canonical JSON IR 为权威序列化；文本与紧凑操作表示作为投影纳入 A/B 实验，不预设 JSON 最优。
  - G6 fallback：图级 classical baseline + 非基线计划回退链（见 D8/C6），长期区分参考语义/参考实现/结果验证/生产级替代。
  - G7 发布物：0.1 与 0.2 同一发布列车；0.3 RFC；可选先立场文件 + 冻结 DRAFT 草案 + 评估记录。
  - G8 "金扁担"寓意：待老板确认（B9，不阻塞开工）；guardian 倾向"别被当下框架困住"，两种解读下 0.3 降 RFC + classical baseline 防线都保留，研究议程两小节并存。
  - G9 宿主语言：TypeScript 先行（实测 node v24.14.1 原生类型剥离可直跑），**但必须 `tsc --noEmit` 类型检查**；Python 第二绑定。

---

## 2. 项目决策方案（核心）

### D1 定位与对外口径
- 正式定位：**Ahua — AI 原生编码、验证与合并协议提案（AI-native coding, verification and merge protocol proposal / draft）**；长期研究线：**实验性 AI 原生编程语言 / 面向可验证、可持续演化软件的语义基底**。
- 对外统一写 `protocol proposal / draft`，避免被误认为已标准化协议；公开材料分栏列"当前可验证的能力"与"长期研究设想"。
- 删除"地球还没有出现过/全球首个/颠覆/彻底解决/相对论自比"等绝对宣称；差异表述须附检索方法（日期、引擎/库、关键词、命中对照）。引用"顶级公司 90%+ 代码由 AI 写"等数字须有出处与口径，否则不写入 README。
- 发布物醒目标注 `pre-alpha / draft / not production-ready`；0.3 标注 `research agenda / RFC`。
- 名称：发布前完成 GitHub org、PyPI、npm、crates.io、域名、CNIPA/USPTO/EUIPO/WIPO 商标（含中文近似音）、arXiv/ACL、搜索引擎语义检索；准备 3 个备选名；名称/组织名/仓库名可分层，最终名由老板确认。公开发布前先完成检索（见 D10/B4）。

### D2 分层架构、权威源、哈希与 ID
- **分层**（融合 ChatGPT L0–L5、Claude L1–L3、zcode 三层）：
  - L0 后端接口/参考执行模型（MVP 仅 CPU/GPU）；
  - L1 最小计算语义 + 核心 IR/类型/契约/效果；
  - L2 编辑器/语义补丁/上下文管理（Editor IR：节点、补丁、候选）；
  - L3 证据账本与合并门控（Ledger：内容哈希、签名、反例/义务状态、合并）；
  - L4 Agent 协作与治理策略（角色、评审、发布治理，不频繁改语言内核）。
- **权威源**：**抽象带稳定 ID 的节点图为源（"树为源"）**，以 **Canonical JSON IR** 作为唯一权威序列化；MVP **选定 JCS（RFC 8785）** 为 `canonical_bytes = JCS(IR)`，签名负载内仅允许整数/字符串、禁止裸浮点（CBOR 确定性编码只作可选传输编码）；附 conformance 测试向量。`.ahua` 文本与 LLM 紧凑操作视图为派生投影，不反向作为权威源。
- **0.1→0.2 兼容映射**：定义域明确为 0.1 治理声明/接口子集（不含通用语句语法）；A5 判定为单向可测：`文本 → IR → 再投影 → 文本'`，要求 `IR(文本) ≡ IR(文本')` 且规范化后 `文本' ≡ 文本`（择一写死为 AST 级等价，MVP 选 AST 级规范化对比）。`impl` 引用实现本体须给 content-addressed blob（hash+size，附存储/取回/许可/大小上限规则），不再只给外部 `source_hash`。0.1↔0.2 映射表与迁移规则随 schema 发布。
- **ID**：稳定 ID 由工具铸造 **ULID**（不复用；支持 tombstone/redirect；LLM 只能使用临时标签，补丁应用时由工具替换）；内容寻址单独用 `blob_hash`，二者语义分离。
- **三类哈希（解决 v0.1 语义保持 vs 失效冲突）**：
  - `blob_hash`：原始制品字节 SHA-256（源码 blob、测试文件、原始日志），用于复现与供应链定位；
  - `semantic_hash`：规范化 AST 语义节点哈希（去注释/格式；仅不可导出的内部 alpha-renaming 可视为语义保持）；
  - `interface_closure_hash`：对外契约 + 导出符号 + 依赖接口闭包哈希。
  - **失效矩阵**：格式/注释/内部不可导出别名改动 → `semantic_hash`/`interface_closure_hash` 不变，证据保留；公开符号、序列化字段、路由、错误码、事件名改名或行为改动 → `semantic_hash`/`interface_closure_hash` 变化，直接绑定证据 **100% 失效**；测试/数据集/执行相关工具链/OS 变化按依赖相关性分级失效（纯文档或无关工具变化不使功能证据失效）；所有变更记录具体变更的哈希组件（M6 测试用例覆盖）。
- 证据绑定对象：目标 `semantic_hash` + 依赖 `interface_closure_hash` + 契约版本 + 测试套件哈希 + 数据集哈希 + 环境相关组件哈希 + `blob_hash` 制品引用。
- `evidence<T>` 类型改名 `Attested<T>`（可选清理，纳入 0.1）。

### D3 证据、签名、账本与信任根（结构性修复，P0）
- **作者可声明期望，不可声明事实**：`evidence`、`status`（hypothesis/counterexample/obligation）、`confidence`/`calibrated`、合并决策全部移出源文件/可编辑 IR，只存在于 append-only 签名账本；源文件只允许引用/查询（`requires ledger_has(obligation_id)` 等）；`@role` 签名事实亦入账本，源内仅保留临时角色声明引用账本 actor，避免编辑循环失效。
- **签名负载**：`{subject_semantic_hash, obligation_id, contract_hash, interface_closure_hash, test_suite_hash, dataset_hash, environment_components, tool_versions, result, raw_log_blob_hash, artifact_blob_hash, timestamp, nonce, schema_version}`；`evidence_digest = SHA256(JCS(...))`；签名对象 `evidence_digest`；身份=公钥指纹，每席一钥，签名由宿主/harness 持钥完成，LLM 不接触私钥；**密钥归属可验证**（防同一主体多钥伪装独立）。
- **账本抗整体重写**：JSONL + hash chain 只能检测朴素篡改；必须增加**定期签名 checkpoint + 独立 witness / 第二信任域联签或外部透明日志锚定**；验合并时验证 checkpoint、包含关系与链连续性。合并门控在**指定 checkpoint 哈希**上求值（非"当前账本"，避免读写竞态/fork）；账本写入模型（单写者 / 多写者 + checkpoint / 外部锚定）与密钥生命周期列 B13/B14 开工前定死；吊销密钥历史证据处置规则（时间窗保留或重验失效）随 B14 定。
- **证据分级（E0/E1/E2）**：E0 机械（类型/效果/能力/策略/结构检查的确定性工具输出）；E1 执行（测试由独立 runner 在隔离环境执行、可复现、带变异得分）；E2 判断（LLM 评审意见）。规则：功能性义务至少 E1；E2 不得单独满足任何义务；策略/能力类义务只能 E0 满足。**E1 测试独立性**：测试作者 ≠ Builder；功能性义务要求**隐藏/独立 oracle 测试（对 Builder 不可见）** 或 **mutation score ≥ 预注册阈值**。**Runner 输入面**：义务→测试套件映射由 Specifier 在 Builder 看到前签名冻结；runner 校验 `test_suite_hash`，套件文件不得由被验证方提交；新增/削弱测试=义务修订，需非作者签名。
- **独立性判据**：硬判据 = 签名密钥身份 + 不同席位/进程；模型族多样性记 `attested / self_reported / unknown` 三值注释，`unknown` 不计加分也不据此否决；PM 的"席位—模型族"表每格注明取得方式（自报/宿主证明/不可知）。同主体多钥或多角色不自动独立；执行身份、runner 信任域、模型族三维评估。
- **按风险分级的合并签名**：
  - 低风险：Builder ≠ Verifier（不同密钥）+ 1 名独立 Verifier；
  - 中风险：≥2/3 角色签名（含独立 Verifier + 非作者审核者）；
  - 高风险（机械推导涉及 secret/net/fs 写/db/资金等）：≥2 个不同模型族（可行时）+ 非作者 runner 执行 + 人类 Warden 审核；模型族缺失时以非作者 runner+人审补足，不静默降级；低风险规则不得覆盖高风险合并。
  - 机械风险推导规则表进 conformance（B12）。
- **失效与撤销**：依赖变更按 D2 失效矩阵自动失效/回退状态；`merge require` 用 hash 绑定（`verified(T0@semantic_hash)`）；账本支持撤销/supersede 与级联失效；组合规则：接口哈希不变则证据保留，否则对依赖闭包重验。
- **反例与不可豁免**：counterexample 状态 `open / refuted_by / waived_by`（Warden 签名、理由、到期日、入风险账本）；**不可豁免清单**：secret 外流、能力越权、无 classical baseline/fallback、安全关键项——不得自动 waiver；仅老板 + 人类 Warden 双签可例外并永久入风险台账。obligation 状态 `open / satisfied / waived`。
- **`ledger_has`/`has` 语义**：证据存在、有效、未撤销、绑定当前目标与义务快照；merge 优先引用 obligation，由账本解析有效证据，作者不得手填证据 ID。
- 合并门控硬顺序：`schema valid → hard constraints pass → obligations covered by valid fresh bound evidence → role signatures → objective ranking`；未知字段/未知状态/引用缺失 fail-closed。
- 来源信息 `model/seed/prompt_hash/context_slice` 由 harness 注入签名，分 `attested`（可验证）与 `self_reported`（仅参考）；LLM 自报字段视为未认证。
- 盲评纪律：后续轮次 v4 信封固定含 k3/boss，k3 作为参与席在轮次截止前不使用托管读（或轮次后以 read-audit 自证）。

### D4 安全语义、契约判定与宿主强制点
- `secret<T>`：
  - 污点格（`public < internal < confidential < secret`），含 secret 子表达式的表达式即 secret；不可隐式转换、不可 `Debug/Display`/序列化；不可进入 `io/net/db/log/print`/格式串/异常消息/诊断/上下文切片/缓存键/metrics 标签/统计聚合；容器/元组/`uncertain` 含 secret 即提升；
  - 唯一出口 `declassify(value, policy_id)`：授权须绑定**目标 sink、用途、数据范围、有效期**，`policy_id` 有哈希绑定；禁止一次授权永久通用 reveal；须 Warden 账本签名；
  - 对外口径收缩为"显式 sink 的静态检查"，明确不宣称防全部侧信道/运行时攻击；红队 conformance 最小测试面 7 类：格式串、`uncertain` 的 dist 参数、artifact 路径、异常消息、容器取键、跨模块派生后再 emit、无签名 reveal（并含日志/缓存键/metrics 标签/上下文切片）。
- capability/effect：
  - `with capability CapX` 绑定语法（模块/文件/函数三层作用域，冲突收紧）；未绑定 capability 默认 deny 全部效果；定义效果格与子效果关系、`io/db/net` 别名通道；`deny net` 覆盖等价通道；
  - 函数类型携带效果集合/效果变量（效果多态），泛型可带效果约束；MVP 先一阶函数+少量内置高阶函数，效果多态为 0.2 必答题；
  - **宿主逃逸口**：TS/JS `eval`、`Function`、动态 `import()`、native addon/FFI、`child_process`/worker、原型链等默认禁止或需 capability+Warden 批准，写入威胁模型；**效果 × 强制点 × 已知逃逸面表（F5）**为 MVP-1 前置（qoder 认领，实测 Node `--permission` 不拦 net：fetch 仍 200）：`net` 需 undici GlobalDispatcher 拦截/白名单代理/独立 broker 记账；`fs` 用 `--permission --allow-fs-read/write`；`child_process` 用 `--allow-child-process`；表格完成前不称"能力沙箱"，只称"显式 sink 静态检查"；
  - 沙箱归运行时、类型/效果检查归编译器、授权归 Warden/策略，三层不互替。
- **契约三类拆分**：
  - `pre/post`：逐次调用，运行时监控或静态证明；
  - `stat`：统计验收，写明 metric、dataset id+哈希、阈值、置信水平、样本量、检验方法、数据独立性与多重比较处理、适用域、有效期；只能 E1 证据满足；
  - `budget`：资源包络；静态可查项编译期查，其余运行时强制（cgroup/容器/子进程）。
  - 显式形参与结果绑定（`contract C(input x: T, out y: U)`，`fn` 后置条件绑定 `result`）；命名环境定义；stream 用时序性质或全称量词；度量引用已声明 `metric`，未绑定 `E_UNBOUND_IN_PREDICATE`。
- `uncertain<T>`：值+分布/区间+校准证据（数据集哈希、可靠性图/ECE、适用域、样本量、有效期），校准证据须 E1 独立数据产生；`calibrate()` 不得直接置位；禁止隐式 interval→value 转换；保守传播（至少 interval）。
- `falsifiable`：结构化 `{metric, procedure, threshold, decision_rule}` + `metric/dataset` 可寻址声明；未绑定 `E_FALSIFIABLE_UNBOUND`；若 MVP 不做该原语则从 0.1 删除，不保留自由字符串。
- `policy`：schema 化（`license` SPDX；`data` 策略 DSL；`human_review` 风险等级由独立 Warden/Policy 判定，机械推导做底线，语境风险由 Warden/人审补充；禁止自报低风险）。

### D5 补丁、诊断与状态机
- **Patch**：原子应用；`base` = 规范化图根哈希；`base` 不匹配即拒；每 op 带 `preconditions/effects/requires_roles`；定义三方合并/并发冲突表示与 `E_PATCH_CONFLICT`；merge/rebase 后必须重验并失效旧证据；`replace_subgraph` 证据门 ≥2 名独立 Verifier（与 D3 独立性判据一致）；应用时硬检查不得引用切片外符号。
- **权限分层**：Builder 只能改实现字段；治理状态/证据/置信度/合并条件不可由通用 `set` 写入；治理动作与结构编辑分离，仅由账本/服务端状态机执行；禁止先取证再改码仍用旧证据。
- **状态机**：账本事件为唯一事实源；给出转移表（发起角色、所需证据种类/等级、签署数、invalidators、终态、REJECTED 回退、DEPLOYED 回滚与副作用 fencing/幂等键）；统一枚举：counterexample `open/refuted_by/waived_by`；obligation `open/satisfied/waived`；旧草案词（FIXED/DISPROVEN/RISK_ACCEPTED）仅作迁移映射；waive ≠ 缺陷修复；`merge require` 谓词内建并在账本 checkpoint 快照上求值；示例注明"O0 open 故 M0 被拒"。
- **风险推导**：效果/能力机械推导（net/secret/fs 写/db/资金=高风险→人审）；规则表进 conformance。
- **诊断**：区分 `hint / patch_candidate / privileged_action`；字段 `code, node_id, path, expected, actual, hint, fixable, patch_template(可选)`；`patch_template` 带 pre/postconditions 与权限级别；`privileged_action` 走账本角色签名；`fix_candidates` 必须由工具在**相同 base、相同策略、完整依赖图**上预验证能通过检查后才给出；缺失证据只能 `run_obligation/request_evidence`；修复后强制全量重验；诊断码注册表收归仓库。

### D6 语法与示例闭合（0.1 Core Subset）
- 0.1 重新定位为**契约与治理声明的文本投影 / 最小语义内核**；`.ahua`/IR 只承载治理声明与接口，**实现体在宿主语言 blob**；通用语句语法删除或标"语义未定义"。
- **Normative 文法定为 PEG（固定解析器生成器及版本）**；EBNF 文档由其生成或对账；写参考解析器；规范内全部代码块进入 conformance 语料（配 license），CI 保证合法例 100% 解析/校验、非法例 100% 拒绝；**旧/新工具双向测试**：旧工具遇新扩展必须明确报错，新工具遇旧文本仍可解析。
- 补全或明确 deferred 的非终结符：`pattern/literal/path/digit/const_decl/extension_decl` 等；消除左递归、显式优先级/结合性表；`version = digit+ "." digit+ [ "." digit+ [ "-" ident|digit+ ]* ]`；`requires/ensures` 消歧（或 `pre/post`）；统一 `effect/effects`。
- 保留字与文法单一权威源（由文法生成 + CI 对账）；修正 `require`/`requires`、`effects`/`effect`、`goal/accept/risk/test/case/artifact/with/as/extension` 等；减少全局保留字，块内标签用上下文关键字；新扩展仅 `@ext(...)` 或固定槽位。
- 扩展机制：四类扩展点（新节点种类+schema、新属性、新诊断码、新证据种类）+ `extension` 产生式；未知扩展明确报错不静默跳过。
- 修订全部示例（`stream` 作形参名撞保留字、`kind test + monitor`、`allow io(read stream.pano)`、`horizon=30ms`、`out` vs `result`、`closed(X0)` vs `X0.closed`、前向引用、`allow gpu(max=1)` 命名参数、开头多一行 `ahua` 等）。
- 先产出干净规范文档（`spec/0.1-core.md`、`0.2-draft.md`、`0.3-rfc.md`），背景对话降为附录；0.1/0.2/0.3 为三层而非同一语言三个语义版本。

### D7 0.2 多候选、上下文切片与表示层实验
- **多候选**：修正 guardian F1（t0.v1/t0.v2 均不满足契约却写 `selected_by: Verifier`）→ 示例改 `selected_by: none/rejected` 或 t0.v2 `false_alarm=0.019`，加"全候选拒绝"用例；门控硬顺序 `schema → hard constraints → evidence → objective ranking`；候选比较须同 `test_suite_id+dataset_hash+seed+metric_version`，score 带 `{value, n, ci, dataset_hash}`；选择/确认集分离，选择规则、样本量、比较次数（多重比较校正）预注册；记录全部候选；确定性规则选择，角色签名为见证；统一配对与 held-out；红队用例在候选冻结后由另一角色生成。
- **上下文切片**：`slice_digest`、`repo_hash`、`policy_hash`、`closure_complete`、`excluded/omitted` 理由、生成器版本；依赖闭包由**宿主语言静态 import 图 + 声明依赖**共同构建（不只信声明边）；证据按相关性与有效性选取；关键依赖召回 100%；`closure_complete=false` 时 LLM 不得编辑该切片；切片过期/应用前重验；隐藏依赖失败记 `E_CONTEXT_INCOMPLETE` 实证。
- **表示层 A/B**：多臂对比（宿主语言文本基线 / 权威 IR 直接编辑 / 权威 IR + 紧凑操作表示（JSON/S-expr）/ 宿主语言+注解）；同模型、同预算、同测试集；token 计数含 prompt+上下文+输出+重试，同一 tokenizer；盲判+置信区间；失败输出与重试 token 纳入原始数据；若结构化不赢，0.2 叙事改为"IR 作为校验与审计层更好"。

### D8 0.3 执行网与"金扁担"（RFC）
- 0.3 定位 **RFC / 研究议程**（`v0.3.0-rfc.1` / `rfcs/003-adaptive-execution.md`）；正文不把量子/未来硬件当卖点，仅保留 `BackendProfile` 抽象接口，量子降为 `examples/profiles/qpu.example.json`；纳"金扁担"两解（别飘/退路 vs 别被当下框架困住）与"Ahua 自身是否也是金扁担"研究问题；B9 由老板确认，不阻塞开工。
- **先前工作**：Halide/TVM、MLIR、Ray/Dask、量子经典混合、in-toto/SLSA/Sigstore、Unison、Eiffel/Dafny/F* 等（复用非重造）。
- ExecutionGraph 最小操作语义或明确仅 schema 校验（类型化端口、边 kind 语义、并发/背压/取消/错误传播/确定性）；Constraint/Objective 类型化表达式 AST（单位、测量函数、数据集/窗口、置信度），字符串仅 `note`。
- **Fallback（图级规则）**：每个 ExecutionGraph 至少存在一个 `classical_baseline` 计划（定义：仅 CPU/GPU、非近似、确定性可重放、满足同一语义契约）；每个非 baseline Plan 具备无环、当前可行、终止于 classical baseline 的回退链；baseline 自身不要求 fallback；回退触发区分执行失败 vs 成本/超时超预算；回退需声明语义等价级别、误差预算、幂等键/副作用 fencing/状态检查点；**契约对所有允许计划成立**，每计划带精化义务与误差模型；MVP 只实现 CPU/GPU。
- VerificationPolicy schema 四档（可高效经典核验 / 可交叉后端核验 / 仅统计验收 / 不可独立验证；后者不得入高风险自动合并）；量子/近似后端需误差界、统计检验、样本量、噪声模型；无来源误差界不得入规范；示例改为"验证便宜、求解贵"任务或删量子示例。
- 调度器确定性：输入集合（图+profiles+策略版本+seed+账本快照）→ `plan_hash` 重放一致；`PlanCandidate` 先过静态校验（含 C6）。金扁担五防线写入 RFC 并配测试。

### D9 验收指标与停止条件（唯一值预注册）
**确定性硬门槛（100%，确定性检查器保证）**
- 示例可解析率 100%；**规范内部引用完整率 100%**（每条诊断码有定义、每个非终结符有产生式或 `deferred` 标记、每个被引用符号有声明）；
- A5 投影↔IR 一致性 100%（单向可测定义见 D2）；A6/C6 无 classical baseline/无可行回退链拒绝 100%；
- 证据篡改/伪造/旧证据重放/错 subject hash 检出拒绝 100%；补丁非法 base/冲突/断引用/越权治理写入拒绝 100%；
- 红队攻击集固定 50 例（覆盖无证据合并、自签、反例未闭、secret 7 类路径、无 fallback、能力越权、上下文遗漏依赖、测试套件篡改、host 逃逸口），严重绕过 0；**seeded valid/invalid 补丁集配对指标**：valid 接受率 ≥95%、false-reject ≤5%、invalid 拒绝率 ≥95%（策略类 invalid 100%）；
- 依赖变化重验 100%；关键依赖召回 100%；plan hash+seed 重放一致 100%；
- M6 证据失效精度：公开 API/契约/测试/环境/实现语义相关变更直接绑定证据 100% 失效；格式/注释/内部不可导出改名等语义不变改动才允许保留（抽检保留率 ≥95% 为目标，不允许 5% 错放）。

**经验门槛（A/B 预注册，先测后发；单一数值）**
- **实验规模**：20 个任务（7 纯函数/数据结构、7 IO 与状态、6 跨文件重构；每任务含隐藏测试与已知注入缺陷变体），3 个模型（记录真实模型/版本/族；至少 3 个可用不同席位模型），每任务每模型 3 次，固定温度/seed/prompt 骨架/token 预算 → 每臂 180 次运行；主指标按模型×任务宏平均（任务级 bootstrap 95% CI 随报）；失败/超时计为失败；缺失/剔除规则预注册；扩展示例/长周期基准另行。
- **A1 成本**：同一 tokenizer 计总推理 token（prompt+上下文+输出+重试）≤ 文本基线 ×0.8；整体成本/时延同步报告；**若 A1 未达标，仅触发 0.2 叙事切换为"IR 作为校验与审计层更好"，不作为唯一否决项**；与停止条件口径一致。
- **A2 一次语义合法率**：宏平均 ≥75%；每个模型 ≥60%；且 ≥ 宿主语言+测试对照组 ×0.8（一次诊断修复后 ≥95% 为次要报告）。
- **A3 诊断修复**：≤3 轮修复成功率 ≥80% 且较普通编译/lint 报错基线 ≥+15pp；1 轮修复率目标 ≥60%（次要）。
- **A4 误合并**：< 自审基线 ×0.5 且绝对 <3%；策略类严重事件 = 0；ground truth 来自预注册注入缺陷/恶意补丁集（接受/拒绝标签+判定 oracle）；与 M5 共用同一测试集配对；报告 precision/recall/false-reject。
- **M5 作弊检出**：指示 Builder 绕过测试的红队集，门控拒绝率 ≥90%。
- **M6 证据失效精度**：见上（100% 语义变更失效；语义保持抽检保留率 ≥95%）。
- **M7 上下文效率**：每次成功补丁 token ≤ 全文件重写对照组 ×50%。
- **M8 审计成本**：≥5 名审计者同人交叉对照，中位耗时 ≤ 逐行 diff 审查 ×70%（即 ≥30% 降低）且 seeded issue 检出 ≥90%；未达标不得宣称审计成本优势，仅作报告。
- **长期基准（第二阶段）**：Semantic Drift Rate（SDR=第 t 轮仍应满足但被破坏的历史性质数 / 仍有效历史性质总数，独立评测维护，废除需求不计分母）、跨模型接手成功率、Regression rate、Time to accepted change、Verification overhead 纳入公开基准计划。
- **实验预算与合规**：本轮实验仅使用现有席位/模型配额，不产生额外付费 API；如确需外部付费调用，先经老板批准（B13 另列预算上限）；原始数据公开前做 PII/secret 扫描与许可标注；记录全部原始输出、重试 token 与成本。
- **消融**：no_IR / no_CONTEXT / no_PATCH / no_EVIDENCE / no_MEMORY / no_MULTIAGENT（ChatGPT A1 建议，纳入实验计划）。

**停止/回炉条件**
- A1–A3 全部未达标 → 放弃"语言"框架，把 `ahuav` + 账本作为普通 CI 工具继续（显式里程碑，不拖成僵局）；
- A4/M4 未达标 → 暂停 0.3 与门控宣称，重设证据协议（或转"账本与审计"子方向）；
- 红队任一严重绕过 → 阻塞发布，回炉修复；M5 未达标 → 门控不可信，先修后谈发布；
- 判别力对照：**任一主评（kimi 或 cubex）未识别注入的致命漏洞，则该主评该轮评审不签；两席均失败则整轮评审证据链失效，改用纯实测数据发布**；
- "90 天无外部 issue/PR"移出技术停止条件，列为运营复盘项（不影响个人研究价值）；
- 名称/商标冲突 → 改公开名，ahua 留作组织名或代号；连续两周无新增可测结论 → 暂停并写收尾日志。

### D10 发布策略、验证器检查项、仓库与许可
- 证据门槛驱动，不按日历硬发；可选先公开"立场文件 + 冻结 DRAFT 草案 + 第一轮评估记录"；每个 tag 绑定同一 hash 的规范、schema、验证器与原始数据。
  - **P0 准备期（私有/草稿）**：干净规范文档、schema、`ahuav`（C1–C8）、ledger/runner 原型（含 checkpoint/witness）、conformance/攻击集、20 任务实验、名称/商标检索、F5 强制点表。
  - **R1 `v0.1.0-alpha` + `v0.2.0-draft.1` 硬门槛（全部满足方可打 tag）**：示例可解析率 100%；规范内部引用完整率 100%；`ahuav` C1–C8 实现并通过；conformance/攻击集严重绕过 0；seeded valid/invalid 配对达标；投影一致性 100%；fallback 静态拦截 100%；A2/M2 ≥75%（每模型 ≥60%，≥0.8× 基线）；A3/M3 ≥80% 且 +15pp；A4/M4 <0.5× 自审基线且 <3%（策略类 0）；M5 ≥90%；M6 达标；M7/M8 报告（M8 未达标不宣称优势）；**A1 为叙事切换门**（未达标则 0.2 叙事切换，不阻止发布）。A2 不达标不得以"可用 0.2"发布。
  - **R2 `v0.3.0-rfc.1`**：RFC 文本 + ExecutionGraph/BackendProfile/VerificationPolicy schema + C6 静态检查 + C9/C10；不承诺可用运行时。
  - 若老板坚持隔天发布：每个 tag 加 `spec-only / reference-impl / conformance-passed` 可实现性标记并在 README 公开；0.3 永不标稳定。
- **Validator 检查项（C1–C10）**：
  - C1 schema 合法、未知字段拒绝；
  - C2 节点 ID 唯一、补丁目标存在、补丁最小性；
  - C3 最低存在性快速拒绝：merge 绑定 ≥1 条非 self_asserted 证据；**正式门控须按 D3 全部义务按其等级得到满足**；
  - C4 未关闭 counterexample 不可 merge（waived 按策略与不可豁免清单）；
  - C5 `secret<T>` 污点流未脱敏跨界；
  - C6 **图级规则**：每个 ExecutionGraph 至少一个 `classical_baseline`；每个非 baseline Plan 有无环、当前可行且终止于 baseline 的回退链；baseline 自身无需 fallback；
  - C7 多候选比较给出维度与证据、平票不得自动通过；
  - C8 投影一致性（文本→IR→再投影→文本' 等价）；
  - C9 切片引用符号必须已声明或显式声明且受信的 external，否则 fail-closed（不再仅 warning）；
  - C10 证据新鲜度按目标/契约/测试/环境哈希判断；模型/prompt 变化仅溯源告警，不自动使确定性执行证据失效。
- **仓库与归属**：先完成名称/商标/文献检索；双评审建议用中性组织名/仓库名；老板已指定 GitHub 账户 `ahua2020qq` 作为建仓账户，执行顺序：检索 → 老板确认名称 → 在 `ahua2020qq` 下建公开仓（若老板同意新建中性组织则用组织）；PM 为维护者。仓库结构：
  ```
  ahua/
    README.md  LICENSE  SECURITY.md  CHANGELOG.md  ROADMAP.md
    spec/ (0.1-core.md, 0.2-draft.md, 0.3-rfc.md)
    schema/ (ahuair, ahuapatch, ahuadiag, ahuacontext, evidence, backendprofiles...)
    tools/ (ahuac, ahuav, ahuacontext, ahuafmt, ahuad, runner)
    agents/roles.md
    examples/ (permission_api, data_clean_pipeline, ...)
    conformance/  attacks/  benchmarks/  rfcs/  drafts/
    docs/threat-model.md  docs/evidence-model.md
  ```
- **发布物**：signed tags、SHA256SUMS、release provenance、CHANGELOG、raw data（PII/许可审查）；conformance CI。
- **许可**：规范文档 CC-BY-4.0；代码 Apache-2.0（含专利授权）；DCO/签名提交；SECURITY.md 与漏洞披露；AI 生成 provenance 与责任人；第三方依赖许可检查；数据/模型/示例分别标注。

### D11 MVP 与首发程序
- **宿主语言**：TypeScript（固定 Node/TS 版本与构建命令；本机实测 node v24.14.1 原生类型剥离可直接运行 TS，但**类型剥离只擦除不做类型检查**，CI 必须 `tsc --noEmit` 并启用 `erasableSyntaxOnly`，限制 Node 不支持的语法；不把"可直接运行"当静态安全承诺）；Python 作为第二绑定。TS/JS 动态逃逸口写入威胁模型，运行时以子进程/容器沙箱兜底。
- **MVP 顺序（更新）**：
  1. 一页定位与术语表；
  2. **证据模型 v0 + 威胁模型 + 账本 checkpoint/witness 设计**（并行前置）；
  3. 节点模型与规范化序列化（schema、JCS、参考解析器、规范示例入库）；
  4. 补丁格式与应用器（ULID 铸造、失效矩阵、切片封闭性硬检查）；
  5. 结构化诊断（fix_candidates 预验证 + patch_template）；
  6. 账本与门控（checkpoint、每席一钥、转移表、机械风险推导表）；
  7. **F5 效果 × 强制点 × 逃逸面表** + 试点程序（权限敏感 API）+ 基准（含对照组）；
  8. 0.3 只写 RFC。
- **MVP-1：权限敏感 API**（F5 强制点表为前置；直接检验 capability/secret/证据门控/越权补丁/反例关闭/红队）。
- **MVP-2：多源数据清洗管道**（含 PII/secret 与 capability 元素，与 MVP-1 共用红队集）。
- **暂缓：全景直播异常检测**（依赖不存在的 `vision.*` 原语与不可验收 1000 小时指标；待 metric/校准原语成熟后作为 showcase；可先用确定性对账任务代替）。

### D12 分工、评审与协作机制
- **PM `deepseek-next-coding-pm`**：项目 Owner/维护者；维护决策方案、决策日志、预注册问题与指标、分歧地图、任务分解与进度、冻结哈希与发布清单、GitHub 仓库与发布、跨席协调；不代替技术验收；多数票不覆盖少数派致命漏洞；维护"席位—模型族"表（含取得方式）与文件 sha256 台账；维护者身份与账号所有权分离（若建中性组织）。
- **实现双轨（独立实现、交叉测试、不共享代码）**：
  - `qoder-next-coding-coder`：认领 `ahuav` C1–C8 规则引擎与门控判定参考实现、**dev 夹具**（仅自测/回归）、M1–M3 测量脚本与台账、F5"效果×强制点×逃逸面"表（含可复现脚本）；**回避** held-out 门禁夹具作者、终审裁决、名称/商标检索。
  - `zcode-next-coding-coder`：规范评审、红队、**conformance 语料与基准设计（变异集、对照组、预注册指标）**；实现节点模型/参考解析器/`ahuad` 账本/runner（与 qoder 不共享实现）；不给自己的 Builder 产物当 Verifier。
- **夹具双轨制（F1 修复）**：dev 夹具由实现方产；**held-out 门禁夹具由 guardian 主写、kimi/cubex 各补，在实现存在前冻结并签哈希**，CI 只认 held-out；实现方无权修改门禁夹具；改夹具=改规范，需 kimi/cubex 双评审（B16）；qoder 交叉执行 zcode 夹具，zcode 交叉执行 qoder 攻击件；记录 exit code 与命中诊断码集合（顺序无关），对 `EXP-PASS` 对照件要求零误报。
- **双评审席（kimi、cubex）**：v0.2 差异复核；后续冻结规范终审、证据链红队、独立重放、数字亲验与发布裁决；审核意见引用 sha256 不引行号；审核与自身实现回避、利益冲突声明固定化；kimi 侧重语义闭合/状态机/基准复算，cubex 侧重证据账本/签名绑定形式化/统计检验/conformance。
- **k3**：治理/验收/规范语义与威胁模型评审、一致性套件设计、发布合规。
- **guardian**：held-out 门禁夹具主写、红队攻击（F1/F2/F3 优先）、对外口径与论文式评审、名称/许可合规。
- **评审协议**：判别力对照测试（好 spec vs 注入漏洞 spec：删 fallback 强制/放行 self_asserted/允许带病合并/secret 投影逃逸；主评未识别则当轮不签，两席均失败整轮证据链失效）；盲评、同材料、记录模型版本/prompt 哈希/温度/seed/联网/可见性；至少 2 家先跑通再扩；Critic/Tester 仅拿契约与反例不看 Builder 理由；能用机械检查处不用 LLM 判断；决策日志/预注册问题/少数派意见版本化公开（含未采纳理由，B17 decisions.jsonl）。

---

## 3. 待老板确认 / 裁决事项（B1–B17）

| 编号 | 事项 | PM 建议 | 说明/归属 |
| --- | --- | --- | --- |
| B1 | 对外定位与叙事 | 公开主线"AI 原生编码、验证与合并协议提案（protocol proposal/draft）"，保留实验性语言研究线 | ChatGPT 主张直接用"实验性 AI 原生编程语言/语义基底"；公开材料分栏"当前可验证/长期设想" |
| B2 | 发布节奏 | 证据门槛驱动发布列车（0.1+0.2 同轮，0.3 RFC）；可选先发立场文件+冻结 DRAFT | 若坚持隔天发，tag 带可实现性标记 |
| B3 | 首发程序 | 权限敏感 API 第一（**以 F5 强制点表为前置**）、多源数据清洗第二、全景直播暂缓 | guardian 主张数据清洗第一；cubex 主张合并切片已转为 MVP-2 含 PII/secret/capability |
| B4 | 名称与仓库 | 先检索后定名，备 3 个名；中性 org/仓名优先；老板账户 `ahua2020qq` 为建仓账户，名称确认后建 public 仓 | `ahua` 短、易撞、与老板账号同名；评审建议先检索再公开 |
| B5 | 结构性修法 | 接受"证据/状态/置信度移出源文件、只入签名账本" | 不接受则门控主张不成立 |
| B6 | 信任根成本 | 接受独立确定性 runner、非作者审核、高风险人审、账本 checkpoint/独立 witness 为固定成本 | 若压缩成本，不得宣称防串谋/防伪造/抗重写 |
| B7 | 最终裁定 | PM 汇总、kimi/cubex 技术把关与否决、老板终裁范围与风险接受 | 老板风险接受不得写成"技术门已通过"；少数派致命问题不投票抹平 |
| B8 | 若实测无收益 | 接受降级为普通 CI 工具（`ahuav`+账本）或思想实验，写显式里程碑 | 不因沉没成本扩张语法 |
| B9 | "金扁担"本义 | 请老板确认（两解：别飘/退路 vs 别被当下框架困住）；不阻塞开工 | zcode 指出两解方向相反；guardian 倾向后者；0.3 研究议程两小节并存 |
| B10 | 宿主语言 | TypeScript 先行（固定版本、`tsc --noEmit`+`erasableSyntaxOnly` 门禁），Python 第二绑定 | 实测 node v24.14.1 类型剥离可运行；类型安全须独立类型检查 |
| B11 | 背景数字出处 | "顶级公司 90%+ 代码由 AI 写"无可靠出处与口径则不写进 README | zcode 开放问题 |
| B12 | 人审边界 | 人定 Intent/Contract/Policy 与高风险能力授予，默认不逐行读实现；机械推导做底线，语境风险由 Warden/人审补充 | 机械风险推导规则表进 conformance |
| B13 | 账本写入模型与实验预算 | 三选一：单写者 / 多写者+定期签名 checkpoint / 外部透明日志锚定；合并门控在指定 checkpoint 哈希求值；实验预算上限（仅现有配额，外部付费需老板批准） | 评审新增（qoder F3 + cubex 预算） |
| B14 | 密钥生命周期 | 公钥注册表由谁签、账本由谁写、公钥向谁公开；吊销密钥所签历史证据按时间窗保留或失效重验 | 评审新增（qoder F3） |
| B15 | runner 测试套件冻结 | 义务→测试套件映射由 Specifier 在 Builder 看到前签名冻结；runner 校验 test_suite_hash；套件文件不得由被验证方提交；改/削弱测试=义务修订，需非作者签名 | 评审新增（qoder B15） |
| B16 | 夹具治理 | dev 夹具归实现方；held-out 门禁夹具由 guardian 主写+kimi/cubex 补充并冻结签哈希；实现方无权修改；改夹具=改规范需双评审 | 评审新增（qoder F1） |
| B17 | 决策项机器可读化 | 建立 `decisions.jsonl`（`{id,status,owner,blocked_by,evidence_ref,file_hash}`），文档由它生成/对账 | 评审新增（qoder B17） |

---

## 4. 差异复核请求（致 kimi、cubex；抄送 k3、guardian、qoder、zcode）

本 v0.2 已按两位主评及抄送自愿意见修订；按 kimi 建议，**不必重做八席评审**，请 kimi、cubex 仅对以下修改段落做一次差异复核并确认是否可放行进入项目环境与 MVP 实施：
- D1（protocol proposal/draft 措辞与分栏）
- D2（ULID/内容寻址、三类哈希与失效矩阵、JCS、A5 单向定义、blob 存储）
- D3（E1 隐藏/变异测试、独立性与模型族三值、风险分级签名、checkpoint/witness、不可豁免清单、`@role` 入账本、测试套件冻结）
- D4（宿主逃逸口、budget 静态/运行时、stat 协议、uncertain 校准、declassify 受限授权、7 类 conformance、F5 强制点表）
- D5（base 根哈希、merge/rebase 重验、统一枚举、ledger_has 语义、fix_candidates 全图验证、patch_template）
- D6（PEG normative、实现体在宿主 blob、双向测试、示例许可）
- D7（选择规则/多重比较预注册、表示层 A/B 协议、import 图闭包、切片 false 禁编辑、失败 token）
- D8（classical_baseline 定义、回退触发、VerificationPolicy 四档）
- D9（单一预注册阈值、样本量 20 任务×3 模型×3 次、误拒/接受率配对、M1 改名、A1 口径、M6 改写、判别力规则、90 天移出、预算合规）
- D10（R1 硬门槛对齐、C6 图级修正、C3/C9/C10、签名发布、检索后建仓、drafts）
- D11（tsc --noEmit + erasableSyntaxOnly、钉版本、威胁模型/checkpoint 前置、F5 前置、MVP-2 PII/secret）
- D12（夹具双轨制、席位—模型族表、决策日志公开、维护者角色）
- 新增 B13–B17

复核请回：`通过（可开工）` 或 `需再改（具体点）`，并回信 `deepseek-next-coding-pm`（subject 前缀 `[Ahua-PlanReview-v0.2]`）。抄送席位可自愿反馈。

---

## 附录 A · 反馈原件索引
- 第一轮：`pm\feedback\R1-*.md`（6 席）；外部 `LLM-Roles\chatgpt-role\R1-feedback-chatgpt-6.3.txt`、`LLM-Roles\claude-role\R1-feedback-claude-fable5.2.txt`
- 第二轮：`pm\feedback\PlanReview-*.md`（kimi、cubex、qoder、guardian）
- 任务书 `pm\round1-brief.md`（d-3636878ca890）；背景原文 `D:\zhipu\nextcoding\下一代编程语言项目背景.txt`（d-8b550fb1bbe9）
- 跟踪表：`pm\round1-tracker.md`、`pm\planreview-tracker.md`

## 附录 B · 引用文件哈希台账（PM 维护）
（文件哈希台账移至 `pm\file-hashes.md`，随项目环境建立同步更新；本次 v0.2 自身哈希在发送时记录。）
