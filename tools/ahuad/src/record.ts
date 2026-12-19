// One line of the ledger: its shape (schema/ahualedger.schema.json, checked here without a schema
// library), its three digests, and the Ed25519 signature made over record_digest.
//
// payload_digest covers the payload. record_digest covers the version, the line number, the
// predecessor, the record id, the kind and the payload digest, and every signature is made over its
// 32 raw bytes. entry_hash covers the whole record including the signatures.

import { createHash, createPrivateKey, createPublicKey, sign, verify, type JsonWebKey, type KeyObject } from 'node:crypto';
import { canonicalize, CanonicalizeError } from '../../ahuac/src/jcs.ts';
import { isUlid } from '../../ahuac/src/ids.ts';

export type Fields = { [key: string]: unknown };

export const LEDGER_VERSION = '0.2';
export const KINDS = ['evidence', 'transition', 'checkpoint', 'witness', 'key_event'] as const;
export type Kind = (typeof KINDS)[number];
export const SIGNER_KINDS = ['seat', 'human', 'tool', 'witness', 'registry'] as const;
export const ROLES = ['Specifier', 'Builder', 'Critic', 'Tester', 'Verifier', 'Integrator', 'Warden'] as const;
export const STATES = {
  change: ['DRAFT', 'PROPOSED', 'TESTED', 'REVIEWED', 'VERIFIED', 'MERGED', 'DEPLOYED', 'REJECTED', 'ROLLED_BACK'],
  obligation: ['open', 'satisfied', 'waived'],
  counterexample: ['open', 'refuted_by', 'waived_by'],
  evidence: ['valid', 'revoked', 'superseded'],
} as const;
/** The state every subject starts in. Ledger events are the only way out of it. */
export const INITIAL_STATE = { change: 'DRAFT', obligation: 'open', counterexample: 'open', evidence: 'valid' } as const;

export const ZERO = '0'.repeat(64);
export const SHA256 = /^[0-9a-f]{64}$/;
export const SHA256_NONZERO = /^(?!0{64}$)[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
const SIGNATURE = /^[A-Za-z0-9+/]{86}==$/;

export interface Problem {
  /** JSON pointer into the record, or into the ledger for a problem between records. */
  path: string;
  message: string;
}

/** Where a record does not have the shape the schema fixes. The first problem is the answer. */
export class ShapeError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(problems[0]?.message ?? 'malformed');
    this.name = 'ShapeError';
    this.problems = problems;
  }
}

export const isRecordValue = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSafeInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Collects every way a value departs from its shape, so one pass reports all of them. */
class Shape {
  readonly problems: Problem[] = [];

  fail(path: string, message: string): void {
    this.problems.push({ path, message });
  }
  object(value: unknown, path: string, required: readonly string[], allowed: readonly string[]): value is Fields {
    if (!isRecordValue(value)) {
      this.fail(path, 'expected an object');
      return false;
    }
    for (const key of required) if (!(key in value)) this.fail(`${path}/${key}`, 'required');
    for (const key of Object.keys(value)) if (!allowed.includes(key)) this.fail(`${path}/${key}`, `"${key}" is not a field here`);
    return true;
  }
  const(value: unknown, path: string, expected: string): void {
    if (value !== expected) this.fail(path, `expected "${expected}"`);
  }
  oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): void {
    if (typeof value !== 'string' || !allowed.includes(value as T)) this.fail(path, `expected one of ${allowed.join(', ')}`);
  }
  text(value: unknown, path: string, min: number, max: number): void {
    if (typeof value !== 'string') this.fail(path, 'expected a string');
    else if (value.length < min || value.length > max) this.fail(path, `expected ${min} to ${max} UTF-16 code units, got ${value.length}`);
  }
  hash(value: unknown, path: string, nonzero = false): void {
    if (typeof value !== 'string' || !(nonzero ? SHA256_NONZERO : SHA256).test(value)) this.fail(path, nonzero ? 'expected 64 lowercase hex digits, not all zeros' : 'expected 64 lowercase hex digits');
  }
  int(value: unknown, path: string, min = 0): void {
    if (!isSafeInt(value)) this.fail(path, 'expected a non-negative safe integer');
    else if (value < min) this.fail(path, `expected at least ${min}`);
  }
  nonce(value: unknown, path: string): void {
    if (typeof value !== 'string' || !NONCE.test(value)) this.fail(path, 'expected 16 bytes as 32 lowercase hex digits');
  }
  ulid(value: unknown, path: string): void {
    if (!isUlid(value)) this.fail(path, 'expected a ULID');
  }
  role(value: unknown, path: string): void {
    this.oneOf(value, path, ROLES);
  }
}

export interface Signature extends Fields {
  algorithm: 'ed25519';
  key_fingerprint: string;
  signer_kind: (typeof SIGNER_KINDS)[number];
  signer_id: string;
  role?: string;
  value: string;
}

export interface LedgerRecord extends Fields {
  ahua_ledger: typeof LEDGER_VERSION;
  seq: number;
  prev_hash: string;
  id: string;
  kind: Kind;
  payload: Fields;
  payload_digest: string;
  record_digest: string;
  signatures: Signature[];
  entry_hash: string;
}

const SIGNATURE_FIELDS = ['algorithm', 'key_fingerprint', 'signer_kind', 'signer_id', 'role', 'value'] as const;

function signatureProblems(value: unknown, path: string, s: Shape): void {
  if (!s.object(value, path, ['algorithm', 'key_fingerprint', 'signer_kind', 'signer_id', 'value'], SIGNATURE_FIELDS)) return;
  const signature = value;
  s.const(signature.algorithm, `${path}/algorithm`, 'ed25519');
  s.hash(signature.key_fingerprint, `${path}/key_fingerprint`, true);
  s.oneOf(signature.signer_kind, `${path}/signer_kind`, SIGNER_KINDS);
  s.text(signature.signer_id, `${path}/signer_id`, 1, 128);
  if (signature.signer_kind === 'seat' && !('role' in signature)) s.fail(`${path}/role`, 'required when the signer is a seat');
  if ('role' in signature) s.role(signature.role, `${path}/role`);
  if (typeof signature.value !== 'string' || !SIGNATURE.test(signature.value)) s.fail(`${path}/value`, 'expected an Ed25519 signature: 64 bytes as standard base64');
}

const EVIDENCE_BINDING = ['subject_semantic_hash', 'obligation_id', 'contract_hash', 'interface_closure_hash', 'test_suite_hash', 'dataset_hash', 'environment_components', 'tool_versions', 'result', 'raw_log_blob_hash', 'artifact_blob_hash', 'timestamp', 'nonce'] as const;
const PROVENANCE = ['model', 'seed', 'prompt_hash', 'context_slice_digest', 'provenance_attainment'] as const;

function evidenceProblems(payload: Fields, path: string, s: Shape): void {
  s.const(payload.schema_version, `${path}/schema_version`, '0.2');
  s.oneOf(payload.level, `${path}/level`, ['E0', 'E1', 'E2']);
  for (const key of ['subject_semantic_hash', 'contract_hash', 'interface_closure_hash', 'environment_components', 'tool_versions', 'raw_log_blob_hash', 'artifact_blob_hash'] as const) s.hash(payload[key], `${path}/${key}`, true);
  s.ulid(payload.obligation_id, `${path}/obligation_id`);
  s.hash(payload.test_suite_hash, `${path}/test_suite_hash`);
  s.hash(payload.dataset_hash, `${path}/dataset_hash`);
  s.oneOf(payload.result, `${path}/result`, ['pass', 'fail', 'error']);
  s.int(payload.timestamp, `${path}/timestamp`);
  s.nonce(payload.nonce, `${path}/nonce`);
  s.hash(payload.producer_key_fingerprint, `${path}/producer_key_fingerprint`, true);
  s.role(payload.producer_role, `${path}/producer_role`);
  s.text(payload.producer_seat, `${path}/producer_seat`, 1, 128);
  // Provenance is all or nothing: a model is named together with its seed, prompt, context and how the provenance is known.
  const present = PROVENANCE.filter((key) => key in payload);
  for (const key of PROVENANCE) if (present.length > 0 && !(key in payload)) s.fail(`${path}/${key}`, `required together with ${present.join(', ')}`);
  if (present.length > 0) {
    s.text(payload.model, `${path}/model`, 1, 200);
    s.int(payload.seed, `${path}/seed`);
    s.hash(payload.prompt_hash, `${path}/prompt_hash`, true);
    s.hash(payload.context_slice_digest, `${path}/context_slice_digest`, true);
    s.oneOf(payload.provenance_attainment, `${path}/provenance_attainment`, ['attested', 'self_reported']);
  }
  if ('model_family_attainment' in payload) s.oneOf(payload.model_family_attainment, `${path}/model_family_attainment`, ['attested', 'self_reported', 'unknown']);
  // What each level binds.
  if (payload.level === 'E0') {
    for (const key of ['test_suite_hash', 'dataset_hash'] as const) if (payload[key] !== ZERO) s.fail(`${path}/${key}`, 'an E0 record binds no test suite and no dataset: 64 zeros');
  } else if (payload.level === 'E1') {
    if (payload.test_suite_hash === ZERO) s.fail(`${path}/test_suite_hash`, 'an E1 record binds a real test suite');
    s.oneOf(payload.producer_role, `${path}/producer_role`, ['Tester', 'Verifier']);
  } else if (payload.level === 'E2') {
    for (const key of ['test_suite_hash', 'dataset_hash'] as const) if (payload[key] !== ZERO) s.fail(`${path}/${key}`, 'an E2 record binds no test suite and no dataset: 64 zeros');
    for (const key of ['model', 'seed', 'prompt_hash', 'context_slice_digest', 'provenance_attainment', 'model_family_attainment'] as const) if (!(key in payload)) s.fail(`${path}/${key}`, 'required for E2');
    s.oneOf(payload.producer_role, `${path}/producer_role`, ['Critic', 'Verifier', 'Warden']);
  }
}

function transitionProblems(payload: Fields, path: string, s: Shape): void {
  s.oneOf(payload.subject_kind, `${path}/subject_kind`, ['change', 'obligation', 'counterexample', 'evidence']);
  s.ulid(payload.subject_id, `${path}/subject_id`);
  s.text(payload.from_state, `${path}/from_state`, 1, Infinity);
  s.text(payload.to_state, `${path}/to_state`, 1, Infinity);
  const states = payload.subject_kind === 'change' || payload.subject_kind === 'obligation' || payload.subject_kind === 'counterexample' || payload.subject_kind === 'evidence' ? STATES[payload.subject_kind] : null;
  if (states !== null) {
    s.oneOf(payload.from_state, `${path}/from_state`, states);
    s.oneOf(payload.to_state, `${path}/to_state`, states);
  }
  s.text(payload.reason, `${path}/reason`, 1, 2000);
  s.int(payload.timestamp, `${path}/timestamp`);
  s.nonce(payload.nonce, `${path}/nonce`);
  s.hash(payload.actor_key_fingerprint, `${path}/actor_key_fingerprint`, true);
  s.role(payload.actor_role, `${path}/actor_role`);
  s.text(payload.actor_seat, `${path}/actor_seat`, 1, 128);
  if ('cites' in payload) s.ulid(payload.cites, `${path}/cites`);
  if (payload.to_state === 'waived' || payload.to_state === 'waived_by') {
    if (!('waiver' in payload)) s.fail(`${path}/waiver`, 'required to waive');
  }
  if ('waiver' in payload) {
    if (!s.object(payload.waiver, `${path}/waiver`, ['class', 'expires_at', 'risk_register_digest'], ['class', 'expires_at', 'risk_register_digest'])) return;
    const waiver = payload.waiver;
    s.oneOf(waiver.class, `${path}/waiver/class`, ['ordinary', 'exception']);
    s.int(waiver.expires_at, `${path}/waiver/expires_at`, 1);
    s.hash(waiver.risk_register_digest, `${path}/waiver/risk_register_digest`, true);
  }
}

function checkpointProblems(payload: Fields, path: string, s: Shape): void {
  s.int(payload.head_seq, `${path}/head_seq`, 1);
  s.hash(payload.head_hash, `${path}/head_hash`, true);
  s.int(payload.count, `${path}/count`, 1);
  s.int(payload.timestamp, `${path}/timestamp`);
  s.nonce(payload.nonce, `${path}/nonce`);
  s.hash(payload.issuer_key_fingerprint, `${path}/issuer_key_fingerprint`, true);
}

function witnessProblems(payload: Fields, path: string, s: Shape): void {
  s.ulid(payload.checkpoint_id, `${path}/checkpoint_id`);
  s.int(payload.checkpoint_seq, `${path}/checkpoint_seq`, 1);
  s.hash(payload.checkpoint_hash, `${path}/checkpoint_hash`, true);
  s.text(payload.domain, `${path}/domain`, 1, 128);
  if ('anchor' in payload) s.text(payload.anchor, `${path}/anchor`, 1, 512);
  s.int(payload.timestamp, `${path}/timestamp`);
  s.nonce(payload.nonce, `${path}/nonce`);
  s.hash(payload.witness_key_fingerprint, `${path}/witness_key_fingerprint`, true);
}

const KEY_EVENT_FIELDS = ['action', 'key_fingerprint', 'subject_kind', 'subject_id', 'role', 'effective_at', 'replaces', 'reason', 'reason_code', 'timestamp', 'nonce', 'registrar_key_fingerprint'] as const;

function keyEventProblems(payload: Fields, path: string, s: Shape): void {
  s.oneOf(payload.action, `${path}/action`, ['register', 'revoke', 'rotate']);
  s.hash(payload.key_fingerprint, `${path}/key_fingerprint`, true);
  s.oneOf(payload.subject_kind, `${path}/subject_kind`, ['seat', 'human', 'tool', 'witness', 'registry']);
  s.text(payload.subject_id, `${path}/subject_id`, 1, 128);
  if ('role' in payload) s.role(payload.role, `${path}/role`);
  if (payload.subject_kind === 'seat' && !('role' in payload)) s.fail(`${path}/role`, 'required for a seat');
  s.int(payload.effective_at, `${path}/effective_at`);
  if ('replaces' in payload) s.hash(payload.replaces, `${path}/replaces`, true);
  if ('reason' in payload) s.text(payload.reason, `${path}/reason`, 1, 2000);
  if ('reason_code' in payload) s.oneOf(payload.reason_code, `${path}/reason_code`, ['compromise', 'rotation', 'retirement', 'other']);
  if (payload.action === 'rotate' && !('replaces' in payload)) s.fail(`${path}/replaces`, 'required to rotate');
  if (payload.action === 'revoke') {
    if (!('reason' in payload)) s.fail(`${path}/reason`, 'required to revoke');
    if (!('reason_code' in payload)) s.fail(`${path}/reason_code`, 'required to revoke');
  }
  s.int(payload.timestamp, `${path}/timestamp`);
  s.nonce(payload.nonce, `${path}/nonce`);
  s.hash(payload.registrar_key_fingerprint, `${path}/registrar_key_fingerprint`, true);
}

const PAYLOAD: Record<Kind, (payload: Fields, path: string, s: Shape) => void> = {
  evidence: (payload, path, s) => {
    if (s.object(payload, path, ['level', 'schema_version', ...EVIDENCE_BINDING, 'producer_key_fingerprint', 'producer_role', 'producer_seat'], ['level', 'schema_version', ...EVIDENCE_BINDING, 'producer_key_fingerprint', 'producer_role', 'producer_seat', ...PROVENANCE, 'model_family_attainment'])) evidenceProblems(payload, path, s);
  },
  transition: (payload, path, s) => {
    if (s.object(payload, path, ['subject_kind', 'subject_id', 'from_state', 'to_state', 'reason', 'timestamp', 'nonce', 'actor_key_fingerprint', 'actor_role', 'actor_seat'], ['subject_kind', 'subject_id', 'from_state', 'to_state', 'reason', 'timestamp', 'nonce', 'actor_key_fingerprint', 'actor_role', 'actor_seat', 'cites', 'waiver'])) transitionProblems(payload, path, s);
  },
  checkpoint: (payload, path, s) => {
    if (s.object(payload, path, ['head_seq', 'head_hash', 'count', 'timestamp', 'nonce', 'issuer_key_fingerprint'], ['head_seq', 'head_hash', 'count', 'timestamp', 'nonce', 'issuer_key_fingerprint'])) checkpointProblems(payload, path, s);
  },
  witness: (payload, path, s) => {
    if (s.object(payload, path, ['checkpoint_id', 'checkpoint_seq', 'checkpoint_hash', 'domain', 'timestamp', 'nonce', 'witness_key_fingerprint'], ['checkpoint_id', 'checkpoint_seq', 'checkpoint_hash', 'domain', 'anchor', 'timestamp', 'nonce', 'witness_key_fingerprint'])) witnessProblems(payload, path, s);
  },
  key_event: (payload, path, s) => {
    if (s.object(payload, path, ['action', 'key_fingerprint', 'subject_kind', 'subject_id', 'effective_at', 'timestamp', 'nonce', 'registrar_key_fingerprint'], KEY_EVENT_FIELDS)) keyEventProblems(payload, path, s);
  },
};

/** Every way a value is not a record, in document order. Empty when it is one. */
export function recordProblems(value: unknown, path = ''): Problem[] {
  const s = new Shape();
  if (!isRecordValue(value)) {
    s.fail(path, 'expected an object');
    return s.problems;
  }
  const record: Fields = value;
  const top = ['ahua_ledger', 'seq', 'prev_hash', 'id', 'kind', 'payload', 'payload_digest', 'record_digest', 'signatures', 'entry_hash'] as const;
  s.object(record, path, top, top);
  s.const(record.ahua_ledger, `${path}/ahua_ledger`, LEDGER_VERSION);
  s.int(record.seq, `${path}/seq`, 1);
  // The first line has nothing before it: its predecessor is the digest of nothing.
  if (record.seq === 1) {
    if (record.prev_hash !== ZERO) s.fail(`${path}/prev_hash`, 'the first line has 64 zeros as its predecessor');
  } else {
    s.hash(record.prev_hash, `${path}/prev_hash`, true);
  }
  s.ulid(record.id, `${path}/id`);
  s.oneOf(record.kind, `${path}/kind`, KINDS);
  for (const key of ['payload_digest', 'record_digest', 'entry_hash'] as const) s.hash(record[key], `${path}/${key}`, true);
  const signatures: unknown[] = Array.isArray(record.signatures) ? record.signatures : [];
  if (signatures.length === 0) {
    s.fail(`${path}/signatures`, 'expected an array with at least one signature');
  } else {
    signatures.forEach((signature, index) => signatureProblems(signature, `${path}/signatures/${index}`, s));
  }
  // A waiver of an item that cannot be waived automatically takes two signatures, at least one by a human key. Which human is the boss and which the Warden, the validator reads from the registry.
  const waiver = isRecordValue(record.payload) && isRecordValue(record.payload.waiver) ? record.payload.waiver : null;
  if (record.kind === 'transition' && waiver !== null && waiver.class === 'exception') {
    if (signatures.length < 2) s.fail(`${path}/signatures`, 'an exception waiver carries two signatures at least');
    else if (!signatures.some((signature) => isRecordValue(signature) && signature.signer_kind === 'human')) s.fail(`${path}/signatures`, 'an exception waiver carries a signature by a human key');
  }
  if (record.kind === 'evidence' || record.kind === 'transition' || record.kind === 'checkpoint' || record.kind === 'witness' || record.kind === 'key_event') PAYLOAD[record.kind](record.payload as Fields, `${path}/payload`, s);
  return s.problems;
}

/** Every way a payload is not the payload of a kind. Empty when it is one. */
export function payloadProblems(kind: Kind, payload: unknown): Problem[] {
  const s = new Shape();
  PAYLOAD[kind](payload as Fields, '', s);
  return s.problems;
}

/** Throws when the value is not a record. */
export function assertRecord(value: unknown, path = ''): asserts value is LedgerRecord {
  const problems = recordProblems(value, path);
  if (problems.length > 0) throw new ShapeError(problems);
}

// ---- digests ----

export class DigestError extends Error {
  code: string;
  path: string;
  constructor(error: CanonicalizeError) {
    super(`${error.message} at ${error.path}`);
    this.name = 'DigestError';
    this.code = error.code;
    this.path = error.path;
  }
}

function digest(value: unknown): string {
  let text: string;
  try {
    text = canonicalize(value);
  } catch (error) {
    if (error instanceof CanonicalizeError) throw new DigestError(error);
    throw error;
  }
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** SHA-256(JCS(payload)). For evidence this is the evidence_digest of decision plan D3. */
export const payloadDigest = (payload: Fields): string => digest(payload);

/** SHA-256(JCS({ahua_ledger, seq, prev_hash, id, kind, payload_digest})), over exactly these six fields. */
export const recordDigest = (record: Pick<LedgerRecord, 'ahua_ledger' | 'seq' | 'prev_hash' | 'id' | 'kind' | 'payload_digest'>): string =>
  digest({ ahua_ledger: record.ahua_ledger, seq: record.seq, prev_hash: record.prev_hash, id: record.id, kind: record.kind, payload_digest: record.payload_digest });

/** SHA-256(JCS(the whole record without entry_hash)). */
export function entryHash(record: Fields): string {
  const { entry_hash: _entryHash, ...rest } = record;
  return digest(rest);
}

/** The digests of a record recomputed from what it says: empty when all three match. */
export function digestProblems(record: LedgerRecord, path = ''): Problem[] {
  const problems: Problem[] = [];
  const check = (field: 'payload_digest' | 'record_digest' | 'entry_hash', recomputed: string): void => {
    if (record[field] !== recomputed) problems.push({ path: `${path}/${field}`, message: `written ${record[field]}, recomputed ${recomputed}` });
  };
  check('payload_digest', payloadDigest(record.payload));
  check('record_digest', recordDigest(record));
  check('entry_hash', entryHash(record));
  return problems;
}

// ---- keys ----

export class KeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyError';
  }
}

/** The 32 raw bytes of an Ed25519 key's public half. A private key answers with the public key it stands for. */
export function rawPublicKey(key: KeyObject): Buffer {
  const public_ = key.type === 'private' ? createPublicKey(key) : key;
  if (public_.asymmetricKeyType !== 'ed25519') throw new KeyError('expected an Ed25519 key');
  const jwk = public_.export({ format: 'jwk' }) as JsonWebKey;
  if (typeof jwk.x !== 'string') throw new KeyError('the key has no public point');
  const raw = Buffer.from(jwk.x, 'base64url');
  if (raw.length !== 32) throw new KeyError('the public key is not 32 bytes');
  return raw;
}

/** Identity of a key: SHA-256 of its 32 public bytes, as 64 lowercase hex digits. */
export const fingerprint = (key: KeyObject): string => createHash('sha256').update(rawPublicKey(key)).digest('hex');

export function publicKeyFromRaw(raw: Uint8Array): KeyObject {
  if (raw.length !== 32) throw new KeyError('an Ed25519 public key is 32 bytes');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw).toString('base64url') } as JsonWebKey, format: 'jwk' });
}

/** Reads a key file: a JWK object (`{` first) or PEM. */
export function readKey(text: string): KeyObject {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  try {
    if (trimmed.startsWith('{')) {
      const jwk = JSON.parse(trimmed) as JsonWebKey;
      return jwk.d !== undefined ? createPrivateKey({ key: jwk, format: 'jwk' }) : createPublicKey({ key: jwk, format: 'jwk' });
    }
    return trimmed.includes('PRIVATE KEY') ? createPrivateKey({ key: trimmed, format: 'pem' }) : createPublicKey({ key: trimmed, format: 'pem' });
  } catch (error) {
    throw new KeyError(`not a key file: ${(error as Error).message}`);
  }
}

export function assertEd25519(key: KeyObject): void {
  if (key.asymmetricKeyType !== 'ed25519') throw new KeyError(`expected an Ed25519 key, got ${key.asymmetricKeyType}`);
}

/** Ed25519 signature over the 32 raw bytes of a digest, as standard base64. */
export function signDigest(key: KeyObject, digestHex: string): string {
  assertEd25519(key);
  return sign(null, Buffer.from(digestHex, 'hex'), key).toString('base64');
}

export function verifyDigest(key: KeyObject, digestHex: string, signatureBase64: string): boolean {
  try {
    assertEd25519(key);
    const bytes = Buffer.from(signatureBase64, 'base64');
    // Node's decoder skips what it does not recognise: the text has to be the one spelling of the bytes.
    if (bytes.length !== 64 || bytes.toString('base64') !== signatureBase64) return false;
    return verify(null, Buffer.from(digestHex, 'hex'), key, bytes);
  } catch {
    return false;
  }
}

export const sha256Hex = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
