// What a run leaves behind: the report of how it went, the two manifests that say what it ran in
// and with what, and the payload of the E1 evidence record it stands for, ready for the Tester to
// sign with ahuad. The report never calls a run more than it was: every limit says whether it was
// enforced, and the network says it was not.

import { readFileSync } from 'node:fs';
import os from 'node:os';
import { canonicalize } from '../../ahuac/src/jcs.ts';
import { sha256Hex } from '../../ahuac/src/hash.ts';
import { TOOL as AHUAC, type Diagnostic } from '../../ahuac/src/diag.ts';
import { ZERO } from './blobs.ts';
import type { Subject } from './graph.ts';
import { flagNames, HARNESS, type Limits, type Run } from './sandbox.ts';

export const VERSION = '0.1.0';
const HARNESS_HASH = sha256Hex(readFileSync(HARNESS));

type Manifest = Record<string, string | number>;

/** A manifest as the blob that is stored and hashed: JCS bytes and one LF. */
export const manifestBytes = (manifest: Manifest): Buffer => Buffer.from(`${canonicalize(manifest)}\n`, 'utf8');

/** The environment a run executed in: the Node that ran it, the machine family, and the flags Node was started with (threat model section 3, constraint 1). */
export function environmentManifest(limits: Limits): Manifest {
  const manifest: Manifest = {
    ahua_env: '0.1',
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    os_release: os.release(),
    permission: flagNames(limits.heap_mb).join(' '),
    runner: VERSION,
    harness_sha256: HARNESS_HASH,
    heap_mb: limits.heap_mb,
    rss_mb: limits.rss_mb,
  };
  if (process.versions.v8 !== undefined) manifest.v8 = process.versions.v8;
  try {
    manifest.node_executable_sha256 = sha256Hex(readFileSync(process.execPath));
  } catch {
    // Not readable here; the version strings above are what identifies the runtime then.
  }
  return manifest;
}

/** The tools that made the run: the runner and the ahuac it hashes with. */
export function toolsManifest(): Manifest {
  return { ahua_tools: '0.1', runner: VERSION, ahuac: AHUAC.version, harness_sha256: HARNESS_HASH };
}

export interface Blobs {
  raw_log_blob_hash: string;
  environment_components: string;
  tool_versions: string;
  artifact_blob_hash: string;
}

/** Everything but where the output went: this, in JCS bytes with one LF, is the artifact blob. */
export function artifactOf(subject: Subject, run: Run, limits: Limits, blobs: Omit<Blobs, 'artifact_blob_hash'>, diagnostics: Diagnostic[]): Record<string, unknown> {
  const { outcome } = run;
  return {
    ahua_run: '0.1',
    runner: VERSION,
    obligation_id: subject.obligation_id,
    target_id: subject.target_id,
    contract_id: subject.contract_id,
    hashes: subject.hashes,
    test_suite_hash: subject.test_suite.blob_hash,
    implementation: { blob_hash: subject.implementation.blob_hash, lang: subject.implementation.lang, entry: subject.implementation.entry },
    dependencies: subject.dependencies.map((dependency) => ({ id: dependency.id, blob_hash: dependency.blob_hash })),
    result: outcome.result,
    reason: outcome.reason,
    message: outcome.message,
    diagnostics,
    tests: { passed: outcome.tests.filter((row) => row.ok).length, failed: outcome.tests.filter((row) => !row.ok).length, planned: outcome.planned, rows: outcome.tests },
    violations: outcome.violations,
    limits: {
      wall_clock_ms: { limit: limits.wall_clock_ms, used_ms: outcome.duration_ms, enforced: true },
      output_bytes: { limit: limits.output_bytes, written: run.log.byteLength, enforced: true },
      heap_mb: { limit: limits.heap_mb, enforced: true },
      rss_mb: { limit: limits.rss_mb, peak_bytes: outcome.rss_peak_bytes, enforced: false, watched: true },
      processes: { limit: 1, enforced: true },
      cpu_time: 'not enforced',
    },
    sandbox: {
      fs_read: run.sandbox.read,
      fs_write: run.sandbox.write,
      child_process: 'denied',
      worker: 'denied',
      wasi: 'denied',
      addons: 'denied',
      code_generation_from_strings: 'denied',
      net: 'not enforced: stubbed at the API and every attempt recorded, which is a tripwire, not a boundary',
      low_privilege_user: false,
      environment: run.sandbox.environment,
    },
    exit_code: outcome.exit_code,
    signal: outcome.signal,
    duration_ms: outcome.duration_ms,
    suite_freeze: 'not verified: the signature flow of B15 is not settled; the suite is taken from the store by the hash the graph names',
    mutation_score: null,
    blobs: { raw_log_blob_hash: blobs.raw_log_blob_hash, environment_components: blobs.environment_components, tool_versions: blobs.tool_versions },
  };
}

/** The payload of the E1 evidence record a run stands for, without its three producer fields: ahuad writes those from the key that signs. */
export function evidencePayload(artifact: Record<string, unknown>, artifactBlobHash: string, timestamp: number, nonce: string): Record<string, unknown> {
  const hashes = artifact.hashes as Record<string, string>;
  const blobs = artifact.blobs as Record<string, string>;
  return {
    level: 'E1',
    schema_version: '0.2',
    subject_semantic_hash: hashes.subject_semantic_hash,
    obligation_id: artifact.obligation_id,
    contract_hash: hashes.contract_hash,
    interface_closure_hash: hashes.interface_closure_hash,
    test_suite_hash: artifact.test_suite_hash,
    dataset_hash: ZERO,
    environment_components: blobs.environment_components,
    tool_versions: blobs.tool_versions,
    result: artifact.result,
    raw_log_blob_hash: blobs.raw_log_blob_hash,
    artifact_blob_hash: artifactBlobHash,
    timestamp,
    nonce,
  };
}
