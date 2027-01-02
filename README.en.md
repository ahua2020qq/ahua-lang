# Ahua — AI-native coding, verification and merge protocol (working repo: `ahua-lang`)

> [中文 README](README.md)

> **Status: Draft / pre-alpha / not production-ready.** This repository is a protocol proposal and verification-tooling workspace. It contains draft specs and JSON Schemas (diagnostic-code registry `0.0.14-seed`), reference tooling (`tools/ahuac`, `tools/ahuav`, `tools/ahuad`, `tools/runner`), and development fixtures/tests (12 suites, 3,887 assertions). The v3 tuning fixtures match expected diagnostic codes 38/38 in staging (fixture-level protocol reconciliation, not a controlled evaluation); the V3 held-out fixtures have been independently double-signed (cubex + kimi-backup) and atomically switched/frozen (38 public tuning cases + sealed final confirmation set of 12 cases), and the single R1 attempt ended FAILED/ABORTED (1 case passed, 1 case mismatched the frozen expectation, 10 cases not executed; `execution_count=1`), with the failure preserved and no rerun; after the Route-A tool fix (public commit `c03552e`, 12 suites / 3,887 assertions passing), the V4 held-out fixtures have been independently double-signed (cubex + kimi-backup) and atomically switched/frozen, with V3/V2 preserved as rollback snapshots; the sealed final set was then executed once for R2, which ended FAILED/ABORTED (3 cases passed, 1 case mismatched the frozen expectation, 8 cases not executed; `execution_count=2`), failure preserved and no rerun; after the owner approved Route B on 2027-01-01, the V5 held-out fixtures have been independently double-signed (cubex + kimi-backup) and atomically switched/frozen (structured host-effect declaration repair for four final cases, full cascade recompute, 12/12 static consistency preflight, tool baseline `c03552e`, `execution_count=2`, R3 not started), with V4/V3/V2 preserved as rollback snapshots; the sealed final set was then executed once for R3, which ended FAILED/ABORTED (7 cases executed: 6 passed, 1 case mismatched the frozen expectation, 5 cases not executed; `execution_count=3`), failure preserved and no rerun; after the owner approved on 2027-01-01 the V6 minimal fix recommended unanimously by the four review seats, the V6 held-out fixtures have been independently double-signed (cubex + kimi-backup) and atomically switched/frozen (one final-set patch operation's structured effect declaration corrected per the existing operation-semantics mapping, full cascade recompute and 50-binding rebuild, 12/12 per-operation static preflight, tool baseline `c03552e`, `execution_count=3`), with V5/V4/V3/V2 preserved as rollback snapshots; after the owner initiated R4 on 2027-01-02, the single controlled R4 run on the V6 final set ended **PASS** (12/12 cases passed, 0 mismatches, 0 not executed; `execution_count=4`; 47-check hard-gate preflight passed), with the earlier R1–R3 failures preserved and no rerun. There is no external independent acceptance or production-deployment measurement yet; some boundaries remain `NOT_MEASURED`, and all empirical thresholds remain pre-registered targets, not a production-readiness claim.

**Ahua** is a proposal for an **AI-native coding, verification, and merge protocol**. Its long-term research line is an experimental AI-native programming language / semantic substrate for verifiable, evolvable software.

## Why

AI assistants are becoming the main producers of code. "A human reads every line" is no longer a scalable basis for trust. Ahua's core claims:

- **Implementation is a candidate; evidence passes it.** Merging is gated by contracts, evidence, counterexamples, and multi-role signatures.
- **Authors may declare expectations, not facts.** Evidence, status, confidence, and merge decisions live in an append-only signed ledger, never in editable source files.
- **Minimal model-facing context.** Context is sliced by contracts, dependency closure, and open obligations rather than by raw file windows.
- **Machine-actionable diagnostics.** Structured diagnostics point to nodes, expected/actual values, and patch templates.

## Relationship to formal verification

Low-level verification languages and proof assistants ask whether the code itself is correct down to machine code. Ahua asks a complementary question at the merge layer: when multiple AI roles write, review, and test a change, is there an auditable trust chain that justifies merging it? The two layers can be combined.

## Current verifiable state (honest summary)

- Completed: first-round independent feedback from 8 reviewers (6 bus seats + 2 external manual reviews), kimi/cubex dual review, decision plan v0.2; pre-registration v0.5 frozen; schema drafts iterated to `0.0.14-seed` (four anchored schema JSON files unchanged; sample suites schema-v0 27/27, ledger-v0 39/39, ledger-view 25/25); canonicalization spec revision 1, `tools/ahuac` 0.2.0, `tools/ahuad`, `tools/runner`, and `tools/ahuav` (12 suites, 3,887 assertions; C1–C8 plus ledger-view `--fixture-mode`, context rules, and `NOT_MEASURED` boundaries); v3 tuning fixtures match expected diagnostic codes 38/38 in staging (fixture-level protocol reconciliation, not a controlled run); V3 held-out fixtures double-signed (cubex + kimi-backup) and atomically switched/frozen (38 public tuning cases + sealed final confirmation set of 12 cases); the single R1 attempt ended **FAILED/ABORTED** (1 case passed, 1 case mismatched the frozen expectation, 10 cases not executed; `execution_count=1`), failure preserved and no rerun; Route-A tool fix (`c03552e`) merged, and V4 held-out independently double-signed (cubex + kimi-backup) and atomically switched/frozen (tool baseline `c03552e`), and the single R2 attempt ended **FAILED/ABORTED** (3 cases passed, 1 case mismatched the frozen expectation, 8 cases not executed; `execution_count=2`), failure preserved and no rerun; after owner approval of Route B on 2027-01-01, V5 held-out was independently double-signed (cubex + kimi-backup) and atomically switched/frozen (structured effect declarations for four final cases replaced per the frozen design table, full cascade recompute, 12/12 static consistency preflight, tool baseline `c03552e`, `execution_count=2`), with V4/V3/V2 preserved as rollback snapshots; the single R3 attempt ended **FAILED/ABORTED** (7 cases executed: 6 passed, 1 case mismatched the frozen expectation, 5 cases not executed; `execution_count=3`), failure preserved and no rerun; after the owner approved on 2027-01-01 the V6 minimal fix recommended unanimously by the four review seats, V6 held-out was independently double-signed (cubex + kimi-backup) and atomically switched/frozen (one final-set patch operation's structured effect declaration corrected per the existing operation-semantics mapping, full cascade recompute and 50-binding rebuild, 12/12 per-operation static preflight, tool baseline `c03552e`, `execution_count=3`), with V5/V4/V3/V2 preserved as rollback snapshots; after the owner initiated R4 on 2027-01-02, the single controlled R4 run on the V6 final set ended **PASS** (12/12 cases passed, 0 mismatches, 0 not executed; `execution_count 3→4`), with the 47-check hard-gate preflight passing and V6 signed anchors and V5/V4/V3/V2 rollback anchors unchanged.
- In progress: V6 remains the only live freeze, `execution_count=4`; R1–R3 failure records remain preserved with no rerun; follow-up productization (MCP adapter layer, WorkBuddy connector, GitHub Actions / internal CI plugin) and cross-implementation checks / host semantic normalization v0.1 await the owner's decision.
- Not yet available: a complete gate implementation accepted at R1, measured valid/repair/false-merge/audit-cost results. Those will be published after the pre-registered gates are met.

## Repository layout

```text
ahua-lang/
  README.md  README.en.md  LICENSE  LICENSE-SPEC  SECURITY.md  CHANGELOG.md  ROADMAP.md  DCO
  spec/          0.1 core, 0.2 draft, canonicalization spec, PEG grammar
  schema/        JSON Schemas (ahuair / ahuapatch / ahuadiag / ahuacontext / ahualedger / ledger-view) + diagnostics registry
  tools/         ahuac (reference tool, 0.2.0); ahuav / ahuad / runner etc. under implementation
  agents/        roles.md: roles, separation of duties, review and fixture governance
  examples/      schema-v0, ledger-v0, ledger-view-v0 samples with validation tools
  conformance/   text corpus and dev fixtures (held-out fixtures are not published)
  benchmarks/    pre-registration, task schemas, measurement scripts
  docs/          decision plan, threat model, evidence model, tasks, freeze/incident records
  decisions.jsonl  machine-readable decision log
```

## Key documents

- [Decision plan v0.2](docs/decision-plan-v0.2.md)
- [Pre-registration](docs/preregistration.md) (v0.5 frozen)
- [Canonicalization and hashing spec](spec/canonicalization.md)
- [0.1 core spec](spec/0.1-core.md) and [0.2 draft](spec/0.2-draft.md)
- [Ledger export view spec](docs/ledger-view-spec.md)
- [Roles and governance](agents/roles.md)
- [Threat model](docs/threat-model.md) and [evidence model](docs/evidence-model.md)
- [Tasks and progress](docs/tasks.md)

## Contributing and review

- Commits follow the `DCO` (`Signed-off-by`). AI-generated content must record provenance and an accountable owner.
- Separation of duties: authors, evidence producers, and merge reviewers are distinct; an author cannot self-certify.
- Security issues: report privately per [SECURITY.md](SECURITY.md); do not paste sensitive data in public issues.
- The working language of the project's internal bus is Chinese; English issues and PRs are welcome. For research/design discussion, please reference the document hashes in `docs/` and include concrete failure scenarios.

## License

- Specifications and docs (`spec/`, `docs/`): CC-BY-4.0 (see `LICENSE-SPEC`).
- Code and tools (`tools/`, `schema/`, etc.): Apache-2.0 (see `LICENSE`, including patent grant).

## Security model summary

No attestation or signature check is implied by schema validity alone. Evidence binding, freshness, revocation, and checkpoint inclusion are separate validator checks. Do not use this draft in production or on untrusted code.
