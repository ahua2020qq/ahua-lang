// Running a test suite against an implementation in a process of its own, with the least it needs:
// Node's permission model for the file system, no child processes, workers, WASI or addons, no code
// generation from strings, a scrubbed environment, and limits on time, output and memory.
//
// What Node's permission model does not do is also recorded, and the report says so (threat model
// §3): it does not stop the network, and a process is not a low-privilege user or a container. The
// harness stubs the network at the API and records every attempt: a tripwire, not a boundary.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fileOfLang, type Subject } from './graph.ts';
import type { Blob } from './blobs.ts';

export interface Limits {
  wall_clock_ms: number;
  output_bytes: number;
  heap_mb: number;
  rss_mb: number;
  min_tests: number;
}

export const DEFAULT_LIMITS: Limits = { wall_clock_ms: 60_000, output_bytes: 1_048_576, heap_mb: 256, rss_mb: 1024, min_tests: 1 };

/** The most the harness may say; a summary larger than this is cut, and then it does not parse. */
const SUMMARY_BYTES = 1_048_576;

export interface TestRow {
  name: string;
  ok: boolean;
  error: string | null;
  duration_ms: number;
}

export interface Violation {
  kind: string;
  api: string;
}

export interface Outcome {
  result: 'pass' | 'fail' | 'error';
  /** Why the result is not pass, in a word: the limit hit, `sandbox`, `no_summary`, `exit`, `entry` or `no_tests`. */
  reason: string | null;
  /** The runner's diagnostic code when the run is not evidence, else null. A failing suite is evidence, of failure. */
  code: string | null;
  message: string | null;
  exit_code: number | null;
  signal: string | null;
  duration_ms: number;
  tests: TestRow[];
  violations: Violation[];
  rss_peak_bytes: number | null;
  /** How many tests the suite said it would run, when it said. */
  planned: number | null;
}

/** The pieces of a run the report keeps, beyond the outcome. */
export interface Run {
  outcome: Outcome;
  /** What the suite wrote to its standard output and error, cut at the output limit. */
  log: Buffer;
  /** The directories the suite was allowed to read and to write, and the names it found in its environment. */
  sandbox: { read: string[]; write: string; environment: string[] };
}

const HARNESS_DIR = fileURLToPath(new URL('../harness/', import.meta.url));
/** Node's allow lists take forward slashes on every platform. */
export const slashes = (path: string): string => path.split('\\').join('/');

/** Writes the suite, the implementation and its dependencies into a fresh work directory. Only these files are there. */
export function materialize(out: string, subject: Subject, suite: Blob, implementation: Blob, dependencies: readonly { id: string; lang: 'typescript' | 'javascript'; blob: Blob }[]): string {
  const work = join(out, 'work');
  mkdirSync(join(work, 'dep'), { recursive: true });
  mkdirSync(join(work, 'scratch'), { recursive: true });
  writeFileSync(join(work, 'package.json'), '{"type":"module"}\n');
  writeFileSync(join(work, 'suite.ts'), suite.bytes);
  writeFileSync(join(work, fileOfLang(subject.implementation.lang, 'subject')), implementation.bytes);
  for (const dependency of dependencies) writeFileSync(join(work, 'dep', fileOfLang(dependency.lang, dependency.id)), dependency.blob.bytes);
  return work;
}

/** Runs the suite. Nothing here throws for what the suite did: every way a run goes wrong is an outcome. */
export async function execute(work: string, subject: Subject, limits: Limits): Promise<Run> {
  const scratch = join(work, 'scratch');
  const flags = [
    '--permission',
    `--allow-fs-read=${slashes(work)}`,
    `--allow-fs-read=${slashes(HARNESS_DIR)}`,
    `--allow-fs-write=${slashes(scratch)}`,
    '--disallow-code-generation-from-strings',
    `--max-old-space-size=${limits.heap_mb}`,
    '--import',
    pathToFileURL(join(HARNESS_DIR, 'preload.mjs')).href,
    join(work, 'suite.ts'),
  ];
  const env: Record<string, string> = {
    AHUA_RUN_CONFIG: JSON.stringify({ file: fileOfLang(subject.implementation.lang, 'subject'), entry: subject.implementation.entry, rss_mb: limits.rss_mb }),
    TEMP: scratch,
    TMP: scratch,
    TMPDIR: scratch,
    HOME: scratch,
    USERPROFILE: scratch,
    TZ: 'UTC',
  };
  // Two names Node itself reads on Windows; nothing of the caller's environment goes along.
  for (const name of ['SystemRoot', 'WINDIR']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }

  const started = performance.now();
  const child = spawn(process.execPath, flags, { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true });
  let bytes = 0;
  let limit: 'wall_clock' | 'output' | null = null;
  const chunks: Buffer[] = [];
  // One log for both streams, in the order the bytes came; cut at the limit, and the process is ended when it is reached.
  const take = (chunk: Buffer): void => {
    if (limit !== null || bytes >= limits.output_bytes) return;
    const room = limits.output_bytes - bytes;
    const kept = chunk.byteLength > room ? chunk.subarray(0, room) : chunk;
    chunks.push(kept);
    bytes += kept.byteLength;
    if (bytes >= limits.output_bytes) {
      limit = 'output';
      child.kill('SIGKILL');
    }
  };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  // The harness reports on the third handle, apart from what the suite prints.
  let summaryText = '';
  child.stdio[3]?.on('data', (chunk: Buffer) => {
    if (summaryText.length < SUMMARY_BYTES) summaryText += chunk.toString('utf8', 0, Math.min(chunk.byteLength, SUMMARY_BYTES - summaryText.length));
  });
  const clock = setTimeout(() => {
    limit = 'wall_clock';
    child.kill('SIGKILL');
  }, limits.wall_clock_ms);
  const ended = await new Promise<{ code: number | null; signal: string | null }>((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
  clearTimeout(clock);

  const base = {
    exit_code: ended.code,
    signal: ended.signal,
    duration_ms: Math.round(performance.now() - started),
    tests: [] as TestRow[],
    violations: [] as Violation[],
    rss_peak_bytes: null as number | null,
    planned: null as number | null,
  };
  const stopped = (reason: string, code: string, message: string): Outcome => ({ result: 'error', reason, code, message, ...base });
  if (limit === 'wall_clock') return done(stopped('wall_clock', 'E_RUNNER_LIMIT_EXCEEDED', `the suite was still running ${limits.wall_clock_ms} ms after it started, and was ended`));
  if (limit === 'output') return done(stopped('output', 'E_RUNNER_LIMIT_EXCEEDED', `the suite wrote ${limits.output_bytes} bytes to its output, and was ended`));

  let summary: Record<string, unknown> | null = null;
  try {
    const last = summaryText.trimEnd().split('\n').pop() ?? '';
    summary = last.length === 0 ? null : (JSON.parse(last) as Record<string, unknown>);
  } catch {
    summary = null;
  }
  // The harness reports on exit, so a summary is there even when the suite threw or left with process.exit; those end a run further down.
  if (summary === null) return done(stopped('no_summary', 'E_RUNNER_SUITE_ABORTED', `the suite ended with ${endedWith()} and never reported: the harness did not run, or its report was cut off`));

  base.tests = Array.isArray(summary.tests) ? (summary.tests as TestRow[]) : [];
  base.violations = Array.isArray(summary.violations) ? (summary.violations as Violation[]) : [];
  base.rss_peak_bytes = typeof summary.rss_peak_bytes === 'number' ? summary.rss_peak_bytes : null;
  if (summary.stopped === 'rss') return done(stopped('rss', 'E_RUNNER_LIMIT_EXCEEDED', `the suite's process grew past ${limits.rss_mb} MiB of resident memory, and ended itself`));
  if (base.violations.length > 0) return done(stopped('sandbox', 'E_RUNNER_SANDBOX_VIOLATION', `the suite or the implementation tried to use the network ${base.violations.length} time${base.violations.length === 1 ? '' : 's'}: ${base.violations.map((violation) => violation.api).join(', ')}`));
  const passed = typeof summary.passed === 'number' ? summary.passed : 0;
  const failed = typeof summary.failed === 'number' ? summary.failed : 0;
  const planned = typeof summary.planned === 'number' ? summary.planned : null;
  base.planned = planned;
  const ran = passed + failed;
  const count = `${ran} test${ran === 1 ? '' : 's'}`;
  if (ended.code !== 0) return done(stopped('exit', 'E_RUNNER_SUITE_ABORTED', `the suite ended with ${endedWith()} after ${count}: it called process.exit, or something outside a test threw`));
  if (summary.finished !== true) return done(stopped('exit', 'E_RUNNER_SUITE_ABORTED', 'the suite left with exit code 0 before it was finished: it called process.exit while tests were still pending'));
  // The graph says the implementation exports the entry; the harness looks once the tests are over.
  const entry = isRecord(summary.entry) ? summary.entry : null;
  if (entry === null) return done(stopped('entry', 'E_RUNNER_NOT_EXECUTABLE', `the implementation's entry ${subject.implementation.entry} was not looked at: the suite ended before the harness could`));
  if (entry.exported !== true || entry.callable !== true) return done(stopped('entry', 'E_RUNNER_NOT_EXECUTABLE', `the implementation does not export a function named ${subject.implementation.entry}, which the graph says is its entry${typeof entry.error === 'string' ? ` (${entry.error})` : ''}`));
  if (ran < limits.min_tests) return done(stopped('no_tests', 'E_RUNNER_SUITE_ABORTED', `${count} ran; the run needs at least ${limits.min_tests}`));
  if (planned !== null && planned > ran) return done(stopped('no_tests', 'E_RUNNER_SUITE_ABORTED', `the suite planned ${planned} tests and ${count} ran: it ended early`));
  return done({
    result: failed === 0 ? 'pass' : 'fail',
    reason: failed === 0 ? null : 'tests',
    code: null,
    message: failed === 0 ? null : `${failed} of ${ran} tests failed`,
    ...base,
  });

  function endedWith(): string {
    return ended.code === null ? `signal ${String(ended.signal)}` : `exit code ${String(ended.code)}`;
  }
  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
  function done(outcome: Outcome): Run {
    return { outcome, log: Buffer.concat(chunks), sandbox: { read: [slashes(work), slashes(HARNESS_DIR)], write: slashes(scratch), environment: Object.keys(env).toSorted() } };
  }
}

/** The harness the suite's process is started with: its path, and the flags it is started with, names only. */
export const HARNESS = join(HARNESS_DIR, 'preload.mjs');
export const flagNames = (heap_mb: number): string[] => ['--permission', '--allow-fs-read=<work>', '--allow-fs-read=<harness>', '--allow-fs-write=<work>/scratch', '--disallow-code-generation-from-strings', `--max-old-space-size=${heap_mb}`];
