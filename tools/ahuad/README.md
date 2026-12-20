# tools/ahuad — 签名、只追加的账本（参考实现）

> 状态：DRAFT，v0.1.0 · 许可 Apache-2.0 · 作者 `zcode-next-coding-coder`
> 规范是 `schema/ahualedger.schema.json`、`schema/ledger-view.schema.json` 与 `schema/README.md` 的规则 13–25，都是 v0 草案。本目录是它们的参考实现。两者不一致时以规范为准，并修实现。
> 写入模型（B13）与密钥生命周期（B14）还没有定稿。实现在这两处写下的选择列在下面"默认处置"一节，定稿时逐条复核。定稿并验收之前，本工具不构成"抗整体重写"或"已验证独立性"的保证。

## 运行

需要 Node 24 或更高版本（原生类型剥离，不需要构建步骤）。没有运行时依赖。JCS、严格 JSON 解析与诊断文档的构造直接用 `tools/ahuac/src/` 里冻结的实现。

```bash
node tools/ahuad/cli.ts <command> [options]
```

| 命令 | 作用 | 标准输出 |
| --- | --- | --- |
| `keygen --out <key.json>` | 生成一把 Ed25519 私钥，写进一个新文件 | `{"key_fingerprint": …, "public_key": {JWK}}` |
| `key-add --keys <keys.json> --key <k>` | 把一把公钥放进公钥库 | `{"key_fingerprint": …, "keys": <库里的钥匙数>}` |
| `append --ledger <l.jsonl> --kind <kind> --payload <p.json> --key <k> [--key <k>…] --trust <t.json> --keys <keys.json> [--blobs <dir>] [--subject-key <k>] [--id <ulid>] [--out <file>]` | 给负载签名，把记录接到链尾 | `{"seq": …, "id": …, "record_digest": …, "entry_hash": …}` |
| `checkpoint --ledger <l.jsonl> --key <k> --trust <t.json> --keys <keys.json> [--blobs <dir>] [--out <file>]` | 对到此为止的整条链签一个检查点 | 同上 |
| `witness --ledger <l.jsonl> --checkpoint <hash> --domain <d> --key <k> --trust <t.json> --keys <keys.json> [--anchor <ref>] [--blobs <dir>] [--out <file>]` | 以独立信任域的身份确认一个检查点 | 同上 |
| `verify --ledger <l.jsonl> --trust <t.json> --keys <keys.json> [--blobs <dir>] [--checkpoint <hash>] [--now <ms>] [--out <report.json>]` | 核对链、签名、注册表与门控所指的检查点 | 报告（见下），或写入 `--out` |
| `export --ledger <l.jsonl> --trust <t.json> --keys <keys.json> --blobs <dir> --checkpoint <hash> --key <k> [--out <view.json>]` | 写出某个检查点上的导出视图 | 视图（JCS，末尾一个 LF） |
| `verify-view --view <v.json> --ledger <l.jsonl> --trust <t.json> --keys <keys.json> [--blobs <dir>]` | 拿一份导出视图对照它所说的那条链 | `{"ahua_ledger_view": "0.1", "ok": true, …}` |

- 结果都是 JSON，UTF-8 无 BOM，换行只有 LF，末尾一个 LF。
- 被拒绝时，标准错误输出一份诊断文档，形状同 `schema/ahuadiag.schema.json`，`tool.name` 为 `ahuad`，`base` 是链完整时的链头 `entry_hash`，否则是 64 个 0；`node` 是记录的 id，文件级的问题 `path` 写 `/offset/<n>`。标准输出为空。
- 退出码：0 通过；1 被拒绝；2 用法错误。
- `--key` 读 JWK 或 PEM 文件：私钥用来签，公钥用来入库。私钥只读进内存，不写标准输出、标准错误和账本。
- `--out` 写一个新文件；已经存在的文件不会被覆盖（`E_LEDGER_MALFORMED`）。对 `append`、`checkpoint`、`witness`，`--out` 写出整条带新记录的账本，原账本不动；不给 `--out` 就在原账本末尾追加一行。

## 账本

一行一条记录（JSONL），五种：`evidence`（证据）、`transition`（状态转移）、`checkpoint`（签名检查点）、`witness`（独立信任域的确认）、`key_event`（密钥的注册、吊销、轮换）。形状由 `schema/ahualedger.schema.json` 定，本实现逐字段核对，并让测试拿 ajv 交叉核对（见"测试"）。

三个摘要各有各的覆盖范围（规则 13）：

- `payload_digest = SHA-256(JCS(payload))`
- `record_digest = SHA-256(JCS({ahua_ledger, seq, prev_hash, id, kind, payload_digest}))`，只含这六个字段
- `entry_hash = SHA-256(JCS(去掉 entry_hash 的整条记录))`，所以盖住了全部签名

首行的 `prev_hash` 是 64 个 0，其余行等于上一行的 `entry_hash`。

签名是 Ed25519（`node:crypto`），对 `record_digest` 的 32 字节原始值签，值是 64 字节的标准 base64。密钥指纹是 32 字节原始公钥的 SHA-256，写成 64 位小写十六进制。

## 三样外部输入

**信任文件**（`--trust`）：链开始说话之前先信谁，以及策略。

```json
{
  "ahua_trust": "0.1",
  "registry_keys": ["<指纹>"],
  "boss": ["<指纹>"],
  "wardens": ["<指纹>"],
  "writer_domain": "ledger.example",
  "witness_domains": ["witness.example"],
  "checkpoint_period_ms": 3600000
}
```

字段一个不多一个不少。`registry_keys` 是唯一能签 `key_event` 的钥匙；`boss` 与 `wardens` 是两个人类职位；`writer_domain` 是写入方的信任域，witness 不得来自它，也不得出现在 `witness_domains` 里；`checkpoint_period_ms` 是检查点最多多旧。一把钥匙只能出现在一处：老板不是 Warden，两者都不替注册表签名。

**公钥库**（`--keys`）：`{"ahua_keys": "0.1", "keys": {"<指纹>": "<32 字节原始公钥的 base64>"}}`。指纹在链上，公钥不在，所以公钥放在链边。每把公钥必须哈希得出它的名字。`key-add` 往里加；`append` 一条 `register` 或 `rotate` 时，`--subject-key` 给出新公钥，它必须哈希得出负载里写的指纹，入库与追加同时做成。文件按指纹排序，所以重复写结果一样。文件不存在时当作空库。

**blob 库**（`--blobs`）：一个目录，每个 blob 一个文件，文件名就是它的摘要。证据点名的环境清单与工具清单必须能读成严格 JSON、是非空的扁平对象（值只有字符串和非负整数）、是 NFC 的。

## 写入

`append`、`checkpoint`、`witness` 走同一条路，哪一步不过就不写：

1. 读账本。有一行不是严格 JSON 或不是一条记录，报 `E_LEDGER_MALFORMED`，到此为止。（`append` 的账本文件可以不存在，从第一行写起。）
2. 先验证整条账本。有任何一条**不是门控类**的发现，拒绝。
3. 组记录。负载的形状先核对；每个签名的种类、id、角色都从注册表里抄，不信调用方；注册表不认识的钥匙、还没生效的钥匙、已吊销的钥匙，不能签；最后整条记录再过一遍形状，例外豁免只带一份签名的记录在这里就被拒。
4. 给了 blob 库时，证据记录点名的四个 blob 此刻必须都在、都对得上，否则不写这条证据。
5. 把"旧账本加新记录"整条再验证一次。有任何一条不是门控类的发现，拒绝。
6. 写一次。

`checkpoint` 的负载由工具从链上算：`head_seq`、`head_hash` 是最后一行的序号与 `entry_hash`，`count` 等于 `head_seq`（单写者，一行一条），时间取当前时间与最后一行时间中较晚的，`nonce` 现取。空账本上签不了检查点。`witness` 的 `--checkpoint` 必须是这条链上某个检查点的 `entry_hash`，`checkpoint_id`、`checkpoint_seq`、`checkpoint_hash` 由工具填，时间不早于该检查点。

证据负载可以不写 `producer_key_fingerprint`、`producer_role`、`producer_seat` 这三个字段：用一把 `--key` 签名时，它们从这把钥匙在注册表里的条目补上。`tools/runner` 写出的证据负载就是这样。只写了其中一两个，照旧由形状核对拒绝。

**门控类发现**让门关上，却不让账本不能写。它们是：门控所指的检查点还没有有效的 witness；检查点过期；某个豁免已过期、在检查点处仍生效；某条证据的 blob 取不回。这样的账本上什么都过不了门，但链本身是完整的，witness、下一个检查点、下一条记录都写得进去。否则一个还没被 witness 的检查点会把账本永远卡死。`verify` 对任何发现都退出 1。

## 验证

`verify` 按这个次序读一条链，哪一步发现什么就报什么：

- **结构（规则 10、13）**：每行严格 JSON、UTF-8、无 BOM、无 CR、NFC，形状是一条记录；`seq` 从 1 起连续；`prev_hash` 接上一行；三个摘要重算一致。任何一行不过，只报结构类的发现，后面的不读。
- **注册表（规则 21）**：`key_event` 按链的次序逐条落到注册表上。每条由注册表钥匙签；`register` 不给同一席第二把钥匙、不重复登记一把钥匙、`human` 只有 boss 与 warden 两个职位；`rotate` 换的是钥匙而不是持有人，被换下的钥匙同时以 `rotation` 吊销。
- **签名（规则 14）**：每份签名用公钥库里对应的公钥对 `record_digest` 验签；钥匙已注册、在记录那一行已经算数、在链上到那一行为止没有被吊销；签名自报的种类、id、角色与注册表一致；负载点名的签发人（`producer_`、`actor_`、`issuer_`、`witness_`、`registrar_key_fingerprint`）在签名者之中；负载自报的角色与席位与注册表一致。
- **时间（规则 16）**：`timestamp`、`effective_at`、豁免的 `expires_at` 沿链不倒退；检查点不早于它覆盖的那一行；witness 不早于它说看见的检查点。
- **重放与 blob（规则 15）**：`nonce` 只写一次，证据里写第二次是 `E_EVIDENCE_REPLAY`；证据点名的四个 blob 取回并重算。
- **检查点（规则 17）**：`head_hash` 是 `head_seq` 那一行的 `entry_hash`，`count` 等于 `head_seq`，不覆盖自己，覆盖的头不回退，两个检查点对同一个头说法一致，签发者是注册表里的 `tool` 钥匙。过期见下。
- **witness（规则 18）**：所指的检查点在链上、在 witness 之前；`checkpoint_seq`、`checkpoint_hash` 是那个检查点的；`domain` 在清单里、不是写入方自己的域；签名的钥匙是为这个域注册的 `witness` 钥匙。
- **转移与豁免（规则 19、20）**：见下。
- **compromise（规则 21）**：见下。

**门控所指的检查点**是 `--checkpoint` 点名的那一个，没点名就是最后一个。没有 witness、过期、豁免过期这三件事只在它上面判，不在移动的链头上判。

报告的字段：`ahua_ledger`、`ok`（没有任何发现才是 true）、`records`、`head_seq`、`head_hash`、`blobs_checked`、`checkpoint`（`null`，或 `{seq, head_seq, head_hash, count, entry_hash, timestamp, witnessed_by, stale}`）、`subjects`（每个主体到检查点为止的状态）、`evidence`（每条证据一行：`id`、`seq`、`level`、`obligation_id`、`state`、`included`）。`witnessed_by` 只列自身没有发现的 witness。账本里一个检查点都没有时，`checkpoint` 是 `null`，`subjects` 与 `evidence` 读到链头——那里没有任何东西被 witness 过。有发现又写了 `--out`，发现也在报告文件里，退出码仍是 1。

**过期**：从检查点的时间起，超过 `checkpoint_period_ms` 还没有下一个检查点，就 fail-closed。对最后一个检查点，看账本最后一行的时间，给了 `--now` 再看读者的时钟；点名一个较早的检查点，看下一个检查点来得多晚。`verify` 默认拿墙钟当读者的时钟（问的是"现在能不能放行"），`--now` 可以钉住它；`export` 与 `verify-view` 不看墙钟（视图说的是那个检查点上的事）。

**转移**只走 `spec/0.2-draft.md` §8 的表：`from_state` 必须是主体当前的状态，发起者的角色按表，该回避的回避（测试者不是提议者，评审者不是提议者或测试者，核实者不是前三人），该引用的引用。被引用的证据必须在这行之前、此刻仍有效（没被撤销或取代，也没因 compromise 作废），等级与结果合乎这一步；满足义务的证据必须是这个义务自己的。豁免必须带晚于记录本身的到期日；`exception` 豁免按注册表解析签名者，必须既有老板的钥匙又有一个人 Warden 的钥匙。改动的状态与边是规范定的；义务、反例、证据的边是默认处置（见下）。

**compromise**：一把钥匙以 `compromise` 为由被吊销后，它签的、时间不早于 `effective_at` 的证据转为 `revoked`；吊销上了链以后，再引用这些证据的转移报 `E_EVIDENCE_REVOKED`。其他理由的吊销不影响此前的证据。被吊销的钥匙在链上到那一行为止不能再签，报 `E_LEDGER_KEY_REVOKED`。

## 导出视图（规则 22–25）

`export`：账本必须在点名的检查点上验证通过（blob 必须给），签发视图的钥匙必须是注册表里的 `tool` 钥匙。视图是 `schema/ledger-view.schema.json` 的 `export` 视图：检查点覆盖的每条证据一个条目，带上它在检查点处的状态，`inclusion` 写检查点与行号；`view_digest = SHA-256(JCS({view_format_version, view_kind, checkpoint_hash, entries}))`；`attestation.sig` 是对 `SHA-256(JCS({view_format_version, checkpoint_hash, view_digest}))` 的 Ed25519 签名，128 位十六进制。

`verify-view`：形状对；`view_digest` 重算一致；只收 `export` 视图；视图所说的那条链在这个检查点上验证通过；attestation 验签通过，且签它的钥匙是 `tool` 钥匙；每个证据条目按 `inclusion.seq` 对照链上那一条，逐字段一致，状态是该检查点上的状态，签名者一致；没有哪个条目出现两次。视图里出现 `suite-freeze` 或 `state-transition` 条目也拒绝（路径 `/entries/<i>/kind`）：这两种是夹具视图声明的条目，v0 的导出视图不带。任何一步不过，整份视图拒绝。

## 诊断

十五个码都登记在 `schema/diagnostics.json`，owner 是 `ahuad`。

| 码 | 什么时候 |
| --- | --- |
| `E_LEDGER_MALFORMED` | 输入不是它应该是的样子：账本有一行不是严格 JSON 或不是一条记录；信任文件、公钥库、钥匙文件、负载形状不对；证据之外 `nonce` 重复；要写的新文件已经存在 |
| `E_LEDGER_CHAIN_BROKEN` | `seq` 不连续、`prev_hash` 接不上、三个摘要有一个对不上 |
| `E_LEDGER_SIGNATURE_INVALID` | 签名验不过、一把钥匙签了同一条记录两次、点名的签发人不在签名者之中 |
| `E_LEDGER_KEY_UNREGISTERED` | 钥匙不在注册表、公钥库里没有它的公钥、在那一行还没算数，或签名与负载自报的种类、id、角色、席位与注册表不符 |
| `E_LEDGER_KEY_REVOKED` | 记录由一把链上已经吊销的钥匙签 |
| `E_LEDGER_KEY_EVENT_INVALID` | `key_event` 不是一次合法的注册表变更 |
| `E_LEDGER_TIME_INVALID` | 时间沿链倒退、检查点早于它覆盖的行、witness 早于它的检查点 |
| `E_LEDGER_BLOB_UNRESOLVED` | 证据点名的 blob 取不回、读不了、哈希对不上，或清单不是扁平对象（门控类） |
| `E_EVIDENCE_REPLAY` | 证据的 `nonce` 重复；为别的义务做的证据被拿来满足这个义务；视图里同一条证据出现两次 |
| `E_EVIDENCE_REVOKED` | 转移引用的证据已被撤销、取代，或因 compromise 作废 |
| `E_LEDGER_TRANSITION_INVALID` | 转移不在表里、不从当前状态出发、发起者不对、该引用的没引用或引用错了 |
| `E_LEDGER_WAIVER_FORBIDDEN` | 例外豁免缺老板或人 Warden 的钥匙、到期日不晚于记录、已过期却在检查点处仍生效（后者是门控类） |
| `E_LEDGER_CHECKPOINT_INVALID` | 检查点说得与链不一样、分叉、不是 `tool` 钥匙签的、不是门控所指的那一个、过期（门控类） |
| `E_LEDGER_WITNESS_INVALID` | 门控所指的检查点没有有效的 witness（门控类），或一条 witness 记录说得不对 |
| `E_LEDGER_VIEW_INVALID` | 一份视图被整体拒绝 |

## 默认处置（B13、B14 定稿前，定稿时逐条复核）

1. **单写者**：一行一条记录，检查点的 `count` 等于 `head_seq`。
2. **门控类发现不阻塞写入**，见"写入"。
3. **过期怎么判**：见"验证"。读者时钟是一个显式的选项，不是藏在实现里的 `Date.now()`。
4. **吊销按链的次序生效**：吊销一旦上链，那把钥匙就再也不能签，不论 `effective_at` 写的是什么时候；`effective_at` 只用来定规则 21 里哪些证据随之作废。这样一次 compromise 之后账本还能验证通过，只是证据被标记为 `revoked`。按另一种读法（记录时间不早于 `effective_at` 就算用了被吊销的钥匙），这些记录本身就是发现，账本从此永远过不了门。
5. **义务、反例、证据的转移边**。规范 §8 只定了改动的表，这三类主体的边是这里写下的：义务 `open → satisfied`（引用证据）`→ open`，`open → waived → open`；反例 `open → refuted_by`（引用证据）`→ open`，`open → waived_by → open`；证据 `valid → revoked`，`valid → superseded`（引用取代它的证据）。任何已注册的钥匙都可以发起这些转移。
6. **人类密钥**只有 boss 与 warden 两个职位，由信任文件给出；链上的 `register` 对 `human` 只认这两个职位。
7. **检查点由 `tool` 钥匙签发**，witness 必须在检查点之后，`anchor` 是 1–512 个 UTF-16 单元的自由文本，只记录、不解析、不核验。
8. **义务的依据事后作废**：义务靠某条证据满足，那条证据后来因 compromise 变成 `revoked`，报告里证据行是 `revoked`，义务的状态仍是转移记录写的 `satisfied`。ahuad 不替任何人改写主体状态；读取方按规则 25 只计 `valid` 的证据行。
9. **不给 blob 库**时，写命令不看 blob；`verify` 把每条证据都报为 unresolved，fail-closed。
10. **夹具视图**（`view_kind: fixture`）ahuad 一律拒绝，那是 ahuav 在显式夹具模式下的事。夹具视图另可带两种条目：`suite-freeze`（哪个义务的套件被谁冻结）与 `state-transition`（哪个主体被谁从什么状态移到什么状态；`from_state`、`to_state` 必须是 `subject_kind` 那一组状态名，大小写敏感）。视图的形状检查（`src/view.ts` 的 `viewProblems`）认这两种条目，与 schema 一致；`evidence_refs` 写本视图里证据条目的 `id`，它指不指得到由读夹具视图的一方核对；`waiver` 不投影，v3 的转移只用 `open` 与 `refuted_by`。

## 没有做的

- 按风险分级的签署数（规则 19 的"签署数"）：只有 schema 的"至少一份签名"与例外豁免的两份。
- 多写者、写入方之间的合并、账本文件的并发锁：单写者是前提。
- 外部锚定（`anchor`）的核验；"两条链的检查点互相矛盾"只在一条链内判（两个检查点对同一个头说法不一）。
- 规则 15 里"证据与当前目标逐一相等"：ahuad 只核对自己的链（义务是否对得上、blob 是否取回），与目标图比是门控的事，由 ahuav 读视图时做。义务引用数据集时 `dataset_hash` 不得为 0，同理没有做。
- E1 测试套件冻结的签名流程（B15）。

## 测试

```bash
node --test tools/ahuad/tests/ledger.test.ts tools/ahuad/tests/gate.test.ts
```

23 个测试，不需要任何依赖。`tests/world.ts` 用固定的钥匙、固定的时钟和按序的 id 搭账本，每次跑出来的账本逐字节相同，命令行测试拿它和逐条 `append` 的结果对照。覆盖：三个摘要、记录形状、哈希链、签名与注册表、时间、blob、重放、检查点与 witness、转移表、豁免、compromise、门控与过期、导出视图、`suite-freeze` 与 `state-transition` 两种夹具条目的形状（状态名与账本状态集逐字相等）和导出视图对它们的拒绝，以及命令行从空账本到验证通过、导出、读回的全程。

把有 ajv 的 `node_modules` 放到 `NODE_PATH` 上，另有三个测试不再跳过：记录的形状与 `schema/ahualedger.schema.json` 在原记录和 2000 次随机改动上一致（另有例外豁免签名的七种删减），导出视图的形状与 `schema/ledger-view.schema.json` 在 1500 次随机改动上一致，带 `suite-freeze`、`state-transition` 条目的夹具视图另在 22 个定点样例和 3000 次随机改动上一致；命令行测试打印的每份诊断文档也拿 `schema/ahuadiag.schema.json` 核对（发出的每个码都登记给了 `ahuad`，这一步不需要 ajv）。没有 ajv 时那三个测试跳过并说明原因。

2026-12-20 14:43 实测：23/23 通过，仓库与落盘前的预演副本各跑一次，结果相同；不给 ajv 时 20 个通过、3 个跳过。十五个 `ahuad` 码每个都至少被测试触发过一次。`tsc --noEmit -p tools/ahuad/tsconfig.json` 无报错。
