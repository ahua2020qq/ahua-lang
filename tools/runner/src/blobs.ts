// The content-addressed store: a directory with one file per blob, named by the blob's SHA-256
// (blobs/<sha256>, the local store of schema/ahuair.schema.json's blob_ref). The runner takes the
// test suite and the implementation from here, by the hashes the graph names, and never from a path
// the caller offers: the party under test does not hand in the suite (B15).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { blobHash, sha256Hex } from '../../ahuac/src/hash.ts';
import { RunnerError } from './error.ts';

/** One blob is at most 10 MiB (blob_ref.size in schema/ahuair.schema.json). */
export const MAX_BLOB_BYTES = 10_485_760;
export const ZERO = '0'.repeat(64);
const HASH = /^[0-9a-f]{64}$/;

export interface Blob {
  blob_hash: string;
  size: number;
  bytes: Buffer;
}

export const isHash = (value: unknown): value is string => typeof value === 'string' && HASH.test(value);

/**
 * Reads a blob out of the store and checks it against its name, and against the size the graph gives
 * when it gives one. `hashMismatch` is the code for bytes that do not hash to the name: the runner's
 * own, except for the test suite, which shares the code the registry gives a suite that is not the
 * frozen one (PM m-58adb1549dc1).
 */
export function readBlob(store: string, hash: string, size: number | null, what: string, path: string | null = null, hashMismatch: string = 'E_RUNNER_BLOB_MISMATCH'): Blob {
  const file = join(store, hash);
  if (!existsSync(file)) throw new RunnerError('E_RUNNER_BLOB_MISSING', `${what} is named as ${hash}, and the store ${store} has no blob with that digest`, path);
  const bytes = readFileSync(file);
  const actual = sha256Hex(bytes);
  if (actual !== hash) throw new RunnerError(hashMismatch, `${what} is named as ${hash}, but the bytes in the store hash to ${actual}`, path);
  if (bytes.byteLength > MAX_BLOB_BYTES) throw new RunnerError('E_RUNNER_BLOB_MISMATCH', `${what} is named as ${hash}, and the blob in the store is ${bytes.byteLength} bytes: a blob is at most ${MAX_BLOB_BYTES}`, path);
  if (size !== null && bytes.byteLength !== size) throw new RunnerError('E_RUNNER_BLOB_MISMATCH', `${what} is ${size} bytes in the graph, and the blob in the store is ${bytes.byteLength} bytes`, path);
  return { blob_hash: hash, size: bytes.byteLength, bytes };
}

/** Puts a blob into the store. A blob that is already there is left alone when it is the same bytes. */
export function putBlob(store: string, bytes: Buffer, name: string): { blob_hash: string; size: number } {
  const blob = blobHash(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  mkdirSync(store, { recursive: true });
  const file = join(store, blob.blob_hash);
  if (existsSync(file)) {
    if (sha256Hex(readFileSync(file)) !== blob.blob_hash) throw new RunnerError('E_RUNNER_BLOB_MISMATCH', `the store ${store} has a blob named ${blob.blob_hash} whose bytes hash to something else, so ${name} cannot be put there`);
    return blob;
  }
  writeFileSync(file, bytes, { flag: 'wx' });
  return blob;
}
