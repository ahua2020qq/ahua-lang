// The ledger view (schema/ledger-view.schema.json, docs/ledger-view-spec.md): what ahuad exports
// from a verified ledger for ahuav's merge gate. A view is a projection, not the ledger: a reader
// trusts an export view only after its attestation verifies and its checkpoint chains back to a
// verified checkpoint, and every evidence entry says what the ledger says at that checkpoint.

import type { KeyObject } from 'node:crypto';
import { canonicalize } from '../../ahuac/src/jcs.ts';
import { ROLES, SHA256, SHA256_NONZERO, STATES, isRecordValue, sha256Hex, signDigest, verifyDigest, type Fields, type LedgerRecord, type Problem } from './record.ts';

export const VIEW_FORMAT_VERSION = '0.1';
const NONCE = /^[0-9a-f]{32}$/;
const ATTESTATION_SIG = /^[0-9a-f]{128}$/;

/** SHA-256(JCS({view_format_version, view_kind, checkpoint_hash, entries})). */
export function viewDigest(view: Fields): string {
  return sha256Hex(canonicalize({ view_format_version: view.view_format_version, view_kind: view.view_kind, checkpoint_hash: view.checkpoint_hash, entries: view.entries }));
}

/** What the attestation is made over: SHA-256(JCS({view_format_version, checkpoint_hash, view_digest})). */
export const attestationDigest = (view: Fields): string => sha256Hex(canonicalize({ view_format_version: view.view_format_version, checkpoint_hash: view.checkpoint_hash, view_digest: view.view_digest }));

/** The evidence entries of an export view: one per evidence record the checkpoint covers, with its state at the checkpoint. */
export function evidenceEntries(records: readonly LedgerRecord[], checkpointHash: string, stateOf: (id: string) => string): Fields[] {
  return records
    .filter((record) => record.kind === 'evidence')
    .map((record) => {
      const { level, schema_version, subject_semantic_hash, obligation_id, contract_hash, interface_closure_hash, test_suite_hash, dataset_hash, environment_components, tool_versions, result, raw_log_blob_hash, artifact_blob_hash, timestamp, nonce, producer_key_fingerprint, producer_role, producer_seat, ...rest } = record.payload;
      const provenance = Object.fromEntries(['model', 'seed', 'prompt_hash', 'context_slice_digest', 'provenance_attainment', 'model_family_attainment'].filter((key) => key in rest).map((key) => [key, rest[key]]));
      return {
        kind: 'evidence',
        id: record.id,
        record_digest: record.record_digest,
        level,
        schema_version,
        subject_semantic_hash,
        obligation_id,
        contract_hash,
        interface_closure_hash,
        test_suite_hash,
        dataset_hash,
        environment_components,
        tool_versions,
        result,
        raw_log_blob_hash,
        artifact_blob_hash,
        timestamp,
        nonce,
        producer_key_fingerprint,
        producer_role,
        producer_seat,
        ...provenance,
        state: stateOf(record.id),
        inclusion: { checkpoint_hash: checkpointHash, seq: record.seq },
        signatures: record.signatures.map((signature) => ({ key_fingerprint: signature.key_fingerprint, signer_kind: signature.signer_kind, signer_id: signature.signer_id, ...(signature.role === undefined ? {} : { role: signature.role }) })),
      };
    });
}

/**
 * The export view at a checkpoint. `entries` are the evidence entries; the digest and the
 * attestation are computed here, the attestation over the digest, by the exporting tool key.
 */
export function buildView(checkpointHash: string, entries: Fields[], exporter: KeyObject, exporterFingerprint: string): Fields {
  const head = { view_format_version: VIEW_FORMAT_VERSION, view_kind: 'export', checkpoint_hash: checkpointHash, entries };
  const view_digest = viewDigest(head);
  const sig = signDigest(exporter, attestationDigest({ ...head, view_digest }));
  return { ...head, view_digest, attestation: { alg: 'ed25519', key_fingerprint: exporterFingerprint, sig: Buffer.from(sig, 'base64').toString('hex') } };
}

// ---- reading a view ----

class ViewShape {
  readonly problems: Problem[] = [];
  fail(path: string, message: string): void {
    this.problems.push({ path, message });
  }
  hash(value: unknown, path: string, nonzero: boolean): void {
    if (typeof value !== 'string' || !(nonzero ? SHA256_NONZERO : SHA256).test(value)) this.fail(path, nonzero ? 'expected 64 lowercase hex digits, not all zeros' : 'expected 64 lowercase hex digits');
  }
  text(value: unknown, path: string, min: number, max: number): void {
    if (typeof value !== 'string' || value.length < min || value.length > max) this.fail(path, `expected ${min} to ${max} UTF-16 code units`);
  }
  keys(object: Fields, path: string, required: readonly string[], allowed: readonly string[]): void {
    for (const key of required) if (!(key in object)) this.fail(`${path}/${key}`, 'required');
    for (const key of Object.keys(object)) if (!allowed.includes(key)) this.fail(`${path}/${key}`, `"${key}" is not a field here`);
  }
}

const BINDING = ['obligation_id', 'subject_semantic_hash', 'contract_hash', 'interface_closure_hash', 'test_suite_hash', 'dataset_hash', 'environment_components', 'tool_versions', 'result', 'raw_log_blob_hash', 'artifact_blob_hash', 'timestamp', 'nonce', 'schema_version', 'level', 'producer_key_fingerprint', 'producer_role', 'producer_seat'] as const;
const PROVENANCE = ['model', 'seed', 'prompt_hash', 'context_slice_digest', 'provenance_attainment', 'model_family_attainment'] as const;
const EVIDENCE_ENTRY = ['kind', 'id', 'record_digest', ...BINDING, 'state', 'inclusion', 'signatures', 'target_node_id', 'claimed_independent', ...PROVENANCE] as const;
const ENTRY_KINDS = ['evidence', 'execution', 'candidate', 'case-note', 'suite-freeze', 'state-transition'] as const;
const SUBJECT_KINDS = ['change', 'obligation', 'counterexample', 'evidence'] as const;
const STATE_SETS: Record<string, readonly string[]> = STATES;
/** Entry kinds a fixture view declares. An export view carries none of them in v0 (the descriptions of the two entries in the schema). */
export const FIXTURE_ONLY_ENTRY_KINDS = ['suite-freeze', 'state-transition'] as const;

/** $defs/inclusion: where the record sits in the signed chain. */
function inclusionProblems(value: unknown, path: string, s: ViewShape): void {
  if (!isRecordValue(value)) {
    s.fail(path, 'expected an object with checkpoint_hash and seq');
    return;
  }
  s.keys(value, path, ['checkpoint_hash', 'seq'], ['checkpoint_hash', 'seq']);
  s.hash(value.checkpoint_hash, `${path}/checkpoint_hash`, true);
  if (typeof value.seq !== 'number' || !Number.isSafeInteger(value.seq) || value.seq < 1) s.fail(`${path}/seq`, 'expected a positive safe integer');
}

/** $defs/signer: at least one signer, and a seat says its role. */
function signaturesProblems(value: unknown, path: string, s: ViewShape): void {
  if (!Array.isArray(value) || value.length === 0) {
    s.fail(path, 'expected an array with at least one signer');
    return;
  }
  value.forEach((signer, index) => {
    const at = `${path}/${index}`;
    if (!isRecordValue(signer)) {
      s.fail(at, 'expected an object');
      return;
    }
    s.keys(signer, at, ['key_fingerprint', 'signer_kind', 'signer_id'], ['key_fingerprint', 'signer_kind', 'signer_id', 'role']);
    s.hash(signer.key_fingerprint, `${at}/key_fingerprint`, true);
    if (signer.signer_kind !== 'seat' && signer.signer_kind !== 'human' && signer.signer_kind !== 'tool' && signer.signer_kind !== 'witness' && signer.signer_kind !== 'registry') s.fail(`${at}/signer_kind`, 'expected seat, human, tool, witness or registry');
    s.text(signer.signer_id, `${at}/signer_id`, 1, 128);
    if (signer.signer_kind === 'seat' && !('role' in signer)) s.fail(`${at}/role`, 'required when the signer is a seat');
    if ('role' in signer && (typeof signer.role !== 'string' || !(ROLES as readonly string[]).includes(signer.role))) s.fail(`${at}/role`, `expected one of ${ROLES.join(', ')}`);
  });
}

function entryProblems(entry: unknown, path: string, s: ViewShape): void {
  if (!isRecordValue(entry)) {
    s.fail(path, 'expected an object');
    return;
  }
  if (entry.kind === 'evidence') {
    s.keys(entry, path, ['kind', 'id', 'record_digest', ...BINDING, 'state', 'inclusion', 'signatures'], EVIDENCE_ENTRY);
    s.text(entry.id, `${path}/id`, 1, 64);
    s.hash(entry.record_digest, `${path}/record_digest`, true);
    const evidence = entry as Fields;
    if (evidence.schema_version !== '0.2') s.fail(`${path}/schema_version`, 'expected "0.2"');
    if (evidence.level !== 'E0' && evidence.level !== 'E1' && evidence.level !== 'E2') s.fail(`${path}/level`, 'expected E0, E1 or E2');
    for (const key of ['subject_semantic_hash', 'contract_hash', 'interface_closure_hash', 'environment_components', 'tool_versions', 'raw_log_blob_hash', 'artifact_blob_hash', 'producer_key_fingerprint'] as const) s.hash(evidence[key], `${path}/${key}`, true);
    if (typeof evidence.obligation_id !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(evidence.obligation_id)) s.fail(`${path}/obligation_id`, 'expected a ULID');
    s.hash(evidence.test_suite_hash, `${path}/test_suite_hash`, false);
    s.hash(evidence.dataset_hash, `${path}/dataset_hash`, false);
    if (evidence.result !== 'pass' && evidence.result !== 'fail' && evidence.result !== 'error') s.fail(`${path}/result`, 'expected pass, fail or error');
    if (typeof evidence.timestamp !== 'number' || !Number.isSafeInteger(evidence.timestamp) || evidence.timestamp < 0) s.fail(`${path}/timestamp`, 'expected a non-negative safe integer');
    if (typeof evidence.nonce !== 'string' || !NONCE.test(evidence.nonce)) s.fail(`${path}/nonce`, 'expected 16 bytes as 32 lowercase hex digits');
    if (typeof evidence.producer_role !== 'string' || !(ROLES as readonly string[]).includes(evidence.producer_role)) s.fail(`${path}/producer_role`, `expected one of ${ROLES.join(', ')}`);
    s.text(evidence.producer_seat, `${path}/producer_seat`, 1, 128);
    if (evidence.state !== 'valid' && evidence.state !== 'revoked' && evidence.state !== 'superseded') s.fail(`${path}/state`, 'expected valid, revoked or superseded');
    if ('target_node_id' in evidence && (typeof evidence.target_node_id !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(evidence.target_node_id))) s.fail(`${path}/target_node_id`, 'expected a ULID');
    if ('claimed_independent' in evidence && typeof evidence.claimed_independent !== 'boolean') s.fail(`${path}/claimed_independent`, 'expected true or false');
    const present = PROVENANCE.slice(0, 5).filter((key) => key in evidence);
    for (const key of PROVENANCE.slice(0, 5)) if (present.length > 0 && !(key in evidence)) s.fail(`${path}/${key}`, `required together with ${present.join(', ')}`);
    if (present.length > 0) {
      s.text(evidence.model, `${path}/model`, 1, 200);
      if (typeof evidence.seed !== 'number' || !Number.isSafeInteger(evidence.seed) || evidence.seed < 0) s.fail(`${path}/seed`, 'expected a non-negative safe integer');
      s.hash(evidence.prompt_hash, `${path}/prompt_hash`, true);
      s.hash(evidence.context_slice_digest, `${path}/context_slice_digest`, true);
      if (evidence.provenance_attainment !== 'attested' && evidence.provenance_attainment !== 'self_reported') s.fail(`${path}/provenance_attainment`, 'expected attested or self_reported');
    }
    if ('model_family_attainment' in evidence && evidence.model_family_attainment !== 'attested' && evidence.model_family_attainment !== 'self_reported' && evidence.model_family_attainment !== 'unknown') s.fail(`${path}/model_family_attainment`, 'expected attested, self_reported or unknown');
    if (evidence.level === 'E0') {
      if (evidence.test_suite_hash !== undefined && evidence.test_suite_hash !== '0'.repeat(64)) s.fail(`${path}/test_suite_hash`, 'an E0 entry binds no test suite: 64 zeros');
      if (evidence.dataset_hash !== undefined && evidence.dataset_hash !== '0'.repeat(64)) s.fail(`${path}/dataset_hash`, 'an E0 entry binds no dataset: 64 zeros');
    } else if (evidence.level === 'E1') {
      if (typeof evidence.test_suite_hash === 'string' && evidence.test_suite_hash !== '0'.repeat(64)) {
        if (!SHA256_NONZERO.test(evidence.test_suite_hash)) s.fail(`${path}/test_suite_hash`, 'expected 64 lowercase hex digits, not all zeros');
      } else s.fail(`${path}/test_suite_hash`, 'an E1 entry binds a real test suite');
      if (evidence.producer_role !== 'Tester' && evidence.producer_role !== 'Verifier') s.fail(`${path}/producer_role`, 'an E1 entry is produced by a Tester or a Verifier');
    } else if (evidence.level === 'E2') {
      for (const key of PROVENANCE) if (!(key in evidence)) s.fail(`${path}/${key}`, 'required for E2');
      for (const key of ['test_suite_hash', 'dataset_hash'] as const) if (evidence[key] !== '0'.repeat(64)) s.fail(`${path}/${key}`, 'an E2 entry binds no test suite and no dataset: 64 zeros');
      if (evidence.producer_role !== 'Critic' && evidence.producer_role !== 'Verifier' && evidence.producer_role !== 'Warden') s.fail(`${path}/producer_role`, 'an E2 entry is produced by a Critic, a Verifier or a Warden');
    }
    inclusionProblems(evidence.inclusion, `${path}/inclusion`, s);
    signaturesProblems(evidence.signatures, `${path}/signatures`, s);
    return;
  }
  if (entry.kind === 'execution') {
    s.keys(entry, path, ['kind', 'id'], ['kind', 'id', 'result', 'claimed_independent', 'note']);
    s.text(entry.id, `${path}/id`, 1, 64);
    if ('result' in entry && entry.result !== 'pass' && entry.result !== 'fail' && entry.result !== 'error') s.fail(`${path}/result`, 'expected pass, fail or error');
    if ('claimed_independent' in entry && typeof entry.claimed_independent !== 'boolean') s.fail(`${path}/claimed_independent`, 'expected true or false');
    if ('note' in entry) s.text(entry.note, `${path}/note`, 0, 2000);
    return;
  }
  if (entry.kind === 'candidate') {
    s.keys(entry, path, ['kind', 'id'], ['kind', 'id', 'recall', 'false_alarm']);
    s.text(entry.id, `${path}/id`, 1, 64);
    for (const key of ['recall', 'false_alarm'] as const) {
      if (!(key in entry)) continue;
      const value = entry[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) s.fail(`${path}/${key}`, 'expected a number from 0 to 1');
    }
    return;
  }
  if (entry.kind === 'case-note') {
    s.keys(entry, path, ['kind', 'id', 'case'], ['kind', 'id', 'case', 'note']);
    s.text(entry.id, `${path}/id`, 1, 64);
    s.text(entry.case, `${path}/case`, 1, 64);
    if ('note' in entry) s.text(entry.note, `${path}/note`, 0, 2000);
    return;
  }
  if (entry.kind === 'suite-freeze') {
    s.keys(entry, path, ['kind', 'id', 'obligation_id', 'test_suite_hash', 'signatures', 'inclusion'], ['kind', 'id', 'obligation_id', 'test_suite_hash', 'signatures', 'inclusion']);
    s.text(entry.id, `${path}/id`, 1, 64);
    if (typeof entry.obligation_id !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(entry.obligation_id)) s.fail(`${path}/obligation_id`, 'expected a ULID');
    s.hash(entry.test_suite_hash, `${path}/test_suite_hash`, true);
    inclusionProblems(entry.inclusion, `${path}/inclusion`, s);
    signaturesProblems(entry.signatures, `${path}/signatures`, s);
    return;
  }
  if (entry.kind === 'state-transition') {
    s.keys(entry, path, ['kind', 'id', 'subject_kind', 'subject_id', 'from_state', 'to_state', 'signatures', 'inclusion'], ['kind', 'id', 'subject_kind', 'subject_id', 'from_state', 'to_state', 'reason', 'evidence_refs', 'signatures', 'inclusion']);
    s.text(entry.id, `${path}/id`, 1, 64);
    const subject = typeof entry.subject_kind === 'string' && (SUBJECT_KINDS as readonly string[]).includes(entry.subject_kind) ? entry.subject_kind : null;
    if (subject === null) s.fail(`${path}/subject_kind`, `expected one of ${SUBJECT_KINDS.join(', ')}`);
    if (typeof entry.subject_id !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(entry.subject_id)) s.fail(`${path}/subject_id`, 'expected a ULID');
    // The states are the ledger's, spelled exactly: whether a counterexample is closed rests on to_state.
    for (const key of ['from_state', 'to_state'] as const) {
      const state = entry[key];
      if (typeof state !== 'string' || state.length < 1) s.fail(`${path}/${key}`, 'expected a state name');
      else if (subject !== null && !STATE_SETS[subject]?.includes(state)) s.fail(`${path}/${key}`, `expected one of ${STATE_SETS[subject]?.join(', ')}`);
    }
    if ('reason' in entry) s.text(entry.reason, `${path}/reason`, 1, 2000);
    if ('evidence_refs' in entry) s.text(entry.evidence_refs, `${path}/evidence_refs`, 1, 64);
    inclusionProblems(entry.inclusion, `${path}/inclusion`, s);
    signaturesProblems(entry.signatures, `${path}/signatures`, s);
    return;
  }
  s.fail(`${path}/kind`, `expected one of ${ENTRY_KINDS.join(', ')}`);
}

/** Every way a document is not a ledger view (the shapes of schema/ledger-view.schema.json), in document order. */
export function viewProblems(value: unknown): Problem[] {
  const s = new ViewShape();
  if (!isRecordValue(value)) return [{ path: '', message: 'expected an object' }];
  const top = ['view_format_version', 'view_kind', 'checkpoint_hash', 'entries', 'view_digest', 'attestation'] as const;
  s.keys(value, '', ['view_format_version', 'view_kind', 'checkpoint_hash', 'entries', 'view_digest'], top);
  if (value.view_format_version !== VIEW_FORMAT_VERSION) s.fail('/view_format_version', `expected "${VIEW_FORMAT_VERSION}"`);
  if (value.view_kind !== 'export' && value.view_kind !== 'fixture') s.fail('/view_kind', 'expected export or fixture');
  s.hash(value.checkpoint_hash, '/checkpoint_hash', true);
  if (!Array.isArray(value.entries)) s.fail('/entries', 'expected an array');
  else value.entries.forEach((entry, index) => entryProblems(entry, `/entries/${index}`, s));
  s.hash(value.view_digest, '/view_digest', true);
  if (value.view_kind === 'export' && !('attestation' in value)) s.fail('/attestation', 'required for an export view');
  if ('attestation' in value && value.attestation !== null) {
    const attestation = value.attestation;
    if (!isRecordValue(attestation)) s.fail('/attestation', 'expected an object or null');
    else {
      s.keys(attestation, '/attestation', ['alg', 'key_fingerprint', 'sig'], ['alg', 'key_fingerprint', 'sig']);
      if (attestation.alg !== 'ed25519') s.fail('/attestation/alg', 'expected "ed25519"');
      s.hash(attestation.key_fingerprint, '/attestation/key_fingerprint', true);
      if (typeof attestation.sig !== 'string' || !ATTESTATION_SIG.test(attestation.sig)) s.fail('/attestation/sig', 'expected a signature: 64 bytes as 128 lowercase hex digits');
    }
  } else if (value.view_kind === 'export') {
    s.fail('/attestation', 'an export view is attested; null is not an attestation');
  }
  return s.problems;
}

/** Whether an export view's attestation verifies, and what is wrong with it when it does not. */
export function attestationProblem(view: Fields, exporterKey: KeyObject | undefined, isTrustedExporter: boolean): string | null {
  const attestation = view.attestation;
  if (!isRecordValue(attestation)) return 'an export view is attested; this one carries no attestation';
  if (exporterKey === undefined) return `no public key is known for the exporting key ${String(attestation.key_fingerprint)}`;
  if (!isTrustedExporter) return `the exporting key ${String(attestation.key_fingerprint)} is not registered as a ledger tool key`;
  const sig = Buffer.from(String(attestation.sig), 'hex');
  if (sig.length !== 64 || sig.toString('hex') !== attestation.sig || !verifyDigest(exporterKey, attestationDigest(view), sig.toString('base64'))) return 'the attestation does not verify over the view';
  return null;
}
