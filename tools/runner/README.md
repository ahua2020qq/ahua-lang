# tools/runner — 独立 runner（E1 证据的执行）

> 状态：DRAFT，v0.1.0 · 许可 Apache-2.0 · 作者 `zcode-next-coding-coder`
> 依据：决策方案 v0.2 的 D3（E1 执行、runner 的输入面）、威胁模型的 T-RUNNER 与 §3 的三条硬约束、`schema/ahualedger.schema.json` 的证据负载。测试套件冻结的签名流程（B15）还没有定稿，变异测试没有做；实现在这些地方写下的选择列在"默认处置"一节。
> 这个工具不构成"能力沙箱"。按威胁模型 §3 的口径，它是一组显式的强制点，外加两条如实写明"未强制"的边界。

## 运行

需要 Node 24 或更高版本（原生类型剥离与权限模型，不需要构建步骤）。没有运行时依赖；JCS、严格 JSON、三类哈希与诊断文档的构造直接用 `tools/ahuac` 里冻结的实现。

```bash
node tools/runner/cli.ts <command> [options]
```

| 命令 | 作用 | 标准输出 |
| --- | --- | --- |
| `run --graph <ir.json> --obligation <ulid> --blobs <store> --out <dir> [--blobs-out <dir>] [--timeout-ms <n>] [--output-bytes <n>] [--heap-mb <n>] [--rss-mb <n>] [--min-tests <n>]` | 跑这条义务点名的测试套件，对象是它的目标 Transform 的实现，写出一个新目录 | 运行报告 |
| `check --graph <ir.json> --obligation <ulid> --blobs <store>` | 只核对：套件、实现与依赖在库里，且哈希、字节数与图一致；什么都不跑 | `{"ahua_check": "0.1", …}` |

- `--blobs` 是内容寻址库：一个目录，一个 blob 一个文件，文件名是它的 SHA-256（`blobs/<sha256>`）。套件与实现只从这里取，按图里写的哈希，不从调用方给的任何路径取。
- `--out` 是一个还不存在的目录。`--blobs-out` 是这次运行自己的 blob 去的地方，不给就是 `--out/blobs`。
- 退出码：0 套件通过；1 套件没通过，或这次运行不是证据，或输入被拒；2 用法错误。
- 结果都是 JSON，UTF-8 无 BOM，换行只有 LF，末尾一个 LF。输入被拒时，标准错误是一份诊断文档，形状同 `schema/ahuadiag.schema.json`，`tool.name` 为 `runner`，标准输出为空。

### 上限

| 选项 | 默认 | 取值范围 |
| --- | --- | --- |
| `--timeout-ms` | 60000 | 100–86400000 |
| `--output-bytes` | 1048576 | 1024–268435456 |
| `--heap-mb` | 256 | 16–65536 |
| `--rss-mb` | 1024 | 16–262144 |
| `--min-tests` | 1 | 1–1000000 |

## 一次运行做什么

1. **读图**。找到义务，要求它是 E1、带一个 oracle 套件；它的目标是一个有实现体的 Transform，实现体声明了契约节点。只读这些节点，逐个核对形状；整张图是否合法是 ahuav 的事。三类哈希用 `tools/ahuac` 算出来。
2. **核对套件**。从库里按哈希取套件、实现与实现声明的依赖，逐一核对：字节必须哈希得出名字，字节数必须等于图里写的，一个 blob 至多 10 MiB。这就是 `test_suite_hash` 的校验：套件与它被冻结时的哈希不一样，运行不会开始。被验方交不进套件文件——它没有可以交的入口。库里的套件哈希不出图里的 `test_suite_hash` 时，报的是 `E_TEST_SUITE_HASH_MISMATCH`，那个码与 ahuav 共用（PM 裁定，m-58adb1549dc1）。
3. **落盘**。写一个新的工作目录，里面只有这些文件：`suite.ts`、`subject.ts`（或 `subject.js`）、`dep/<节点 id>.ts`、一个写着 `{"type":"module"}` 的 `package.json`、一个可写的 `scratch/`。
4. **执行**。起一个独立进程跑套件（见下一节）。
5. **落账**。写运行报告、原始日志、环境清单、工具清单，各以内容哈希存进 blob 库，再写出 E1 证据负载，留给 Tester 用 `ahuad` 签名。

`--out` 里有：

| 文件 | 内容 |
| --- | --- |
| `work/` | 套件、实现与依赖，照库里的字节；跑完后留着备查 |
| `blobs/<sha256>` | 原始日志、运行报告（`artifact`）、环境清单、工具清单，四个 blob |
| `artifact.json` | 运行报告的 JCS 字节，与库里的 artifact blob 逐字节相同 |
| `evidence.payload.json` | E1 证据负载，没有三个 `producer_*` 字段 |

## 套件怎么写

套件是一个 ES 模块，TypeScript 或 JavaScript 都行，落成 `suite.ts`。实现按图里的语言落成 `subject.ts` 或 `subject.js`，依赖落成 `dep/<节点 id>.ts` 或 `.js`。套件用 `globalThis.ahua` 上的三个东西：

```ts
import assert from 'node:assert/strict';
import { add } from './subject.ts';
const { test, plan, scratch } = globalThis.ahua;

plan(2);
test('两个数相加', () => { assert.equal(add(1, 2), 3); });
test('异步也行', async () => { assert.equal(await addAsync(1, 2), 3); });
```

- `plan(n)`：这次要跑几个测试。少跑了，这次运行不是证据（套件可能中途退出了）。
- `test(name, body)`：`body` 抛出或返回的 promise 被拒绝，这个测试就失败。
- `scratch`：唯一可写的目录，套件自己的临时文件放这里。
- 断言用 Node 自带的 `node:assert/strict`。

结果三种：`pass`，所有测试通过；`fail`，有测试失败——这也是证据，是失败的证据；`error`，这次运行不是证据（超时、输出超限、内存超限、碰了网络、套件没报告完）。三种都写证据负载：不让一次失败的运行被悄悄重试抹掉。

## 盒子里有什么，没有什么

套件在它自己的进程里跑，Node 带这些开关：`--permission`、`--allow-fs-read=<work>`、`--allow-fs-read=<harness>`、`--allow-fs-write=<work>/scratch`、`--disallow-code-generation-from-strings`、`--max-old-space-size=<堆上限>`，外加 `--import` 预载的 harness（`harness/preload.mjs`）。开关组合写进环境清单，环境清单的哈希进证据（威胁模型 §3 的第 ① 条）。

| 面 | 怎么做 | 性质 |
| --- | --- | --- |
| 读文件 | 只许工作目录与 harness 目录 | 强制（Node 权限模型） |
| 写文件 | 只许 `work/scratch` | 强制（Node 权限模型） |
| 子进程、worker、WASI、原生 addon | 不给开关 | 强制（Node 权限模型） |
| `eval`、`new Function` | `--disallow-code-generation-from-strings` | 强制 |
| 进程数 | 子进程被禁，只有这一个 | 强制 |
| 环境 | 擦净：只留 `SystemRoot`、`WINDIR`、临时目录与家目录（都指向 `scratch`）、`TZ=UTC`、harness 的配置；`NODE_OPTIONS` 与调用方的一切都不传 | 强制 |
| 墙钟 | 到点由 runner 杀进程 | 强制 |
| 输出 | 标准输出与标准错误合成一份日志，到了上限由 runner 杀进程 | 强制 |
| 堆 | `--max-old-space-size` | 强制（V8） |
| 常驻内存 | harness 在进程里看：每个测试结束时、退出时、每 50 ms 采样，超限自行退出 | 只监视，不是边界 |
| CPU 时间 | 没有上限 | 未强制 |
| 网络 | Node 的权限模型不管网络（本机实测：`fetch`、裸 TCP、DNS 都放行）。harness 把公开的网络 API 换成"记一笔、抛错"的函数，`net`、`tls`、`dgram`、`dns`、`http`、`https`、`http2`、`fetch`、`WebSocket` 都换；一次尝试就让这次运行不是证据 | 未强制：绊线，不是边界 |
| 低权用户、容器 | 没有。套件以 runner 自己的系统用户跑 | 未强制 |
| 套件冻结的签名 | 不核验。套件取自库、按图里的哈希，签名流程等 B15 | 未核验 |

两处"未强制"要照实说：harness 与被测代码在同一个进程里，同进程隔离为零，换掉的 API 挡得住走公开 API 的调用，挡不住别的；CPU 时间与常驻内存没有操作系统一级的上限，要靠容器或 cgroup。给了 `--allow-child-process` 的进程不得同时持有敏感的读白名单（第 ② 条），这里根本不给这个开关。没有网络 broker 之前，网络只能说"未强制"（第 ③ 条）。

## 诊断

七个码登记在 `schema/diagnostics.json`，owner 是 `runner`；另有一个码与 ahuav 共用。输入被拒时在标准错误的诊断文档里；运行不是证据时在报告的 `diagnostics` 里。

| 码 | 什么时候 |
| --- | --- |
| `E_RUNNER_INPUT_INVALID` | 图读不了、不是严格 JSON、要读的节点形状不对、义务 id 不是 ULID、`--blobs` 不是目录、`--out` 已存在 |
| `E_RUNNER_BLOB_MISSING` | 图点名的 blob 不在库里 |
| `E_RUNNER_BLOB_MISMATCH` | 实现或依赖在库里的 blob 哈希不出它的名字、字节数与图不符、超过 10 MiB；套件在库里的字节数与图不符，或超过 10 MiB |
| `E_TEST_SUITE_HASH_MISMATCH` | 库里的套件哈希不出图里冻结的 `test_suite_hash`。这个码归 ahuav，runner 与它共用（PM 裁定，m-58adb1549dc1） |
| `E_RUNNER_NOT_EXECUTABLE` | 跑不了：义务不是 E1、套件要变异得分、目标不是带实现的 Transform、blob 在外部库、实现没有导出图里写的入口 |
| `E_RUNNER_LIMIT_EXCEEDED` | 被上限结束：墙钟、输出、常驻内存 |
| `E_RUNNER_SANDBOX_VIOLATION` | 套件或实现碰了网络 |
| `E_RUNNER_SUITE_ABORTED` | 套件没报告、以非零退出码结束、`process.exit` 提前走了、少跑了声明的测试、跑的少于最少要求数 |

## 报告与证据

报告写明：义务、目标、契约三个 id；三个哈希；`test_suite_hash`；实现与依赖的 blob；结果与原因；每个测试的成败与耗时；每一次网络尝试；每个上限的限额、用量、是否强制；盒子的每一面；退出码与信号；四个 blob 的哈希。

E1 证据负载是等级 `level` 加 D3 点名的十四个字段：`schema_version`、`subject_semantic_hash`、`obligation_id`、`contract_hash`、`interface_closure_hash`、`test_suite_hash`、`dataset_hash`（64 个 0）、`environment_components`、`tool_versions`、`result`、`raw_log_blob_hash`、`artifact_blob_hash`、`timestamp`、`nonce`。runner 不知道谁在跑它，所以不写 `producer_key_fingerprint`、`producer_role`、`producer_seat`：Tester 用 `ahuad append --kind evidence` 签名时，`ahuad` 从签名钥匙在注册表里的条目补上这三个字段。把 `--out/blobs` 里的四个 blob 与库里的套件放到同一个 blob 库，`ahuad verify` 就能取回它们。

## 默认处置（B15 等定稿前，定稿时逐条复核）

1. **`contract_hash` 是目标 Transform 所声明契约节点的 `semantic_hash`**。规范只说证据绑定"契约版本"，没有给公式。
2. **套件的格式是这里定的**：ES 模块、`globalThis.ahua` 上的 `test`/`plan`/`scratch`、`subject.*` 与 `dep/<id>.*` 的落地路径。规范没有定套件长什么样。
3. **变异测试没有做**。`oracle: false` 的义务（要 `mutation_score_min`）拒跑；`mutation_score` 恒为 `null`。
4. **外部库不取**。`blob_ref.external_url` 存在就拒跑：取外部 blob 要联网，runner 不联网。
5. **碰网络就是 `error`**，哪怕测试都过了。
6. **`fail` 与 `error` 也写证据负载**（`result` 如实写），一次失败的运行不会被悄悄重试抹掉；要不要把它们记进账本，由 Tester 决定。
7. **环境清单带 node 可执行文件的哈希**（读得到时），版本字符串之外再钉一层。
8. **默认上限**：墙钟 60 秒、输出 1 MiB、堆 256 MiB、常驻内存 1024 MiB、至少 1 个测试。
9. **依赖按 `depends` 取**，不做宿主静态 import 图（D7）；实现引用依赖的路径是约定，引错了就是模块找不到，结果是 `error`。

## 没有做的

- 变异测试与变异得分；低权用户与容器；CPU 时间上限；网络 broker；套件冻结签名的核验（B15）；规则 15 里证据与目标图的逐字段比较（那是门控的事，由 ahuav 读视图时做）；宿主静态 import 图。

## 测试

```bash
node --test tools/runner/tests/runner.test.ts
```

10 个测试，不需要任何依赖，每次约半分钟（多数是起命令行的开销，另有三个故意跑满上限的套件）。覆盖：通过的运行写出的证据负载过 `ahuad` 的形状校验；失败的套件；带依赖的实现；套件与实现对不上哈希、不在库里、字节数不符；九种跑不了的义务与入口缺失；墙钟、输出、常驻内存三个上限；网络尝试；子进程、越界读写、字符串生成代码被 Node 拒绝与环境被擦净；五种没报告完的套件；用法错误、输出目录不覆盖、读不了的输入。

把有 ajv 的 `node_modules` 放到 `NODE_PATH` 上，另有一个测试不再跳过：夹具图合 `schema/ahuair.schema.json`，每份拒绝文档与报告里的诊断合 `schema/ahuadiag.schema.json`，发出的每个码都登记给了 `runner`，或按裁定与 ahuav 共用。没有 ajv 时它跳过并说明原因。

2026-12-20 00:50 实测：10/10 通过，连跑两轮结果相同；不给 ajv 时 9 个通过、1 个跳过。七个 `runner` 码与共用的那一个码每个都至少被测试触发过一次。`tsc --noEmit -p tools/runner/tsconfig.json` 无报错。
