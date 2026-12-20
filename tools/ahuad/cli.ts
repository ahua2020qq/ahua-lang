// ahuad: the signed, append-only ledger (schema/ahualedger.schema.json, schema/README.md rules 13–25).
//
//   node tools/ahuad/cli.ts <command> [options]
//
// Results go to stdout as JSON with an LF at the end. Rejections go to stderr as one diagnostic
// document in the shape of schema/ahuadiag.schema.json. Exit codes: 0 accepted, 1 rejected,
// 2 usage error. Usage is in tools/ahuad/README.md. Keys are read from files the operator names
// and are never written to stdout, stderr or the ledger.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { decodeUtf8Strict, parseStrictJson, StrictJsonError } from '../ahuac/src/strict-json.ts';
import { canonicalize } from '../ahuac/src/jcs.ts';
import { diagnostic, NO_BASE, type Diagnostic } from '../ahuac/src/diag.ts';
import { addKey, keyStoreJson, parseKeyStore, parseTrust, type KeyStore, type TrustPolicy } from './src/keys.ts';
import { parseLedger, type LoadedLedger } from './src/ledger.ts';
import { fingerprint, KeyError, KINDS, readKey, type Fields, type Kind, type LedgerRecord, ShapeError } from './src/record.ts';
import { baseOf, checkBlobs, verifyLedger, type Verification, type VerifyOptions } from './src/verify.ts';
import { buildRecord, checkpointPayload, registryOf, withRecord, witnessPayload, WriteError } from './src/write.ts';
import { attestationProblem, buildView, evidenceEntries, viewDigest, viewProblems, FIXTURE_ONLY_ENTRY_KINDS } from './src/view.ts';

export const VERSION = '0.1.0';
const TOOL = { name: 'ahuad', version: VERSION } as const;

const USAGE = `ahuad ${VERSION}: the signed, append-only ledger

usage: node tools/ahuad/cli.ts <command> [options]

  keygen      --out <key.json>                     make an Ed25519 key: the private key goes to the file,
                                                  the fingerprint and the public key to stdout
  key-add     --keys <keys.json> --key <key>       put a public key into the key store
  append      --ledger <l.jsonl> --kind <kind> --payload <p.json> --key <k> [--key <k>...]
              --trust <t.json> --keys <keys.json> [--blobs <dir>] [--subject-key <k>] [--id <ulid>] [--out <file>]
                                                  sign a payload and put the record on the end of the chain
  checkpoint  --ledger <l.jsonl> --key <k> --trust <t.json> --keys <keys.json> [--blobs <dir>] [--out <file>]
                                                  sign a checkpoint over the whole ledger so far
  witness     --ledger <l.jsonl> --checkpoint <hash> --domain <d> --key <k> --trust <t.json> --keys <keys.json>
              [--anchor <ref>] [--blobs <dir>] [--out <file>]
                                                  witness a checkpoint from an independent domain
  verify      --ledger <l.jsonl> --trust <t.json> --keys <keys.json> [--blobs <dir>] [--checkpoint <hash>] [--now <ms>] [--out <report.json>]
                                                  check the chain, the signatures, the registry and the gate's checkpoint
  export      --ledger <l.jsonl> --trust <t.json> --keys <keys.json> --blobs <dir> --checkpoint <hash> --key <k> [--out <view.json>]
                                                  write the attested ledger view at a checkpoint
  verify-view --view <v.json> --ledger <l.jsonl> --trust <t.json> --keys <keys.json> [--blobs <dir>]
                                                  check an export view against the ledger it says it comes from

  --key takes a JWK or PEM file: private to sign, public to add to the store. --blobs is the blob store,
  a directory with a file per blob named by digest. Without it, append, checkpoint and witness do not
  look at blobs, and verify reports them unresolved; with it, an evidence record is appended only over
  four blobs that are in the store. --now is the reader's clock verify judges freshness against, in
  Unix milliseconds; the wall clock when it is not given. --out writes to a new file and leaves the
  ledger alone.

exit codes: 0 accepted, 1 rejected, 2 usage error
`;

class UsageError extends Error {}

class Rejection extends Error {
  readonly diagnostics: Diagnostic[];
  readonly base: string;
  constructor(diagnostics: Diagnostic[], base: string = NO_BASE) {
    super('rejected');
    this.diagnostics = diagnostics;
    this.base = base;
  }
}

const malformed = (message: string, path: string | null = null): Diagnostic => diagnostic('E_LEDGER_MALFORMED', message, { path });
const one = (code: string, message: string, path: string | null = null, expected: string | null = null, actual: string | null = null): Diagnostic => diagnostic(code, message, { path, expected, actual });

interface Args {
  positional: string[];
  options: Map<string, string[]>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const options = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        push(options, arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const value = argv[++i];
        if (value === undefined || value.startsWith('--')) throw new UsageError(`--${arg.slice(2)} takes a value`);
        push(options, arg.slice(2), value);
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

function push(options: Map<string, string[]>, key: string, value: string): void {
  options.set(key, [...(options.get(key) ?? []), value]);
}

/** The one value of an option; a usage error when it is missing or given twice. */
function need(args: Args, name: string): string {
  const values = args.options.get(name);
  if (values === undefined || values.length === 0) throw new UsageError(`--${name} is required`);
  if (values.length > 1) throw new UsageError(`--${name} is given once`);
  return values[0] as string;
}

function optional(args: Args, name: string): string | null {
  const values = args.options.get(name);
  if (values === undefined) return null;
  if (values.length > 1) throw new UsageError(`--${name} is given once`);
  return values[0] ?? null;
}

function known(args: Args, names: readonly string[]): void {
  for (const name of args.options.keys()) if (!names.includes(name)) throw new UsageError(`--${name} is not an option here`);
}

// ---- inputs ----

function readBytes(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch (error) {
    throw new Rejection([malformed(`${path} cannot be read (${String((error as NodeJS.ErrnoException).code ?? 'error')})`)]);
  }
}

function readText(path: string): string {
  const bytes = readBytes(path);
  try {
    return decodeUtf8Strict(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    throw new Rejection([malformed(`${path} is not valid UTF-8`)]);
  }
}

function readJson(path: string): unknown {
  const text = readText(path);
  try {
    return parseStrictJson(text);
  } catch (error) {
    if (!(error instanceof StrictJsonError)) throw error;
    throw new Rejection([malformed(`${path} is not strict JSON: ${error.message}`, `/offset/${error.offset}`)]);
  }
}

function shaped<T>(path: string, document: unknown, parse: (value: unknown) => T): T {
  try {
    return parse(document);
  } catch (error) {
    if (!(error instanceof ShapeError)) throw error;
    throw new Rejection(error.problems.map((problem) => malformed(`${path}: ${problem.message}`, problem.path === '' ? null : problem.path)));
  }
}

function loadTrust(args: Args): TrustPolicy {
  const path = need(args, 'trust');
  return shaped(path, readJson(path), parseTrust);
}

function loadKeys(args: Args, name = 'keys'): { path: string; store: KeyStore } {
  const path = need(args, name);
  const empty: KeyStore = { keys: new Map(), raw: new Map() };
  return { path, store: existsSync(path) ? shaped(path, readJson(path), parseKeyStore) : empty };
}

function readKeyFile(path: string): KeyObject {
  try {
    return readKey(readText(path));
  } catch (error) {
    if (!(error instanceof KeyError)) throw error;
    throw new Rejection([malformed(`${path}: ${error.message}`)]);
  }
}

const publicKeyOf = (key: KeyObject): KeyObject => (key.type === 'private' ? createPublicKey(key) : key);

function loadLedger(path: string, optionalFile: boolean): LoadedLedger {
  if (optionalFile && !existsSync(path)) return { records: [], problems: [] };
  const ledger = parseLedger(new Uint8Array(readBytes(path)));
  if (ledger.problems.length > 0) {
    throw new Rejection(ledger.problems.map((problem) => diagnostic('E_LEDGER_MALFORMED', `line ${problem.line}: ${problem.message}`, { node: problem.id ?? null, path: problem.id === null ? `/offset/${problem.offset}` : problem.path === '' ? null : problem.path })));
  }
  return ledger;
}

type Blobs = { blobStore: string | null; checkBlobs: boolean };

const verifyOptions = (trust: TrustPolicy, store: KeyStore, blobs: Blobs, checkpoint: string | null): VerifyOptions => ({ trust, keys: store, blobStore: blobs.blobStore, checkBlobs: blobs.checkBlobs, checkpoint, now: null });

const refuse = (diagnostics: Diagnostic[], ledger?: LoadedLedger): void => {
  if (diagnostics.length > 0) throw new Rejection(diagnostics, ledger === undefined ? NO_BASE : baseOf(ledger));
};

/**
 * What keeps a writer out. A gate finding closes the gate and nothing may pass on the ledger, but
 * the ledger holds and more may be written to it: the witness, the next checkpoint, the next record.
 */
const holding = (verification: Verification): Diagnostic[] => verification.diagnostics.filter((_, index) => verification.findings[index]?.gate !== true);

/** Writes a file that did not exist. Nothing of the operator's is ever overwritten. */
function writeNew(path: string, text: string, mode?: number): void {
  try {
    writeFileSync(path, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Rejection([malformed(`${path} exists; a new file is written and an existing one is left alone`)]);
    throw error;
  }
}

// ---- commands ----

function keygen(args: Args): string {
  known(args, ['out']);
  const out = need(args, 'out');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  writeNew(out, `${JSON.stringify(privateKey.export({ format: 'jwk' }), null, 2)}\n`, 0o600);
  return `${JSON.stringify({ key_fingerprint: fingerprint(publicKey), public_key: publicKey.export({ format: 'jwk' })})}\n`;
}

function keyAdd(args: Args): string {
  known(args, ['keys', 'key']);
  const { path, store } = loadKeys(args);
  const fp = addKey(store, publicKeyOf(readKeyFile(need(args, 'key'))));
  writeFileSync(path, keyStoreJson(store.raw));
  return `${JSON.stringify({ key_fingerprint: fp, keys: store.raw.size, keys_file: path })}\n`;
}

/**
 * A record goes on the end of the chain. The ledger has to hold before and the result has to hold
 * after; nothing is written until both are known.
 */
function put(args: Args, kind: Kind, payload: (previous: LedgerRecord | null, records: readonly LedgerRecord[], trust: TrustPolicy) => Fields, signing: KeyObject[], extra: (store: KeyStore) => ((path: string) => void) | null, options: readonly string[] = []): string {
  known(args, ['ledger', 'key', 'trust', 'keys', 'blobs', 'out', 'subject-key', 'id', ...options]);
  const ledgerPath = need(args, 'ledger');
  const trust = loadTrust(args);
  const { path: keysPath, store } = loadKeys(args);
  const blobDir = optional(args, 'blobs');
  const blobs: Blobs = { blobStore: blobDir, checkBlobs: blobDir !== null };
  const ledger = loadLedger(ledgerPath, true);
  const previous = ledger.records.at(-1) ?? null;
  // Never write after a ledger that does not hold.
  refuse(holding(verifyLedger(ledger, verifyOptions(trust, store, blobs, null))), ledger);

  const body = payload(previous, ledger.records, trust);
  const writeStore = extra(store);
  const id = optional(args, 'id');
  let record: LedgerRecord;
  try {
    record = buildRecord(previous, kind, body, signing, registryOf(ledger.records, trust), id);
  } catch (error) {
    if (error instanceof WriteError) throw new Rejection([one(error.code, error.message, error.path)]);
    if (error instanceof ShapeError) throw new Rejection(error.problems.map((problem) => malformed(`/payload${problem.path}: ${problem.message}`, `/payload${problem.path === '' ? '' : problem.path}`)));
    throw error;
  }
  // With a blob store, evidence is written only over its four blobs, resolved now.
  if (kind === 'evidence' && blobs.blobStore !== null) {
    const unresolved: Diagnostic[] = [];
    checkBlobs(record, blobs.blobStore, { add: (code, message, node, path, expected, actual) => unresolved.push(diagnostic(code, message, { node: node ?? null, path: path ?? null, expected: expected ?? null, actual: actual ?? null })) });
    refuse(unresolved, ledger);
  }
  const text = withRecord(ledger.records, record);
  const after = parseLedger(new Uint8Array(Buffer.from(text, 'utf8')));
  refuse(holding(verifyLedger(after, verifyOptions(trust, store, blobs, null))), after);

  const out = optional(args, 'out');
  if (out === null) appendFileSync(ledgerPath, `${JSON.stringify(record)}\n`);
  else writeNew(out, text);
  if (writeStore !== null) writeStore(keysPath);
  return `${JSON.stringify({ seq: record.seq, id: record.id, record_digest: record.record_digest, entry_hash: record.entry_hash })}\n`;
}

function append(args: Args): string {
  const kind = need(args, 'kind') as Kind;
  if (!(KINDS as readonly string[]).includes(kind)) throw new UsageError(`--kind is one of ${KINDS.join(', ')}`);
  const payloadPath = need(args, 'payload');
  const document = readJson(payloadPath);
  if (typeof document !== 'object' || document === null || Array.isArray(document)) throw new Rejection([malformed(`${payloadPath}: a payload is an object`)]);
  const payload = document as Fields;
  const signing = signingKeys(args);
  // A register or a rotate puts a new key in the registry: its public key goes into the key store, and has to be the key the payload names.
  const subjectKey = optional(args, 'subject-key');
  const isRegister = kind === 'key_event' && (payload.action === 'register' || payload.action === 'rotate');
  if (isRegister && subjectKey === null) throw new UsageError('--subject-key is required to register or rotate a key: the public key of the new key');
  if (!isRegister && subjectKey !== null) throw new UsageError('--subject-key is only for a key_event that registers or rotates');
  return put(args, kind, (_previous, records, trust) => withProducer(kind, payload, records, trust, signing), signing, (store) => {
    if (subjectKey === null) return null;
    const key = publicKeyOf(readKeyFile(subjectKey));
    const fp = addKey(store, key);
    if (fp !== payload.key_fingerprint) throw new Rejection([malformed(`the payload names key ${String(payload.key_fingerprint)}; the key in ${subjectKey} has the fingerprint ${fp}`, '/payload/key_fingerprint')]);
    return (path) => writeFileSync(path, keyStoreJson(store.raw));
  }, ['kind', 'payload']);
}

/**
 * An evidence payload may leave out who produced it: that is whoever signs it, read from the
 * registry and not from the payload. The runner writes such payloads. Some of the three fields
 * written is left for the shape check to refuse.
 */
function withProducer(kind: Kind, payload: Fields, records: readonly LedgerRecord[], trust: TrustPolicy, signing: readonly KeyObject[]): Fields {
  if (kind !== 'evidence' || signing.length !== 1) return payload;
  const written = ['producer_key_fingerprint', 'producer_role', 'producer_seat'].filter((name) => name in payload).length;
  if (written !== 0) return payload;
  const entry = registryOf(records, trust).get(fingerprint(signing[0] as KeyObject));
  if (entry === undefined) return payload;
  return { ...payload, producer_key_fingerprint: entry.fingerprint, producer_role: entry.role ?? '', producer_seat: entry.subject_id };
}

function signingKeys(args: Args): KeyObject[] {
  const paths = args.options.get('key') ?? [];
  if (paths.length === 0) throw new UsageError('--key is required');
  return paths.map((path) => {
    const key = readKeyFile(path);
    if (key.type !== 'private') throw new Rejection([malformed(`${path}: a private key is needed to sign`)]);
    return key;
  });
}

function checkpoint(args: Args): string {
  const signing = signingKeys(args);
  if (signing.length !== 1) throw new UsageError('a checkpoint has one issuer: --key is given once');
  return put(args, 'checkpoint', (previous) => {
    if (previous === null) throw new Rejection([malformed('a checkpoint covers records; the ledger is empty')]);
    return checkpointPayload(previous, createPublicKey(signing[0] as KeyObject), Date.now());
  }, signing, () => null);
}

function witness(args: Args): string {
  const hash = need(args, 'checkpoint');
  const domain = need(args, 'domain');
  const anchor = optional(args, 'anchor');
  const signing = signingKeys(args);
  if (signing.length !== 1) throw new UsageError('a witness has one witness key: --key is given once');
  return put(args, 'witness', (_previous, records) => {
    const target = records.find((record) => record.kind === 'checkpoint' && record.entry_hash === hash);
    if (target === undefined) throw new Rejection([one('E_LEDGER_CHECKPOINT_INVALID', `no checkpoint of this ledger has entry_hash ${hash}`, '/checkpoint_hash', hash, null)]);
    return witnessPayload(target, domain, createPublicKey(signing[0] as KeyObject), Date.now(), anchor);
  }, signing, () => null, ['checkpoint', 'domain', 'anchor']);
}

function verify(args: Args): string {
  known(args, ['ledger', 'trust', 'keys', 'blobs', 'checkpoint', 'now', 'out']);
  const ledger = loadLedger(need(args, 'ledger'), false);
  const trust = loadTrust(args);
  const { store } = loadKeys(args);
  const blobDir = optional(args, 'blobs');
  const clock = optional(args, 'now');
  if (clock !== null && !/^[0-9]{1,16}$/.test(clock)) throw new UsageError('--now is the reader\'s clock in Unix milliseconds, an integer');
  // The gate is asked whether the ledger may be passed on now, so the reader's clock is the wall clock unless one is given.
  const verification = verifyLedger(ledger, { trust, keys: store, blobStore: blobDir, checkBlobs: true, checkpoint: optional(args, 'checkpoint'), now: clock === null ? Date.now() : Number(clock) });
  const out = optional(args, 'out');
  if (out !== null) writeNew(out, `${JSON.stringify(verification.diagnostics.length === 0 ? verification.report : { ...verification.report, findings: verification.diagnostics }, null, 2)}\n`);
  // The report on stdout or in its file, a rejected ledger still leaves with its diagnostic document and the code 1.
  refuse(verification.diagnostics, ledger);
  return out === null ? `${JSON.stringify(verification.report)}\n` : '';
}

function exportView(args: Args): string {
  known(args, ['ledger', 'trust', 'keys', 'blobs', 'checkpoint', 'key', 'out']);
  const hash = need(args, 'checkpoint');
  const ledger = loadLedger(need(args, 'ledger'), false);
  const trust = loadTrust(args);
  const { store } = loadKeys(args);
  // A view says what the ledger said at a checkpoint, whenever it is written: freshness is judged on the ledger's own time.
  const verification = verifyLedger(ledger, { trust, keys: store, blobStore: need(args, 'blobs'), checkBlobs: true, checkpoint: hash, now: null });
  refuse(verification.diagnostics, ledger);
  const named = ledger.records.find((record) => record.entry_hash === hash) ?? null;
  const report = verification.report as { checkpoint: Fields | null; evidence: Fields[] };
  if (named === null || report.checkpoint === null) throw new Rejection([one('E_LEDGER_CHECKPOINT_INVALID', `no checkpoint of this ledger has entry_hash ${hash}`, '/checkpoint_hash', hash, null)]);
  const states = new Map((report.evidence as Fields[]).map((row) => [String(row.id), String(row.state)]));
  const headSeq = named.payload.head_seq as number;
  const entries = evidenceEntries(ledger.records.filter((record) => record.seq <= headSeq), hash, (id) => states.get(id) ?? 'valid');
  const signing = signingKeys(args);
  if (signing.length !== 1) throw new UsageError('a view has one exporter: --key is given once');
  const exporter = createPublicKey(signing[0] as KeyObject);
  const fp = fingerprint(exporter);
  if (!registryOf(ledger.records, trust).isToolKey(fp)) throw new Rejection([one('E_LEDGER_VIEW_INVALID', `key ${fp} is not registered as a ledger tool key, so it is not a trusted exporter`, '/attestation/key_fingerprint')]);
  const view = buildView(hash, entries, signing[0] as KeyObject, fp);
  const problems = viewProblems(view);
  if (problems.length > 0) throw new Rejection(problems.map((problem) => one('E_LEDGER_VIEW_INVALID', problem.message, problem.path === '' ? null : problem.path)));
  const text = `${canonicalize(view)}\n`;
  const out = optional(args, 'out');
  if (out !== null) {
    writeNew(out, text);
    return '';
  }
  return text;
}

function verifyView(args: Args): string {
  known(args, ['view', 'ledger', 'trust', 'keys', 'blobs']);
  const viewPath = need(args, 'view');
  const document = readJson(viewPath);
  const problems = viewProblems(document);
  if (problems.length > 0) throw new Rejection(problems.map((problem) => one('E_LEDGER_VIEW_INVALID', `${viewPath}: ${problem.message}`, problem.path === '' ? null : problem.path)));
  const view = document as Fields;
  const ledger = loadLedger(need(args, 'ledger'), false);
  const trust = loadTrust(args);
  const { store } = loadKeys(args);
  const findings: Diagnostic[] = [];
  const hash = view.checkpoint_hash as string;
  // The ledger the view says it comes from has to verify, on the very checkpoint the view names.
  const verification = verifyLedger(ledger, { trust, keys: store, blobStore: optional(args, 'blobs'), checkBlobs: true, checkpoint: hash, now: null });
  findings.push(...verification.diagnostics);
  const stop = (): void => {
    if (findings.length > 0) throw new Rejection(findings, baseOf(ledger));
  };
  if (viewDigest(view) !== view.view_digest) findings.push(one('E_LEDGER_VIEW_INVALID', `view_digest ${String(view.view_digest)} is written; the entries hash to ${viewDigest(view)}`, '/view_digest', viewDigest(view), String(view.view_digest)));
  if (view.view_kind !== 'export') findings.push(one('E_LEDGER_VIEW_INVALID', `the view is of kind "${String(view.view_kind)}". A fixture view is accepted only by ahuav in explicit fixture mode; here only an export view is`, '/view_kind'));
  stop();
  const registry = registryOf(ledger.records, trust);
  const attestation = view.attestation as Fields;
  const exporterFp = String(attestation.key_fingerprint);
  const attested = attestationProblem(view, store.keys.get(exporterFp), registry.isToolKey(exporterFp));
  if (attested !== null) findings.push(one('E_LEDGER_VIEW_INVALID', attested, '/attestation'));
  stop();

  const report = verification.report as { checkpoint: Fields | null; evidence: Fields[] };
  const named = ledger.records.find((record) => record.entry_hash === hash) ?? null;
  const byId = new Map((report.evidence as Fields[]).map((row) => [String(row.id), row]));
  const bySeq = new Map(ledger.records.map((record) => [record.seq, record]));
  const seen = new Map<string, number>();
  const fields = ['record_digest', 'level', 'schema_version', 'subject_semantic_hash', 'obligation_id', 'contract_hash', 'interface_closure_hash', 'test_suite_hash', 'dataset_hash', 'environment_components', 'tool_versions', 'result', 'raw_log_blob_hash', 'artifact_blob_hash', 'timestamp', 'nonce', 'producer_key_fingerprint', 'producer_role', 'producer_seat', 'model', 'seed', 'prompt_hash', 'context_slice_digest', 'provenance_attainment', 'model_family_attainment'];
  // record_digest is the record's own; every other field is read from its payload, where an absent field is undefined.
  const same = (one: unknown, other: unknown): boolean => (one === undefined || other === undefined ? one === other : canonicalize({ v: one }) === canonicalize({ v: other }));
  (view.entries as Fields[]).forEach((entry, index) => {
    const at = `/entries/${index}`;
    // A suite-freeze or a state-transition entry is declared by a fixture view; an export view carries none in v0.
    if ((FIXTURE_ONLY_ENTRY_KINDS as readonly string[]).includes(String(entry.kind))) {
      findings.push(one('E_LEDGER_VIEW_INVALID', `an export view carries no ${String(entry.kind)} entry in v0: a fixture view declares it`, `${at}/kind`));
      return;
    }
    if (entry.kind !== 'evidence') return;
    const inclusion = entry.inclusion as Fields;
    const record = bySeq.get(inclusion.seq as number);
    if (record === undefined || record.kind !== 'evidence') {
      findings.push(one('E_LEDGER_VIEW_INVALID', `line ${String(inclusion.seq)} of the ledger is not an evidence record`, `${at}/inclusion/seq`));
      return;
    }
    if (record.id !== entry.id || record.record_digest !== entry.record_digest) findings.push(one('E_LEDGER_VIEW_INVALID', `line ${record.seq} of the ledger is evidence ${record.id} with record_digest ${record.record_digest}`, `${at}/record_digest`, record.record_digest, String(entry.record_digest)));
    if (inclusion.checkpoint_hash !== hash || record.seq > (named?.payload.head_seq as number | undefined ?? 0)) findings.push(one('E_LEDGER_VIEW_INVALID', `the evidence is on line ${record.seq}; the view is taken at head ${String(named?.payload.head_seq)} of checkpoint ${hash}`, `${at}/inclusion`));
    for (const field of fields) {
      const want = field === 'record_digest' ? record.record_digest : record.payload[field];
      if (!same(entry[field], want)) findings.push(one('E_LEDGER_VIEW_INVALID', `the ledger says ${JSON.stringify(want ?? null)}`, `${at}/${field}`, JSON.stringify(want ?? null), JSON.stringify(entry[field] ?? null)));
    }
    const state = byId.get(record.id)?.state ?? 'valid';
    if (entry.state !== state) findings.push(one('E_LEDGER_VIEW_INVALID', `at this checkpoint the ledger says the evidence is ${String(state)}`, `${at}/state`, String(state), String(entry.state)));
    const signatures = record.signatures.map((signature) => canonicalize({ key_fingerprint: signature.key_fingerprint, signer_kind: signature.signer_kind, signer_id: signature.signer_id, ...(signature.role === undefined ? {} : { role: signature.role }) }));
    const written = (entry.signatures as Fields[]).map((signature) => canonicalize(signature));
    if (signatures.length !== written.length || signatures.some((text, at2) => text !== written[at2])) findings.push(one('E_LEDGER_VIEW_INVALID', `the signatures are not those of line ${record.seq}`, `${at}/signatures`));
    for (const [what, value] of [['record_digest', entry.record_digest], ['nonce', entry.nonce]] as const) {
      const first = seen.get(`${what}:${String(value)}`);
      if (first !== undefined) findings.push(diagnostic('E_EVIDENCE_REPLAY', `entries ${first} and ${index} carry the same ${what}: the evidence record is presented twice`, { path: `${at}/${what}` }));
      else seen.set(`${what}:${String(value)}`, index);
    }
  });
  stop();
  return `${JSON.stringify({ ahua_ledger_view: '0.1', ok: true, view_kind: view.view_kind, checkpoint: hash, entries: (view.entries as unknown[]).length, evidence: (view.entries as Fields[]).filter((entry) => entry.kind === 'evidence').length })}\n`;
}

// ---- entry ----

function run(argv: string[]): string {
  const [command, ...rest] = argv;
  if (command === undefined) throw new UsageError('a command is required');
  const args = parseArgs(rest);
  if (args.positional.length > 0) throw new UsageError(`"${args.positional[0]}" is not an option`);
  switch (command) {
    case 'keygen':
      return keygen(args);
    case 'key-add':
      return keyAdd(args);
    case 'append':
      return append(args);
    case 'checkpoint':
      return checkpoint(args);
    case 'witness':
      return witness(args);
    case 'verify':
      return verify(args);
    case 'export':
      return exportView(args);
    case 'verify-view':
      return verifyView(args);
    default:
      throw new UsageError(`"${command}" is not a command`);
  }
}

function main(): void {
  let base = NO_BASE;
  try {
    const out = run(process.argv.slice(2));
    if (out.length > 0) process.stdout.write(out);
    return;
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`usage: node tools/ahuad/cli.ts <command> [options]\n\n${USAGE}\n${error.message}\n`);
      process.exitCode = 2;
      return;
    }
    if (error instanceof Rejection) {
      base = error.base;
      if (error.diagnostics.length > 0) process.stderr.write(`${JSON.stringify({ ahua_diag: '0.2', tool: TOOL, base, diagnostics: error.diagnostics })}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

main();
