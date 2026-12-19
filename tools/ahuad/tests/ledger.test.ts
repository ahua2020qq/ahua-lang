// ahuad, the ledger itself: digests, signatures, the shape of a record, the chain, the key
// registry, time, blobs and replay.
//
//   node --test tools/ahuad/tests/ledger.test.ts
//
// With ajv on the node path, the hand-written record shape is also checked against
// schema/ahualedger.schema.json on a working ledger and on random edits of its records.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalize } from '../../ahuac/src/jcs.ts';
import { recordProblems, verifyDigest, type Fields, type LedgerRecord } from '../src/record.ts';
import { chainProblems, parseLedger } from '../src/ledger.ts';
import { BLOBS, H, ID, T0, World, ZERO, bytes, cosign, finding, gated, reworkLast, resignLast, rewriteLast, signatureBy, verifyLedger, type Name } from './world.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');

/** A record seen without types: the mutations below reach into it at any depth, and the shape check says whether what is left is still a record. */
type Loose = Record<string, any>;

/** A key_event record about the world's spare key, with the fields the test gives. */
function keyEvent(world: World, extra: Fields, by: 'registry' | 'builder' = 'registry'): LedgerRecord {
  const payload: Fields = { action: 'register', key_fingerprint: world.fp('other'), subject_kind: 'seat', subject_id: 'seat-other', role: 'Tester', effective_at: world.clock, timestamp: world.tick(), nonce: world.nonce(), registrar_key_fingerprint: world.fp(by), ...extra };
  for (const key of Object.keys(payload)) if (payload[key] === undefined) delete payload[key];
  return world.add('key_event', payload, [by]);
}

test('a record carries three digests, each over what its definition says', () => {
  const world = World.opened();
  const record = world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  assert.equal(record.payload_digest, H(canonicalize(record.payload)));
  assert.equal(record.record_digest, H(canonicalize({ ahua_ledger: '0.2', seq: record.seq, prev_hash: record.prev_hash, id: record.id, kind: 'evidence', payload_digest: record.payload_digest })));
  const { entry_hash: _entryHash, ...rest } = record;
  assert.equal(record.entry_hash, H(canonicalize(rest)));
  assert.equal(record.seq, 8);
  assert.equal(record.prev_hash, world.records[6]?.entry_hash);
  // The signature is over the 32 raw bytes of record_digest, and over nothing else.
  const signature = record.signatures[0]?.value as string;
  assert.equal(verifyDigest(world.pair.verifier.public, record.record_digest, signature), true);
  assert.equal(verifyDigest(world.pair.verifier.public, record.payload_digest, signature), false);
  // The same payload on another line is another record: the line number and the predecessor are inside record_digest.
  const again = world.add('evidence', record.payload, ['verifier']);
  assert.notEqual(again.record_digest, record.record_digest);
  assert.equal(again.payload_digest, record.payload_digest);
  assert.equal(again.prev_hash, record.entry_hash);
  // What a signature says of its signer is what the registry says.
  assert.deepEqual(record.signatures, [{ algorithm: 'ed25519', key_fingerprint: world.fp('verifier'), signer_kind: 'seat', signer_id: 'seat-verifier', role: 'Verifier', value: signature }]);
});

test('a working ledger verifies: every line signed, in order, over the blobs it names', () => {
  const world = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
    w.add('evidence', w.evidence('E1', 'tester'), ['tester']);
    w.add('evidence', w.evidence('E2', 'critic'), ['critic']);
  });
  const verification = world.verify();
  assert.deepEqual(verification.findings, []);
  assert.equal(verification.report.ok, true);
  assert.equal(verification.report.records, world.records.length);
  assert.equal(verification.report.head_hash, world.records.at(-1)?.entry_hash);
  assert.equal(verification.report.blobs_checked, true);
});

test('the shape of a record is checked field by field', () => {
  const world = World.opened();
  const e0 = world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  const e1 = world.add('evidence', world.evidence('E1', 'tester'), ['tester']);
  const transition = world.add('transition', world.transition('builder', 'change', ID(701), 'DRAFT', 'PROPOSED'), ['builder']);
  const checkpoint = world.checkpoint();
  const witness = world.witness(checkpoint);
  world.register('other', 'seat', 'seat-other', 'Tester');
  const revoke = keyEvent(world, { action: 'revoke', reason: 'left the team', reason_code: 'retirement' });
  assert.deepEqual(world.codes(), []);
  const first = world.records[0] as LedgerRecord;
  const cases: [string, LedgerRecord, (copy: Loose) => void, string][] = [
    ['a field the schema does not have', e0, (r) => { r.mood = 'bright'; }, '/mood'],
    ['seq 0', e0, (r) => { r.seq = 0; }, '/seq'],
    ['the first line with a predecessor', first, (r) => { r.prev_hash = H('x'); }, '/prev_hash'],
    ['a later line with the zero predecessor', e0, (r) => { r.prev_hash = ZERO; }, '/prev_hash'],
    ['a record without a signature', e0, (r) => { r.signatures = []; }, '/signatures'],
    ['a seat signature without a role', e0, (r) => { delete r.signatures[0]?.role; }, '/signatures/0/role'],
    ['a signature that is not 64 bytes', e0, (r) => { r.signatures[0]!.value = 'AAAA'; }, '/signatures/0/value'],
    ['signatures that are not an array', e0, (r) => { r.signatures = {}; }, '/signatures'],
    ['a signer kind the schema does not have', e0, (r) => { r.signatures[0]!.signer_kind = 'robot'; }, '/signatures/0/signer_kind'],
    ['an unknown kind', e0, (r) => { r.kind = 'note'; }, '/kind'],
    ['an id that is not a ULID', e0, (r) => { r.id = 'not-a-ulid'; }, '/id'],
    ['E1 without a test suite', e1, (r) => { r.payload.test_suite_hash = ZERO; }, '/payload/test_suite_hash'],
    ['E0 with a dataset', e0, (r) => { r.payload.dataset_hash = H('d'); }, '/payload/dataset_hash'],
    ['E1 produced by a Builder', e1, (r) => { r.payload.producer_role = 'Builder'; }, '/payload/producer_role'],
    ['a role that is not one of the seven', e0, (r) => { r.payload.producer_role = 'Mayor'; }, '/payload/producer_role'],
    ['a model without its seed', e0, (r) => { r.payload.model = 'model-a'; }, '/payload/seed'],
    ['a producer seat that is empty', e0, (r) => { r.payload.producer_seat = ''; }, '/payload/producer_seat'],
    ['an obligation id that is not a ULID', e0, (r) => { r.payload.obligation_id = 'ob-1'; }, '/payload/obligation_id'],
    ['a result that is not pass, fail or error', e0, (r) => { r.payload.result = 'maybe'; }, '/payload/result'],
    ['a timestamp that is not a safe integer', e0, (r) => { r.payload.timestamp = 1.5; }, '/payload/timestamp'],
    ['a nonce that is not 16 bytes', e0, (r) => { r.payload.nonce = 'abc'; }, '/payload/nonce'],
    ['a change state that is not one of the nine', transition, (r) => { r.payload.to_state = 'DONE'; }, '/payload/to_state'],
    ['a waiver with no expiry', transition, (r) => { r.payload.to_state = 'REJECTED'; r.payload.waiver = { class: 'ordinary', expires_at: 0, risk_register_digest: H('risk') }; }, '/payload/waiver/expires_at'],
    ['a checkpoint that covers nothing', checkpoint, (r) => { r.payload.count = 0; }, '/payload/count'],
    ['a witness with an empty anchor', witness, (r) => { r.payload.anchor = ''; }, '/payload/anchor'],
    ['a revoke without a reason', revoke, (r) => { delete r.payload.reason; }, '/payload/reason'],
    ['a rotate without the key it replaces', revoke, (r) => { r.payload.action = 'rotate'; }, '/payload/replaces'],
    ['a seat registered without a role', revoke, (r) => { r.payload.action = 'register'; r.payload.subject_kind = 'seat'; delete r.payload.role; }, '/payload/role'],
  ];
  for (const [what, record, mutate, path] of cases) {
    const copy = structuredClone(record) as unknown as Fields;
    mutate(copy as Loose);
    const shaped = recordProblems(copy).map((problem) => problem.path);
    assert.ok(shaped.includes(path), `${what}: ${shaped.join(' ') || 'no problem'}`);
  }
  assert.deepEqual(world.codes(), []);
});

test('the record shape agrees with the schema', { skip: typeof ajv() === 'string' ? (ajv() as string) : false }, () => {
  const schema = ajv() as { validate: (record: unknown) => boolean; errors: () => string };
  const world = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
    w.add('evidence', w.evidence('E1', 'tester'), ['tester']);
    w.add('evidence', w.evidence('E2', 'critic'), ['critic']);
    w.add('transition', w.transition('builder', 'change', ID(701), 'DRAFT', 'PROPOSED'), ['builder']);
    w.add('transition', w.transition('integrator', 'obligation', ID(700), 'open', 'waived', { waiver: { class: 'exception', expires_at: w.clock + 86_400_000, risk_register_digest: H('risk') } }), ['integrator', 'boss', 'warden']);
  });
  const agree = (record: unknown, label: string): void => {
    const mine = recordProblems(record).length === 0;
    const theirs = schema.validate(record);
    assert.equal(mine, theirs, `${label}: hand-written ${mine}, schema ${theirs}${theirs ? '' : ` (${schema.errors()})`}`);
  };
  for (const record of world.records) agree(record, `line ${record.seq}`);
  // The exception waiver of line 12 is where the schema asks for two signatures, one by a human key. However its signatures are cut down, the two readings agree.
  const waived = structuredClone(world.records[11]) as LedgerRecord;
  const signedBy = (...names: Name[]): unknown => ({ ...waived, signatures: names.map((name) => signatureBy(world, name, waived.record_digest)) });
  const cuts: [string, unknown, boolean][] = [
    ['integrator, boss and warden', signedBy('integrator', 'boss', 'warden'), true],
    ['integrator and boss', signedBy('integrator', 'boss'), true],
    ['boss and warden', signedBy('boss', 'warden'), true],
    ['integrator alone', signedBy('integrator'), false],
    ['boss alone', signedBy('boss'), false],
    ['integrator and tester, no human', signedBy('integrator', 'tester'), false],
    ['nobody', { ...waived, signatures: [] }, false],
  ];
  for (const [label, record, expected] of cuts) {
    assert.equal(recordProblems(record).length === 0, expected, label);
    agree(record, label);
  }
  // Random edits, one value at a time: the two readings of a record never disagree.
  let seed = 20261219;
  const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const values: unknown[] = [null, true, false, 0, 1, -1, 1.5, 9007199254740992, '', 'x', ZERO, H('y'), 'ed25519', 'E0', 'E1', 'E2', 'DRAFT', 'open', 'register', 'compromise', ID(1), 'a'.repeat(32), 'A'.repeat(86) + '==', [], {}, { a: 1 }, 'seat', 'human'];
  for (let round = 0; round < 2000; round++) {
    const copy = structuredClone(world.records[random(world.records.length)]) as unknown as { [key: string]: unknown };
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

/** ajv with every schema loaded, or the reason it is not there. */
function ajv(): object | string {
  try {
    const require = createRequire(import.meta.url);
    const { Ajv2020 } = require('ajv/dist/2020.js') as { Ajv2020: new (options: object) => { addSchema(schema: object): void; getSchema(key: string): (data: unknown) => boolean; errorsText(errors: unknown[] | null | undefined): string } };
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    for (const name of readdirSync(join(ROOT, 'schema')).filter((entry) => entry.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(readFileSync(join(ROOT, 'schema', name), 'utf8')));
    const validate = ajv.getSchema('urn:ahua:schema:ahualedger:v0') as (data: unknown) => boolean;
    const holder: { errors?: unknown[] } = {};
    const wrapped = (record: unknown): boolean => {
      const ok = validate(record);
      holder.errors = (validate as unknown as { errors?: unknown[] }).errors;
      return ok;
    };
    return { validate: wrapped, errors: () => ajv.errorsText(holder.errors) };
  } catch (error) {
    return `ajv not found: set NODE_PATH to a node_modules that has ajv (${(error as Error).message})`;
  }
}

// ---- the chain ----

test('the chain: one line after another, each tied to the one before', () => {
  const world = gated((w) => {
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
    w.add('evidence', w.evidence('E0', 'verifier'), ['verifier']);
  });
  const lines = world.text().split('\n').filter((line) => line !== '');
  const chain = (text: string): string[] => chainProblems(parseLedger(bytes(text))).map((problem) => `${problem.path}: ${problem.message}`);
  const codes = (text: string): string[] => verifyLedger(parseLedger(bytes(text)), { trust: world.trust, keys: world.store, blobStore: BLOBS.dir, checkBlobs: true, checkpoint: null, now: null }).findings.map((entry) => entry.code);
  assert.deepEqual(chain(world.text()), []);
  // A line taken out: the next line's seq and predecessor no longer fit.
  const without = [...lines.slice(0, 2), ...lines.slice(3)].join('\n');
  const missing = chain(without);
  assert.equal(missing[0], '/seq: line 3 says seq 4: seq counts the lines from 1');
  assert.equal(missing[1], `/prev_hash: written ${world.records[2]?.entry_hash}, the entry_hash of line 2 is ${world.records[1]?.entry_hash}`);
  // Every line after it is one number too high as well.
  assert.deepEqual(missing.slice(2), [5, 6, 7, 8, 9, 10, 11].map((seq) => `/seq: line ${seq - 1} says seq ${seq}: seq counts the lines from 1`));
  // The payload text changed after signing. The digests written on the line were not touched, so payload_digest and entry_hash are the ones that no longer hold; record_digest covers the written payload_digest, which did not change.
  const doctored = lines.map((line, index) => (index === 8 ? line.replace('"result":"pass"', '"result":"fail"') : line)).join('\n');
  assert.deepEqual(chain(doctored).map((problem) => problem.split(':')[0]), ['/payload_digest', '/entry_hash']);
  assert.deepEqual([...new Set(codes(doctored))], ['E_LEDGER_CHAIN_BROKEN']);
  // A signature added after the entry_hash was taken: the next line quotes the entry_hash as written, so only this line's own is off.
  const signed = lines.map((line, index) => (index === 9 ? line.replace('"signatures":[{', '"signatures":[{"algorithm":"ed25519","key_fingerprint":"' + H('z') + '","signer_kind":"human","signer_id":"x","value":"' + 'B'.repeat(86) + '=="},{') : line)).join('\n');
  assert.deepEqual(chain(signed).map((problem) => problem.split(':')[0]), ['/entry_hash']);
  // Two lines swapped.
  const swapped = [...lines.slice(0, 2), lines[3] as string, lines[2] as string, ...lines.slice(4)].join('\n');
  assert.ok(chain(swapped).some((problem) => problem.startsWith('/seq: line 4 says seq 3')), chain(swapped).join(' | '));
});

test('a file that is not a ledger is refused as a whole', () => {
  const world = gated();
  const good = world.text();
  const problems = (data: Uint8Array): string[] => parseLedger(data).problems.map((problem) => problem.message);
  assert.deepEqual(problems(new Uint8Array()), ['the ledger is empty']);
  assert.deepEqual(problems(bytes('\ufeff' + good)), ['a byte order mark is not part of the ledger']);
  assert.deepEqual(problems(bytes(good.replace('\n', '\r\n'))), ['lines end with LF; a carriage return is not part of the ledger']);
  assert.deepEqual(problems(bytes(`${good}\n`)), ['an empty line is not a record']);
  assert.match(problems(bytes(good.replace('\n', '\n{not json}\n')))[0] ?? '', /^not JSON: /);
  assert.match(problems(bytes(good.replace('\n', '\n{"ahua_ledger":"0.2","ahua_ledger":"0.2"}\n')))[0] ?? '', /^not JSON: /);
  assert.match(problems(bytes(good.replace('\n', '\n{"ahua_ledger":"\\ud800"}\n')))[0] ?? '', /^not JSON: /);
  assert.deepEqual(problems(new Uint8Array([0xff, 0xfe, 0x0a])), ['the ledger is not valid UTF-8']);
  // A line that is not a record is reported with its line and where it is; the lines after it are still read, the chain is not.
  const misshapen = parseLedger(bytes(good.replace('\n', '\n{"ahua_ledger":"0.2"}\n')));
  assert.equal(misshapen.records.length, world.records.length);
  assert.equal(misshapen.problems[0]?.line, 2);
  assert.ok((misshapen.problems.length ?? 0) >= 8);
  assert.deepEqual(chainProblems(misshapen), []);
  const verification = verifyLedger(misshapen, { trust: world.trust, keys: world.store, blobStore: BLOBS.dir, checkBlobs: true, checkpoint: null, now: null });
  assert.deepEqual([...new Set(verification.findings.map((entry) => entry.code))], ['E_LEDGER_MALFORMED']);
  assert.equal(verification.report.ok, false);
  assert.equal(verification.diagnostics[0]?.node, null);
  // A line that is not a record has no id to point at, so the diagnostic says where the line starts.
  assert.match(verification.diagnostics[0]?.path ?? '', /^\/offset\/1033$/);
});

// ---- signatures and the registry ----

test('signatures: who signed, with a key the registry knows and that was in force', () => {
  // A forged signature: a real signature by the same key, over another record's digest.
  const forged = World.opened();
  forged.add('evidence', forged.evidence('E0', 'verifier'), ['verifier']);
  const earlier = forged.records.at(-1)?.signatures[0]?.value as string;
  forged.add('evidence', forged.evidence('E0', 'verifier'), ['verifier']);
  const value = forged.records.at(-1)?.signatures[0]?.value as string;
  assert.notEqual(earlier, value);
  rewriteLast(forged, (record) => {
    record.signatures = [{ ...(record.signatures as Fields[])[0], value: earlier }];
  });
  assert.equal(finding(forged, 'E_LEDGER_SIGNATURE_INVALID', /does not verify over record_digest/).includes(forged.records.at(-1)?.record_digest as string), true);
  // A key nobody registered.
  const outsider = World.opened();
  outsider.add('evidence', outsider.evidence('E0', 'verifier'), ['verifier']);
  const line = outsider.records.length;
  cosign(outsider, 'other');
  assert.match(finding(outsider, 'E_LEDGER_KEY_UNREGISTERED', new RegExp(`^line ${line}: the key ${outsider.fp('other')} is not in the key registry$`)), /key registry/);
  assert.equal(outsider.codes().length, 1);
  // The same key with no public key known for it.
  const unknown = World.opened();
  unknown.add('evidence', unknown.evidence('E0', 'verifier'), ['verifier']);
  cosign(unknown, 'other');
  unknown.store.keys.delete(unknown.fp('other'));
  assert.match(finding(unknown, 'E_LEDGER_KEY_UNREGISTERED', new RegExp(`^line ${line}: no public key is known for key ${unknown.fp('other')}$`)), /no public key/);
  // What a signature says of its signer is the registry's to say.
  const claimed = World.opened();
  claimed.add('evidence', claimed.evidence('E0', 'verifier'), ['verifier']);
  rewriteLast(claimed, (record) => {
    (record.signatures as Fields[])[0]!.signer_id = 'seat-builder';
  });
  finding(claimed, 'E_LEDGER_KEY_UNREGISTERED', /the signature by key [0-9a-f]{64} signed as "seat-builder", registered as "seat-verifier"/);
  // The record names a producer that did not sign it.
  const unsigned = World.opened();
  unsigned.add('evidence', unsigned.evidence('E0', 'verifier'), ['builder']);
  assert.equal(unsigned.verify().findings[0]?.path, '/payload/producer_key_fingerprint');
  assert.match(finding(unsigned, 'E_LEDGER_SIGNATURE_INVALID', /names key [0-9a-f]{64} as its producer, and that key is not among its signatures/), /producer/);
  // The record gives its key a role or a seat the registry does not.
  const promoted = World.opened();
  promoted.add('evidence', promoted.evidence('E0', 'verifier', { producer_role: 'Tester' }), ['verifier']);
  const role = promoted.verify().findings[0];
  assert.deepEqual([role?.code, role?.path, role?.expected], ['E_LEDGER_KEY_UNREGISTERED', '/payload/producer_role', null]);
  assert.match(role?.message ?? '', /the record calls key [0-9a-f]{64} Tester of "seat-verifier"; the registry has it as seat with role Verifier/);
});

test('a key that was revoked cannot sign after the revocation, and can before it', () => {
  const world = World.opened();
  world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  world.add('key_event', { action: 'revoke', key_fingerprint: world.fp('verifier'), subject_kind: 'seat', subject_id: 'seat-verifier', role: 'Verifier', effective_at: world.clock, timestamp: world.tick(), nonce: world.nonce(), reason: 'key seen in a log', reason_code: 'compromise', registrar_key_fingerprint: world.fp('registry') }, ['registry']);
  world.add('evidence', world.evidence('E0', 'tester'), ['tester']);
  // Signed with the revoked key by hand, the writer having refused to: payload and signature both say the verifier produced it.
  reworkLast(world, 'verifier', (payload) => {
    payload.producer_key_fingerprint = world.fp('verifier');
    payload.producer_role = 'Verifier';
    payload.producer_seat = 'seat-verifier';
  });
  const revoked = world.verify().findings;
  assert.deepEqual(revoked.map((entry) => [entry.code, entry.path]), [['E_LEDGER_KEY_REVOKED', '/signatures/0/key_fingerprint']]);
  assert.match(revoked[0]?.message ?? '', /was revoked on line 9 \(compromise\), in force from .*; this record is dated/);
});

test('the registry: one seat one key, changes only by registry keys, all on the chain', () => {
  // A seat cannot change the registry.
  assert.match(finding(withKeyEvent({}, 'builder'), 'E_LEDGER_KEY_EVENT_INVALID', /a registry change is signed by a registry key; key [0-9a-f]{64} is registered as seat with role Builder/), /registry key/);
  // A seat has one key.
  assert.match(finding(withKeyEvent({ subject_id: 'seat-builder', role: 'Builder' }), 'E_LEDGER_KEY_EVENT_INVALID', /seat "seat-builder" already has a key, [0-9a-f]{64}: one seat, one key\. Rotate it instead/), /one seat, one key/);
  // Nothing to revoke.
  assert.match(finding(withKeyEvent({ action: 'revoke', reason: 'x', reason_code: 'other' }), 'E_LEDGER_KEY_EVENT_INVALID', /is not registered: there is nothing to revoke/), /nothing to revoke/);
  // A human key is for one of the two offices.
  assert.match(finding(withKeyEvent({ subject_kind: 'human', subject_id: 'mayor' }), 'E_LEDGER_KEY_EVENT_INVALID', /registered for an office, "mayor"/), /an office/);
  assert.deepEqual(withKeyEvent({ subject_kind: 'human', subject_id: 'warden' }).codes(), []);
  // A rotation changes the key, not the holder.
  assert.match(finding(withKeyEvent({ action: 'rotate', replaces: world0().fp('verifier'), subject_kind: 'tool', subject_id: 'ahuad', role: undefined }), 'E_LEDGER_KEY_EVENT_INVALID', /belongs to seat "seat-verifier" with role Verifier: a rotation changes the key, not the holder/), /not the holder/);
  // A rotation that holds: the new key signs for the seat, the old one is revoked.
  const rotated = World.opened();
  rotated.add('key_event', { action: 'rotate', key_fingerprint: rotated.fp('other'), subject_kind: 'seat', subject_id: 'seat-verifier', role: 'Verifier', effective_at: rotated.clock, timestamp: rotated.tick(), nonce: rotated.nonce(), registrar_key_fingerprint: rotated.fp('registry'), replaces: rotated.fp('verifier') }, ['registry']);
  rotated.add('evidence', rotated.evidence('E0', 'verifier', { producer_key_fingerprint: rotated.fp('other') }), ['other']);
  rotated.add('evidence', rotated.evidence('E0', 'verifier'), ['other']);
  // The writer refuses to sign with the rotated-out key; a record signed with it anyway is what the verifier has to catch.
  resignLast(rotated, 'verifier');
  const findings = rotated.verify().findings;
  assert.deepEqual(findings.map((entry) => [entry.code, entry.message.includes(`${rotated.fp('verifier')} was revoked on line 8 (rotation)`)]), [['E_LEDGER_KEY_REVOKED', true]]);
  // A revoked key is not registered again.
  const twice = World.opened();
  twice.register('other', 'seat', 'seat-other', 'Tester');
  twice.add('key_event', { action: 'revoke', key_fingerprint: twice.fp('other'), subject_kind: 'seat', subject_id: 'seat-other', role: 'Tester', effective_at: twice.clock, timestamp: twice.tick(), nonce: twice.nonce(), reason: 'left', reason_code: 'retirement', registrar_key_fingerprint: twice.fp('registry') }, ['registry']);
  twice.add('key_event', { action: 'register', key_fingerprint: twice.fp('other'), subject_kind: 'seat', subject_id: 'seat-again', role: 'Tester', effective_at: twice.clock, timestamp: twice.tick(), nonce: 'e'.repeat(32), registrar_key_fingerprint: twice.fp('registry') }, ['registry']);
  assert.match(finding(twice, 'E_LEDGER_KEY_EVENT_INVALID', /is already registered; a key is registered once/), /registered once/);
});

/** An opened ledger with one key_event about its spare key. */
function withKeyEvent(extra: Fields, by: 'registry' | 'builder' = 'registry'): World {
  const world = World.opened();
  keyEvent(world, extra, by);
  return world;
}

/** A throwaway world, for fingerprints a message quotes. */
function world0(): World {
  return World.opened();
}

// ---- time, blobs, replay ----

test('time moves forward along the chain', () => {
  const world = World.opened();
  world.add('evidence', world.evidence('E0', 'tester'), ['tester']);
  world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  reworkLast(world, 'verifier', (payload) => {
    payload.timestamp = T0_BACK;
  });
  assert.equal(world.records.at(-1)?.seq, 9);
  const findings = world.verify().findings;
  assert.deepEqual(findings.map((entry) => [entry.code, entry.path]), [['E_LEDGER_TIME_INVALID', '/payload/timestamp']]);
  assert.equal(findings[0]?.expected, new Date(world.records[7]?.payload.timestamp as number).toISOString());
});
/** After the verifier's key was registered (12:05) and before the line above (12:07): only the order of time is wrong. */
const T0_BACK = T0 + 390_000;

test('evidence binds four blobs that can be retrieved and re-hashed', () => {
  const world = World.opened();
  world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  // No store: the record is unresolved, nothing it satisfies counts, and the ledger still holds: a gate finding.
  const none = world.verify({ blobStore: null }).findings;
  assert.deepEqual(none.map((entry) => [entry.code, entry.path, entry.gate]), [['E_LEDGER_BLOB_UNRESOLVED', '/payload/environment_components', true]]);
  assert.match(none[0]?.message ?? '', /no blob store was given/);
  assert.equal(world.verify({ checkBlobs: false }).report.blobs_checked, false);
  // A store without the blobs.
  const empty = mkdtempSync(join(tmpdir(), 'ahuad-empty-'));
  try {
    const missing = world.verify({ blobStore: empty }).findings;
    assert.deepEqual(missing.map((entry) => entry.path), ['/payload/environment_components', '/payload/tool_versions', '/payload/raw_log_blob_hash', '/payload/artifact_blob_hash']);
    // A blob that is there but is not what its digest says.
    writeFileSync(join(empty, BLOBS.log), Buffer.from('something else'));
    assert.match(finding(world, 'E_LEDGER_BLOB_UNRESOLVED', /the raw log is named as [0-9a-f]{64}, and the blob in the store hashes to/, { blobStore: empty }), /hashes to/);
    // A blob that is there under its digest and cannot be read: a directory where the file should be.
    mkdirSync(join(empty, BLOBS.artifact));
    assert.match(finding(world, 'E_LEDGER_BLOB_UNRESOLVED', /the artifact is named as [0-9a-f]{64}, and the blob in the store cannot be read/, { blobStore: empty }), /cannot be read/);
    // A manifest blob that is not a flat manifest.
    const nested = H('{"os":{"name":"linux"}}');
    writeFileSync(join(empty, nested), Buffer.from('{"os":{"name":"linux"}}'));
    rmSync(join(empty, BLOBS.log));
    const flat = World.opened();
    flat.add('evidence', flat.evidence('E0', 'verifier', { environment_components: nested }), ['verifier']);
    assert.match(finding(flat, 'E_LEDGER_BLOB_UNRESOLVED', /the environment manifest [0-9a-f]{64} is not a flat manifest/, { blobStore: empty }), /not a flat manifest/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  assert.deepEqual(world.codes(), []);
});

test('a record presented again is a replay', () => {
  const world = World.opened();
  world.add('evidence', world.evidence('E0', 'verifier'), ['verifier']);
  const first = world.records.at(-1)?.payload.nonce as string;
  world.add('evidence', world.evidence('E1', 'tester', { nonce: first, obligation_id: ID(703) }), ['tester']);
  const replay = world.verify().findings;
  assert.deepEqual(replay.map((entry) => [entry.code, entry.path]), [['E_EVIDENCE_REPLAY', '/payload/nonce']]);
  // Outside evidence a second nonce is a malformed record, not a replay of evidence.
  const other = World.opened();
  const nonce = other.nonce();
  other.add('checkpoint', { head_seq: other.records.length, head_hash: other.records.at(-1)?.entry_hash as string, count: other.records.length, timestamp: other.tick(), nonce, issuer_key_fingerprint: other.fp('tool') }, ['tool']);
  other.add('checkpoint', { head_seq: other.records.length, head_hash: other.records.at(-1)?.entry_hash as string, count: other.records.length, timestamp: other.tick(), nonce, issuer_key_fingerprint: other.fp('tool') }, ['tool']);
  assert.equal(other.verify().findings[0]?.code, 'E_LEDGER_MALFORMED');
});
