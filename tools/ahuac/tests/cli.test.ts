import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// The command line as guardian and ahuav use it: one process per command, output on stdout,
// rejections on stderr. Each test writes into its own temporary directory and removes it.

const CLI = fileURLToPath(new URL('../cli.ts', import.meta.url));
const VECTORS = fileURLToPath(new URL('./vectors', import.meta.url));
const GRAPH = join(VECTORS, 'graph.v2.json');
const expected = JSON.parse(readFileSync(join(VECTORS, 'expected.v2.json'), 'utf8')) as { base: string; nodes: Record<string, { semantic_hash: string }> };
const GET_USER = '01HF7YAT000000000000000004';
const H = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const CR = 0x0d;

interface Run {
  status: number | null;
  stdout: Buffer;
  stderr: Buffer;
}

function run(...args: string[]): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'buffer' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function scratch(): string {
  return mkdtempSync(join(tmpdir(), 'ahuac-cli-'));
}

function diagnostics(stderr: Buffer): { code: string; path: string | null }[] {
  const document = JSON.parse(stderr.toString('utf8')) as { diagnostics: { code: string; path: string | null }[] };
  return document.diagnostics.map((d) => ({ code: d.code, path: d.path }));
}

test('cli: hashes prints base and the node hashes as JSON, LF only, one LF at the end', () => {
  const result = run('hashes', '--graph', GRAPH);
  assert.equal(result.status, 0, String(result.stderr));
  const out = result.stdout;
  assert.deepEqual([...out.subarray(0, 3)], [0x7b, 0x0a, 0x20]);
  assert.equal(out.includes(CR), false);
  assert.deepEqual([...out.subarray(-2)], [0x7d, 0x0a]);
  const value = JSON.parse(out.toString('utf8')) as { base: string; nodes: unknown };
  assert.equal(value.base, expected.base);
  assert.deepEqual(value.nodes, expected.nodes);
});

test('cli: canonicalize --sort-graph writes the bytes whose SHA-256 is base', () => {
  const ordered = run('canonicalize', '--in', GRAPH, '--sort-graph');
  assert.equal(ordered.status, 0, String(ordered.stderr));
  assert.equal(H(ordered.stdout), expected.base);
  assert.equal(ordered.stdout.includes(CR), false);
  // Without the flag it is plain JCS, so the out-of-order vector does not hash to base.
  const plain = run('canonicalize', '--in', GRAPH);
  assert.equal(H(plain.stdout) === expected.base, false);
  const plainSorted = run('canonicalize', '--in', join(VECTORS, 'graph.v2.sorted.json'));
  assert.equal(H(plainSorted.stdout), expected.base);
});

test('cli: --out writes the same bytes to a file, wherever the flag stands', () => {
  const dir = scratch();
  try {
    // A flag takes no value, so it must not swallow the option written after it.
    const first = join(dir, 'first.json');
    const second = join(dir, 'second.json');
    const runs: [string, string[]][] = [
      [first, ['canonicalize', '--in', GRAPH, '--sort-graph', '--out', first]],
      [second, ['canonicalize', '--in', GRAPH, '--out', second, '--sort-graph']],
    ];
    for (const [file, args] of runs) {
      const result = run(...args);
      assert.equal(result.status, 0, String(result.stderr));
      assert.equal(result.stdout.length, 0);
      assert.equal(H(readFileSync(file)), expected.base);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cli: rehash-patch writes UTF-8 without BOM, LF line ends and one trailing LF', () => {
  const dir = scratch();
  try {
    const patchPath = join(dir, 'patch.json');
    // The input deliberately has CRLF line ends and text outside ASCII.
    const patch = { ahua_patch: '0.2', base: 'f'.repeat(64), note: '注记 "quoted"', ops: [{ op: 'set_impl', node: GET_USER, expect: { semantic_hash: '0'.repeat(64) }, impl: {} }] };
    writeFileSync(patchPath, JSON.stringify(patch, null, 2).replace(/\n/g, '\r\n') + '\r\n');
    const result = run('rehash-patch', '--graph', GRAPH, '--patch', patchPath, '--out', patchPath);
    assert.equal(result.status, 0, String(result.stderr));
    const bytes = readFileSync(patchPath);
    assert.deepEqual([...bytes.subarray(0, 3)], [0x7b, 0x0a, 0x20]);
    assert.equal(bytes.includes(CR), false);
    assert.deepEqual([...bytes.subarray(-2)], [0x7d, 0x0a]);
    const written = JSON.parse(bytes.toString('utf8')) as { base: string; note: string; ops: { expect: { semantic_hash: string } }[] };
    assert.equal(written.base, expected.base);
    assert.equal(written.note, patch.note);
    assert.equal(written.ops[0]!.expect.semantic_hash, expected.nodes[GET_USER]!.semantic_hash);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cli: a rejection is one diagnostic document on stderr, exit code 1, nothing on stdout', () => {
  const dir = scratch();
  try {
    const graph = JSON.parse(readFileSync(GRAPH, 'utf8')) as { nodes: unknown[] };
    const duplicate = join(dir, 'duplicate.json');
    writeFileSync(duplicate, JSON.stringify({ ...graph, nodes: [...graph.nodes, graph.nodes[0]] }));
    const result = run('hashes', '--graph', duplicate);
    assert.equal(result.status, 1);
    assert.equal(result.stdout.length, 0);
    const document = JSON.parse(result.stderr.toString('utf8')) as { tool: { name: string }; diagnostics: { code: string; path: string }[] };
    assert.equal(document.tool.name, 'ahuac');
    assert.deepEqual(document.diagnostics.map((d) => [d.code, d.path]), [['E_GRAPH_DUPLICATE_NODE_ID', `/nodes/${graph.nodes.length}`]]);

    const malformed = join(dir, 'malformed.json');
    writeFileSync(malformed, '{"ahua":"0.2","kind":"Graph","id":"01HF7YAT000000000000000000"}');
    const second = run('hashes', '--graph', malformed);
    assert.equal(second.status, 1);
    assert.equal(second.stdout.length, 0);
    assert.deepEqual(diagnostics(second.stderr), [{ code: 'E_GRAPH_MALFORMED', path: '/nodes' }]);

    const missing = run('hashes', '--graph', join(dir, 'no-such-file.json'));
    assert.equal(missing.status, 1);
    assert.deepEqual(diagnostics(missing.stderr).map((d) => d.code), ['E_INPUT_UNREADABLE']);

    const untidy = join(dir, 'untidy.json');
    writeFileSync(untidy, '{"ahua":"0.2","ahua":"0.2","kind":"Graph"}');
    const third = run('hashes', '--graph', untidy);
    assert.equal(third.status, 1);
    assert.deepEqual(diagnostics(third.stderr).map((d) => d.code), ['E_JSON_DUPLICATE_KEY']);

    // A byte order mark in front of an otherwise good graph: rejected, not quietly skipped.
    const bom = join(dir, 'bom.json');
    writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(GRAPH)]));
    const fourth = run('hashes', '--graph', bom);
    assert.equal(fourth.status, 1);
    assert.deepEqual(diagnostics(fourth.stderr), [{ code: 'E_JSON_MALFORMED', path: '/offset/0' }]);
    const bomDocument = JSON.parse(fourth.stderr.toString('utf8')) as { diagnostics: { actual: unknown }[] };
    assert.equal(typeof bomDocument.diagnostics[0]!.actual, 'string');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cli: a missing option or an unknown command is a usage error', () => {
  const result = run('hashes');
  assert.equal(result.status, 2);
  assert.match(result.stderr.toString('utf8'), /--graph is required/);
  assert.equal(result.stdout.length, 0);
  const unknown = run('no-such-command');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr.toString('utf8'), /unknown command "no-such-command"/);
});
