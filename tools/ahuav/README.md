# ahuav —— Ahua 0.1 门控参考实现（C1–C8）

零依赖：只 `import` `node:crypto` / `node:fs` / `node:path` / `node:url` 与本目录模块，无 `package.json`、无 npm 包（实测 `grep -h "^import" tools/ahuav/*.mjs` 全量清单）。宿主 Node 实测 v24.14.1。本席不 import、不抄改、不派生 `tools/ahuac` 的任何代码（`schema/README.md` 规则 10、PM `m-6b19884e2eb4`）。输入只读、输出只写调用方点名的 `--text-out` / `--binding-out`；stdout 永远只有一份合 `urn:ahua:schema:ahuadiag:v0` 的诊断件。

## 命令（与 `node tools/ahuav/ahuav.mjs --help` 实盘一致）

| 命令 | 判什么 | 必填输入 | 退出码 |
| --- | --- | --- | --- |
| `c1 --doc <名>` | 只做 schema 校验（含严格 JSON 检查：坏字节 / 重复键 / 非 NFC / 数字与深度形状） | 文档种类 + 文件 | 0 干净 / 1 有 error / 2 环境错 |
| `check --doc ahuair` | C1 + C2 引用完整性（含种类）+ C6 图级规则；给 `--ledger --keys` 再判 C4 反例闭合；给 `--view` 再判 LedgerView 证据门控 | 图文件 | 同上 |
| `check --doc ahuapatch` | 补丁目标存在性、F1 角色/效果、F2 前置哈希 | `--graph` + 补丁文件 | 同上 |
| `check --doc ahualedger` | C3 单条记录绑定：三摘要自洽、对 `record_digest` 验签、注册表口径、具名 blob 重哈希 | `--keys` + 记录文件 | 同上 |
| `text parse\|project\|roundtrip` | C8 文本层（见下「C8 口径」） | 输入文件，配 `--binding` 可选 | 同上 |
| `codes` | 本层用码与注册表对账 | — | 无缺口 0 |

上表都是 `node tools/ahuav/ahuav.mjs` 的子命令。`node tools/ahuav/harness.mjs` 另是受控运行入口（见下节），本身不判定，只串 ahuav 并与调用方给的 expected 对账。

## 判定分工：同一缺陷只出一套码

- **C1**＝形状。schema 能用条件式表达的都留在 C1（如「非基线计划 `fallback` 必须是指向 Plan 的 ULID」），规则层只管跨字段与跨节点。
- **C2**＝引用完整性与允许种类。**种类不符复用 `E_GRAPH_REF_UNRESOLVED`，不另开码**（PM `m-05382678162d` 第 4 条同意，注册表释义扩展由 PM 请 zcode 处理）。
- **C5/C7** 只判 IR 上看得见的部分；看不见的一律 stderr 声明，见下节。
- **C8** 只判「写不写成文本、读回来是不是同一张图」。形状不合 `ahuair` 的图由 C1 出码，文本层一支 `E_TEXT_*` 都不发（反向着色证据：`conformance/dev/ahuav/text/` 的 `pj-c1-*` 三支）。

**在册但种类不符的解析链**（PM `m-05382678162d` 第 5(2) 条点名要写清）：文本层按 §8 的允许种类解析引用；解析后剩 ≥2 候选即 `E_TEXT_NAME_AMBIGUOUS`，剩 **0** 候选（名字在册但种类不对，或根本没声明）只记进 `unresolved`，**不悄悄解析到错种类、不在文本层新开码**——交 C2 出 `E_GRAPH_REF_UNRESOLVED`。CLI 为此在 stderr 明写：「exit 1 说的是图不全，不是文本不合文法」（[tools/ahuav/ahuav.mjs:472-473](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/ahuav.mjs#L472-L473)）。

## NOT_MEASURED 边界（不可评 ≠ 通过，`exit 0` 不等于达标）

以下声明逐字来自本 CLI 的 stderr（[ahuav.mjs:355-384](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/ahuav.mjs#L355-L384)），实盘复算命令见末节：

1. 图里有 Counterexample 却没给 `--ledger` → C4 反例闭合未判。
2. 类型带 secret 时，C5 七类红队 sink 里的 `E_SECRET_ARTIFACT_PATH` / `E_SECRET_EXCEPTION` 锚在宿主实现体源码（IR 只有 `impl.blob` 内容引用）→ 未判。
3. 有 CandidateSet 时 C7 只判硬契约；比较维度与结果在账本事件里、平票条款在 `selection_rule.rule` 自由文本里 → 未判。
4. 夹具模式按 `docs/ledger-view-field-conventions.md` §6 跳过 `E_LEDGER_SIGNATURE_INVALID` / `E_LEDGER_KEY_UNREGISTERED` / `E_LEDGER_BLOB_UNRESOLVED` / `dataset_hash` 对照 → 四支未判。
5. `inclusion.seq ≤ head_seq`（v2 夹具视图没有 checkpoint 记录，读不到 `head_seq`）→ 未判。

**整线状态：R1 受控运行前 `ahuav` 一律记 `NOT_MEASURED`**（PM `m-05382678162d` 第 5(4) 条）。生产模式照判、fail-closed，不打折。

## 码表与归口（实测 `node tools/ahuav/ahuav.mjs codes`）

注册表 `0.0.11-seed` 共 91 码；ahuav 本层用码 **52**、缺口 **0**、归口不符 **0**、**共用白名单待改归口 30 个**（其中 11 支 `E_TEXT_*` 与 `E_GRAPH_*`/`E_JSON_*`/`E_INPUT_*` owner=ahuac，9 支 `E_LEDGER_*`/`E_EVIDENCE_REVOKED` owner=ahuad）。白名单**不等于已裁决**：发这类码时 stderr 记 `registry_owner_union: <码>（owner=<席>，按 README 规则 1/10 共用，待 PM 改归口）`，不改退出码。缺码或未开 `--allow-registry-gap` 时按环境错处理（exit 2）。

`0.0.11-seed`（2026-12-20 00:49 实测）把 `E_GRAPH_REF_UNRESOLVED` 的释义扩成了「A reference is not usable: it names a node that is not part of the graph, **or a node of a kind that is not allowed where it is referenced**」——正是 PM `m-05382678162d` 第 4 条要 zcode 补的那句，与本层「种类不符复用同码」的口径从此一致，不再另开 `E_GRAPH_REF_WRONG_KIND`。注册表一改版本，本目录 README 的这组数字就归 [cli-c1.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/cli-c1.test.mjs) 末尾那节钉住（从 `ahuav codes` 实盘取值比对，不是手抄）。

## `--fixture-mode` 边界

- 视图 `view_kind` 与模式必须匹配：夹具视图配生产模式、生产视图配夹具模式，一律整份拒绝（`docs/ledger-view-spec.md:9`）。
- 清单哈希不进视图（会自引用），改由三件外部绑定：`--fixture-manifest <文件>` + `--fixture-manifest-sha256 <hex64>` + `--fixture-run-record <JSONL>`，三方比对（清单实算 == 参数 == 执行记录行），且记录行必须点名视图文件的实算 sha256（`docs/heldout-freeze.md:25`、`schema/README.md:46`）。
- 执行记录行形状由 `urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record` 定（十字段、`additionalProperties:false`），每行一份、追加不覆盖，且不得落在被 MANIFEST 覆盖的文件里。

## 受控运行 harness（`tools/ahuav/harness.mjs`，PM `m-05382678162d` 第 6b 条）

- 一条命令把**调用方点名**的输入（`--graph` / `--patch` / `--ledger` / `--keys` / `--view` / `--blob` / `--text` / `--binding`）依次喂给 ahuav，逐步收 error 码集与退出码，和 `--expect` 对账，stdout 出一份 JSON 报告（可 `--out` 另存一份，`--quiet` 时 stdout 只留一行摘要，`--allow-registry-gap` 原样透传给 ahuav）。退出码：0 = 写了 expected 的步骤全对，1 = 有不符，2 = 环境或用法错。`--help` 里有全量参数表。
- **路径全部来自命令行**：本件不内置、也不推导任何夹具或冻结集路径（[harness.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/harness.test.mjs) 第 4 节钉住：源码里没有 `conformance/`、`held-out/`、`examples/` 字面量，只 spawn 一个可执行件，只 import `node:` 内置）。R1 的受控运行由 PM/guardian 在自己的调用参数里给路径——本席没有那份的读权限，也不该有（`docs/heldout-freeze.md:43`）。
- 判定口径逐字写在报告的 `caliber` 字段里：按 sorted-dedup 的**码集合**＋退出码，不按诊断条数；`--expect` 没写的步骤只登记，verdict 记 `registered`（登记 ≠ 通过）；ahuav 退出码 2 一律算本轮不成立。
- 夹具模式三件（`--fixture-manifest` / `--fixture-manifest-sha256` / `--fixture-run-record`）缺任意一样直接 exit 2；清单实算哈希与参数不符也 exit 2——不带着不一致去判。给定路径任意一条不在盘上同样 exit 2，先于哈希检查。
- 执行记录是 append-only 的：harness **跑完**才按 `urn:ahua:schema:ledger-view:v0#/$defs/fixture_run_record` 追加本轮结果那一行（`exit_code` / `result` 记真实轮次）；它能过 ahuav 靠的是冻结夹具时调用方已放进记录里的绑定行，本件不自造那一行——自造就成了实现方自己签发受控声明（`docs/ledger-view-spec.md:9`，反向钉见自测第 3 节：空记录时 ahuav 出 `E_LEDGER_VIEW_INVALID`、harness 如实报 fail）。
- 路径**原样透传**给 ahuav，不改写成绝对路径：夹具清单是按调用方给的那条路径字符串登记视图的（`MANIFEST.files` 的键），换写法等于换绑定目标。

## C8 文本层口径

- **判等是 IR 相等，不是字节相等**：§8.4 A5 的 `IR(T′)≡IR(T)` 只比 `graphBase()` 规范化根哈希；字节哈希只用来钉「同图产同文」的确定性。
- 投影器返回前必须读回自己产的文本再对账；写不出去或读回不是同一张图的形状一律 `E_TEXT_UNPROJECTABLE` + JSON 指针（§8.6）。坏图（不合 `ahuair`）拒绝投影。
- 列表产生式至少一项 ⇒「字段在但空数组」不是文本形状（只有 `effect_set {}` 可写）；图级与 stat/budget 条款的 `note` 写不出。
- 名字靠 `binding.json`（键 `种类|名字`）；五种无名字种类与 Grant 只能由它得名，未绑定名字按 `MINT_SCHEME`（`ahua-mint-epoch-v0`）按首现顺序铸造 `*|name`，0 号归图 id。A5 向量因此**随附绑定表**，独立锚＝「公开语料 sha256 + 规范化图根哈希」（PM `m-05382678162d` 第 5(3) 条）。

## 跑法与复算

- 全套自证：`tools/ahuav/tests/` 下共 12 件——`node tools/ahuav/tests/{cli-c1,rules,evidence,c4,c5,c7,view,text,hash-vectors,schema-manifest,harness,integration-smoke}.test.mjs`，2026-12-20 实跑全 exit 0、3082 条断言、0 不一致。本 README 的码数、引用路径与这份测试件清单，由 [cli-c1.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/cli-c1.test.mjs) 末节从 `ahuav codes` 与盘上目录实盘取值比对，不是手抄。
- 夹具重导：`node conformance/dev/ahuav/tools/gen.mjs`（产基图与图/补丁例）→ `gen-ledger` → `gen-secret` → `gen-cand` → `gen-view`（这四批都从 `conformance/dev/ahuav/graph/graph.base.ahuair.json` 取节点）→ `gen-text`（只吃公开语料，基图改动不影响它）；口径与逐批说明在 [conformance/dev/ahuav/README.md](file:///D:/zhipu/nextcoding/ahua-lang/conformance/dev/ahuav/README.md)。
- 单例复算（本席实跑过、exit 0 且四支 NOT_MEASURED 声明齐全）：`node tools/ahuav/ahuav.mjs check --doc ahuair --fixture-mode --fixture-manifest conformance/dev/ahuav/view/case-valid/MANIFEST.json --fixture-manifest-sha256 bd60b114…ccf0 --fixture-run-record conformance/dev/ahuav/view/case-valid/execution-log.jsonl --keys conformance/dev/ahuav/view/keys.json --view conformance/dev/ahuav/view/case-valid/ledger-view.json conformance/dev/ahuav/graph/graph.base.ahuair.json`（完整 argv 记在 `conformance/dev/ahuav/view/CASES.json` 的 `argv` 字段）。

- harness 复算（dev 夹具正例，本席 2026-12-20 实跑 `pass dev-view 步骤 1 个（未判定 0 个），不一致 0 条`、exit 0）：先把执行记录拷一份再跑——harness 会往 `--fixture-run-record` **追加**本轮结果那一行（这条命令跑完那份从 1 行变 2 行），直接指夹具就改了在册件。
  `cp conformance/dev/ahuav/view/case-valid/execution-log.jsonl "$tmp/run.jsonl"`、
  `printf '{"graph":{"codes":[],"exit":0}}' > "$tmp/expect.json"`，再
  `node tools/ahuav/harness.mjs --case dev-view --graph conformance/dev/ahuav/graph/graph.base.ahuair.json --view conformance/dev/ahuav/view/case-valid/ledger-view.json --keys conformance/dev/ahuav/view/keys.json --fixture-mode --fixture-manifest conformance/dev/ahuav/view/case-valid/MANIFEST.json --fixture-manifest-sha256 $(sha256sum conformance/dev/ahuav/view/case-valid/MANIFEST.json | cut -d' ' -f1) --fixture-run-record "$tmp/run.jsonl" --expect "$tmp/expect.json"`。
  `--view` / `--fixture-manifest` 这两条字符串要和清单里的键一致写法（相对仓库根），改了写法就对不上绑定。

## 与 `tools/ahuad` / `tools/runner` 的接口冒烟（PM `m-05382678162d` 第 6c 条）

由 [integration-smoke.test.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/tests/integration-smoke.test.mjs) 实测（51 条断言，2026-12-20 全对）。本席对那两个目录只读：只调它们的 CLI、落盘全在 `mkdtemp`，不 import 也不抄改其代码。

- **生产链路接得上**：ahuad 用四把真钥匙（注册表 / 席位 / 工具 / witness）现签一条链 + 一份 `view_kind: export` 视图，`verify-view` 自验 `ok:true`；同一份视图换成 ahuav 侧注册表与逐行账本后，本层生产模式对它的视图层判定为 0 码（`/entries`、`/attestation`、`/view_digest` 三类全无），视图的 `view_digest` 由本层独立重算相符。三类不成立两侧同拒：改视图条目 → ahuad exit 1 且本层报 `E_LEDGER_VIEW_INVALID /view_digest`；改记录签名 → ahuad exit 1、本层报 `E_LEDGER_SIGNATURE_INVALID /entries/…`；不给 blob 映射 → 本层 exit 1 并逐一出四支 `E_LEDGER_BLOB_UNRESOLVED`（不可评不是通过）。
- **两个接口缺口（不是已兼容）**：① `--keys` 不同形——ahuad 的库是 `指纹 → base64 字符串`（`ahua_keys: 0.1`），本层要 `指纹 → {signer_kind, signer_id, role, public_key}`，身份字段只在链上 `key_event` 里，注册表必须由 `key_event` 现拼；把 ahuad 形状的库直接交给本层，整份视图按 `E_LEDGER_VIEW_INVALID /attestation/key_fingerprint` 拒收（不崩、不放行）。② 账本载体不同形——ahuad 是一条 JSONL，本层读单个 JSON 文档或一目录 `*.ahualedger.json`；把 JSONL 交给 `--ledger` 是 exit 2 的严格 JSON 拒绝。冒烟里那两份适配件是**临时拼装**，未落成工具，正式链路要谁负责须 PM 裁定。
- **夹具/生产的分工是单向的**：ahuad 见 `view_kind: fixture` 一律拒（`tools/ahuad/README.md` 默认处置 10），拒收话术点名「夹具视图只归 ahuav 的显式夹具模式」；同一份 dev 夹具视图在 `--fixture-mode` 下本层仍受控收受。所以**「夹具期不验签」只有 ahuav 一侧的语义**，ahuad 没有夹具模式，也不会有。
- **哈希口径对得上**：同一张图同一个 E1 义务，runner `check` 交付的 `subject_semantic_hash` / `contract_hash` / `interface_closure_hash` / `test_suite_hash` 与本层读取侧复算逐一字节相等（`test_suite_hash` 就是义务点名的那个 blob 摘要，`tools/runner/README.md:38` 的口径）。视图行正是靠这四个字段与账本对，这条不相等就是假门控。
- **没有外部 gate 钩子**：ahuad 源码里 `child_process`/`spawn`/`execFile` 0 处，runner 唯一的 spawn 只跑它自己写进临时工作区的 `suite.ts`。所以第 6b 条的受控编排只能在 shell 层由 PM/guardian 做，本层 CLI 侧没有可挂钩的子进程入口。dev 基图的 blob 只有哈希引用、字节不在可读语料里，runner 对它 fail-closes 为 `E_RUNNER_BLOB_MISSING`——R1 的受控运行必须自带真 blob。
- **冒烟实测出的本层漏口（已修）**：生产模式下 `--view` 原先只在 `checkpoint` / `witness` 两行上调 C3 的绑定判定，视图行所引的**证据记录本身**没过——blob 取不回、记录签名被改都能被视图门放行，是 fail-open（ahuad 的 `verify-view` 一直硬开 blob 校验，`tools/ahuad/cli.ts:406`）。现在 [view.mjs](file:///D:/zhipu/nextcoding/ahua-lang/tools/ahuav/view.mjs) 的生产分支对每条视图行的记录走一遍 `checkLedgerRecord`，有 error 即整行判不成立。夹具模式不受影响（那边 `recById` 为空，四支 NOT_MEASURED 边界照旧）。

## 未做 / 已知缺口（如实登记）

1. C8 的 pj 拒绝侧暂无「改回去」反向钉（现 12 例反向钉全在 pb 读侧）。
2. 0.2/0.3 草案形状的文本投影与往返向量未扩（现只覆盖 0.1 文法）。
3. 上述五类 NOT_MEASURED 项在本层不可闭合，须靠宿主/runner/ahuad 侧证据。
4. harness 只串本层 CLI，不做批次编排：一次一条 case，多例并发、结果归集、对冻结集的批量判定仍归 PM/guardian 的受控环境。
5. 与 ahuad 的 `--keys`／账本载体两处形状缺口（见上一节）只有冒烟里的临时拼装适配，未落成正式适配层，也未定归口。
