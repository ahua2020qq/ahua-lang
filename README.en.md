# Ahua — AI-native coding, verification and merge protocol (working repo: `ahua-lang`)

> [中文 README](README.md)

> **Status: Draft / pre-alpha / not production-ready.** This repository is a protocol proposal and experiment-preparation workspace. It contains draft specs, JSON Schemas, examples, and a partial reference implementation (`tools/ahuac`). There is no complete merge-gate implementation and no measured empirical result yet. All empirical thresholds are pre-registered targets, not achieved results.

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

- Completed: first-round independent feedback from 8 reviewers (6 bus seats + 2 external manual reviews), kimi/cubex dual review, decision plan v0.2; pre-registration v0.5 frozen; schema v0.0.1 drafts and sample suites; canonicalization spec revision 1 with reference tool `tools/ahuac` 0.2.0 (canonicalization/hashing plus a draft `.ahua` text parser/projector); 0.1 grammar and text corpus; held-out v2 fixtures frozen (tuning subset public, final confirmation set sealed; **not executed**, `execution_count=0`).
- In progress: complete `tools/ahuav` gate implementation, `tools/ahuad` ledger tool, `tools/runner`, ledger-view `--fixture-mode`, cross-implementation checks, and the R1 gate.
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
