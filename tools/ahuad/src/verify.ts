// Verifying a ledger: schema/README.md rules 13 to 21. Structure first (the chain), then trust
// (signatures, the key registry, time), then what the records mean to each other (checkpoints,
// witnesses, transitions, waivers, blobs, replay), then the gate's checkpoint.
//
// Nothing here is taken from a record's own word about itself: roles, kinds and seats come from the
// key registry, states from the transitions before the record, freshness from the checkpoint.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeUtf8Strict, findNonNfc, parseStrictJson, StrictJsonError } from '../../ahuac/src/strict-json.ts';
import { diagnostic, NO_BASE, type Diagnostic } from '../../ahuac/src/diag.ts';
import { isUlid } from '../../ahuac/src/ids.ts';
import { type TrustPolicy, type KeyStore } from './keys.ts';
import { chainProblems, type LoadedLedger } from './ledger.ts';
import { Registry } from './registry.ts';
import { INITIAL_STATE, isRecordValue, sha256Hex, verifyDigest, type Kind, type LedgerRecord } from './record.ts';

export interface Finding {
  code: string;
  message: string;
  /** The record's id, when the finding is about a record. */
  node: string | null;
  path: string | null;
  expected: string | null;
  actual: string | null;
  /**
   * A finding that closes the gate without the ledger ceasing to hold: a checkpoint no independent
   * domain has witnessed yet, a stale checkpoint, a waiver in force after its expiry at the checkpoint,
   * evidence whose blobs cannot be retrieved. Nothing may pass on such a ledger, but more may be
   * written to it: the witness, the next checkpoint, the next record.
   */
  gate: boolean;
}

export interface VerifyOptions {
  trust: TrustPolicy;
  keys: KeyStore;
  /** Directory with a file per blob, named by digest. Null: the blobs an evidence record names cannot be retrieved. */
  blobStore: string | null;
  /** Whether the blobs evidence records name are retrieved and re-hashed (rule 15). Off, the report says so and no gate may pass on it. */
  checkBlobs: boolean;
  /** entry_hash of the checkpoint the gate is evaluated on. Null: the last checkpoint of the ledger. */
  checkpoint: string | null;
  /**
   * The reader's clock, in Unix milliseconds. Given, a checkpoint is stale when it is more than a
   * period old by that clock too. Null: staleness is judged on the ledger's own time alone.
   */
  now: number | null;
}

/** Where the checks of one record put what they find. A gate finding is marked so. */
export interface Sink {
  add(code: string, message: string, node?: string | null, path?: string | null, expected?: string | null, actual?: string | null, gate?: boolean): void;
}

class Findings implements Sink {
  readonly list: Finding[] = [];
  add(code: string, message: string, node: string | null = null, path: string | null = null, expected: string | null = null, actual: string | null = null, gate = false): void {
    this.list.push({ code, message, node, path, expected, actual, gate });
  }
}

export interface Verification {
  findings: Finding[];
  diagnostics: Diagnostic[];
  /**
   * What the ledger says, for a reader. `ok` is false when there is a finding. `subjects` and
   * `evidence` are read at the gate's checkpoint, or at the head of a ledger that has none, where
   * nothing is witnessed; `checkpoint` says which.
   */
  report: Record<string, unknown>;
}

/** The payload fields that name the key which has to be among the signatures, and those that claim its role and seat. */
const NAMED: Record<Kind, { field: string; what: string; role?: string; seat?: string }> = {
  evidence: { field: 'producer_key_fingerprint', what: 'producer', role: 'producer_role', seat: 'producer_seat' },
  transition: { field: 'actor_key_fingerprint', what: 'actor', role: 'actor_role', seat: 'actor_seat' },
  checkpoint: { field: 'issuer_key_fingerprint', what: 'issuer' },
  witness: { field: 'witness_key_fingerprint', what: 'witness' },
  key_event: { field: 'registrar_key_fingerprint', what: 'registrar' },
};

const iso = (ms: number): string => new Date(ms).toISOString();
const actorWord = (entry: { subject_kind: string; role: string | null } | undefined): string => (entry === undefined ? 'nothing' : `${entry.subject_kind}${entry.role === null ? '' : ` with role ${entry.role}`}`);

// ---- structure (rules 10 and 13) ----

function structural(ledger: LoadedLedger): Finding[] {
  const out = new Findings();
  for (const problem of ledger.problems) {
    const node = problem.id !== null && isUlid(problem.id) ? problem.id : null;
    out.add('E_LEDGER_MALFORMED', `line ${problem.line}: ${problem.message}`, node, node === null ? `/offset/${problem.offset}` : problem.path === '' ? null : problem.path);
  }
  for (const problem of chainProblems(ledger)) out.add('E_LEDGER_CHAIN_BROKEN', `line ${problem.line}: ${problem.message}`, problem.id, problem.path);
  return out.list;
}

// ---- the transition table (rule 19) ----

interface Edge {
  /** Roles of the seat that starts the transition. Empty: any registered key may start it. */
  roles: readonly string[];
  /** Keys of the same change the actor's key must differ from. */
  distinct: readonly ('proposer' | 'tester' | 'critic')[];
  /** What the transition has to cite. */
  cites: 'none' | 'E1' | 'E2' | 'E0' | 'obligation' | 'counterexample' | 'supersedes';
}

// The change table of spec/0.2-draft.md section 8. The two places must change together.
const CHANGE_EDGES: ReadonlyArray<[string, string, Edge]> = [
  ['DRAFT', 'PROPOSED', { roles: ['Builder'], distinct: [], cites: 'none' }],
  ['PROPOSED', 'TESTED', { roles: ['Tester'], distinct: ['proposer'], cites: 'E1' }],
  ['TESTED', 'REVIEWED', { roles: ['Critic'], distinct: ['proposer'], cites: 'E2' }],
  ['REVIEWED', 'VERIFIED', { roles: ['Verifier'], distinct: ['proposer', 'tester', 'critic'], cites: 'E0' }],
  ['VERIFIED', 'MERGED', { roles: ['Integrator'], distinct: [], cites: 'none' }],
  ['MERGED', 'DEPLOYED', { roles: ['Integrator'], distinct: [], cites: 'none' }],
  ['PROPOSED', 'REJECTED', { roles: ['Verifier', 'Integrator', 'Warden'], distinct: [], cites: 'none' }],
  ['TESTED', 'REJECTED', { roles: ['Verifier', 'Integrator', 'Warden'], distinct: [], cites: 'none' }],
  ['REVIEWED', 'REJECTED', { roles: ['Verifier', 'Integrator', 'Warden'], distinct: [], cites: 'none' }],
  ['VERIFIED', 'REJECTED', { roles: ['Verifier', 'Integrator', 'Warden'], distinct: [], cites: 'none' }],
  ['REJECTED', 'PROPOSED', { roles: ['Builder'], distinct: [], cites: 'none' }],
  ['DEPLOYED', 'ROLLED_BACK', { roles: ['Integrator', 'Warden'], distinct: [], cites: 'none' }],
  ['TESTED', 'PROPOSED', { roles: ['Verifier'], distinct: [], cites: 'none' }],
  ['REVIEWED', 'PROPOSED', { roles: ['Verifier'], distinct: [], cites: 'none' }],
  ['VERIFIED', 'PROPOSED', { roles: ['Verifier'], distinct: [], cites: 'none' }],
];

// The decision plan fixes the change table. For an obligation, a counterexample or an evidence
// record these are the edges its state names imply: satisfied by evidence or waived, and reopened
// when either stops holding. Who may start them is not fixed there: any registered key may.
const OTHER_EDGES: ReadonlyArray<[string, string, string, Edge]> = [
  ['obligation', 'open', 'satisfied', { roles: [], distinct: [], cites: 'obligation' }],
  ['obligation', 'open', 'waived', { roles: [], distinct: [], cites: 'none' }],
  ['obligation', 'satisfied', 'open', { roles: [], distinct: [], cites: 'none' }],
  ['obligation', 'waived', 'open', { roles: [], distinct: [], cites: 'none' }],
  ['counterexample', 'open', 'refuted_by', { roles: [], distinct: [], cites: 'counterexample' }],
  ['counterexample', 'open', 'waived_by', { roles: [], distinct: [], cites: 'none' }],
  ['counterexample', 'refuted_by', 'open', { roles: [], distinct: [], cites: 'none' }],
  ['counterexample', 'waived_by', 'open', { roles: [], distinct: [], cites: 'none' }],
  ['evidence', 'valid', 'revoked', { roles: [], distinct: [], cites: 'none' }],
  ['evidence', 'valid', 'superseded', { roles: [], distinct: [], cites: 'supersedes' }],
];

const edgeFor = (kind: string, from: unknown, to: unknown): Edge | null => {
  if (kind === 'change') return (CHANGE_EDGES.find(([one, other]) => one === from && other === to) ?? null)?.[2] ?? null;
  return (OTHER_EDGES.find(([subject, one, other]) => subject === kind && one === from && other === to) ?? null)?.[3] ?? null;
};

const CITES: Record<Exclude<Edge['cites'], 'none'>, string> = {
  E1: 'E1 evidence that passed, a test run by a party that is not the author',
  E2: 'a review record, E2',
  E0: 'E0 evidence that passed',
  obligation: 'evidence that satisfies this very obligation',
  counterexample: 'the evidence that refutes the counterexample',
  supersedes: 'the evidence that supersedes it',
};

interface State {
  state: string;
  waiver: { expires_at: number; record: string } | null;
}

type ChangeKeys = { proposer: string | null; tester: string | null; critic: string | null };

/**
 * Rule 21, as of line `seq`: evidence is revoked when a key that signed it was revoked for
 * compromise, the revocation is on the chain by that line, and the evidence is dated from the
 * effective time of the revocation on. A revocation for any other reason leaves it standing.
 */
function compromised(entry: LedgerRecord, seq: number, registry: Registry): boolean {
  return entry.signatures.some((signature) => {
    const revocation = registry.get(signature.key_fingerprint)?.revoked ?? null;
    return revocation !== null && revocation.reason_code === 'compromise' && revocation.seq <= seq && revocation.effective_at <= (entry.payload.timestamp as number);
  });
}

/** The key an evidence record has to match to count for what it is cited for. */
function citeProblem(edge: Edge['cites'], cited: LedgerRecord, payload: Record<string, unknown>): { code: string; message: string } | null {
  const level = cited.payload.level;
  const result = cited.payload.result;
  switch (edge) {
    case 'obligation':
      if (cited.payload.obligation_id !== payload.subject_id) return { code: 'E_EVIDENCE_REPLAY', message: `the evidence cited, line ${cited.seq}, was made for obligation ${String(cited.payload.obligation_id)} and is presented for ${String(payload.subject_id)}` };
      if (level === 'E2') return { code: 'E_LEDGER_TRANSITION_INVALID', message: `the evidence cited, line ${cited.seq}, is E2; E2 never satisfies an obligation` };
      return result === 'pass' ? null : { code: 'E_LEDGER_TRANSITION_INVALID', message: `the evidence cited, line ${cited.seq}, has result ${String(result)}; only evidence that passed satisfies` };
    case 'E1':
      return level === 'E1' && result === 'pass' ? null : { code: 'E_LEDGER_TRANSITION_INVALID', message: `the evidence cited, line ${cited.seq}, is ${String(level)} with result ${String(result)}; ${CITES.E1} is needed` };
    case 'E0':
      return level === 'E0' && result === 'pass' ? null : { code: 'E_LEDGER_TRANSITION_INVALID', message: `the evidence cited, line ${cited.seq}, is ${String(level)} with result ${String(result)}; ${CITES.E0} is needed` };
    case 'E2':
      return level === 'E2' ? null : { code: 'E_LEDGER_TRANSITION_INVALID', message: `the evidence cited, line ${cited.seq}, is ${String(level)}; ${CITES.E2} is needed` };
    case 'supersedes':
      return cited.id === payload.subject_id ? { code: 'E_LEDGER_TRANSITION_INVALID', message: `line ${cited.seq} is the evidence being superseded; it cannot supersede itself` } : null;
    case 'counterexample':
      return null;
    case 'none':
      return null;
  }
}

// ---- meaning (rules 14 to 21) ----

function semantic(records: LedgerRecord[], options: VerifyOptions): { findings: Finding[]; report: Record<string, unknown> } {
  const out = new Findings();
  const registry = new Registry(options.trust);
  const evidence = new Map<string, LedgerRecord>();
  const checkpoints: LedgerRecord[] = [];
  const witnesses: LedgerRecord[] = [];
  const transitions: LedgerRecord[] = [];
  const nonces = new Map<string, number>();
  const states = new Map<string, State>();
  const changeKeys = new Map<string, ChangeKeys>();
  const subjectKey = (record: LedgerRecord): string => `${String(record.payload.subject_kind)}:${String(record.payload.subject_id)}`;

  // First pass: the registry. Key events are applied in chain order, each against the registry as it stands then.
  for (const record of records) {
    if (record.kind !== 'key_event') continue;
    const registrar = record.payload.registrar_key_fingerprint;
    if (!registry.isRegistryKey(registrar)) out.add('E_LEDGER_KEY_EVENT_INVALID', `line ${record.seq}: a registry change is signed by a registry key; key ${String(registrar)} is registered as ${actorWord(registry.get(registrar))}`, record.id, '/payload/registrar_key_fingerprint');
    registry.applyEvent(record, (message) => out.add('E_LEDGER_KEY_EVENT_INVALID', `line ${record.seq}: ${message}`, record.id, '/payload/key_fingerprint'));
  }

  // Second pass: every record, against the registry as it ended.
  let lastTimestamp = -1;
  let lastEffectiveAt = -1;
  let lastExpiresAt = -1;
  for (const record of records) {
    const node = record.id;
    const payload = record.payload;
    const timestamp = payload.timestamp as number;

    // Rule 14: every signature verifies, over record_digest, with a registered key that was in force and says of itself what the registry says.
    const seen = new Set<string>();
    for (const [index, signature] of record.signatures.entries()) {
      const fp = signature.key_fingerprint;
      const at = `/signatures/${index}`;
      if (seen.has(fp)) out.add('E_LEDGER_SIGNATURE_INVALID', `line ${record.seq}: the key ${fp} signed the record twice`, node, at);
      seen.add(fp);
      const key = options.keys.keys.get(fp);
      if (key === undefined) {
        out.add('E_LEDGER_KEY_UNREGISTERED', `line ${record.seq}: no public key is known for key ${fp}`, node, `${at}/key_fingerprint`);
        continue;
      }
      const entry = registry.get(fp);
      const status = registry.status(fp, record.seq, timestamp);
      if (status === 'unregistered') out.add('E_LEDGER_KEY_UNREGISTERED', `line ${record.seq}: the key ${fp} is not in the key registry`, node, `${at}/key_fingerprint`);
      else if (status === 'not_yet') out.add('E_LEDGER_KEY_UNREGISTERED', `line ${record.seq}: the key ${fp} counts only from line ${String(entry?.registered_seq)}, in force at ${iso(entry?.registered_at ?? 0)}; this record is dated ${iso(timestamp)}`, node, `${at}/key_fingerprint`);
      else if (status === 'revoked') out.add('E_LEDGER_KEY_REVOKED', `line ${record.seq}: the key ${fp} was revoked on line ${String(entry?.revoked?.seq)} (${String(entry?.revoked?.reason_code)}), in force from ${iso(entry?.revoked?.effective_at ?? 0)}; this record is dated ${iso(timestamp)}`, node, `${at}/key_fingerprint`);
      const mismatch = registry.claimMismatch(fp, signature);
      if (mismatch !== null) out.add('E_LEDGER_KEY_UNREGISTERED', `line ${record.seq}: the signature by key ${fp} ${mismatch}`, node, at);
      if (!verifyDigest(key, record.record_digest, signature.value)) out.add('E_LEDGER_SIGNATURE_INVALID', `line ${record.seq}: the signature by key ${fp} does not verify over record_digest ${record.record_digest}`, node, `${at}/value`);
    }
    const named = NAMED[record.kind];
    if (!record.signatures.some((signature) => signature.key_fingerprint === payload[named.field])) {
      out.add('E_LEDGER_SIGNATURE_INVALID', `line ${record.seq}: the record names key ${String(payload[named.field])} as its ${named.what}, and that key is not among its signatures`, node, `/payload/${named.field}`);
    }
    // The role and the seat the record itself gives its key are claims too: the registry decides.
    const roleField = NAMED[record.kind].role;
    const seatField = NAMED[record.kind].seat;
    const namedEntry = registry.get(payload[named.field]);
    if (roleField !== undefined && seatField !== undefined && namedEntry !== undefined && (namedEntry.subject_id !== payload[seatField] || (namedEntry.role ?? null) !== (payload[roleField] ?? null))) {
      out.add('E_LEDGER_KEY_UNREGISTERED', `line ${record.seq}: the record calls key ${String(payload[named.field])} ${String(payload[roleField] ?? 'without a role')} of "${String(payload[seatField])}"; the registry has it as ${actorWord(namedEntry)}`, node, `/payload/${roleField}`);
    }

    // Rule 16: time moves forward along the chain.
    if (timestamp < lastTimestamp) out.add('E_LEDGER_TIME_INVALID', `line ${record.seq}: timestamp ${iso(timestamp)} is before the ${iso(lastTimestamp)} of an earlier line`, node, '/payload/timestamp', iso(lastTimestamp), iso(timestamp));
    lastTimestamp = Math.max(lastTimestamp, timestamp);
    if (typeof payload.effective_at === 'number') {
      if (payload.effective_at < lastEffectiveAt) out.add('E_LEDGER_TIME_INVALID', `line ${record.seq}: effective_at ${iso(payload.effective_at)} is before the ${iso(lastEffectiveAt)} of an earlier line`, node, '/payload/effective_at');
      lastEffectiveAt = Math.max(lastEffectiveAt, payload.effective_at);
    }

    // A nonce is written once. In evidence, a second use is the record presented again.
    const first = nonces.get(payload.nonce as string);
    if (first !== undefined) out.add(record.kind === 'evidence' ? 'E_EVIDENCE_REPLAY' : 'E_LEDGER_MALFORMED', `line ${record.seq}: the nonce ${String(payload.nonce)} was already used on line ${first}`, node, '/payload/nonce');
    else nonces.set(payload.nonce as string, record.seq);

    if (record.kind === 'evidence') {
      evidence.set(record.id, record);
      if (options.checkBlobs) checkBlobs(record, options.blobStore, out);
    } else if (record.kind === 'checkpoint') {
      checkCheckpoint(record, records, checkpoints, registry, out);
      checkpoints.push(record);
    } else if (record.kind === 'witness') {
      checkWitness(record, records, options.trust, registry, out);
      witnesses.push(record);
    } else if (record.kind === 'transition') {
      checkTransition(record, registry, evidence, states, changeKeys, out);
      transitions.push(record);
      if (isRecordValue(payload.waiver)) {
        const expires = payload.waiver.expires_at as number;
        if (expires < lastExpiresAt) out.add('E_LEDGER_TIME_INVALID', `line ${record.seq}: the waiver's expires_at ${iso(expires)} is before the ${iso(lastExpiresAt)} of an earlier waiver`, node, '/payload/waiver/expires_at');
        lastExpiresAt = Math.max(lastExpiresAt, expires);
      }
    }
  }

  // The gate's checkpoint: rules 17, 18 and 20 are judged on it, not on the moving head.
  const named = options.checkpoint === null ? (checkpoints.at(-1) ?? null) : (checkpoints.find((record) => record.entry_hash === options.checkpoint) ?? null);
  const now = options.now ?? null;
  if (options.checkpoint !== null && named === null) out.add('E_LEDGER_CHECKPOINT_INVALID', `no checkpoint of this ledger has entry_hash ${options.checkpoint}`, null, '/checkpoint_hash', options.checkpoint, null);

  // What the ledger says is read at the gate's checkpoint. A ledger without a checkpoint is read at its head, where nothing is witnessed.
  const point = named ?? records.at(-1) ?? null;
  let evidenceRows: Record<string, unknown>[] = [];
  const subjects: Record<string, string> = {};
  if (point !== null) {
    const cover = named === null ? point.seq : (named.payload.head_seq as number);
    const lastTransition = (key: string): LedgerRecord | undefined => transitions.filter((record) => record.seq <= point.seq && subjectKey(record) === key).at(-1);
    for (const key of new Set(transitions.map(subjectKey))) {
      const latest = lastTransition(key);
      subjects[key] = latest === undefined ? (INITIAL_STATE as Record<string, string>)[key.slice(0, key.indexOf(':'))] ?? '' : String(latest.payload.to_state);
    }
    // A revoking or superseding transition on the chain by then says the state; a compromise (rule 21) says it where no transition does.
    evidenceRows = [...evidence.values()].map((entry) => {
      const latest = lastTransition(`evidence:${entry.id}`);
      const state = latest === undefined ? (compromised(entry, point.seq, registry) ? 'revoked' : 'valid') : String(latest.payload.to_state);
      return { id: entry.id, seq: entry.seq, level: entry.payload.level, obligation_id: entry.payload.obligation_id, state, included: entry.seq <= cover };
    });
  }

  let checkpoint: Record<string, unknown> | null = null;
  if (named !== null) {
    const at = named.payload.timestamp as number;
    const headSeq = named.payload.head_seq as number;
    // Rule 18: a witness counts when nothing is the matter with its record.
    const faulty = new Set(out.list.map((finding) => finding.node));
    const saw = witnesses.filter((record) => record.payload.checkpoint_hash === named.entry_hash && !faulty.has(record.id));
    if (saw.length === 0) out.add('E_LEDGER_WITNESS_INVALID', `line ${named.seq}: the checkpoint has no witness from an independent domain, so the gate fails closed on it`, named.id, '/payload/head_hash', null, null, true);

    // Rule 17: a new checkpoint within a period of this one, or the gate fails closed. Against a later checkpoint, against the last line of a ledger that has none after it, and against the reader's clock when one is given.
    const period = options.trust.checkpoint_period_ms;
    const later = checkpoints.find((record) => record.seq > named.seq) ?? null;
    const beyond: [number, string][] = [];
    if (later !== null) {
      beyond.push([later.payload.timestamp as number, `The next checkpoint, line ${later.seq}, is dated ${iso(later.payload.timestamp as number)}`]);
    } else {
      const last = records.at(-1)?.payload.timestamp;
      if (typeof last === 'number') beyond.push([last, `The ledger goes on to ${iso(last)}`]);
      if (now !== null) beyond.push([now, `The reader's clock says ${iso(now)}`]);
    }
    const latest = beyond.filter(([time]) => time - at > period).toSorted((one, other) => other[0] - one[0])[0];
    const stale = latest !== undefined;
    if (latest !== undefined) {
      const tail = later === null ? ', and no later checkpoint covers the lines after it' : '';
      out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${named.seq}: the checkpoint is stale. ${latest[1]}, more than ${period} ms after the checkpoint (${iso(at)})${tail}`, named.id, '/payload/timestamp', null, null, true);
    }

    // Rule 20: a waiver in force at the checkpoint, on a subject whose last transition by then carries one, whose expiry has passed there.
    const inForce = new Map<string, LedgerRecord>();
    for (const record of transitions) {
      if (record.seq <= named.seq) inForce.set(subjectKey(record), record);
    }
    for (const record of inForce.values()) {
      if (!isRecordValue(record.payload.waiver)) continue;
      const expires = record.payload.waiver.expires_at as number;
      if (expires <= at) out.add('E_LEDGER_WAIVER_FORBIDDEN', `line ${record.seq}: the waiver of ${subjectKey(record)} expired at ${iso(expires)} and is still in force at the checkpoint (${iso(at)}). Waiving is not fixing`, record.id, '/payload/waiver/expires_at', null, null, true);
    }
    checkpoint = { seq: named.seq, head_seq: headSeq, head_hash: named.payload.head_hash, count: named.payload.count, entry_hash: named.entry_hash, timestamp: at, witnessed_by: saw.map((record) => String(record.payload.domain)), stale };
  }

  const head = records.at(-1);
  return {
    findings: out.list,
    report: {
      ahua_ledger: '0.2',
      records: records.length,
      head_seq: head?.seq ?? 0,
      head_hash: head?.entry_hash ?? null,
      blobs_checked: options.checkBlobs,
      checkpoint,
      subjects,
      evidence: evidenceRows,
    },
  };
}

/** Rule 15: the four blobs an evidence record names are retrieved by digest and re-hashed; the two manifests are flat. What is unresolved is a gate finding: the record satisfies nothing, the ledger still holds. */
export function checkBlobs(record: LedgerRecord, blobStore: string | null, out: Sink): void {
  const payload = record.payload;
  if (blobStore === null) {
    out.add('E_LEDGER_BLOB_UNRESOLVED', `line ${record.seq}: no blob store was given, so the four blobs the record names cannot be retrieved. The record is unresolved and satisfies nothing`, record.id, '/payload/environment_components', null, null, true);
    return;
  }
  const blobs: [string, string, boolean][] = [
    ['environment_components', 'the environment manifest', true],
    ['tool_versions', 'the tool manifest', true],
    ['raw_log_blob_hash', 'the raw log', false],
    ['artifact_blob_hash', 'the artifact', false],
  ];
  for (const [field, what, manifest] of blobs) {
    const digest = payload[field] as string;
    const path = `/payload/${field}`;
    const file = join(blobStore, digest);
    if (!existsSync(file)) {
      out.add('E_LEDGER_BLOB_UNRESOLVED', `line ${record.seq}: ${what} is named as ${digest}, and the blob store has no blob with that digest`, record.id, path, null, null, true);
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch {
      out.add('E_LEDGER_BLOB_UNRESOLVED', `line ${record.seq}: ${what} is named as ${digest}, and the blob in the store cannot be read`, record.id, path, null, null, true);
      continue;
    }
    const actual = sha256Hex(bytes);
    if (actual !== digest) {
      out.add('E_LEDGER_BLOB_UNRESOLVED', `line ${record.seq}: ${what} is named as ${digest}, and the blob in the store hashes to ${actual}`, record.id, path, digest, actual, true);
      continue;
    }
    if (!manifest) continue;
    let value: unknown;
    try {
      value = parseStrictJson(decodeUtf8Strict(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)));
    } catch (error) {
      if (!(error instanceof StrictJsonError)) throw error;
      value = undefined;
    }
    const flat = isRecordValue(value) && Object.keys(value).length > 0 && Object.values(value).every((entry) => typeof entry === 'string' || (typeof entry === 'number' && Number.isSafeInteger(entry) && entry >= 0));
    if (!flat || findNonNfc(value) !== null) out.add('E_LEDGER_BLOB_UNRESOLVED', `line ${record.seq}: ${what} ${digest} is not a flat manifest, an object of names to version strings or counts`, record.id, path, null, null, true);
  }
}

/** Rule 17: a checkpoint says of the chain head what the chain says itself, and a ledger tool key signs it. */
function checkCheckpoint(record: LedgerRecord, records: LedgerRecord[], checkpoints: LedgerRecord[], registry: Registry, out: Sink): void {
  const payload = record.payload;
  const node = record.id;
  const headSeq = payload.head_seq as number;
  if (headSeq > record.seq - 1) {
    out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${record.seq}: head_seq ${headSeq} is not a line before the checkpoint itself`, node, '/payload/head_seq');
  } else {
    const head = records[headSeq - 1] as LedgerRecord;
    if (payload.head_hash !== head.entry_hash) out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${record.seq}: head_hash ${String(payload.head_hash)} is written; the entry_hash of line ${headSeq} is ${head.entry_hash}`, node, '/payload/head_hash', head.entry_hash, String(payload.head_hash));
    if (payload.count !== headSeq) out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${record.seq}: count ${String(payload.count)} is written; a ledger with one writer has one record a line, so count is head_seq, ${headSeq}`, node, '/payload/count', String(headSeq), String(payload.count));
    if ((payload.timestamp as number) < (head.payload.timestamp as number)) out.add('E_LEDGER_TIME_INVALID', `line ${record.seq}: the checkpoint is dated ${iso(payload.timestamp as number)}, before line ${headSeq}, which it covers (${iso(head.payload.timestamp as number)})`, node, '/payload/timestamp');
  }
  if (!registry.isToolKey(payload.issuer_key_fingerprint)) out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${record.seq}: issued by key ${String(payload.issuer_key_fingerprint)}, which is registered as ${actorWord(registry.get(payload.issuer_key_fingerprint))}; a checkpoint is issued by a ledger tool key`, node, '/payload/issuer_key_fingerprint');
  // Two checkpoints never disagree about one head, and the covered head never goes back.
  for (const other of checkpoints) {
    const otherSeq = other.payload.head_seq as number;
    if (otherSeq === headSeq && (other.payload.head_hash !== payload.head_hash || other.payload.count !== payload.count)) out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${record.seq}: two checkpoints disagree about head_seq ${headSeq}, this one and line ${other.seq}: a fork`, node, '/payload/head_hash');
    if (otherSeq > headSeq) out.add('E_LEDGER_CHECKPOINT_INVALID', `line ${record.seq}: the covered head goes back, from ${otherSeq} (line ${other.seq}) to ${headSeq}`, node, '/payload/head_seq');
  }
}

/** Rule 18: a witness confirms a checkpoint that is on the chain before it, from an accepted domain that is not the writer's, with a key registered for that domain. */
function checkWitness(record: LedgerRecord, records: LedgerRecord[], trust: TrustPolicy, registry: Registry, out: Sink): void {
  const payload = record.payload;
  const node = record.id;
  const target = records.find((other) => other.id === payload.checkpoint_id && other.kind === 'checkpoint');
  if (target === undefined) {
    out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: checkpoint ${String(payload.checkpoint_id)} is not a checkpoint record of this ledger`, node, '/payload/checkpoint_id');
  } else {
    if (target.seq >= record.seq) out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: the checkpoint is on line ${target.seq}, not before the witness that says it saw it`, node, '/payload/checkpoint_id');
    if (payload.checkpoint_seq !== target.seq) out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: checkpoint_seq ${String(payload.checkpoint_seq)} is written; the checkpoint is on line ${target.seq}`, node, '/payload/checkpoint_seq', String(target.seq), String(payload.checkpoint_seq));
    if (payload.checkpoint_hash !== target.entry_hash) out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: checkpoint_hash ${String(payload.checkpoint_hash)} is written; the checkpoint's entry_hash is ${target.entry_hash}`, node, '/payload/checkpoint_hash', target.entry_hash, String(payload.checkpoint_hash));
    if ((payload.timestamp as number) < (target.payload.timestamp as number)) out.add('E_LEDGER_TIME_INVALID', `line ${record.seq}: the witness is dated ${iso(payload.timestamp as number)}, before the checkpoint it says it saw (${iso(target.payload.timestamp as number)})`, node, '/payload/timestamp');
  }
  const domain = payload.domain;
  if (!trust.witness_domains.includes(domain as string)) out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: "${String(domain)}" is not on the accepted witness-domain list`, node, '/payload/domain', trust.witness_domains.join(', '), String(domain));
  if (domain === trust.writer_domain) out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: "${String(domain)}" is the ledger writer's own domain; a witness is independent of what it witnesses`, node, '/payload/domain');
  if (!registry.isWitnessFor(payload.witness_key_fingerprint, domain)) out.add('E_LEDGER_WITNESS_INVALID', `line ${record.seq}: key ${String(payload.witness_key_fingerprint)} is registered as ${actorWord(registry.get(payload.witness_key_fingerprint))}, not for witness domain "${String(domain)}"`, node, '/payload/witness_key_fingerprint');
}

/** Rules 19 and 20: only the edges of the transition table, from the state the subject is in, by the seat the table names, with what it has to cite. */
function checkTransition(record: LedgerRecord, registry: Registry, evidence: Map<string, LedgerRecord>, states: Map<string, State>, changeKeys: Map<string, ChangeKeys>, out: Sink): void {
  const payload = record.payload;
  const node = record.id;
  const kind = String(payload.subject_kind);
  const subject = `${kind}:${String(payload.subject_id)}`;
  const from = String(payload.from_state);
  const to = String(payload.to_state);
  const now = stateNowOf(states, subject);
  if (from !== now) out.add('E_LEDGER_TRANSITION_INVALID', `line ${record.seq}: "${from}" is written as the state of ${subject}, but it is in "${now}"`, node, '/payload/from_state', now, from);
  const edge = edgeFor(kind, from, to);
  if (edge === null) {
    out.add('E_LEDGER_TRANSITION_INVALID', `line ${record.seq}: ${subject} going from "${from}" to "${to}" is not in the transition table`, node, '/payload/to_state');
  } else {
    const actor = registry.get(payload.actor_key_fingerprint);
    if (edge.roles.length > 0 && (actor === undefined || actor.subject_kind !== 'seat' || actor.role === null || !edge.roles.includes(actor.role))) {
      out.add('E_LEDGER_TRANSITION_INVALID', `line ${record.seq}: ${from} → ${to} is started by ${edge.roles.join(' or ')}; the actor key is registered as ${actorWord(actor)}`, node, '/payload/actor_key_fingerprint', edge.roles.join(' or '), actor?.role ?? null);
    }
    const keys = changeKeys.get(String(payload.subject_id));
    for (const other of edge.distinct) {
      const previous = keys?.[other] ?? null;
      if (previous !== null && previous === payload.actor_key_fingerprint) out.add('E_LEDGER_TRANSITION_INVALID', `line ${record.seq}: ${from} → ${to} needs a seat that is not the ${other} of this change; the key ${previous} was both`, node, '/payload/actor_key_fingerprint');
    }
    // What is cited has to be evidence that is on the chain before this line and still valid, and it has to be what the edge needs.
    const citedId = payload.cites;
    if (edge.cites !== 'none' && typeof citedId !== 'string') {
      out.add('E_LEDGER_TRANSITION_INVALID', `line ${record.seq}: ${from} → ${to} has to cite ${CITES[edge.cites]}; nothing is cited`, node, '/payload/cites');
    } else if (typeof citedId === 'string') {
      const cited = evidence.get(citedId);
      if (cited === undefined || cited.seq >= record.seq) {
        out.add('E_LEDGER_TRANSITION_INVALID', `line ${record.seq}: ${String(citedId)} is cited, and no evidence record before this line has that id`, node, '/payload/cites');
      } else {
        const state = states.get(`evidence:${cited.id}`)?.state ?? (compromised(cited, record.seq, registry) ? 'revoked' : 'valid');
        if (state !== 'valid') out.add('E_EVIDENCE_REVOKED', `line ${record.seq}: the evidence cited, line ${cited.seq}, is ${state} and counts for nothing`, node, '/payload/cites');
        const problem = citeProblem(edge.cites, cited, payload);
        if (problem !== null) out.add(problem.code, `line ${record.seq}: ${problem.message}`, node, '/payload/cites');
      }
    }
  }
  // Rule 20: a waiver has an expiry after the record, and an exception carries the boss and a human Warden.
  if (isRecordValue(payload.waiver)) {
    const waiver = payload.waiver;
    const expires = waiver.expires_at as number;
    if (expires <= (payload.timestamp as number)) out.add('E_LEDGER_WAIVER_FORBIDDEN', `line ${record.seq}: the waiver expired at ${iso(expires)}, no later than the record itself (${iso(payload.timestamp as number)})`, node, '/payload/waiver/expires_at');
    if (waiver.class === 'exception') {
      const signedBy = (title: string): boolean => record.signatures.some((signature) => {
        const entry = registry.get(signature.key_fingerprint);
        return entry !== undefined && entry.subject_kind === 'human' && entry.subject_id === title;
      });
      if (!signedBy('boss')) out.add('E_LEDGER_WAIVER_FORBIDDEN', `line ${record.seq}: an item that cannot be waived automatically needs the boss and a human Warden; no key of the boss signed this`, node, '/signatures');
      if (!signedBy('warden')) out.add('E_LEDGER_WAIVER_FORBIDDEN', `line ${record.seq}: an item that cannot be waived automatically needs the boss and a human Warden; no key of a human Warden signed this`, node, '/signatures');
    }
  }
  states.set(subject, { state: to, waiver: isRecordValue(payload.waiver) ? { expires_at: payload.waiver.expires_at as number, record: node } : null });
  if (kind === 'change') {
    const keys = changeKeys.get(String(payload.subject_id)) ?? { proposer: null, tester: null, critic: null };
    if (from === 'DRAFT' && to === 'PROPOSED') keys.proposer = String(payload.actor_key_fingerprint);
    if (from === 'PROPOSED' && to === 'TESTED') keys.tester = String(payload.actor_key_fingerprint);
    if (from === 'TESTED' && to === 'REVIEWED') keys.critic = String(payload.actor_key_fingerprint);
    changeKeys.set(String(payload.subject_id), keys);
  }
}

const stateNowOf = (states: Map<string, State>, key: string): string => states.get(key)?.state ?? (INITIAL_STATE as Record<string, string>)[key.slice(0, key.indexOf(':'))] ?? '';

// ---- the whole ledger ----

export function verifyLedger(ledger: LoadedLedger, options: VerifyOptions): Verification {
  const toDiagnostics = (findings: Finding[]): Diagnostic[] => findings.map((finding) => diagnostic(finding.code, finding.message, { node: finding.node, path: finding.path, expected: finding.expected, actual: finding.actual }));
  const broken = structural(ledger);
  if (broken.length > 0) {
    return { findings: broken, diagnostics: toDiagnostics(broken), report: { ahua_ledger: '0.2', ok: false, records: ledger.records.length, head_seq: 0, head_hash: null, blobs_checked: options.checkBlobs, checkpoint: null, subjects: {}, evidence: [] } };
  }
  const { findings, report } = semantic(ledger.records, options);
  return { findings, diagnostics: toDiagnostics(findings), report: { ...report, ok: findings.length === 0 } };
}

/** The `base` of a diagnostic document about a ledger: the head's entry_hash when the chain holds, else 64 zeros. */
export function baseOf(ledger: LoadedLedger): string {
  return ledger.problems.length === 0 && chainProblems(ledger).length === 0 ? (ledger.records.at(-1)?.entry_hash ?? NO_BASE) : NO_BASE;
}
