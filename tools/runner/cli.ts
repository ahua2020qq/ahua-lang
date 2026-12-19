// The independent runner. It executes the test suite an E1 obligation names against the
// implementation its target Transform names, in a process of its own with the least a test needs,
// and writes what the evidence record of that run has to say.
//
//   node tools/runner/cli.ts <command> [options]
//
// The suite and the implementation are read from a content-addressed store by the hashes the graph
// names, never from a path the caller offers. Results go to stdout as JSON with an LF at the end;
// refusals go to stderr as one diagnostic document in the shape of schema/ahuadiag.schema.json.
// Exit codes: 0 the suite passed, 1 it did not or the run was refused, 2 usage error.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { decodeUtf8Strict, parseStrictJson, StrictJsonError } from '../ahuac/src/strict-json.ts';
import { canonicalize } from '../ahuac/src/jcs.ts';
import { diagnostic, NO_BASE, type Diagnostic } from '../ahuac/src/diag.ts';
import { putBlob, readBlob, type Blob } from './src/blobs.ts';
import { subjectOf, type Lang, type Subject } from './src/graph.ts';
import { DEFAULT_LIMITS, execute, materialize, type Limits } from './src/sandbox.ts';
import { artifactOf, environmentManifest, evidencePayload, manifestBytes, toolsManifest, VERSION } from './src/report.ts';
import { RunnerError } from './src/error.ts';

const TOOL = { name: 'runner', version: VERSION } as const;

const USAGE = `ahua runner ${VERSION}: executes the test suite of an E1 obligation

usage: node tools/runner/cli.ts <command> [options]

  run    --graph <ir.json> --obligation <ulid> --blobs <store> --out <dir> [--blobs-out <dir>]
         [--timeout-ms <n>] [--output-bytes <n>] [--heap-mb <n>] [--rss-mb <n>] [--min-tests <n>]
         runs the suite the obligation names against the implementation its target names, in a
         process of its own, and writes the report, the raw log, two manifests and the payload of
         the E1 evidence record into --out
  check  --graph <ir.json> --obligation <ulid> --blobs <store>
         checks that the suite, the implementation and its dependencies are in the store and hash
         to what the graph says; runs nothing

  --blobs is a content-addressed store, a directory with one file per blob named by its SHA-256.
  The suite and the implementation are read from there only. --out is a directory that does not
  exist yet. --blobs-out is where the run's own blobs go; --out/blobs when it is not given.

limits, and the least and most each takes: --timeout-ms 60000 (100..86400000),
--output-bytes 1048576 (1024..268435456), --heap-mb 256 (16..65536), --rss-mb 1024 (16..262144),
--min-tests 1 (1..1000000)

exit codes: 0 the suite passed, 1 it did not pass or the run was refused, 2 usage error
`;

class UsageError extends Error {}

/** A run refused before it began: one diagnostic for each thing the matter is with. */
class Refused extends Error {
  readonly diagnostics: Diagnostic[];
  constructor(diagnostics: Diagnostic[]) {
    super('refused');
    this.diagnostics = diagnostics;
  }
}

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
      const name = arg.slice(2);
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`--${name} takes a value`);
      options.set(name, [...(options.get(name) ?? []), value as string]);
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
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

/** One of the limits: its default, or what the option gives when it is a whole number in range. */
function limitOf(args: Args, name: string, fallback: number, least: number, most: number): number {
  const text = optional(args, name);
  if (text === null) return fallback;
  if (!/^[0-9]{1,12}$/.test(text) || Number(text) < least || Number(text) > most) throw new UsageError(`--${name} is a whole number from ${least} to ${most}`);
  return Number(text);
}

const refuses = (code: string, message: string, path: string | null = null): Refused => new Refused([diagnostic(code, message, { path })]);

function readGraph(path: string): unknown {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw refuses('E_RUNNER_INPUT_INVALID', `${path} cannot be read (${String((error as NodeJS.ErrnoException).code ?? 'error')})`);
  }
  let text: string;
  try {
    text = decodeUtf8Strict(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    throw refuses('E_RUNNER_INPUT_INVALID', `${path} is not valid UTF-8`);
  }
  try {
    return parseStrictJson(text);
  } catch (error) {
    if (!(error instanceof StrictJsonError)) throw error;
    throw refuses('E_RUNNER_INPUT_INVALID', `${path} is not strict JSON: ${error.message}`, `/offset/${error.offset}`);
  }
}

interface Resolved {
  suite: Blob;
  implementation: Blob;
  dependencies: { id: string; lang: Lang; blob: Blob }[];
  verified: { what: string; blob_hash: string; size: number }[];
}

/** The suite, the implementation and its dependencies, read out of the store and checked against what the graph says of them. */
function resolve(subject: Subject, store: string): Resolved {
  // The suite is the thing test_suite_hash is bound to, so a suite in the store that does not hash to
  // it is reported with E_TEST_SUITE_HASH_MISMATCH, the code ahuav owns and the runner shares; every
  // other blob reports the runner's own codes (PM m-58adb1549dc1).
  const suite = readBlob(store, subject.test_suite.blob_hash, subject.test_suite.size, 'the test suite', '/test_suite_hash', 'E_TEST_SUITE_HASH_MISMATCH');
  const implementation = readBlob(store, subject.implementation.blob_hash, subject.implementation.size, 'the implementation');
  const dependencies = subject.dependencies.map((dependency) => ({ id: dependency.id, lang: dependency.lang, blob: readBlob(store, dependency.blob_hash, dependency.size, `the implementation of dependency ${dependency.id}`) }));
  const verified = [
    { what: 'the test suite', blob_hash: suite.blob_hash, size: suite.size },
    { what: 'the implementation', blob_hash: implementation.blob_hash, size: implementation.size },
    ...dependencies.map((dependency) => ({ what: `the implementation of dependency ${dependency.id}`, blob_hash: dependency.blob.blob_hash, size: dependency.blob.size })),
  ];
  return { suite, implementation, dependencies, verified };
}

/** The graph, the store and the limits every run reads the same way. */
function inputs(args: Args): { subject: Subject; store: string; blobs: Resolved } {
  const subject = subjectOf(readGraph(need(args, 'graph')), need(args, 'obligation'));
  const store = need(args, 'blobs');
  if (!existsSync(store) || !statSync(store).isDirectory()) throw refuses('E_RUNNER_INPUT_INVALID', `${store} is not a directory: --blobs is the content-addressed store`);
  return { subject, store, blobs: resolve(subject, store) };
}

async function run(args: Args): Promise<{ stdout: string; status: number }> {
  known(args, ['graph', 'obligation', 'blobs', 'out', 'blobs-out', 'timeout-ms', 'output-bytes', 'heap-mb', 'rss-mb', 'min-tests']);
  const { subject, blobs } = inputs(args);
  const limits: Limits = {
    wall_clock_ms: limitOf(args, 'timeout-ms', DEFAULT_LIMITS.wall_clock_ms, 100, 86_400_000),
    output_bytes: limitOf(args, 'output-bytes', DEFAULT_LIMITS.output_bytes, 1024, 268_435_456),
    heap_mb: limitOf(args, 'heap-mb', DEFAULT_LIMITS.heap_mb, 16, 65_536),
    rss_mb: limitOf(args, 'rss-mb', DEFAULT_LIMITS.rss_mb, 16, 262_144),
    min_tests: limitOf(args, 'min-tests', DEFAULT_LIMITS.min_tests, 1, 1_000_000),
  };
  const out = need(args, 'out');
  // The output directory is written fresh; one that exists is left alone.
  try {
    mkdirSync(out);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw refuses('E_RUNNER_INPUT_INVALID', code === 'EEXIST' ? `${out} exists; a run writes a new directory` : `${out} cannot be written (${String(code ?? 'error')})`);
  }
  try {
    const work = materialize(out, subject, blobs.suite, blobs.implementation, blobs.dependencies);
    const done = await execute(work, subject, limits);
    const blobsOut = optional(args, 'blobs-out') ?? join(out, 'blobs');
    const log = putBlob(blobsOut, done.log, 'the raw log');
    const environment = putBlob(blobsOut, manifestBytes(environmentManifest(limits)), 'the environment manifest');
    const tools = putBlob(blobsOut, manifestBytes(toolsManifest()), 'the tool manifest');
    const diagnostics = done.outcome.code === null ? [] : [diagnostic(done.outcome.code, done.outcome.message ?? '', { node: subject.obligation_id })];
    const artifact = artifactOf(subject, done, limits, { raw_log_blob_hash: log.blob_hash, environment_components: environment.blob_hash, tool_versions: tools.blob_hash }, diagnostics);
    const artifactText = `${canonicalize(artifact)}\n`;
    const artifactBlob = putBlob(blobsOut, Buffer.from(artifactText, 'utf8'), 'the run artifact');
    const payload = evidencePayload(artifact, artifactBlob.blob_hash, Date.now(), randomBytes(16).toString('hex'));
    const payloadFile = join(out, 'evidence.payload.json');
    writeFileSync(payloadFile, `${JSON.stringify(payload, null, 2)}\n`);
    writeFileSync(join(out, 'artifact.json'), artifactText);
    const report = { ...artifact, blobs: { ...(artifact.blobs as Record<string, string>), artifact_blob_hash: artifactBlob.blob_hash }, evidence_payload: payloadFile };
    return { stdout: `${JSON.stringify(report)}\n`, status: done.outcome.result === 'pass' ? 0 : 1 };
  } catch (error) {
    // Refused after the directory was made: it is taken away again, so nothing half-written is left.
    if (!(error instanceof RunnerError)) throw error;
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
}

function check(args: Args): { stdout: string; status: number } {
  known(args, ['graph', 'obligation', 'blobs']);
  const { subject, blobs } = inputs(args);
  return { stdout: `${JSON.stringify({ ahua_check: '0.1', obligation_id: subject.obligation_id, test_suite_hash: subject.test_suite.blob_hash, hashes: subject.hashes, verified: blobs.verified })}\n`, status: 0 };
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === undefined) throw new UsageError('a command is required');
  const args = parseArgs(rest);
  if (args.positional.length > 0) throw new UsageError(`"${args.positional[0]}" is not an option`);
  let done: { stdout: string; status: number };
  try {
    if (command === 'run') done = await run(args);
    else if (command === 'check') done = check(args);
    else throw new UsageError(`"${command}" is not a command`);
  } catch (error) {
    const diagnostics = error instanceof Refused ? error.diagnostics : error instanceof RunnerError ? [error.diagnostic()] : null;
    if (diagnostics === null) throw error;
    process.stderr.write(`${JSON.stringify({ ahua_diag: '0.2', tool: TOOL, base: NO_BASE, diagnostics })}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(done.stdout);
  if (done.status !== 0) process.exitCode = done.status;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  process.stderr.write(`usage: node tools/runner/cli.ts <command> [options]\n\n${USAGE}\n${error.message}\n`);
  process.exitCode = 2;
}
