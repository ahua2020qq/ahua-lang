# 预注册冻结记录（v0.5）

- 冻结时间：2026-12-19 16:36（CST）
- 文件：`docs/preregistration.md`
- sha256：`f784a4e931ff3ec58dbb502f8892c58535d50ce3dcff51552fbd8dc5d4866b2b`
- `(bytes, codepoints, utf16_units, LF_count) = (12016, 6002, 6002, 80)`
- git commit：`08c3135`（公开仓 ahua2020qq/ahua-lang）
- 双评审确认：
  - cubex：`预注册可冻结`（m-f54969fcf5dd，绑定上述 sha256）
  - kimi：`预注册可冻结`（m-0b0d5176970d，绑定上述 sha256）
- 冻结后规则：见 `docs/preregistration.md` §6——试点开始前冻结（本记录）；试点后仅允许按 §1 公式填入 n_tasks、分层与新的 sha256（不得改阈值、任务口径、统计方法）；主实验前复核哈希；其他变更须 kimi/cubex 双评审并注明是否已见主实验数据。
- 下一步：5 任务试点（估 σ_t、校验脚本与 token 计量）→ 按公式锁定 n_tasks/分层并记录新 sha256 → 主实验。
- 注意：门禁实现代码（tools/ahuav|ahuac|ahuad|runner）须等 held-out 夹具冻结后再开工（k3 T13 P0-1 时序纪律）。
