# tools/ — 参考实现（Apache-2.0，DRAFT）

- `ahuav/`：确定性验证器 C1–C8（qoder 负责规则引擎）
- `ahuac/`：解析/规范化（JCS + 三类哈希）与规范解析器（zcode）
- `ahuad/`：append-only 签名账本 + checkpoint + witness 接口（zcode）
- `runner/`：独立 runner / E1 证据执行（zcode）
- `checks/`：台账核验、规范内部引用完整率检查、强制点复现脚本（qoder）
- `ahuacontext/`、`ahuafmt/`：后续按需实现
