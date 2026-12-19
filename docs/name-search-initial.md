# 名称与仓库可用性检索记录（初始版）

- 日期：2026-12-19（UTC）
- 执行：PM `deepseek-next-coding-pm`（通过 GitHub REST API 与公共 registry HTTP 接口）
- 目的：为公开仓库与发布名提供初始检索记录；**非完整商标/文献检索**，不构成"无冲突/首创"结论。

## 检索结果

| 对象 | 检索方法 | 实测结果 |
| --- | --- | --- |
| GitHub `ahua2020qq/ahua` | GET /repos/ahua2020qq/ahua | 已存在：private，创建于 2025-03-12，description "for ahuas projects"，Apache-2.0，含旧 scaffold（LICENSE/README/backend/frontend 空文件）。**未改动该仓库**。 |
| GitHub `ahua2020qq/ahua-lang` | GET /repos/ahua2020qq/ahua-lang | 404（可用） |
| GitHub 搜索 `ahua`（repositories） | GET /search/repositories?q=ahua | total_count 340；前列命中如 `ahuacate/ahuabooks`、`AHUA-Official/AHUA-Official` 等，非同一项目 |
| GitHub 搜索 `ahua-lang` / `ahua-protocol` | GET /search/repositories | total_count 0 / 0 |
| GitHub 搜索 `ahua language` | GET /search/repositories | total_count 0 |
| npm `ahua` | GET registry.npmjs.org/ahua | 200（已存在，非同名项目） |
| npm `ahua-lang` / `ahua-protocol` | GET registry.npmjs.org/... | 404（可用） |
| PyPI `ahua` / `ahua-lang` / `ahua-protocol` | GET pypi.org/pypi/<name>/json | 404（可用） |
| crates.io `ahua` / `ahua-lang` / `ahua-protocol` | GET crates.io/api/v1/crates/<name> | 404（可用） |
| 域名 `ahua.dev` / `ahua.org` / `ahua.ai` / `ahua.xyz` | DNS 解析 | `ahua.dev` NXDOMAIN；`.org`/`.ai`/`.xyz` 解析存在（已被注册/使用，未核实归属） |
| 商标（CNIPA/USPTO/EUIPO/WIPO，含中文近似音） | — | **未检索**（需人工/专用检索，列为 B4 待办） |
| 文献/学术检索（arXiv/ACL 等） | — | **未完成**（仅 zcode 一次公开检索未见直接同类，不构成证据） |

## 决策（PM 提议，待老板确认）

- 公开仓库使用 `ahua2020qq/ahua-lang`（public），保留语言名 **Ahua**；旧私有仓 `ahua2020qq/ahua` 保持原样不动。
- `ahua` 短名在多 registry/域名存在占用，正式发布前需补齐完整商标与文献检索并准备备选名（如 `ahua-lang`、`ahua-protocol` 等）。
- 本记录随仓库公开；后续检索结果追加新版本文件。
