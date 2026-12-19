// Who is trusted before the chain says anything: the trust file (the root of the key registry and
// the ledger's policy) and the key store (the public keys, by fingerprint). Fingerprints are on the
// chain; the public keys they stand for are not, so they are kept beside it.

import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { parseStrictJson } from '../../ahuac/src/strict-json.ts';
import { rawPublicKey, SHA256_NONZERO, ShapeError, type Problem } from './record.ts';

export interface TrustPolicy {
  /** Root registry keys: the only keys that may sign a key_event. */
  registry_keys: string[];
  /** The boss's keys. A human office. */
  boss: string[];
  /** Human Wardens' keys. A human office. */
  wardens: string[];
  /** Trust domain of the writer of this ledger. A witness may not come from it. */
  writer_domain: string;
  /** Trust domains whose witness of a checkpoint counts (schema/README.md rule 18). */
  witness_domains: string[];
  /** How old the gate's checkpoint may be, in milliseconds, before the gate fails closed (rule 17). */
  checkpoint_period_ms: number;
}

/** Public keys by fingerprint, with the text they were read from. */
export interface KeyStore {
  keys: Map<string, KeyObject>;
  raw: Map<string, string>;
}

type Fields = { [key: string]: unknown };
const OFFICES = ['registry_keys', 'boss', 'wardens'] as const;

/** Collects the ways a document is not what it should be, so one pass reports all of them. */
class Sink {
  readonly problems: Problem[] = [];
  fail(path: string, message: string): void {
    this.problems.push({ path, message });
  }
  exactKeys(document: Fields, required: readonly string[], allowed: readonly string[]): void {
    for (const key of required) if (!(key in document)) this.fail(`/${key}`, 'required');
    for (const key of Object.keys(document)) if (!allowed.includes(key)) this.fail(`/${key}`, `"${key}" is not a field here`);
  }
  fingerprints(list: unknown, path: string): string[] {
    if (!Array.isArray(list)) {
      this.fail(path, 'expected an array of key fingerprints');
      return [];
    }
    return list.map((fp, index) => {
      if (typeof fp !== 'string' || !SHA256_NONZERO.test(fp)) {
        this.fail(`${path}/${index}`, 'expected a key fingerprint: 64 lowercase hex digits, not all zeros');
        return '';
      }
      return fp;
    });
  }
  text(value: unknown, path: string, min: number, max: number): string {
    if (typeof value !== 'string' || value.length < min || value.length > max) this.fail(path, `expected ${min} to ${max} UTF-16 code units`);
    return typeof value === 'string' ? value : '';
  }
}

/** The trust file: `{ahua_trust, registry_keys, boss, wardens, writer_domain, witness_domains, checkpoint_period_ms}`. */
export function parseTrust(document: unknown): TrustPolicy {
  const s = new Sink();
  const trust: Partial<TrustPolicy> = {};
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    s.fail('', 'expected an object');
  } else {
    const doc = document as Fields;
    const names = ['ahua_trust', ...OFFICES, 'writer_domain', 'witness_domains', 'checkpoint_period_ms'];
    s.exactKeys(doc, names, names);
    if (doc.ahua_trust !== TRUST_VERSION) s.fail('/ahua_trust', `expected "${TRUST_VERSION}"`);
    trust.registry_keys = s.fingerprints(doc.registry_keys, '/registry_keys');
    trust.boss = s.fingerprints(doc.boss, '/boss');
    trust.wardens = s.fingerprints(doc.wardens, '/wardens');
    trust.writer_domain = s.text(doc.writer_domain, '/writer_domain', 1, 128);
    if (!Array.isArray(doc.witness_domains)) s.fail('/witness_domains', 'expected an array of domain names');
    else {
      trust.witness_domains = doc.witness_domains.map((domain, index) => s.text(domain, `/witness_domains/${index}`, 1, 128));
      if (new Set(trust.witness_domains).size !== trust.witness_domains.length) s.fail('/witness_domains', 'a domain is listed twice');
      if (trust.witness_domains.includes(trust.writer_domain)) s.fail('/witness_domains', "the writer's own domain is not an independent witness domain");
    }
    const period = doc.checkpoint_period_ms;
    if (typeof period !== 'number' || !Number.isSafeInteger(period) || period < 1) s.fail('/checkpoint_period_ms', 'expected a positive safe integer');
    else trust.checkpoint_period_ms = period;
    // One key, one place: the boss is not a Warden, and neither signs for the registry.
    const seen = new Map<string, string>();
    for (const office of OFFICES) {
      for (const [index, fp] of (trust[office] ?? []).entries()) {
        const first = seen.get(fp);
        if (fp.length === 0) continue;
        if (first !== undefined) s.fail(`/${office}/${index}`, `the key is already listed under ${first}`);
        else seen.set(fp, office);
      }
    }
  }
  if (s.problems.length > 0) throw new ShapeError(s.problems);
  return trust as TrustPolicy;
}

export const TRUST_VERSION = '0.1';

export function readTrust(text: string): TrustPolicy {
  return parseTrust(parseStrictJson(text));
}

export const KEY_STORE_VERSION = '0.1';
const escape = (token: string): string => token.replace(/~/g, '~0').replace(/\//g, '~1');

/** Reads `{ahua_keys, keys: {<fingerprint>: <32 raw bytes as base64>}}`. Every key must hash to its name. */
export function parseKeyStore(document: unknown): KeyStore {
  const s = new Sink();
  const store: KeyStore = { keys: new Map(), raw: new Map() };
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    s.fail('', 'expected an object');
  } else {
    const doc = document as Fields;
    s.exactKeys(doc, ['ahua_keys', 'keys'], ['ahua_keys', 'keys']);
    if (doc.ahua_keys !== KEY_STORE_VERSION) s.fail('/ahua_keys', `expected "${KEY_STORE_VERSION}"`);
    const entries = doc.keys;
    if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) s.fail('/keys', 'expected an object of fingerprint to public key');
    else {
      for (const [fp, value] of Object.entries(entries as Fields)) {
        if (!SHA256_NONZERO.test(fp)) {
          s.fail(`/keys/${escape(fp)}`, 'expected a key fingerprint as the name');
          continue;
        }
        const bytes = typeof value === 'string' ? Buffer.from(value, 'base64') : null;
        if (bytes === null || bytes.length !== 32 || bytes.toString('base64') !== value) {
          s.fail(`/keys/${escape(fp)}`, 'expected an Ed25519 public key: 32 bytes as standard base64');
          continue;
        }
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (hash !== fp) {
          s.fail(`/keys/${escape(fp)}`, `the key hashes to ${hash}, not to its name`);
          continue;
        }
        addKey(store, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: bytes.toString('base64url') }, format: 'jwk' }));
      }
    }
  }
  if (s.problems.length > 0) throw new ShapeError(s.problems);
  return store;
}

export function readKeyStore(text: string): KeyStore {
  return parseKeyStore(parseStrictJson(text));
}

/** Puts a public key in the store under its fingerprint. */
export function addKey(store: KeyStore, key: KeyObject): string {
  const fp = createHash('sha256').update(rawPublicKey(key)).digest('hex');
  store.keys.set(fp, key);
  store.raw.set(fp, rawPublicKey(key).toString('base64'));
  return fp;
}

/** The key store as it is written: fingerprints in UTF-16 order, so the file is stable. */
export function keyStoreJson(store: ReadonlyMap<string, string>): string {
  const sorted = Object.fromEntries([...store.entries()].toSorted(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0)));
  return `${JSON.stringify({ ahua_keys: KEY_STORE_VERSION, keys: sorted }, null, 2)}\n`;
}
