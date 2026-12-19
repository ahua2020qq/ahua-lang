# held-out 冻结前仓库清点（时序证据，k3 T13 P0-1）

- 时间：2026-12-19 16:49 CST
- 目的：记录 held-out 门禁夹具冻结前，仓库中不存在任何门禁实现代码（`tools/ahuav`、`tools/ahuac`、`tools/ahuad`、`tools/runner` 均不存在）。
- 现有 `tools/checks/`：qoder 的 dev 检查器/探索探针（不参与门禁，不属门禁实现）。
- 现有 `examples/schema-v0/`、`schema/`：规范与样例（zcode schema v0），不属门禁实现。

## 目录存在性

- `tools/ahuav`：不存在
- `tools/ahuac`：不存在
- `tools/ahuad`：不存在
- `tools/runner`：不存在

## 现有文件清点（非 .git）

| 文件 | bytes | sha256 |
| --- | ---: | --- |
| `CHANGELOG.md` | 518 | `ab30428646f726082e21be363729bf2e336313978cfd6932671c3067e1529313` |
| `DCO` | 1365 | `dac2b0a921aaf4bcaf484dc082fbea072398bedecf5f1d4dcce7e122bbe5d2d5` |
| `LICENSE` | 11357 | `c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4` |
| `LICENSE-SPEC` | 18793 | `fb9c771f605b914308573653996bce056092e7a104e6ff0ff3cf9c8293f0dc78` |
| `README.md` | 4336 | `7712a5ce0ac6782b80acba967df12b9e990937e4dad19274656b9eb81183701b` |
| `ROADMAP.md` | 2286 | `7a8b2e356ce13a76f590de01b763f664692001c5ecc7ac2e7589cd8bfab58159` |
| `SECURITY.md` | 1136 | `39f490004f95b62492380e43c47cf48f621a23b65a23af522245ee22a0fa40db` |
| `decisions.jsonl` | 13027 | `f467d7c1dd58c1aed5a88f38c901ff579bf499fe876053249346fed641c24cf7` |
| `agents/roles.md` | 4756 | `3dc05701906ed64b96933c5a180db864f1d1236ec675e330734189077f0893b7` |
| `attacks/README.md` | 289 | `9dacb29cb1dce5c8d31fa4f35523af4d6e2a3ee3f932472d48d3ccdda0322d03` |
| `benchmarks/README.md` | 247 | `4b058b3bf52d8fda69de9a137739eb0af287166e21b8aa0c023a9fe6f4f8e219` |
| `blobs/README.md` | 226 | `4f9c4ce104e0b852694682b8b2269893c80a022df159ade8926ac69ca72e924b` |
| `conformance/README.md` | 329 | `3268aca1a8b6ab89c8bf0ede9ef7ef3f08733cd815fe8340cbf9e894135cff20` |
| `conformance/held-out/DESIGN.draft.md` | 8729 | `0ba66a02c21e57ced3b937b4b0a627e0a5cdf91af2e6eeaa5e0a6ec53aa97319` |
| `docs/boss-decisions.md` | 1603 | `09b97b82f538004099a2ea7edb5ff14029b7299a501d79a0eb26881dc3598b40` |
| `docs/decision-plan-v0.2.md` | 53546 | `b3e79d4fea2237f68e78bb8acdf0d39eed6e12339ce1977fbc42f494935e9901` |
| `docs/decision-v0.2-addenda.md` | 4242 | `9833474ea720d0e9688e531af9bc018b74bfca7c0a2d5aef4e97b00a65891c61` |
| `docs/enforcement-matrix.md` | 17285 | `86801d1051e0eeec11459e4d18d31d6a3786d81fb6e7e9324645daacc2e6cd9f` |
| `docs/evidence-model.md` | 3743 | `d4a04b6d16d794c4bb15f29864acdcaa87d691b2aabf4ba40d25a57fc72c485f` |
| `docs/file-hashes-20261219.md` | 11948 | `dfcb6104dbbea64182c81442cef26a31647b95ee7957fa35fc4b0c6a1d2c44f9` |
| `docs/incident-20261219-phantom-message.md` | 1306 | `fe2ddd57e642006d1d41aee0c5fa549ec3cce1356fbc0933a5642863aac2352f` |
| `docs/k3-review-notes.md` | 13315 | `42a812d7c8b65f858dfd0e7f31357fadd59dcf1f934c40c8f93d8506428b8ecd` |
| `docs/name-search-initial.md` | 2326 | `50f1766f2c42762c222fa674adf7be0f809762e2de56a60657ec173749f96f70` |
| `docs/preregistration-freeze.md` | 1106 | `e5e1350dcf36e65de3f757033bcbd9363618e687de2f45e79f1aca2d9766c55c` |
| `docs/preregistration-impl-notes.md` | 2423 | `0c5f7cd6d90e8ce6af9254508ccde66c93043a12343bcf835fd08768d790bf15` |
| `docs/preregistration.md` | 12016 | `f784a4e931ff3ec58dbb502f8892c58535d50ce3dcff51552fbd8dc5d4866b2b` |
| `docs/tasks.md` | 5586 | `6439ce0e09e7aa7dd006dd2a5189c023cde5177be5ae57c18e2afd4e6617ea6f` |
| `docs/threat-model.md` | 6902 | `c5f34c3692295ffdd0cbdd5ce147390cc865cb4da59ceb3ae8970c9fb906eebe` |
| `drafts/README.md` | 129 | `ae27600da271c35ca93abb8487b6e3e0ac675ff3b19fe8ef0e3ce378fca9c26c` |
| `examples/README.md` | 156 | `204695d29d0c3ecdea54a2950c83c9dbb995bf092ba6bf0c0462f0eb99fdbec5` |
| `examples/schema-v0/MANIFEST.json` | 4946 | `6f676ea346b4f9d7a08f0dbc79eec15d85975264529bd7f28043365d01acf2e9` |
| `examples/schema-v0/SHA256SUMS` | 2894 | `7a96146eddbbd1b15f29910f6e66668c3758a4ec01e91b335382f2bb6c4ff02c` |
| `examples/schema-v0/context.invalid-ledger-state-copied-to-node.ahuacontext.json` | 2818 | `73455f1b82e44d7769a9f5c6039a07badb7198ee943070000a05f85c71d161b3` |
| `examples/schema-v0/context.invalid-unknown-field.ahuacontext.json` | 5423 | `0d4ff66487863f3c6d7722821eb225dd930b671368dc94da124509b40ac62bde` |
| `examples/schema-v0/context.valid-incomplete-closure.ahuacontext.json` | 5385 | `429654772deb1afef0d3c2235ad8cedd961da9d3a06bb1dae18563d3a348c6b1` |
| `examples/schema-v0/context.valid.ahuacontext.json` | 5380 | `2ed6fb88c39c59a38325c8b7b806df1e4da4da83c47fe3a1057d4b52931456e3` |
| `examples/schema-v0/diag.invalid-hint-with-patch.ahuadiag.json` | 1441 | `796139be7096b98dc7d896da519f1a3032c2363add2645cd3f8cc68a4b088aa2` |
| `examples/schema-v0/diag.invalid-lowercase-code.ahuadiag.json` | 525 | `07a8ad5d4a4f90c7fe1ff9c0354238408f02e7c95758abba50b169a23fd4c5a0` |
| `examples/schema-v0/diag.invalid-unverified-fix.ahuadiag.json` | 1451 | `d4691f87054a3d19b6be19e197b43c356de64e27d9322b7c5b5f92cea6f1c6e4` |
| `examples/schema-v0/diag.valid-empty.ahuadiag.json` | 185 | `cb0060ab437a1e78f789ebf811fd079c104c3be2bad33549bb5a88503d28744a` |
| `examples/schema-v0/diag.valid.ahuadiag.json` | 2644 | `e77d2663f9ab6f538263259594713f71702062356f9d85e8de8925bb86c053b9` |
| `examples/schema-v0/graph.invalid-baseline-with-fallback.ahuair.json` | 2475 | `188bee2c5a5a0420a06ccb420b09959b2d1c9ddb2e2fb1715dcf71ab73ccfdd0` |
| `examples/schema-v0/graph.invalid-blob-over-limit.ahuair.json` | 2211 | `24d2c1bf82a75a497817a8362a1c138d8e2b6dbbf9e1c499d6d4189a65cff2bd` |
| `examples/schema-v0/graph.invalid-e1-without-oracle-or-mutation.ahuair.json` | 987 | `6a7a418d4743ecf908eab049394057d121c91023085c3d067a4d8a9107fa8746` |
| `examples/schema-v0/graph.invalid-evidence-node.ahuair.json` | 792 | `5a48087a17fd49ad7342be78ac033a43c229aa9240c83c2ca1690b46fac40e8d` |
| `examples/schema-v0/graph.invalid-fact-field.ahuair.json` | 2234 | `87a2d5d7b8ce1eb62c5a1726f955fae6bf10fb932cd1cc7f757fda847094f95f` |
| `examples/schema-v0/graph.invalid-lowercase-ulid.ahuair.json` | 991 | `a5f9de9f57d9b6940d79cb6097c4f0e6a899b0e5896ce349265fd023bf9b12c0` |
| `examples/schema-v0/graph.invalid-nonbaseline-without-fallback.ahuair.json` | 2513 | `b47fbad7e5aa5d8f10970fabbf83d07d59b8eac4bd6eb10d036fad6ccdf96b30` |
| `examples/schema-v0/graph.invalid-self-reported-provenance.ahuair.json` | 2274 | `5bcdda17dd01780ae18c172cb219b52e22cb76250dc4970bf0846b255a0fd56e` |
| `examples/schema-v0/graph.invalid-string-constraint.ahuair.json` | 1093 | `f49bec5524052f146d871470b0770c27086f8da52b1d03dbbd92e43d727b3f6c` |
| `examples/schema-v0/graph.valid-execution-graph.ahuair.json` | 7192 | `4ef4a58965d0051c8b434323e5ca508f737a7b564858bf4f49e8c346e50aaeec` |
| `examples/schema-v0/graph.valid.ahuair.json` | 6576 | `e8e2237ffdce508573484d595f68bddca8cab5a44ed859d41e3be817e87b5766` |
| `examples/schema-v0/patch.invalid-bad-base.ahuapatch.json` | 690 | `868473038fa700a2780a0c6ea5ca2ebb520ea92d43a2a849b403206af632c768` |
| `examples/schema-v0/patch.invalid-fact-in-new-node.ahuapatch.json` | 1948 | `083ac33c986f061527b9d71dfe9b8a254b15ad9c7173ceea77dabfdba91c2ced` |
| `examples/schema-v0/patch.invalid-governance-op.ahuapatch.json` | 631 | `0ce5f372b46a4750dc0ec4eae8c4c42d0c5d43dc9645dff381ae3f3ae48bf1c9` |
| `examples/schema-v0/patch.invalid-incomplete-closure.ahuapatch.json` | 745 | `e5e9dbb327423b347509b446075e32c75bcdf9874f5f3529179cc8c81e30adb0` |
| `examples/schema-v0/patch.valid-add-node.ahuapatch.json` | 800 | `a66478a018c3392a5057f71a9d0fea0d5586207e9d37e0586cae17df66e82843` |
| `examples/schema-v0/patch.valid-set-impl.ahuapatch.json` | 1045 | `606bbe31f339cd7caa54b414acb4f948bb89807709ad843ffe3969677fe83c42` |
| `examples/schema-v0/tools/gen-and-validate.mjs` | 14156 | `798ff4b4adf96dc4ec274890c300b855d6ab594903a6c549694a1b2be1a8e87a` |
| `rfcs/README.md` | 360 | `9f8ec240aa42cf553fbd267306a5082b91a3a34e3b063d3696bdea885b25be28` |
| `schema/README.md` | 4972 | `9c5b56ea274996e8247064f755a6d11f228f5c67404221d77fc596bd2b284c9d` |
| `schema/ahuacontext.schema.json` | 5414 | `fdedb3016bac15c60abde41c565aba16535042ce4a82886efb749017dc252fdb` |
| `schema/ahuadiag.schema.json` | 5464 | `3b0ebff2fa3217e5eaee0c28505adccaa726941a99482cfa3df55ddd17a90101` |
| `schema/ahuair.schema.json` | 44961 | `0846906654a14d3065aae912a4bae35683438b492732cd929eaa768e05dd1264` |
| `schema/ahuapatch.schema.json` | 12662 | `ebd70c8a876e666788846a9815acf1daf0a24e2058f280d84d84dbbd70fd5c63` |
| `spec/README.md` | 372 | `c77de38c4992c6b13585a2c18c544d20ee0b8f8f4007308c693abb696ce3863e` |
| `tools/README.md` | 489 | `13704fd2f35d598b32175b2672f44a5678f9bf377f4a0b8dd3feb5bd1b81c40d` |
| `tools/checks/f5-host-enforcement-probe.mjs` | 16544 | `64bf7ca0b3c3f35f11f0691ce7ea4aa41b6babe3ff213342abff8a59cf6e9a2f` |
| `tools/checks/hash-ledger-audit.mjs` | 9057 | `736c148dd449239497a26d73a6201da425a7ae212eb7610e775f85aa1b3c5b3d` |
| `tools/checks/spec-ref-completeness.mjs` | 9617 | `1e2ab1b6b17c3e738e206c3b9e57eceaa6cf118807e45f48e346efb88be534ae` |
| `tools/checks/out/f5-probe-20261219.json` | 8959 | `fcbf1f269e9f338dfe8ec7ba95110bc696f391947bcdb406811aeb05e4439496` |
| `tools/checks/out/ref-docs.json` | 23124 | `a101abd6bea8ae6dbc10853f1345388eba7a93b4dd6e9b16909b46fe6aa1749b` |
