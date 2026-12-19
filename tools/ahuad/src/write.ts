// Writing to the ledger: one record is built from a payload, signed over its record_digest and put
// on the end of the chain. The signer's kind, id and role are written from the key registry, never
// taken from the caller; a key the registry does not know, or that is not in force, cannot sign.

import { randomBytes, type KeyObject } from 'node:crypto';
import { mintUlid } from '../../ahuac/src/ids.ts';
import { serializeLedger } from './ledger.ts';
import type { TrustPolicy } from './keys.ts';
import { Registry } from './registry.ts';
import { LEDGER_VERSION, entryHash, fingerprint, payloadDigest, payloadProblems, recordDigest, recordProblems, signDigest, ZERO, type Fields, type Kind, type LedgerRecord, ShapeError, type Signature } from './record.ts';

export class WriteError extends Error {
  code: string;
  path: string | null;
  constructor(code: string, message: string, path: string | null = null) {
    super(message);
    this.name = 'WriteError';
    this.code = code;
    this.path = path;
  }
}

/** 16 random bytes as 32 hex digits: a nonce no two records share. */
export const newNonce = (): string => randomBytes(16).toString('hex');

/** The registry a verified ledger's key events have made of the trust file. */
export function registryOf(records: readonly LedgerRecord[], trust: TrustPolicy): Registry {
  const registry = new Registry(trust);
  for (const record of records) {
    if (record.kind === 'key_event') registry.applyEvent(record, () => undefined);
  }
  return registry;
}

/** The record that goes after `previous` (null: the first line), signed by every key. Nothing is written. */
export function buildRecord(previous: LedgerRecord | null, kind: Kind, payload: Fields, signingKeys: readonly KeyObject[], registry: Registry, id: string | null = null): LedgerRecord {
  const problems = payloadProblems(kind, payload);
  if (problems.length > 0) throw new ShapeError(problems);
  const head = { ahua_ledger: LEDGER_VERSION, seq: (previous?.seq ?? 0) + 1, prev_hash: previous?.entry_hash ?? ZERO, id: id ?? mintUlid(), kind } as const;
  const payload_digest = payloadDigest(payload);
  const record_digest = recordDigest({ ...head, payload_digest });
  if (signingKeys.length === 0) throw new WriteError('E_LEDGER_MALFORMED', 'a record carries at least one signature', '/signatures');
  const signatures = signingKeys.map((key): Signature => {
    const fp = fingerprint(key);
    const entry = registry.get(fp);
    if (entry === undefined) throw new WriteError('E_LEDGER_KEY_UNREGISTERED', `the signing key ${fp} is not in the key registry`, '/signatures');
    const status = registry.status(fp, head.seq, payload.timestamp as number);
    if (status === 'revoked') throw new WriteError('E_LEDGER_KEY_REVOKED', `the signing key ${fp} was revoked on line ${String(entry.revoked?.seq)} (${String(entry.revoked?.reason_code)}), in force from ${new Date(entry.revoked?.effective_at ?? 0).toISOString()}`, '/signatures');
    if (status !== 'active') throw new WriteError('E_LEDGER_KEY_UNREGISTERED', `the signing key ${fp} counts only from line ${String(entry.registered_seq)}, in force at ${new Date(entry.registered_at).toISOString()}; the record is dated ${new Date(payload.timestamp as number).toISOString()}`, '/signatures');
    return { algorithm: 'ed25519', ...registry.claims(fp), value: signDigest(key, record_digest) };
  });
  const record = { ...head, payload, payload_digest, record_digest, signatures, entry_hash: '' } as LedgerRecord;
  record.entry_hash = entryHash(record);
  // A record the schema would refuse is not written: for one, an exception waived with a single signature.
  const whole = recordProblems(record);
  if (whole.length > 0) throw new ShapeError(whole);
  return record;
}

/** The payload of a checkpoint over the whole ledger so far. Signed like any other record. */
export function checkpointPayload(previous: LedgerRecord, issuer: KeyObject, now: number): Fields {
  return {
    head_seq: previous.seq,
    head_hash: previous.entry_hash,
    count: previous.seq,
    timestamp: Math.max(now, previous.payload.timestamp as number),
    nonce: newNonce(),
    issuer_key_fingerprint: fingerprint(issuer),
  };
}

/** The payload of a witness to a checkpoint. Signed like any other record. */
export function witnessPayload(checkpoint: LedgerRecord, domain: string, witness: KeyObject, now: number, anchor: string | null): Fields {
  return {
    checkpoint_id: checkpoint.id,
    checkpoint_seq: checkpoint.seq,
    checkpoint_hash: checkpoint.entry_hash,
    domain,
    ...(anchor === null ? {} : { anchor }),
    timestamp: Math.max(now, checkpoint.payload.timestamp as number),
    nonce: newNonce(),
    witness_key_fingerprint: fingerprint(witness),
  };
}

/** The ledger with one more line. */
export const withRecord = (records: readonly LedgerRecord[], record: LedgerRecord): string => serializeLedger([...records, record]);
