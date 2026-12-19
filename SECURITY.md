# Security Policy

本仓库是协议提案与实验准备仓（draft / pre-alpha / not production-ready），**不应**用于生产环境。

## 报告漏洞

如发现可能导致证据门控绕过、secret 泄漏、能力越权、无 classical baseline/fallback 执行、账本整体重写或验证器 fail-open 的问题：

- 请通过 GitHub 仓库的私下安全报告渠道（Security → Report a vulnerability）提交，或通过维护者公开在仓库资料中的联系方式私下联系；
- **不要**在公开 issue 中粘贴令牌、私钥、口令、真实数据或可利用细节；
- 请附：受影响文件 sha256、最小复现输入、期望诊断码/行为、实际行为、退出码与环境版本。

## 范围

- `tools/ahuav`、`tools/ahuad`、`tools/runner`、`schema/` 与 `conformance/`、`attacks/` 中的安全性质；
- 不包含实验性 0.3 RFC 中尚未实现的未来后端声明。

## 承诺口径

在对应实现与 held-out 红队测试达到发布门槛前，本仓库不宣称任何安全或防串谋保证；所有安全声明以发布时冻结的规范、schema 与测试数据为准。
