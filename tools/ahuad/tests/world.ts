// Shared pieces of the ahuad tests: fixed keys, a blob store on disk, and a ledger under
// construction with a fixed clock and ids in a fixed order, so every run builds the same ledger.

import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addKey, type KeyStore, type TrustPolicy } from '../src/keys.ts';
import { parseLedger, serializeLedger } from '../src/ledger.ts';
import { entryHash, fingerprint, payloadDigest, recordDigest, signDigest, type Fields, type Kind, type LedgerRecord } from '../src/record.ts';
import { buildRecord, registryOf } from '../src/write.ts';
import { verifyLedger, type Verification, type VerifyOptions } from '../src/verify.ts';

export const ID = (n: number): string => `01HF7YAT00${String(n).padStart(16, '0')}`;
export const ZERO = '0'.repeat(64);
export const T0 = Date.UTC(2026, 11, 19, 12, 0, 0);
export const H = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');

export const OBLIGATION = ID(700);
export const OTHER_OBLIGATION = ID(703);
export const PATCH = ID(701);
export const COUNTEREXAMPLE = ID(702);

export interface Pair {
  private: KeyObject;
  public: KeyObject;
}

/** An Ed25519 key pair from a 32-byte seed, so every run has the same keys and the same fingerprints. */
export function pair(seed: number): Pair {
  const bytes = Buffer.alloc(32);
  bytes.writeUInt32BE(seed, 28);
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), bytes]), format: 'der', type: 'pkcs8' });
  return { private: privateKey, public: createPublicKey(privateKey) };
}

/** The blob store every evidence payload below names: four blobs, on disk, removed when the process ends. */
export const BLOBS = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'ahuad-blobs-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  const put = (bytes: Buffer): string => {
    const digest = H(bytes);
    writeFileSync(join(dir, digest), bytes);
    return digest;
  };
  return {
    dir,
    environment: put(Buffer.from('{"node":"24.14.1","os":"linux"}')),
    tools: put(Buffer.from('{"ahuac":"0.2.0","typescript":"7.1.2"}')),
    log: put(Buffer.from('ok 1 - runs\n')),
    artifact: put(Buffer.from('{"ahua":"0.2"}')),
  };
})();

export type Name = 'registry' | 'boss' | 'warden' | 'tool' | 'witness' | 'builder' | 'tester' | 'critic' | 'verifier' | 'integrator' | 'other';
const NAMES: readonly Name[] = ['registry', 'boss', 'warden', 'tool', 'witness', 'builder', 'tester', 'critic', 'verifier', 'integrator', 'other'];

/** A ledger under construction. */
export class World {
  readonly pair: Record<Name, Pair>;
  readonly store: KeyStore = { keys: new Map(), raw: new Map() };
  readonly trust: TrustPolicy;
  readonly records: LedgerRecord[] = [];
  clock = T0;
  private next = 100;

  constructor() {
    this.pair = {} as Record<Name, Pair>;
    NAMES.forEach((name, index) => {
      this.pair[name] = pair(index + 1);
      addKey(this.store, this.pair[name]?.public as KeyObject);
    });
    this.trust = { registry_keys: [this.fp('registry')], boss: [this.fp('boss')], wardens: [this.fp('warden')], writer_domain: 'ledger.example', witness_domains: ['witness.example'], checkpoint_period_ms: 3_600_000 };
  }

  fp(name: Name): string {
    return fingerprint(this.pair[name]?.public as KeyObject);
  }
  tick(): number {
    const at = this.clock;
    this.clock += 60_000;
    return at;
  }
  nonce(): string {
    return (this.records.length + 1).toString(16).padStart(32, '0');
  }
  /** The keys that signed each record, by record id: the command line test signs the same records with the same keys. */
  readonly signers = new Map<string, readonly Name[]>();
  /** Puts a signed record on the end. What the signers say of themselves comes from the registry the ledger has built so far. */
  add(kind: Kind, payload: Fields, signers: readonly Name[], id: string = ID(this.next++)): LedgerRecord {
    const record = buildRecord(this.records.at(-1) ?? null, kind, payload, signers.map((name) => this.pair[name]?.private as KeyObject), registryOf(this.records, this.trust), id);
    this.records.push(record);
    this.signers.set(record.id, signers);
    return record;
  }
  register(name: Name, subject_kind: string, subject_id: string, role?: string): LedgerRecord {
    return this.add('key_event', { action: 'register', key_fingerprint: this.fp(name), subject_kind, subject_id, ...(role === undefined ? {} : { role }), effective_at: this.clock, timestamp: this.tick(), nonce: this.nonce(), registrar_key_fingerprint: this.fp('registry') }, ['registry']);
  }
  /** A ledger with the keys a working ledger needs: a tool, a witness domain and five seats. The clock starts at `start` when one is given. */
  static opened(start?: number): World {
    const world = new World();
    if (start !== undefined) world.clock = start;
    world.register('tool', 'tool', 'ahuad');
    world.register('witness', 'witness', 'witness.example');
    world.register('builder', 'seat', 'seat-builder', 'Builder');
    world.register('tester', 'seat', 'seat-tester', 'Tester');
    world.register('critic', 'seat', 'seat-critic', 'Critic');
    world.register('verifier', 'seat', 'seat-verifier', 'Verifier');
    world.register('integrator', 'seat', 'seat-integrator', 'Integrator');
    return world;
  }
  evidence(level: 'E0' | 'E1' | 'E2', by: 'tester' | 'verifier' | 'critic', extra: Fields = {}): Fields {
    const role = { tester: 'Tester', verifier: 'Verifier', critic: 'Critic' }[by];
    const base: Fields = {
      level,
      schema_version: '0.2',
      subject_semantic_hash: H('subject'),
      obligation_id: OBLIGATION,
      contract_hash: H('contract'),
      interface_closure_hash: H('closure'),
      test_suite_hash: level === 'E1' ? H('suite') : ZERO,
      dataset_hash: ZERO,
      environment_components: BLOBS.environment,
      tool_versions: BLOBS.tools,
      result: 'pass',
      raw_log_blob_hash: BLOBS.log,
      artifact_blob_hash: BLOBS.artifact,
      timestamp: this.tick(),
      nonce: this.nonce(),
      producer_key_fingerprint: this.fp(by),
      producer_role: role,
      producer_seat: `seat-${by}`,
    };
    if (level === 'E2') Object.assign(base, { model: 'model-a', seed: 7, prompt_hash: H('prompt'), context_slice_digest: H('slice'), provenance_attainment: 'attested', model_family_attainment: 'attested' });
    return { ...base, ...extra };
  }
  /** A state change. What the actor says of itself is read from the registry. */
  transition(by: Name, subject_kind: string, subject_id: string, from: string, to: string, extra: Fields = {}): Fields {
    const entry = registryOf(this.records, this.trust).get(this.fp(by));
    return { subject_kind, subject_id, from_state: from, to_state: to, reason: `${from} to ${to}`, timestamp: this.tick(), nonce: this.nonce(), actor_key_fingerprint: this.fp(by), actor_role: entry?.role ?? 'Verifier', actor_seat: entry?.subject_id ?? by, ...extra };
  }
  checkpoint(extra: Fields = {}): LedgerRecord {
    const last = this.records.at(-1) as LedgerRecord;
    return this.add('checkpoint', { head_seq: last.seq, head_hash: last.entry_hash, count: last.seq, timestamp: this.tick(), nonce: this.nonce(), issuer_key_fingerprint: this.fp('tool'), ...extra }, ['tool']);
  }
  witness(record: LedgerRecord, extra: Fields = {}): LedgerRecord {
    return this.add('witness', { checkpoint_id: record.id, checkpoint_seq: record.seq, checkpoint_hash: record.entry_hash, domain: 'witness.example', timestamp: this.tick(), nonce: this.nonce(), witness_key_fingerprint: this.fp('witness'), ...extra }, ['witness']);
  }
  text(): string {
    return serializeLedger(this.records);
  }
  verify(extra: Partial<VerifyOptions> = {}): Verification {
    return verifyLedger(parseLedger(Buffer.from(this.text(), 'utf8')), { trust: this.trust, keys: this.store, blobStore: BLOBS.dir, checkBlobs: true, checkpoint: null, now: null, ...extra });
  }
  /** The codes of the findings a verification reports. */
  codes(extra: Partial<VerifyOptions> = {}): string[] {
    return this.verify(extra).findings.map((finding) => finding.code);
  }
}

/** A ledger that ends in a checkpoint with a witness over it. */
export function gated(buildUp: (world: World) => void = () => undefined): World {
  const world = World.opened();
  buildUp(world);
  const checkpoint = world.checkpoint();
  world.witness(checkpoint);
  return world;
}

export const bytes = (text: string): Uint8Array => Buffer.from(text, 'utf8');

// ---- records signed or changed by hand, for what the writer itself refuses to write ----

/** Rewrites the last record with `change`, its entry_hash recomputed: the chain holds, and only what changed is wrong. */
export function rewriteLast(world: World, change: (record: Fields) => void): World {
  const { entry_hash: _old, ...last } = world.records.pop() as unknown as LedgerRecord;
  const record = last as Fields;
  change(record);
  world.records.push({ ...record, entry_hash: entryHash(record) } as LedgerRecord);
  return world;
}

/** A signature by one of the world's keys, saying of the signer what the ledger's registry says at that point. */
export function signatureBy(world: World, by: Name, digest: string): Fields {
  const fp = world.fp(by);
  const entry = registryOf(world.records, world.trust).get(fp);
  // A key the registry does not know claims a seat for itself: the claims are there to be checked.
  const role = entry?.role ?? (entry === undefined ? 'Tester' : null);
  return { algorithm: 'ed25519', key_fingerprint: fp, signer_kind: entry?.subject_kind ?? 'seat', signer_id: entry?.subject_id ?? `seat-${by}`, ...(role === null ? {} : { role }), value: signDigest(world.pair[by]?.private as KeyObject, digest) };
}

/** Puts a second signature, by `name`, on the last record. The chain holds; the signer is what the test makes of it. */
export function cosign(world: World, name: Name): World {
  return rewriteLast(world, (record) => {
    record.signatures = [...(record.signatures as Fields[]), signatureBy(world, name, record.record_digest as string)];
  });
}

/** Signs the last record by `name` alone. */
export function resignLast(world: World, name: Name): World {
  return rewriteLast(world, (record) => {
    record.signatures = [signatureBy(world, name, record.record_digest as string)];
  });
}

/** Changes the payload of the last record: digests recomputed, signed again by `by`. The chain holds; what changed is what is wrong. */
export function reworkLast(world: World, by: Name, change: (payload: Fields) => void): World {
  const { entry_hash: _old, signatures: _signatures, ...last } = world.records.pop() as unknown as LedgerRecord;
  const payload = structuredClone(last.payload) as Fields;
  change(payload);
  const body = { ...last, payload, payload_digest: payloadDigest(payload) };
  // record_digest covers six fields of the record, whatever else is lying next to them.
  const record_digest = recordDigest(body as LedgerRecord);
  const final = { ...body, record_digest, signatures: [signatureBy(world, by, record_digest)], entry_hash: '' } as Fields;
  world.records.push({ ...final, entry_hash: entryHash(final) } as LedgerRecord);
  return world;
}

/** The one finding of a verification that has `code` and a message matching `pattern`; fails when there is not exactly one. */
export function finding(world: World, code: string, pattern: RegExp, extra: Partial<VerifyOptions> = {}): string {
  const all = world.verify(extra).findings;
  const found = all.filter((entry) => entry.code === code && pattern.test(entry.message));
  assert.ok(found.length === 1, `${code} ${pattern}: got ${all.map((entry) => `${entry.code} ${entry.message}`).join(' | ')}`);
  return found[0]?.message as string;
}
export { parseLedger, serializeLedger, verifyLedger };
export type { Verification, VerifyOptions };
