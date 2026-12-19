// The ledger file: UTF-8 text, one record a line (JSONL), chained by entry_hash. Reading is strict
// (schema/README.md rule 10): duplicate keys, lone surrogates, a BOM or CR are refused, not repaired.

import { decodeUtf8Strict, findNonNfc, parseStrictJson, StrictJsonError } from '../../ahuac/src/strict-json.ts';
import { assertRecord, digestProblems, ShapeError, ZERO, type LedgerRecord, type Problem } from './record.ts';

/** A problem with the file rather than with one record: no record to point at. */
export interface LedgerProblem extends Problem {
  /** 1-based line the problem is on, 0 for the file as a whole. */
  line: number;
  /** Code unit offset of the line in the file, for the diagnostic's path. */
  offset: number;
  /** The record's id when the line carries a valid one. */
  id: string | null;
}

export interface LoadedLedger {
  records: LedgerRecord[];
  problems: LedgerProblem[];
}

const fileProblem = (message: string): LedgerProblem => ({ line: 0, offset: 0, id: null, path: '', message });

/** Reads every line as a record. Lines that are not records are problems, not records. */
export function parseLedger(bytes: Uint8Array): LoadedLedger {
  let text: string;
  try {
    text = decodeUtf8Strict(bytes);
  } catch {
    return { records: [], problems: [fileProblem('the ledger is not valid UTF-8')] };
  }
  if (text.length === 0) return { records: [], problems: [fileProblem('the ledger is empty')] };
  if (text.charCodeAt(0) === 0xfeff) return { records: [], problems: [fileProblem('a byte order mark is not part of the ledger')] };
  if (text.includes('\r')) return { records: [], problems: [fileProblem('lines end with LF; a carriage return is not part of the ledger')] };

  const records: LedgerRecord[] = [];
  const problems: LedgerProblem[] = [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  let offset = 0;
  for (const [index, line] of lines.entries()) {
    const at = offset;
    offset += line.length + 1;
    const where = (problem: Problem, id: string | null): LedgerProblem => ({ ...problem, line: index + 1, offset: at, id });
    if (line.length === 0) {
      problems.push(where({ path: '', message: 'an empty line is not a record' }, null));
      continue;
    }
    let value: unknown;
    try {
      value = parseStrictJson(line);
    } catch (error) {
      if (!(error instanceof StrictJsonError)) throw error;
      problems.push(where({ path: '', message: `not JSON: ${error.message}` }, null));
      continue;
    }
    const shape = recordProblemsOf(value);
    if (shape.length > 0) {
      const id = typeof (value as { id?: unknown })?.id === 'string' ? (value as { id: string }).id : null;
      problems.push(...shape.map((problem) => where(problem, id)));
      continue;
    }
    const record = value as LedgerRecord;
    const nonNfc = findNonNfc(record);
    if (nonNfc !== null) {
      problems.push(where({ path: nonNfc.path, message: `not in Unicode Normalization Form C: "${nonNfc.sample}"` }, record.id));
      continue;
    }
    records.push(record);
  }
  return { records, problems };
}

function recordProblemsOf(value: unknown): Problem[] {
  try {
    assertRecord(value);
    return [];
  } catch (error) {
    if (!(error instanceof ShapeError)) throw error;
    return error.problems;
  }
}

/**
 * The chain (schema/README.md rule 13): seq from 1 without a gap, each prev_hash the entry_hash
 * before it, and the three digests of every record matching what it says. Checked only when every
 * line is a record: past a line that is not, there is no chain to check.
 */
export function chainProblems(ledger: LoadedLedger): LedgerProblem[] {
  if (ledger.problems.length > 0) return [];
  const problems: LedgerProblem[] = [];
  ledger.records.forEach((record, index) => {
    const add = (path: string, message: string): void => {
      problems.push({ line: index + 1, offset: -1, id: record.id, path, message });
    };
    if (record.seq !== index + 1) add('/seq', `line ${index + 1} says seq ${record.seq}: seq counts the lines from 1`);
    const expected = index === 0 ? ZERO : (ledger.records[index - 1] as LedgerRecord).entry_hash;
    if (record.prev_hash !== expected) add('/prev_hash', `written ${record.prev_hash}, the entry_hash of line ${index} is ${expected}`);
    for (const problem of digestProblems(record)) add(problem.path, problem.message);
  });
  return problems;
}

/** The JSONL text of records, one compact line each, the last line ended by LF. */
export function serializeLedger(records: readonly FieldsLike[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join('');
}

type FieldsLike = Record<string, unknown>;
