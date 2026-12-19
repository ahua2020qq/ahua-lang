// Shared pieces of the runner tests: a graph with one E1 obligation, a content-addressed store
// with the suite and the implementation in it, and the command line.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ID = (n: number): string => `01HF7YAT00${String(n).padStart(16, '0')}`;
export const GRAPH = ID(9);
export const POLICY = ID(1);
export const CAPABILITY = ID(2);
export const CONTRACT = ID(3);
export const TARGET = ID(4);
export const OBLIGATION = ID(5);
export const HELPER = ID(6);
export const CLI = join(import.meta.dirname, '..', '..', '..', 'tools', 'runner', 'cli.ts');
export const H = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');

const INTERFACE = {
  params: [
    { name: 'a', type: { ty: 'ref', name: 'number' } },
    { name: 'b', type: { ty: 'ref', name: 'number' } },
  ],
  result: { ty: 'ref', name: 'number' },
  effects: { fixed: [] },
};

/** The suite a happy run uses: three tests over the entry, one of them asynchronous. */
export const PASSING = `import assert from 'node:assert/strict';
import { add } from './subject.ts';
const { test, plan } = globalThis.ahua;
plan(3);
test('adds two numbers', () => { assert.equal(add(1, 2), 3); });
test('adds negative numbers', async () => { await new Promise((resolve) => setTimeout(resolve, 5)); assert.equal(add(-1, -2), -3); });
test('adds zero', () => { assert.equal(add(0, 7), 7); });
`;

export const IMPLEMENTATION = `export function add(a: number, b: number): number {
  return a + b;
}
`;

export interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  /** The report on stdout, when there is one. */
  report: Record<string, unknown>;
  /** The diagnostic document on stderr, when there is one. */
  refused: { tool: unknown; diagnostics: { code: string; message: string; path: string | null }[] };
}

export class World {
  readonly dir: string;
  readonly store: string;
  readonly graph: Record<string, unknown>;
  private count = 0;

  /** A store with `implementation` and, unless `withoutSuite` is set, `suite` in it, and a graph that names them. */
  constructor(suite: string, implementation: string, options: { withoutSuite?: boolean } = {}) {
    this.dir = mkdtempSync(join(tmpdir(), 'ahua-runner-'));
    process.on('exit', () => rmSync(this.dir, { recursive: true, force: true }));
    this.store = join(this.dir, 'store');
    mkdirSync(this.store);
    const impl = this.put(implementation);
    const nodes: Record<string, unknown>[] = [
      { id: POLICY, kind: 'Policy', name: 'policy.runner', license: 'Apache-2.0', license_allowlist: ['Apache-2.0'], data: { max_classification: 'internal', pii_allowed: false }, human_review_floor: 'mechanical_only' },
      { id: CAPABILITY, kind: 'Capability', name: 'cap.pure', allow: [], deny: [{ effect: 'net' }] },
      { id: CONTRACT, kind: 'Contract', name: 'add', interface: INTERFACE },
      { id: TARGET, kind: 'Transform', name: 'add', interface: INTERFACE, contract: CONTRACT, capability: CAPABILITY, impl: { blob: impl, lang: 'typescript', entry: 'add' }, depends: [], calibration: [] },
    ];
    if (options.withoutSuite !== true) {
      nodes.push({ id: OBLIGATION, kind: 'Obligation', target: TARGET, level: 'E1', test_suite: { blob: this.put(suite), oracle: true } });
    } else {
      nodes.push({ id: OBLIGATION, kind: 'Obligation', target: TARGET, level: 'E1', test_suite: { blob: { blob_hash: H(suite), size: suite.length }, oracle: true } });
    }
    this.graph = { ahua: '0.2', kind: 'Graph', id: GRAPH, policy: POLICY, nodes };
  }

  put(bytes: string | Buffer): { blob_hash: string; size: number } {
    const data = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes;
    const blob_hash = H(data);
    writeFileSync(join(this.store, blob_hash), data, { flag: 'wx' });
    return { blob_hash, size: data.byteLength };
  }

  blob(hash: string): string {
    return join(this.store, hash);
  }

  /** The node of the graph with `id`. */
  node(id: string): Record<string, unknown> {
    return (this.graph.nodes as Record<string, unknown>[]).find((node) => node.id === id) as Record<string, unknown>;
  }

  /** Writes the graph as it now is and gives the path. */
  graphFile(): string {
    const file = join(this.dir, `graph-${this.count++}.json`);
    writeFileSync(file, JSON.stringify(this.graph));
    return file;
  }

  /** One more output directory path, never used before. */
  out(): string {
    return join(this.dir, `out-${this.count++}`);
  }

  run(...args: string[]): Run {
    const done = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, AHUA_SECRET: 'a secret the suite must not see' } });
    const stdout = done.stdout ?? '';
    const stderr = done.stderr ?? '';
    return {
      status: done.status,
      stdout,
      stderr,
      report: stdout.trim().length === 0 ? {} : (JSON.parse(stdout) as Record<string, unknown>),
      refused: stderr.trim().startsWith('{') ? (JSON.parse(stderr) as Run['refused']) : { tool: null, diagnostics: [] },
    };
  }

  /** `run` with the graph, the obligation and the store given, writing into `out`, and whatever else the test adds. */
  execute(out: string, ...args: string[]): Run {
    return this.run('run', '--graph', this.graphFile(), '--obligation', OBLIGATION, '--blobs', this.store, '--out', out, ...args);
  }

  /** `check` with the graph, the obligation and the store given. */
  check(): Run {
    return this.run('check', '--graph', this.graphFile(), '--obligation', OBLIGATION, '--blobs', this.store);
  }
}

/** The one refusal of a refused command: it is refused with `code`, its stderr is one diagnostic document, and nothing came of stdout. */
export function refused(done: Run, code: string, pattern: RegExp): string {
  assert.equal(done.status, 1, done.stderr);
  assert.equal(done.stdout, '');
  assert.deepEqual(done.refused.tool, { name: 'runner', version: '0.1.0' });
  assert.equal(done.refused.diagnostics.length, 1, done.stderr);
  const [first] = done.refused.diagnostics;
  assert.equal(first?.code, code, done.stderr);
  assert.match(first?.message ?? '', pattern);
  return first?.message ?? '';
}
