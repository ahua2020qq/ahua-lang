// ahuad at the gate: checkpoints, witnesses, the transition table, waivers, the gate's checkpoint,
// the ledger view, and the command line from nothing to a verified, witnessed ledger.
//
//   node --test tools/ahuad/tests/gate.test.ts
//
// With ajv on the node path, the ledger view is also checked against schema/ledger-view.schema.json
// and every diagnostic document the command line prints against schema/ahuadiag.schema.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalize } from '../../ahuac/src/jcs.ts';
import { STATES, ZERO, ShapeError, type Fields, type LedgerRecord } from '../src/record.ts';
import { parseKeyStore } from '../src/keys.ts';
import { buildView, evidenceEntries, viewDigest, viewProblems } from '../src/view.ts';
import { BLOBS, COUNTEREXAMPLE, H, ID, OBLIGATION, OTHER_OBLIGATION, PATCH, T0, World, finding, gated, type Name } from './world.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const CLI = join(ROOT, 'tools', 'ahuad', 'cli.ts');

/** The last record, as a checkpoint payload over what is before it, with the test's changes. */
function checkpointOf(world: World, extra: Fields = {}, by: Name = 'tool'): LedgerRecord {
  const last = world.records.at(-1) as LedgerRecord;
  return world.add('checkpoint', { head_seq: last.seq, head_hash: last.entry_hash, count: last.seq, timestamp: world.tick(), nonce: world.nonce(), issuer_key_fingerprint: world.fp(by), ...extra }, [by]);
}

/** An opened ledger with one E0 evidence record on it. */
function withEvidence(): World {
  const world = World.opened();
  world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  return world;
}

test('a checkpoint says what the chain says, and a ledger tool key signs it', () => {
  const world = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
  });
  const gate = world.verify().report.checkpoint as Fields;
  assert.deepEqual([gate.seq, gate.head_seq, gate.count, gate.entry_hash, gate.witnessed_by, gate.stale], [9, 8, 8, world.records[8]?.entry_hash, ['witness.example'], false]);
  assert.equal(gate.head_hash, world.records[7]?.entry_hash);
  // The checkpoint is the last record, so the gate falls on it. A head that is not the chain's head is a fault of the record; a checkpoint nobody has witnessed closes the gate, and only the gate.
  const wrongHead = withEvidence();
  const wrong = checkpointOf(wrongHead, { head_hash: H('nope') });
  const head = wrongHead.verify().findings.filter((entry) => entry.code === 'E_LEDGER_CHECKPOINT_INVALID');
  assert.deepEqual(head.map((entry) => [entry.node, entry.path, entry.expected, entry.actual, entry.gate]), [[wrong.id, '/payload/head_hash', wrongHead.records[7]?.entry_hash, H('nope'), false]]);
  assert.deepEqual(wrongHead.verify().findings.filter((entry) => entry.gate).map((entry) => [entry.code, entry.node, entry.message]), [['E_LEDGER_WITNESS_INVALID', wrong.id, 'line 9: the checkpoint has no witness from an independent domain, so the gate fails closed on it']]);
  const cases: [string, (world: World) => void, RegExp][] = [
    ['count', (w) => { checkpointOf(w, { count: 7 }); }, /line 9: count 7 is written; a ledger with one writer has one record a line, so count is head_seq, 8/],
    ['a checkpoint that covers itself', (w) => { checkpointOf(w, { head_seq: 9, head_hash: H('x') }); }, /line 9: head_seq 9 is not a line before the checkpoint itself/],
    ['issued by a seat', (w) => { checkpointOf(w, {}, 'tester'); }, /line 9: issued by key [0-9a-f]{64}, which is registered as seat with role Tester; a checkpoint is issued by a ledger tool key/],
    ['dated before the line it covers', (w) => { checkpointOf(w, { timestamp: T0 }); }, /line 9: the checkpoint is dated 2026-12-19T12:00:00.000Z, before line 8, which it covers \(2026-12-19T12:07:00.000Z\)/],
    ['two checkpoints that disagree about one head', (w) => { checkpointOf(w); checkpointOf(w, { head_seq: 8, head_hash: H('nope'), count: 8 }); }, /line 10: two checkpoints disagree about head_seq 8, this one and line 9: a fork/],
    ['a covered head that goes back', (w) => { checkpointOf(w); w.add('evidence', w.evidence('E0', 'tester'), ['tester']); checkpointOf(w, { head_seq: 7, head_hash: w.records[6]?.entry_hash, count: 7 }); }, /line 11: the covered head goes back, from 8 \(line 9\) to 7/],
  ];
  for (const [what, build, pattern] of cases) {
    const world = withEvidence();
    build(world);
    const found = world.verify().findings.filter((entry) => pattern.test(entry.message));
    assert.equal(found.length, 1, `${what}: ${world.verify().findings.map((entry) => entry.message).join(' | ')}`);
  }
});

test('the gate fails closed on a checkpoint no independent domain has witnessed', () => {
  const alone = withEvidence();
  const checkpoint = checkpointOf(alone);
  const missing = alone.verify().findings;
  assert.deepEqual(missing.map((entry) => [entry.code, entry.node, entry.path]), [['E_LEDGER_WITNESS_INVALID', checkpoint.id, '/payload/head_hash']]);
  assert.match(missing[0]?.message ?? '', /line 9: the checkpoint has no witness from an independent domain, so the gate fails closed on it/);
  // Before the witness, the ledger is still whole: nothing else is wrong with it.
  alone.witness(checkpoint);
  assert.deepEqual(alone.codes(), []);
  const cases: [string, Fields, RegExp][] = [
    ['a domain that is not on the list', { domain: 'elsewhere.example' }, /"elsewhere.example" is not on the accepted witness-domain list/],
    ["the writer's own domain", { domain: 'ledger.example' }, /"ledger.example" is the ledger writer's own domain; a witness is independent of what it witnesses/],
    ['a checkpoint hash that is not the checkpoint', { checkpoint_hash: H('nope') }, /checkpoint_hash [0-9a-f]{64} is written; the checkpoint's entry_hash is [0-9a-f]{64}/],
    ['the wrong line for the checkpoint', { checkpoint_seq: 1 }, /checkpoint_seq 1 is written; the checkpoint is on line 9/],
    ['a checkpoint that is not on the chain', { checkpoint_id: ID(999) }, /checkpoint 01HF7YAT000000000000000999 is not a checkpoint record of this ledger/],
    ['dated before the checkpoint it says it saw', { timestamp: T0 + 120_000 }, /the witness is dated 2026-12-19T12:02:00\.000Z, before the checkpoint it says it saw \(2026-12-19T12:08:00\.000Z\)/],
  ];
  for (const [what, extra, pattern] of cases) {
    const world = withEvidence();
    const target = checkpointOf(world);
    world.witness(target, extra);
    const found = world.verify().findings.filter((entry) => pattern.test(entry.message));
    assert.equal(found.length, 1, `${what}: ${world.verify().findings.map((entry) => entry.message).join(' | ')}`);
    // A witness with something the matter with it is no witness: the gate stays closed.
    assert.deepEqual((world.verify().report.checkpoint as Fields).witnessed_by, [], what);
  }
  // A key of another kind, signing for the witness domain.
  const wrongKey = withEvidence();
  const target = checkpointOf(wrongKey);
  wrongKey.add('witness', { checkpoint_id: target.id, checkpoint_seq: target.seq, checkpoint_hash: target.entry_hash, domain: 'witness.example', timestamp: wrongKey.tick(), nonce: wrongKey.nonce(), witness_key_fingerprint: wrongKey.fp('tool') }, ['tool']);
  assert.match(finding(wrongKey, 'E_LEDGER_WITNESS_INVALID', /key [0-9a-f]{64} is registered as tool, not for witness domain "witness.example"/), /not for witness domain/);
  assert.deepEqual((wrongKey.verify().report.checkpoint as Fields).witnessed_by, []);
  // A witness that carries an anchor into an outside log is still a witness.
  const anchored = withEvidence();
  anchored.witness(checkpointOf(anchored), { anchor: 'transparency.example/logs/42' });
  assert.deepEqual(anchored.codes(), []);
});

test('a change follows the table: who starts each step, and what it has to cite', () => {
  const world = World.opened();
  const e1 = world.add('evidence', world.evidence('E1', 'tester'), ['tester']);
  const e2 = world.add('evidence', world.evidence('E2', 'critic'), ['critic']);
  const e0 = world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  const step = (by: Name, from: string, to: string, extra: Fields = {}): void => {
    world.add('transition', world.transition(by, 'change', PATCH, from, to, extra), [by]);
  };
  step('builder', 'DRAFT', 'PROPOSED');
  step('tester', 'PROPOSED', 'TESTED', { cites: e1.id });
  step('critic', 'TESTED', 'REVIEWED', { cites: e2.id });
  step('verifier', 'REVIEWED', 'VERIFIED', { cites: e0.id });
  step('integrator', 'VERIFIED', 'MERGED');
  step('integrator', 'MERGED', 'DEPLOYED');
  step('integrator', 'DEPLOYED', 'ROLLED_BACK');
  assert.deepEqual(world.codes(), []);
  assert.equal((world.verify().report.subjects as Fields)[`change:${PATCH}`], 'ROLLED_BACK');
  // Back from a rejection, and back to PROPOSED when the evidence stops holding.
  const rejected = World.opened();
  const one = rejected.add('evidence', rejected.evidence('E1', 'tester'), ['tester']);
  const two = rejected.add('evidence', rejected.evidence('E2', 'critic'), ['critic']);
  const zero = rejected.add('evidence', rejected.evidence('E0', 'verifier'), ['verifier']);
  const back = (by: Name, from: string, to: string, cites?: string): void => {
    rejected.add('transition', rejected.transition(by, 'change', PATCH, from, to, cites === undefined ? {} : { cites }), [by]);
  };
  back('builder', 'DRAFT', 'PROPOSED');
  back('verifier', 'PROPOSED', 'REJECTED');
  back('builder', 'REJECTED', 'PROPOSED');
  back('tester', 'PROPOSED', 'TESTED', one.id);
  back('critic', 'TESTED', 'REVIEWED', two.id);
  back('verifier', 'REVIEWED', 'VERIFIED', zero.id);
  back('verifier', 'VERIFIED', 'PROPOSED');
  assert.deepEqual(rejected.codes(), []);
  assert.equal((rejected.verify().report.subjects as Fields)[`change:${PATCH}`], 'PROPOSED');

  const withSteps = (build: (w: World, e1: LedgerRecord) => void): World => {
    const w = World.opened();
    const first = w.add('evidence', w.evidence('E1', 'tester'), ['tester']);
    w.add('evidence', w.evidence('E2', 'critic'), ['critic']);
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
    build(w, first);
    return w;
  };
  const go = (w: World, by: Name, from: string, to: string, extra: Fields = {}): void => {
    w.add('transition', w.transition(by, 'change', PATCH, from, to, extra), [by]);
  };
  const cases: [string, (w: World, e1: LedgerRecord) => void, RegExp][] = [
    ['an edge that is not in the table', (w) => go(w, 'tester', 'DRAFT', 'TESTED', { cites: w.records[7]?.id }), /line 11: change:01HF7YAT000000000000000701 going from "DRAFT" to "TESTED" is not in the transition table/],
    ['a state the subject is not in', (w, e1) => go(w, 'tester', 'PROPOSED', 'TESTED', { cites: e1.id }), /line 11: "PROPOSED" is written as the state of change:01HF7YAT000000000000000701, but it is in "DRAFT"/],
    ['a seat that does not start this step', (w) => go(w, 'tester', 'DRAFT', 'PROPOSED'), /line 11: DRAFT → PROPOSED is started by Builder; the actor key is registered as seat with role Tester/],
    ['the author testing its own proposal', (w, e1) => { go(w, 'builder', 'DRAFT', 'PROPOSED'); go(w, 'builder', 'PROPOSED', 'TESTED', { cites: e1.id }); }, /line 12: PROPOSED → TESTED needs a seat that is not the proposer of this change; the key [0-9a-f]{64} was both/],
    ['a step that cites nothing', (w) => { go(w, 'builder', 'DRAFT', 'PROPOSED'); go(w, 'tester', 'PROPOSED', 'TESTED'); }, /line 12: PROPOSED → TESTED has to cite E1 evidence that passed, a test run by a party that is not the author; nothing is cited/],
    ['a step that cites evidence of another level', (w) => { go(w, 'builder', 'DRAFT', 'PROPOSED'); go(w, 'tester', 'PROPOSED', 'TESTED', { cites: w.records[9]?.id }); }, /line 12: the evidence cited, line 10, is E0 with result pass; E1 evidence that passed, a test run by a party that is not the author is needed/],
    ['a step that cites a record that is not evidence', (w) => { go(w, 'builder', 'DRAFT', 'PROPOSED'); go(w, 'tester', 'PROPOSED', 'TESTED', { cites: w.records[0]?.id }); }, /line 12: 01HF7YAT000000000000000100 is cited, and no evidence record before this line has that id/],
    ['a step that cites evidence that was revoked', (w, e1) => { w.add('transition', w.transition('verifier', 'evidence', e1.id, 'valid', 'revoked'), ['verifier']); go(w, 'builder', 'DRAFT', 'PROPOSED'); go(w, 'tester', 'PROPOSED', 'TESTED', { cites: e1.id }); }, /line 13: the evidence cited, line 8, is revoked and counts for nothing/],
  ];
  for (const [what, build, pattern] of cases) {
    const world = withSteps(build);
    const found = world.verify().findings.filter((entry) => pattern.test(entry.message));
    assert.equal(found.length, 1, `${what}: ${world.verify().findings.map((entry) => entry.message).join(' | ')}`);
  }
});

test('an obligation is satisfied by its own passing evidence, never by E2', () => {
  const world = World.opened();
  const e1 = world.add('evidence', world.evidence('E1', 'tester'), ['tester']);
  world.add('transition', world.transition('tester', 'obligation', OBLIGATION, 'open', 'satisfied', { cites: e1.id }), ['tester']);
  world.add('transition', world.transition('verifier', 'counterexample', COUNTEREXAMPLE, 'open', 'refuted_by', { cites: e1.id }), ['verifier']);
  assert.deepEqual(world.codes(), []);
  const subjects = world.verify().report.subjects as Fields;
  assert.deepEqual([subjects[`obligation:${OBLIGATION}`], subjects[`counterexample:${COUNTEREXAMPLE}`]], ['satisfied', 'refuted_by']);
  const fails = (make: (w: World) => Fields, code: string, pattern: RegExp): void => {
    const w = World.opened();
    const cited = w.add('evidence', make(w), ['tester']);
    w.add('transition', w.transition('tester', 'obligation', OBLIGATION, 'open', 'satisfied', { cites: cited.id }), ['tester']);
    const found = w.verify().findings.filter((entry) => entry.code === code && pattern.test(entry.message));
    assert.equal(found.length, 1, `${code}: ${w.verify().findings.map((entry) => entry.message).join(' | ')}`);
  };
  fails((w) => w.evidence('E1', 'tester', { obligation_id: OTHER_OBLIGATION }), 'E_EVIDENCE_REPLAY', /line 9: the evidence cited, line 8, was made for obligation 01HF7YAT000000000000000703 and is presented for 01HF7YAT000000000000000700/);
  fails((w) => w.evidence('E2', 'critic'), 'E_LEDGER_TRANSITION_INVALID', /the evidence cited, line 8, is E2; E2 never satisfies an obligation/);
  fails((w) => w.evidence('E1', 'tester', { result: 'fail' }), 'E_LEDGER_TRANSITION_INVALID', /the evidence cited, line 8, has result fail; only evidence that passed satisfies/);
});

test('waiving is not fixing: an exception carries the boss and a human Warden, and every waiver expires', () => {
  const waiver = (world: World, extra: Fields = {}): Fields => ({ class: 'exception', expires_at: world.clock + 86_400_000, risk_register_digest: H('risk'), ...extra });
  const waive = (world: World, signers: readonly Name[], extra: Fields = {}): void => {
    world.add('transition', world.transition('integrator', 'obligation', OBLIGATION, 'open', 'waived', { waiver: waiver(world, extra) }), signers);
  };
  // The schema itself refuses an exception signed once: it never reaches the ledger.
  const once = World.opened();
  assert.throws(() => waive(once, ['integrator']), ShapeError);
  // The boss alone is not enough.
  const noWarden = World.opened();
  waive(noWarden, ['integrator', 'boss']);
  finding(noWarden, 'E_LEDGER_WAIVER_FORBIDDEN', /line 8: an item that cannot be waived automatically needs the boss and a human Warden; no key of a human Warden signed this/);
  const noBoss = World.opened();
  waive(noBoss, ['integrator', 'warden']);
  finding(noBoss, 'E_LEDGER_WAIVER_FORBIDDEN', /no key of the boss signed this/);
  const both = World.opened();
  waive(both, ['integrator', 'boss', 'warden']);
  assert.deepEqual(both.codes(), []);
  assert.equal((both.verify().report.subjects as Fields)[`obligation:${OBLIGATION}`], 'waived');
  // An ordinary waiver needs the actor alone, and still an expiry after the record.
  const ordinary = World.opened();
  ordinary.add('transition', ordinary.transition('verifier', 'obligation', OBLIGATION, 'open', 'waived', { waiver: { class: 'ordinary', expires_at: ordinary.clock + 60_000, risk_register_digest: H('risk') } }), ['verifier']);
  assert.deepEqual(ordinary.codes(), []);
  const spent = World.opened();
  waive(spent, ['integrator'], { class: 'ordinary', expires_at: spent.clock - 1 });
  finding(spent, 'E_LEDGER_WAIVER_FORBIDDEN', /line 8: the waiver expired at 2026-12-19T12:06:59\.999Z, no later than the record itself \(2026-12-19T12:07:00\.000Z\)/);
  // A waiver that has expired by the time of the checkpoint is still in force there: the gate says so.
  const expired = World.opened();
  waive(expired, ['integrator', 'boss', 'warden'], { expires_at: expired.clock + 30_000 });
  expired.clock += 3_600_000;
  const checkpoint = checkpointOf(expired);
  expired.witness(checkpoint);
  const found = expired.verify().findings;
  assert.deepEqual(found.map((entry) => [entry.code, entry.node, entry.path]), [['E_LEDGER_WAIVER_FORBIDDEN', expired.records[7]?.id, '/payload/waiver/expires_at']]);
  assert.match(found[0]?.message ?? '', /expired at 2026-12-19T12:07:30\.000Z and is still in force at the checkpoint \(2026-12-19T13:08:00\.000Z\)/);
});

test('a key revoked for compromise takes the evidence it signed from that time on down with it', () => {
  const revoke = (world: World, effective_at: number): void => {
    world.add('key_event', { action: 'revoke', key_fingerprint: world.fp('verifier'), subject_kind: 'seat', subject_id: 'seat-verifier', role: 'Verifier', effective_at, timestamp: world.tick(), nonce: world.nonce(), reason: 'key seen in a log', reason_code: 'compromise', registrar_key_fingerprint: world.fp('registry') }, ['registry']);
  };
  const world = World.opened();
  const early = world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  // The key was seen in a log at 12:09. Evidence dated from then on goes down with it; the records themselves were sound when they were written, so nothing else is the matter with them.
  const seen = world.clock + 60_000;
  world.add('evidence', world.evidence('E0', 'verifier', { timestamp: seen }), ['verifier']);
  world.clock = seen + 60_000;
  revoke(world, seen);
  // The writer lets the revoked key sign nothing more.
  assert.throws(() => world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']), /was revoked on line 10 \(compromise\)/);
  world.add('transition', world.transition('tester', 'obligation', OBLIGATION, 'open', 'satisfied', { cites: early.id }), ['tester']);
  const checkpoint = checkpointOf(world);
  world.witness(checkpoint);
  assert.deepEqual(world.codes(), []);
  const rows = world.verify().report.evidence as Fields[];
  assert.deepEqual(rows.map((row) => [row.seq, row.state, row.included]), [[8, 'valid', true], [9, 'revoked', true]]);
  assert.equal((world.verify().report.subjects as Fields)[`obligation:${OBLIGATION}`], 'satisfied');
  // After the revocation is on the chain, nothing may rest on that evidence any more.
  const citing = World.opened();
  citing.add('evidence', citing.evidence('E0', 'verifier'), ['verifier']);
  const gone = citing.add('evidence', citing.evidence('E0', 'verifier', { timestamp: citing.clock + 60_000 }), ['verifier']);
  citing.clock += 120_000;
  revoke(citing, gone.payload.timestamp as number);
  citing.add('transition', citing.transition('tester', 'obligation', OBLIGATION, 'open', 'satisfied', { cites: gone.id }), ['tester']);
  finding(citing, 'E_EVIDENCE_REVOKED', /line 11: the evidence cited, line 9, is revoked and counts for nothing/);
  // Evidence dated before the key was seen in the log still holds.
  const stands = World.opened();
  const still = stands.add('evidence', stands.evidence('E0', 'verifier'), ['verifier']);
  stands.clock += 120_000;
  revoke(stands, stands.clock);
  stands.add('transition', stands.transition('tester', 'obligation', OBLIGATION, 'open', 'satisfied', { cites: still.id }), ['tester']);
  assert.deepEqual(stands.codes(), []);
  assert.deepEqual((stands.verify().report.evidence as Fields[]).map((row) => row.state), ['valid']);
  // Evidence revoked by a transition is reported as revoked too, and a superseding record says which one took its place.
  const superseded = World.opened();
  const first = superseded.add('evidence', superseded.evidence('E1', 'tester'), ['tester']);
  const second = superseded.add('evidence', superseded.evidence('E1', 'tester'), ['tester']);
  superseded.add('transition', superseded.transition('verifier', 'evidence', first.id, 'valid', 'superseded', { cites: second.id }), ['verifier']);
  const later = checkpointOf(superseded);
  superseded.witness(later);
  assert.deepEqual(superseded.codes(), []);
  assert.deepEqual((superseded.verify().report.evidence as Fields[]).map((row) => row.state), ['superseded', 'valid']);
  const self = World.opened();
  const only = self.add('evidence', self.evidence('E1', 'tester'), ['tester']);
  self.add('transition', self.transition('verifier', 'evidence', only.id, 'valid', 'superseded', { cites: only.id }), ['verifier']);
  finding(self, 'E_LEDGER_TRANSITION_INVALID', /line 9: line 8 is the evidence being superseded; it cannot supersede itself/);
});

test('the gate is judged on the checkpoint named, and fails closed when that checkpoint is stale', () => {
  const world = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
  });
  const named = world.verify({ checkpoint: world.records[8]?.entry_hash as string }).report.checkpoint as Fields;
  assert.equal(named.seq, 9);
  const unknown = world.verify({ checkpoint: H('nope') }).findings;
  assert.deepEqual(unknown.map((entry) => [entry.code, entry.node, entry.path, entry.expected, entry.gate]), [['E_LEDGER_CHECKPOINT_INVALID', null, '/checkpoint_hash', H('nope'), false]]);
  // The policy gives the checkpoint an hour; the ledger goes on for two without another checkpoint.
  const stale = World.opened();
  stale.add('evidence', stale.evidence('E0', 'verifier'), ['verifier']);
  const checkpoint = checkpointOf(stale);
  stale.witness(checkpoint);
  stale.clock += 7_200_000;
  stale.add('transition', stale.transition('verifier', 'obligation', OBLIGATION, 'open', 'waived', { waiver: { class: 'ordinary', expires_at: stale.clock + 3_600_000, risk_register_digest: H('risk') } }), ['verifier']);
  const found = stale.verify().findings;
  assert.deepEqual(found.map((entry) => [entry.code, entry.path, entry.gate]), [['E_LEDGER_CHECKPOINT_INVALID', '/payload/timestamp', true]]);
  assert.match(found[0]?.message ?? '', /line 9: the checkpoint is stale\. The ledger goes on to 2026-12-19T14:10:00\.000Z, more than 3600000 ms after the checkpoint \(2026-12-19T12:08:00\.000Z\), and no later checkpoint covers the lines after it/);
  // The ledger's own time is not the only clock. A ledger that stopped just after its checkpoint is whole, and old by the reader's clock.
  const stopped = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
  });
  assert.equal(stopped.verify().report.ok, true);
  // The period is counted from the checkpoint: its last millisecond is still in time, the next is not.
  const at = stopped.records[8]?.payload.timestamp as number;
  assert.deepEqual(stopped.verify({ now: at + 3_600_000 }).findings, []);
  const later = stopped.verify({ now: at + 3_600_001 }).findings;
  assert.deepEqual(later.map((entry) => [entry.code, entry.gate]), [['E_LEDGER_CHECKPOINT_INVALID', true]]);
  assert.match(later[0]?.message ?? '', /line 9: the checkpoint is stale\. The reader's clock says 2026-12-19T13:08:00\.001Z, more than 3600000 ms after the checkpoint \(2026-12-19T12:08:00\.000Z\), and no later checkpoint covers the lines after it/);
  // A second checkpoint in time takes over from the first: by name the first is still good, and the gate moves to the second.
  const twice = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
  });
  const first = twice.records[8] as LedgerRecord;
  const second = checkpointOf(twice);
  twice.witness(second);
  assert.deepEqual(twice.codes(), []);
  assert.deepEqual(twice.verify({ checkpoint: first.entry_hash }).findings, []);
  assert.equal((twice.verify().report.checkpoint as Fields).seq, second.seq);
  // A second checkpoint that comes too late leaves the first stale by name, and says nothing against the second.
  const late = World.opened();
  late.add('evidence', late.evidence('E0', 'verifier'), ['verifier']);
  const early = checkpointOf(late);
  late.witness(early);
  late.clock += 3_600_001;
  late.witness(checkpointOf(late));
  const byName = late.verify({ checkpoint: early.entry_hash }).findings;
  assert.deepEqual(byName.map((entry) => [entry.code, entry.node, entry.gate]), [['E_LEDGER_CHECKPOINT_INVALID', early.id, true]]);
  assert.match(byName[0]?.message ?? '', /line 9: the checkpoint is stale\. The next checkpoint, line 11, is dated 2026-12-19T13:10:00\.001Z, more than 3600000 ms after the checkpoint \(2026-12-19T12:08:00\.000Z\)$/);
  assert.deepEqual(late.verify().findings, []);
  // A ledger without any checkpoint has no gate to judge, and says so.
  const none = withEvidence();
  const report = none.verify().report;
  assert.equal(report.ok, true);
  assert.equal(report.checkpoint, null);
});

test('the export view says of every evidence record what the ledger says at the checkpoint', { skip: typeof ajv() === 'string' ? (ajv() as string) : false }, () => {
  const world = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
    w.add('evidence', w.evidence('E1', 'tester'), ['tester']);
    w.add('evidence', w.evidence('E2', 'critic'), ['critic']);
  });
  const checkpoint = world.records[10] as LedgerRecord;
  const states = new Map((world.verify().report.evidence as Fields[]).map((row) => [String(row.id), String(row.state)]));
  const entries = evidenceEntries(world.records.filter((record) => record.seq <= 10), checkpoint.entry_hash, (id) => states.get(id) ?? 'valid');
  const view = buildView(checkpoint.entry_hash, entries, world.pair.tool.private, world.fp('tool'));
  assert.deepEqual(viewProblems(view), []);
  assert.equal(view.view_digest, H(canonicalize({ view_format_version: '0.1', view_kind: 'export', checkpoint_hash: checkpoint.entry_hash, entries })));
  const attestation = view.attestation as Fields;
  assert.deepEqual([attestation.alg, attestation.key_fingerprint, attestation.sig], ['ed25519', world.fp('tool'), attestation.sig]);
  assert.match(attestation.sig as string, /^[0-9a-f]{128}$/);
  const first = entries[0] as Fields;
  assert.equal(first.kind, 'evidence');
  assert.equal(first.state, 'valid');
  assert.deepEqual(first.inclusion, { checkpoint_hash: checkpoint.entry_hash, seq: 8 });
  assert.deepEqual(first.signatures, [{ key_fingerprint: world.fp('verifier'), signer_kind: 'seat', signer_id: 'seat-verifier', role: 'Verifier' }]);
  const critic = entries[2] as Fields;
  assert.equal(critic.model, 'model-a');
  // The view shape agrees with the schema, on the view and on random edits of it.
  const schema = ajv() as { view: (document: unknown) => boolean; errors: () => string };
  const agree = (document: unknown, label: string): void => {
    const mine = viewProblems(document).length === 0;
    const theirs = schema.view(document);
    assert.equal(mine, theirs, `${label}: hand-written ${mine}, schema ${theirs}${theirs ? '' : ` (${schema.errors()})`}`);
  };
  agree(view, 'the view');
  let seed = 20261219;
  const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const values: unknown[] = [null, true, false, 0, 1, -1, 0.5, 1.5, '', 'x', '0'.repeat(64), H('y'), 'E0', 'E1', 'E2', 'valid', 'revoked', 'pass', 'execution', 'candidate', 'case-note', ID(1), 'a'.repeat(32), 'a'.repeat(128), [], {}, { a: 1 }];
  for (let round = 0; round < 1500; round++) {
    const copy = structuredClone(view) as unknown as { [key: string]: unknown };
    let target: { [key: string]: unknown } = copy;
    for (let depth = random(3); depth > 0; depth--) {
      const keys = Object.keys(target);
      const next = target[keys[random(keys.length)] as string];
      if (typeof next !== 'object' || next === null) break;
      target = Array.isArray(next) ? (next[random(next.length)] as { [key: string]: unknown }) : (next as { [key: string]: unknown });
    }
    const keys = Object.keys(target);
    const choice = random(4);
    if (choice === 0) delete target[keys[random(keys.length)] as string];
    else if (choice === 1) target[`extra${random(3)}`] = values[random(values.length)];
    else target[keys[random(keys.length)] as string] = values[random(values.length)];
    agree(copy, `edit ${round}`);
  }
});

test('the state names of a view transition are the ledger state sets, in the ledger order', () => {
  // schema/ledger-view.schema.json copies the four sets of schema/ahualedger.schema.json; the copy is read here, so it cannot drift apart unseen.
  const sets = { change: 'state_change', obligation: 'state_obligation', counterexample: 'state_counterexample', evidence: 'state_evidence' } as const;
  type WithSets = { $defs: Record<string, { enum?: unknown[] }> };
  const view = JSON.parse(readFileSync(join(ROOT, 'schema', 'ledger-view.schema.json'), 'utf8')) as WithSets;
  const ledger = JSON.parse(readFileSync(join(ROOT, 'schema', 'ahualedger.schema.json'), 'utf8')) as WithSets;
  assert.deepEqual(Object.keys(STATES), Object.keys(sets));
  for (const [kind, name] of Object.entries(sets)) {
    const mine = [...STATES[kind as keyof typeof STATES]];
    assert.deepEqual(view.$defs[name]?.enum, mine, `ledger-view $defs/${name}`);
    assert.deepEqual(ledger.$defs[name]?.enum, mine, `ahualedger $defs/${name}`);
  }
});

test('a fixture view declares suite-freeze and state-transition entries, and the shape written here is the schema\'s', { skip: typeof ajv() === 'string' ? (ajv() as string) : false }, () => {
  const checkpoint = H('the checkpoint a fixture view is declared at');
  const evidence = evidenceEntries(withEvidence().records, checkpoint, () => 'valid')[0] as Fields;
  const signer = (role: string): Fields => ({ key_fingerprint: H(`key of the ${role}`), signer_kind: 'seat', signer_id: `seat-${role.toLowerCase()}`, role });
  const suite: Fields = { kind: 'suite-freeze', id: 'suite-1', obligation_id: OBLIGATION, test_suite_hash: H('the suite as frozen'), signatures: [signer('Tester')], inclusion: { checkpoint_hash: checkpoint, seq: 9 } };
  const move: Fields = { kind: 'state-transition', id: 'move-1', subject_kind: 'counterexample', subject_id: COUNTEREXAMPLE, from_state: 'open', to_state: 'refuted_by', reason: 'refuted by the replay', evidence_refs: String(evidence.id), signatures: [signer('Verifier')], inclusion: { checkpoint_hash: checkpoint, seq: 10 } };
  const withEntries = (...entries: Fields[]): Fields => {
    const view: Fields = { view_format_version: '0.1', view_kind: 'fixture', checkpoint_hash: checkpoint, entries };
    view.view_digest = viewDigest(view);
    return view;
  };
  const schema = ajv() as { view: (document: unknown) => boolean; errors: () => string };
  const agree = (document: unknown, label: string, valid?: boolean): void => {
    const mine = viewProblems(document).length === 0;
    const theirs = schema.view(document);
    assert.equal(mine, theirs, `${label}: hand-written ${mine}, schema ${theirs}${theirs ? '' : ` (${schema.errors()})`}`);
    if (valid !== undefined) assert.equal(mine, valid, `${label}: expected ${valid}`);
  };
  const without = (entry: Fields, ...keys: string[]): Fields => Object.fromEntries(Object.entries(entry).filter(([key]) => !keys.includes(key)));
  const edited = (at: number, entry: Fields): Fields => withEntries(...[evidence, suite, move].map((one, index) => (index === at ? entry : one)));
  const cases: [string, Fields, boolean][] = [
    ['the fixture view', withEntries(evidence, suite, move), true],
    ['a state-transition without reason and evidence_refs', edited(2, without(move, 'reason', 'evidence_refs')), true],
    ['a state-transition of a change', edited(2, { ...move, subject_kind: 'change', subject_id: PATCH, from_state: 'DRAFT', to_state: 'PROPOSED' }), true],
    ['a state-transition of an obligation to waived', edited(2, { ...move, subject_kind: 'obligation', subject_id: OBLIGATION, from_state: 'open', to_state: 'waived' }), true],
    ['a state-transition of a counterexample to waived_by', edited(2, { ...move, to_state: 'waived_by' }), true],
    ['a state-transition of evidence', edited(2, { ...move, subject_kind: 'evidence', subject_id: String(evidence.id), from_state: 'valid', to_state: 'superseded' }), true],
    ['a counterexample whose to_state is Open', edited(2, { ...move, to_state: 'Open' }), false],
    ['a counterexample whose to_state is OPEN', edited(2, { ...move, to_state: 'OPEN' }), false],
    ['a counterexample whose to_state is a state of another set', edited(2, { ...move, to_state: 'satisfied' }), false],
    ['a change whose to_state is not one of the nine', edited(2, { ...move, subject_kind: 'change', from_state: 'DRAFT', to_state: 'DRAFTED' }), false],
    ['a change whose states are lower case', edited(2, { ...move, subject_kind: 'change', from_state: 'draft', to_state: 'proposed' }), false],
    ['a state-transition under the old kind name', edited(2, { ...move, kind: 'transition' }), false],
    ['a state-transition with the old field name cites', edited(2, without({ ...move, cites: move.evidence_refs }, 'evidence_refs')), false],
    ['a state-transition of an unknown subject kind', edited(2, { ...move, subject_kind: 'patch' }), false],
    ['a state-transition without to_state', edited(2, without(move, 'to_state')), false],
    ['evidence_refs written as an array', edited(2, { ...move, evidence_refs: [move.evidence_refs] }), false],
    ['an empty evidence_refs', edited(2, { ...move, evidence_refs: '' }), false],
    ['a reason that is not text', edited(2, { ...move, reason: 5 }), false],
    ['a state-transition signed by a seat without a role', edited(2, { ...move, signatures: [{ key_fingerprint: H('key'), signer_kind: 'seat', signer_id: 'seat-verifier' }] }), false],
    ['a suite-freeze without signatures', edited(1, { ...suite, signatures: [] }), false],
    ['a suite-freeze with an unknown field', edited(1, { ...suite, frozen_at: 1 }), false],
    ['a suite-freeze with a zero hash', edited(1, { ...suite, test_suite_hash: ZERO }), false],
  ];
  for (const [label, document, valid] of cases) agree(document, label, valid);
  // The shapes agree on random edits of the fixture view too, with the state names and the kind names among the values.
  let seed = 20261220;
  const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const values: unknown[] = [null, true, false, 0, 1, -1, 0.5, '', 'x', '0'.repeat(64), H('y'), 'open', 'Open', 'OPEN', 'refuted_by', 'waived', 'waived_by', 'satisfied', 'valid', 'revoked', 'superseded', 'DRAFT', 'draft', 'PROPOSED', 'evidence', 'execution', 'case-note', 'suite-freeze', 'suite_freeze', 'state-transition', 'transition', 'cites', 'reason', COUNTEREXAMPLE, 'a'.repeat(64), 'a'.repeat(65), 'a'.repeat(2000), 'a'.repeat(2001), [], {}, { a: 1 }];
  for (let round = 0; round < 3000; round++) {
    const copy = structuredClone(withEntries(evidence, suite, move)) as unknown as { [key: string]: unknown };
    let target: { [key: string]: unknown } = copy;
    for (let depth = random(3); depth > 0; depth--) {
      const keys = Object.keys(target);
      const next = target[keys[random(keys.length)] as string];
      if (typeof next !== 'object' || next === null) break;
      target = Array.isArray(next) ? (next[random(next.length)] as { [key: string]: unknown }) : (next as { [key: string]: unknown });
    }
    const keys = Object.keys(target);
    const choice = random(4);
    if (choice === 0) delete target[keys[random(keys.length)] as string];
    else if (choice === 1) target[`extra${random(3)}`] = values[random(values.length)];
    else target[keys[random(keys.length)] as string] = values[random(values.length)];
    agree(copy, `edit ${round}`);
  }
});

// ---- the command line ----

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

function cli(...args: string[]): Run {
  const done = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: done.status, stdout: done.stdout ?? '', stderr: done.stderr ?? '' };
}

test('cli: a ledger from nothing to a verified, witnessed checkpoint, its view exported and checked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahuad-cli-'));
  try {
    const key = (name: Name): string => join(dir, `${name}.json`);
    const pub = (name: Name): string => join(dir, `${name}.pub.json`);
    // Dated from the wall clock, as the command line's own checkpoints are: the ledger starts a quarter of an hour ago.
    const world = World.opened(Date.now() - 15 * 60_000);
    const e1 = world.add('evidence', world.evidence('E1', 'tester'), ['tester']);
    world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
    world.add('transition', world.transition('tester', 'obligation', OBLIGATION, 'open', 'satisfied', { cites: e1.id }), ['tester']);
    const first = world.checkpoint();
    world.witness(first);
    for (const name of Object.keys(world.pair) as Name[]) {
      writeFileSync(key(name), `${JSON.stringify(world.pair[name]?.private.export({ format: 'jwk' }))}\n`);
      writeFileSync(pub(name), `${JSON.stringify(world.pair[name]?.public.export({ format: 'jwk' }))}\n`);
    }
    const trust = join(dir, 'trust.json');
    writeFileSync(trust, `${JSON.stringify({ ahua_trust: '0.1', ...world.trust }, null, 2)}\n`);
    const keys = join(dir, 'keys.json');
    const ledger = join(dir, 'ledger.jsonl');
    const common = ['--trust', trust, '--keys', keys, '--blobs', BLOBS.dir];
    // The trust file names three keys; their public keys start the key store.
    for (const name of ['registry', 'boss', 'warden'] as const) {
      const done = cli('key-add', '--keys', keys, '--key', pub(name));
      assert.equal(done.status, 0, done.stderr);
    }
    assert.equal(parseKeyStore(JSON.parse(readFileSync(keys, 'utf8'))).raw.size, 3);
    // Every record of the ledger, appended as the operator would: the result is the ledger the tests built, byte for byte.
    const nameOf = (fp: string): Name => (Object.keys(world.pair) as Name[]).find((name) => world.fp(name) === fp) as Name;
    for (const record of world.records) {
      const payload = join(dir, `payload-${record.seq}.json`);
      writeFileSync(payload, JSON.stringify(record.payload));
      const signers = world.signers.get(record.id) ?? [];
      const args = ['append', '--ledger', ledger, '--kind', record.kind, '--payload', payload, ...signers.flatMap((name) => ['--key', key(name)]), ...common, '--id', record.id];
      if (record.kind === 'key_event' && (record.payload.action === 'register' || record.payload.action === 'rotate')) args.push('--subject-key', pub(nameOf(record.payload.key_fingerprint as string)));
      const done = cli(...args);
      assert.equal(done.status, 0, `line ${record.seq}: ${done.stderr}`);
      assert.deepEqual(JSON.parse(done.stdout), { seq: record.seq, id: record.id, record_digest: record.record_digest, entry_hash: record.entry_hash });
    }
    assert.equal(readFileSync(ledger, 'utf8'), world.text());
    assert.equal(parseKeyStore(JSON.parse(readFileSync(keys, 'utf8'))).raw.size, 10);
    // keygen makes a key and never overwrites one.
    const fresh = join(dir, 'fresh.json');
    const made = cli('keygen', '--out', fresh);
    assert.equal(made.status, 0, made.stderr);
    assert.equal(JSON.parse(made.stdout).key_fingerprint.length, 64);
    assert.equal(cli('keygen', '--out', fresh).status, 1);
    assert.deepEqual(diagnosticsOf(cli('keygen', '--out', fresh)).map((entry) => [entry.code, String(entry.message).includes(`${fresh} exists`)]), [['E_LEDGER_MALFORMED', true]]);
    // verify judges the gate against the wall clock. Without the blob store nothing is resolved, and the gate stays closed.
    const verified = cli('verify', '--ledger', ledger, ...common);
    assert.equal(verified.status, 0, verified.stderr);
    const report = JSON.parse(verified.stdout) as Fields;
    const gate = report.checkpoint as Fields;
    assert.deepEqual([report.ok, report.records, gate.seq, gate.witnessed_by, gate.stale, report.blobs_checked], [true, world.records.length, first.seq, ['witness.example'], false, true]);
    assert.deepEqual([report.head_hash, (report.subjects as Fields)[`obligation:${OBLIGATION}`], (report.evidence as Fields[]).map((row) => row.state)], [world.records.at(-1)?.entry_hash, 'satisfied', ['valid', 'valid']]);
    const noBlobs = cli('verify', '--ledger', ledger, '--trust', trust, '--keys', keys);
    assert.deepEqual(diagnosticsOf(noBlobs).map((entry) => [entry.code, entry.node]), [['E_LEDGER_BLOB_UNRESOLVED', world.records[7]?.id], ['E_LEDGER_BLOB_UNRESOLVED', world.records[8]?.id]]);
    // A clock given takes the place of the wall clock. The report can go to a file, findings and all; a rejected ledger still leaves with 1.
    const old = (first.payload.timestamp as number) + 3_600_001;
    const oldFile = join(dir, 'old.json');
    const late = cli('verify', '--ledger', ledger, ...common, '--now', String(old), '--out', oldFile);
    assert.match(String(diagnosticsOf(late)[0]?.message), /the checkpoint is stale\. The reader's clock says .* more than 3600000 ms after the checkpoint .* and no later checkpoint covers the lines after it/);
    const oldReport = JSON.parse(readFileSync(oldFile, 'utf8')) as Fields;
    assert.deepEqual([(oldReport.checkpoint as Fields).stale, (oldReport.findings as Fields[]).map((entry) => entry.code)], [true, ['E_LEDGER_CHECKPOINT_INVALID']]);
    assert.equal(cli('verify', '--ledger', ledger, ...common, '--now', 'soon').status, 2);
    const filed = cli('verify', '--ledger', ledger, ...common, '--now', String((first.payload.timestamp as number) + 3_600_000), '--out', join(dir, 'report.json'));
    assert.equal(filed.status, 0, filed.stderr);
    assert.equal(filed.stdout, '');
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')), report);
    // A new checkpoint has no witness yet. The gate fails closed on it, and the ledger still takes the witness.
    const next = cli('checkpoint', '--ledger', ledger, '--key', key('tool'), ...common);
    assert.equal(next.status, 0, next.stderr);
    const nextHash = (JSON.parse(next.stdout) as Fields).entry_hash as string;
    const unwitnessed = cli('verify', '--ledger', ledger, ...common);
    assert.deepEqual(diagnosticsOf(unwitnessed).map((entry) => [entry.code, entry.message]), [['E_LEDGER_WITNESS_INVALID', `line ${world.records.length + 1}: the checkpoint has no witness from an independent domain, so the gate fails closed on it`]]);
    assert.equal(cli('witness', '--ledger', ledger, '--checkpoint', H('nope'), '--domain', 'witness.example', '--key', key('witness'), ...common).status, 1);
    const witnessed = cli('witness', '--ledger', ledger, '--checkpoint', nextHash, '--domain', 'witness.example', '--key', key('witness'), '--anchor', 'log/7', ...common);
    assert.equal(witnessed.status, 0, witnessed.stderr);
    const after = cli('verify', '--ledger', ledger, ...common);
    assert.equal(after.status, 0, after.stderr);
    assert.equal(((JSON.parse(after.stdout) as Fields).checkpoint as Fields).seq, world.records.length + 1);
    // The view at the latest checkpoint, and what a reader makes of it. An earlier checkpoint is exported by name while the next came in time.
    const view = join(dir, 'view.json');
    const exported = cli('export', '--ledger', ledger, '--checkpoint', nextHash, '--key', key('tool'), ...common, '--out', view);
    assert.equal(exported.status, 0, exported.stderr);
    const document = JSON.parse(readFileSync(view, 'utf8')) as Fields;
    assert.deepEqual(viewProblems(document), []);
    assert.equal(document.view_digest, viewDigest(document));
    assert.equal(document.checkpoint_hash, nextHash);
    assert.equal((document.entries as Fields[]).length, 2);
    const earlier = cli('export', '--ledger', ledger, '--checkpoint', first.entry_hash, '--key', key('tool'), ...common);
    assert.equal(earlier.status, 0, earlier.stderr);
    assert.equal((JSON.parse(earlier.stdout) as Fields).checkpoint_hash, first.entry_hash);
    const checked = cli('verify-view', '--view', view, '--ledger', ledger, ...common);
    assert.equal(checked.status, 0, checked.stderr);
    assert.deepEqual(JSON.parse(checked.stdout), { ahua_ledger_view: '0.1', ok: true, view_kind: 'export', checkpoint: nextHash, entries: 2, evidence: 2 });
    // A view that lies about the ledger, with a fresh attestation over the lie.
    const lying = structuredClone(document) as unknown as Fields;
    ((lying.entries as Fields[])[0] as Fields).state = 'revoked';
    const lied = buildView(nextHash, lying.entries as Fields[], world.pair.tool.private, world.fp('tool'));
    const lieFile = join(dir, 'lie.json');
    writeFileSync(lieFile, canonicalize(lied));
    const caught = cli('verify-view', '--view', lieFile, '--ledger', ledger, ...common);
    assert.deepEqual(diagnosticsOf(caught).map((entry) => [entry.code, entry.path]), [['E_LEDGER_VIEW_INVALID', '/entries/0/state']]);
    // A view whose digest does not recompute, one attested by a seat, and a fixture view.
    const stale = structuredClone(document) as unknown as Fields;
    ((stale.entries as Fields[])[1] as Fields).result = 'fail';
    const staleFile = join(dir, 'stale.json');
    writeFileSync(staleFile, JSON.stringify(stale));
    assert.match(diagnosticsOf(cli('verify-view', '--view', staleFile, '--ledger', ledger, ...common)).map((entry) => String(entry.message)).join(' | '), /view_digest [0-9a-f]{64} is written; the entries hash to [0-9a-f]{64}/);
    const seatView = buildView(nextHash, document.entries as Fields[], world.pair.builder.private, world.fp('builder'));
    const seatFile = join(dir, 'seat.json');
    writeFileSync(seatFile, canonicalize(seatView));
    const bySeat = cli('verify-view', '--view', seatFile, '--ledger', ledger, ...common);
    assert.deepEqual(diagnosticsOf(bySeat).map((entry) => entry.code), ['E_LEDGER_VIEW_INVALID']);
    assert.match(String(diagnosticsOf(bySeat)[0]?.message), /is not registered as a ledger tool key/);
    const fixture: Fields = { view_format_version: '0.1', view_kind: 'fixture', checkpoint_hash: nextHash, entries: [] };
    fixture.view_digest = viewDigest(fixture);
    const fixtureFile = join(dir, 'fixture.json');
    writeFileSync(fixtureFile, JSON.stringify(fixture));
    const refused = cli('verify-view', '--view', fixtureFile, '--ledger', ledger, ...common);
    assert.match(String(diagnosticsOf(refused)[0]?.message), /the view is of kind "fixture"\. A fixture view is accepted only by ahuav in explicit fixture mode/);
    // A suite-freeze or a state-transition entry is declared by a fixture view. An export view that carries one is refused at the kind of the entry.
    for (const declared of [
      { kind: 'state-transition', id: 'move-1', subject_kind: 'counterexample', subject_id: COUNTEREXAMPLE, from_state: 'open', to_state: 'refuted_by' },
      { kind: 'suite-freeze', id: 'suite-1', obligation_id: OBLIGATION, test_suite_hash: H('a suite as frozen') },
    ]) {
      const entry: Fields = { ...declared, signatures: [{ key_fingerprint: H('a verifier'), signer_kind: 'seat', signer_id: 'seat-verifier', role: 'Verifier' }], inclusion: { checkpoint_hash: nextHash, seq: 8 } };
      const carrying = buildView(nextHash, [...(document.entries as Fields[]), entry], world.pair.tool.private, world.fp('tool'));
      const carryingFile = join(dir, `carrying-${String(declared.kind)}.json`);
      writeFileSync(carryingFile, canonicalize(carrying));
      assert.deepEqual(diagnosticsOf(cli('verify-view', '--view', carryingFile, '--ledger', ledger, ...common)).map((found) => [found.code, found.path]), [['E_LEDGER_VIEW_INVALID', '/entries/2/kind']]);
    }
    // Export needs the blob store, a ledger that verifies, and a ledger tool key for its attestation.
    assert.equal(cli('export', '--ledger', ledger, '--checkpoint', nextHash, '--key', key('tool'), '--trust', trust, '--keys', keys).status, 2);
    assert.equal(cli('export', '--ledger', ledger, '--checkpoint', nextHash, '--key', key('builder'), ...common).status, 1);
    assert.equal(cli('export', '--ledger', ledger, '--checkpoint', H('nope'), '--key', key('tool'), ...common).status, 1);
    // With a blob store, evidence is appended only over blobs that are in the store. Without one nothing looks at blobs, and verify then says so.
    const missing = join(dir, 'missing.json');
    // Dated after the witness the command line just wrote: time moves forward along the chain.
    writeFileSync(missing, JSON.stringify(world.evidence('E0', 'verifier', { timestamp: Date.now() + 60_000, nonce: 'e'.repeat(32), raw_log_blob_hash: H('a log that is not there') })));
    const noBlob = cli('append', '--ledger', ledger, '--kind', 'evidence', '--payload', missing, '--key', key('verifier'), ...common);
    assert.deepEqual(diagnosticsOf(noBlob).map((entry) => [entry.code, entry.path]), [['E_LEDGER_BLOB_UNRESOLVED', '/payload/raw_log_blob_hash']]);
    const copy = join(dir, 'copy.jsonl');
    const blind = cli('append', '--ledger', ledger, '--kind', 'evidence', '--payload', missing, '--key', key('verifier'), '--trust', trust, '--keys', keys, '--out', copy);
    assert.equal(blind.status, 0, blind.stderr);
    assert.equal((JSON.parse(blind.stdout) as Fields).seq, world.records.length + 3);
    assert.deepEqual([...new Set(diagnosticsOf(cli('verify', '--ledger', copy, ...common)).map((entry) => entry.code))], ['E_LEDGER_BLOB_UNRESOLVED']);
    // An evidence payload without its three producer fields is completed from the key that signs it. The runner writes such payloads.
    const { producer_key_fingerprint: _fingerprint, producer_role: _role, producer_seat: _seat, ...unsigned } = world.evidence('E1', 'tester', { timestamp: Date.now() + 180_000, nonce: 'd'.repeat(32) });
    const unsignedFile = join(dir, 'unsigned.json');
    writeFileSync(unsignedFile, JSON.stringify(unsigned));
    const completed = cli('append', '--ledger', copy, '--kind', 'evidence', '--payload', unsignedFile, '--key', key('tester'), '--trust', trust, '--keys', keys);
    assert.equal(completed.status, 0, completed.stderr);
    const last = JSON.parse(readFileSync(copy, 'utf8').trimEnd().split('\n').at(-1) as string) as Fields;
    assert.deepEqual([(last.payload as Fields).producer_key_fingerprint, (last.payload as Fields).producer_role, (last.payload as Fields).producer_seat], [world.fp('tester'), 'Tester', 'seat-tester']);
    // Some of the three is not completed: the shape check refuses it.
    writeFileSync(unsignedFile, JSON.stringify({ ...unsigned, producer_seat: 'seat-tester' }));
    assert.deepEqual([...new Set(diagnosticsOf(cli('append', '--ledger', copy, '--kind', 'evidence', '--payload', unsignedFile, '--key', key('tester'), '--trust', trust, '--keys', keys)).map((entry) => entry.path))], ['/payload/producer_key_fingerprint', '/payload/producer_role']);
    assert.equal(cli('verify', '--ledger', ledger, ...common).status, 0);
    assert.equal(cli('append', '--ledger', ledger, '--kind', 'evidence', '--payload', missing, '--key', key('verifier'), ...common, '--out', copy).status, 1);
    // A tampered ledger is refused, and nothing is appended to it.
    const tampered = readFileSync(ledger, 'utf8').replace('"count":12', '"count":13');
    assert.notEqual(tampered, readFileSync(ledger, 'utf8'));
    writeFileSync(ledger, tampered);
    const refusedAppend = cli('append', '--ledger', ledger, '--kind', 'evidence', '--payload', missing, '--key', key('verifier'), ...common);
    assert.equal(refusedAppend.status, 1);
    assert.equal(readFileSync(ledger, 'utf8'), tampered);
    assert.deepEqual([...new Set(diagnosticsOf(refusedAppend).map((entry) => entry.code))], ['E_LEDGER_CHAIN_BROKEN']);
    assert.equal(cli('checkpoint', '--ledger', ledger, '--key', key('tool'), ...common).status, 1);
    // Usage.
    for (const args of [[], ['bogus'], ['append', '--ledger'], ['verify', '--ledger', ledger, '--nope'], ['key-add', '--keys', keys]]) {
      const done = cli(...args);
      assert.equal(done.status, 2, `${args.join(' ')}: ${done.stderr}`);
      assert.match(done.stderr, /usage: node tools\/ahuad\/cli\.ts <command> \[options\]/);
    }
    // An input that cannot be read is one diagnostic, not a crash.
    const missingLedger = cli('verify', '--ledger', join(dir, 'nowhere.jsonl'), '--trust', trust, '--keys', keys);
    assert.equal(missingLedger.status, 1);
    assert.equal(diagnosticsOf(missingLedger)[0]?.code, 'E_LEDGER_MALFORMED');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The diagnostics of a refused command: one document, every code registered to ahuad, the document valid against ahuadiag (with ajv). */
function diagnosticsOf(done: Run): Fields[] {
  assert.equal(done.status, 1, done.stderr);
  assert.equal(done.stdout, '');
  assert.ok(done.stderr.endsWith('\n') && !done.stderr.includes('\r'));
  const document = JSON.parse(done.stderr) as Fields;
  assert.equal(document.ahua_diag, '0.2');
  assert.deepEqual(document.tool, { name: 'ahuad', version: '0.1.0' });
  const registry = JSON.parse(readFileSync(join(ROOT, 'schema', 'diagnostics.json'), 'utf8')) as { codes: { code: string; owner: string }[] };
  const diagnostics = document.diagnostics as Fields[];
  for (const diagnostic of diagnostics) {
    const owner = registry.codes.find((entry) => entry.code === diagnostic.code)?.owner;
    assert.equal(owner, 'ahuad', `${String(diagnostic.code)} is registered to ${String(owner)}`);
  }
  const schema = ajv();
  if (typeof schema !== 'string') {
    const loaded = schema as { diag: (document: unknown) => boolean; errors: () => string };
    assert.equal(loaded.diag(document), true, loaded.errors());
  }
  return diagnostics;
}

/** ajv with every schema loaded, or the reason it is not there. */
function ajv(): object | string {
  try {
    const require = createRequire(import.meta.url);
    const { Ajv2020 } = require('ajv/dist/2020.js') as { Ajv2020: new (options: object) => { addSchema(schema: object): void; getSchema(key: string): (data: unknown) => boolean; errorsText(errors: unknown[] | null | undefined): string } };
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    for (const name of readdirSync(join(ROOT, 'schema')).filter((entry) => entry.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(readFileSync(join(ROOT, 'schema', name), 'utf8')));
    let errors: unknown[] | null | undefined;
    const wrap = (id: string) => (data: unknown): boolean => {
      const ok = ajv.getSchema(id)(data);
      errors = (ajv.getSchema(id) as unknown as { errors?: unknown[] }).errors;
      return ok;
    };
    return { view: wrap('urn:ahua:schema:ledger-view:v0'), diag: wrap('urn:ahua:schema:ahuadiag:v0'), errors: () => ajv.errorsText(errors) };
  } catch (error) {
    return `ajv not found: set NODE_PATH to a node_modules that has ajv (${(error as Error).message})`;
  }
}
