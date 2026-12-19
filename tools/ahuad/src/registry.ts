// The key registry (schema/README.md rule 21): one seat, one key. It starts with the trust file,
// which names the root registry keys and the human offices, and grows with the key_event records
// of the chain, in chain order. Registry changes stay on the chain: nothing is removed from it.

import type { TrustPolicy } from './keys.ts';
import type { LedgerRecord } from './record.ts';

export type SubjectKind = 'seat' | 'human' | 'tool' | 'witness' | 'registry';

export interface Revocation {
  seq: number;
  effective_at: number;
  reason_code: string;
  /** The key that replaced this one, when the reason is a rotation. */
  replaced_by: string | null;
}

export interface KeyEntry {
  fingerprint: string;
  subject_kind: SubjectKind;
  subject_id: string;
  role: string | null;
  /** Line of the register event; 0 for the keys the trust file itself names. */
  registered_seq: number;
  registered_at: number;
  revoked: Revocation | null;
}

export type KeyStatus = 'active' | 'unregistered' | 'not_yet' | 'revoked';

/** The two human offices. Any other human title is not an office the rules know. */
export const HUMAN_OFFICES = ['boss', 'warden'] as const;

export class Registry {
  private readonly entries = new Map<string, KeyEntry>();

  constructor(trust: TrustPolicy) {
    const root = (fingerprint: string, subject_kind: SubjectKind, subject_id: string): void => {
      this.entries.set(fingerprint, { fingerprint, subject_kind, subject_id, role: null, registered_seq: 0, registered_at: 0, revoked: null });
    };
    for (const fp of trust.registry_keys) root(fp, 'registry', 'registry');
    for (const fp of trust.boss) root(fp, 'human', 'boss');
    for (const fp of trust.wardens) root(fp, 'human', 'warden');
  }

  get(fingerprint: unknown): KeyEntry | undefined {
    return typeof fingerprint === 'string' ? this.entries.get(fingerprint) : undefined;
  }

  /**
   * Whether a key may sign the record on line `seq` at `timestamp`. A key counts from its register
   * event, which has to come earlier in the chain and be in force by then. Once its revocation is on
   * the chain it signs nothing more, whatever the effective time written there: that time decides
   * which of the evidence the key signed goes down with it (rule 21), not which records it may sign.
   */
  status(fingerprint: unknown, seq: number, timestamp: number): KeyStatus {
    const entry = this.get(fingerprint);
    if (entry === undefined) return 'unregistered';
    if (entry.registered_seq >= seq || entry.registered_at > timestamp) return 'not_yet';
    return entry.revoked !== null && entry.revoked.seq <= seq ? 'revoked' : 'active';
  }

  /** What a signature says of its signer that the registry contradicts, or null. */
  claimMismatch(fingerprint: string, signature: { signer_kind?: unknown; signer_id?: unknown; role?: unknown }): string | null {
    const entry = this.get(fingerprint);
    if (entry === undefined) return null;
    if (signature.signer_kind !== entry.subject_kind) return `signed as ${String(signature.signer_kind)}, registered as ${entry.subject_kind}`;
    if (signature.signer_id !== entry.subject_id) return `signed as "${String(signature.signer_id)}", registered as "${entry.subject_id}"`;
    if ((signature.role ?? null) !== entry.role) return `claims role ${String(signature.role ?? 'none')}, registered role ${entry.role ?? 'none'}`;
    return null;
  }

  /** The fields a signature by this key carries, filled in from the registry rather than claimed. */
  claims(fingerprint: string): { key_fingerprint: string; signer_kind: SubjectKind; signer_id: string; role?: string } {
    const entry = this.entries.get(fingerprint);
    if (entry === undefined) throw new Error(`key ${fingerprint} is not registered`);
    return entry.role === null ? { key_fingerprint: fingerprint, signer_kind: entry.subject_kind, signer_id: entry.subject_id } : { key_fingerprint: fingerprint, signer_kind: entry.subject_kind, signer_id: entry.subject_id, role: entry.role };
  }

  /** The active key of a seat, when it has one. */
  seatKey(subject_id: string): KeyEntry | undefined {
    return [...this.entries.values()].find((entry) => entry.subject_kind === 'seat' && entry.subject_id === subject_id && entry.revoked === null);
  }

  isRegistryKey(fingerprint: unknown): boolean {
    return this.get(fingerprint)?.subject_kind === 'registry';
  }
  isToolKey(fingerprint: unknown): boolean {
    return this.get(fingerprint)?.subject_kind === 'tool';
  }
  /** Registered for this witness domain. */
  isWitnessFor(fingerprint: unknown, domain: unknown): boolean {
    const entry = this.get(fingerprint);
    return entry !== undefined && entry.subject_kind === 'witness' && entry.subject_id === domain;
  }

  /**
   * Applies a key_event record. Every rule it breaks is reported through `report`; the parts that
   * hold are applied, so a ledger with one bad event is still read consistently.
   */
  applyEvent(record: LedgerRecord, report: (message: string) => void): void {
    const payload = record.payload;
    const fingerprint = payload.key_fingerprint as string;
    const subject_kind = payload.subject_kind as SubjectKind;
    const subject_id = payload.subject_id as string;
    const effective_at = payload.effective_at as number;
    if (subject_kind === 'human' && !(HUMAN_OFFICES as readonly string[]).includes(subject_id)) {
      report(`a human key is registered for an office, "${subject_id}": the offices are ${HUMAN_OFFICES.join(' and ')}`);
      return;
    }
    if (payload.action === 'register') {
      if (this.entries.has(fingerprint)) {
        report(`key ${fingerprint} is already registered; a key is registered once, and one that was revoked or rotated out is not registered again`);
        return;
      }
      const holder = subject_kind === 'seat' ? this.seatKey(subject_id) : undefined;
      if (holder !== undefined) {
        report(`seat "${subject_id}" already has a key, ${holder.fingerprint}: one seat, one key. Rotate it instead`);
        return;
      }
      this.entries.set(fingerprint, { fingerprint, subject_kind, subject_id, role: typeof payload.role === 'string' ? payload.role : null, registered_seq: record.seq, registered_at: effective_at, revoked: null });
      return;
    }
    const target = this.entries.get(fingerprint);
    if (payload.action === 'revoke') {
      if (target === undefined || target.revoked !== null) {
        report(`key ${fingerprint} is ${target === undefined ? 'not registered' : 'already revoked'}: there is nothing to revoke`);
        return;
      }
      target.revoked = { seq: record.seq, effective_at, reason_code: payload.reason_code as string, replaced_by: null };
      return;
    }
    // rotate: the new key takes the place of the one it replaces, which is rotated out at the same time.
    const replaces = payload.replaces as string;
    const old = this.entries.get(replaces);
    if (old === undefined || old.revoked !== null) {
      report(`rotate names key ${replaces}, which is ${old === undefined ? 'not registered' : 'already revoked'}`);
      return;
    }
    if (this.entries.has(fingerprint)) {
      report(`key ${fingerprint} is already registered; a rotated-in key is a new key`);
      return;
    }
    if (old.subject_kind !== subject_kind || old.subject_id !== subject_id || (old.role ?? null) !== (payload.role ?? old.role ?? null)) {
      report(`the new key is registered for ${subject_kind} "${subject_id}", but key ${replaces} belongs to ${old.subject_kind} "${old.subject_id}"${old.role === null ? '' : ` with role ${old.role}`}: a rotation changes the key, not the holder`);
      return;
    }
    old.revoked = { seq: record.seq, effective_at, reason_code: payload.reason_code === undefined ? 'rotation' : (payload.reason_code as string), replaced_by: fingerprint };
    this.entries.set(fingerprint, { fingerprint, subject_kind: old.subject_kind, subject_id: old.subject_id, role: old.role, registered_seq: record.seq, registered_at: effective_at, revoked: null });
  }

  /** Every revocation on the chain with the reason `compromise`: it revokes the evidence the key signed from its effective time on (rule 21). */
  compromises(): Revocation[] {
    return [...this.entries.values()].flatMap((entry) => (entry.revoked !== null && entry.revoked.reason_code === 'compromise' ? [entry.revoked] : []));
  }
}
