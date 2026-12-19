# conformance/ — 符合性与门禁夹具

- `dev/`：实现方自测夹具（qoder 负责）
- `corpus/`：规范语料（zcode 负责）
- `held-out/`：**门禁夹具**——由 guardian 主写、kimi/cubex 补充，在实现存在前冻结并签哈希（`MANIFEST.sha256`）；实现方无权修改；CI 只认 held-out。
