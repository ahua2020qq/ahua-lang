# 诊断码与规则注册表（夹具 A：完整）

## 诊断码注册表

- `E_PATCH_BASE_MISMATCH` — 补丁 base 哈希与目标当前哈希不符。
- `E_TARGET_ABSENT` — 补丁目标节点 ID 不存在。
- `E_ROLE_UNAUTHORIZED` — 签名角色不在授权槽位表内。
- `E_EVIDENCE_REPLAY` — 证据绑定的 subject hash 与被验对象不符（旧证据重放）。

## 检查项

- `C1` — schema 合法、未知字段拒绝。
- `C2` — 节点 ID 唯一、补丁目标存在、补丁最小性。
- `C5` — secret 污点流未脱敏跨界。
