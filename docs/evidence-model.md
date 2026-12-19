# 证据与信任模型（v0.1 草案）

## 1. 权威源与哈希

- 抽象带稳定 ID 的节点图为源；Canonical JSON IR（JCS RFC 8785）为唯一权威序列化；文本 `.ahua` 与 LLM 紧凑视图均为投影。
- ID：工具铸造 ULID（不复用，支持 tombstone/redirect）；内容寻址独立使用 `blob_hash`。
- 三类哈希：
  - `blob_hash`：原始制品字节 SHA-256（重放/供应链定位；不作新鲜度比较）
  - `semantic_hash`：规范化 AST 语义哈希（去注释/格式；仅内部不可导出 alpha-renaming 视为语义保持）
  - `interface_closure_hash`：对外契约 + 导出符号 + 依赖接口闭包哈希
- 失效矩阵：
  - 格式/注释/内部不可导出 alpha-renaming → 哈希不变，证据保留；**改名须为绑定感知且经语义分析器证明无动态名称依赖的内部改名**（TS/JS 中 `function.name`、字符串路径、反射、动态 import、序列化、装饰器、快照测试等均视为语义变更；无法证明时一律失效，宁可误失效不可漏失效）；
  - 行为改动 → `semantic_hash` 变化，直接绑定证据 100% 失效；
  - 公开符号/序列化字段/路由/错误码/事件名改名 → `interface_closure_hash`（及相应 `semantic_hash`）变化，直接绑定证据 100% 失效；
  - 测试/数据集/执行相关工具链/OS 变化按依赖相关性分级失效；无关文档变化不使功能证据失效。
- 证据新鲜度只按 semantic_hash / interface_closure_hash / 契约 / 测试 / 相关环境组件判断；模型或 prompt 变化仅溯源告警。

## 2. 账本与签名（目标设计；B13/B14 定稿与实现验收前未生效）

- `evidence_digest = SHA256(JCS({subject_semantic_hash, obligation_id, contract_hash, interface_closure_hash, test_suite_hash, dataset_hash, environment_components, tool_versions, result, raw_log_blob_hash, artifact_blob_hash, timestamp, nonce, schema_version}))`
- 签名对象 = `evidence_digest`；身份 = 公钥指纹；每席一钥；宿主持钥签名；密钥归属可验证；密钥注册/吊销/轮换见 B14。
- 账本（目标设计，未生效）：append-only JSONL + hash chain + 定期签名 checkpoint + 独立 witness/外部锚定；合并门控在指定 checkpoint 哈希求值（B13/B14 定稿前不得宣称抗整体重写）。
- `ledger_has` / `has` 语义 = 证据存在、有效、未撤销、绑定当前目标与义务快照；merge 优先引用 obligation，由账本解析有效证据。

## 3. 证据分级与独立性

- E0 机械（确定性工具输出）：可满足策略/能力类义务；
- E1 执行（独立 runner；测试作者 ≠ Builder；隐藏/oracle 测试或 mutation score ≥ 阈值）：可满足功能性义务；
- E2 判断（LLM 评审）：不得单独满足任何义务。
- 独立性：硬判据 = 密钥身份 + 不同席位/进程；模型族记 `attested / self_reported / unknown`，`unknown` 不计入模型族数量；不足 2 模型族时记录原因并以非作者 runner + 人类 Warden 双签补足，对外仅称"跨席位/独立执行与人审"。
- 风险分级合并签名：低风险 Builder≠Verifier（不同密钥）+ 1 独立 Verifier；中风险 ≥2/3 角色签名；高风险 ≥2 模型族（可行时）+ 非作者 runner + 人类 Warden。
- 不可豁免清单（默认不可自动豁免、仅老板+人类 Warden 双签例外）：secret 外流、能力越权、无 classical baseline/fallback、安全关键项。
- 测试套件冻结（B15）：义务→测试套件映射由 Specifier 在 Builder 看到前签名冻结；runner 校验 test_suite_hash。
- 反例状态：`open / refuted_by / waived_by`；obligation 状态：`open / satisfied / waived`；waive ≠ 修复。
