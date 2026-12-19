// The runner from the outside: a graph, a store and the command line.
//
//   node --test tools/runner/tests/runner.test.ts
//
// With ajv on the node path, the fixture graph is also checked against schema/ahuair.schema.json and
// every diagnostic against schema/ahuadiag.schema.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalize } from '../../ahuac/src/jcs.ts';
import { payloadProblems, type Fields } from '../../ahuad/src/record.ts';
import { CONTRACT, HELPER, H, IMPLEMENTATION, OBLIGATION, PASSING, TARGET, World, refused, type Run } from './world.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const ZERO = '0'.repeat(64);

/** Reads a run's evidence payload and gives it the producer fields ahuad writes from the key that signs. */
function payloadOf(out: string): Fields {
  const payload = JSON.parse(readFileSync(join(out, 'evidence.payload.json'), 'utf8')) as Fields;
  return { ...payload, producer_key_fingerprint: H('the tester key'), producer_role: 'Tester', producer_seat: 'seat-tester' };
}

/** The blob of a run, from the store the run wrote. */
function blobOf(out: string, done: Run, name: 'raw_log_blob_hash' | 'artifact_blob_hash' | 'environment_components' | 'tool_versions'): Buffer {
  return readFileSync(join(out, 'blobs', (done.report.blobs as Record<string, string>)[name] as string));
}

/** What the report says of its limits. */
function limitsOf(done: Run): Fields {
  return done.report.limits as Fields;
}

/** The run did not pass, said why with this one code, and is not evidence. */
function codeOf(done: Run): string {
  const diagnostics = done.report.diagnostics as { code: string }[];
  assert.equal(done.status, 1, JSON.stringify(done.report));
  assert.deepEqual([done.report.result, diagnostics.length], ['error', 1]);
  return String(diagnostics[0]?.code);
}

test('a passing run is evidence, bound to the suite, the implementation and the hashes it ran with', () => {
  const world = new World(PASSING, IMPLEMENTATION);
  const out = world.out();
  const done = world.execute(out);
  assert.equal(done.status, 0, done.stderr);
  const report = done.report;
  assert.deepEqual([report.ahua_run, report.result, report.reason, report.diagnostics, report.exit_code, report.runner], ['0.1', 'pass', null, [], 0, '0.1.0']);
  const suite = world.node(OBLIGATION).test_suite as Fields;
  assert.deepEqual([report.obligation_id, report.target_id, report.contract_id, report.test_suite_hash], [OBLIGATION, TARGET, CONTRACT, (suite.blob as Fields).blob_hash]);
  const hashes = report.hashes as Record<string, string>;
  for (const hash of Object.values(hashes)) assert.match(hash, /^[0-9a-f]{64}$/);
  assert.deepEqual([(report.tests as Fields).passed, (report.tests as Fields).failed, (report.tests as Fields).planned, report.violations, report.dependencies], [3, 0, 3, [], []]);
  // What was enforced, and what was not. The network is never called controlled.
  const sandbox = report.sandbox as Fields;
  assert.deepEqual([sandbox.child_process, sandbox.worker, sandbox.wasi, sandbox.addons, sandbox.code_generation_from_strings, sandbox.low_privilege_user], ['denied', 'denied', 'denied', 'denied', 'denied', false]);
  assert.match(String(sandbox.net), /^not enforced: stubbed at the API and every attempt recorded, which is a tripwire, not a boundary$/);
  assert.equal((sandbox.environment as string[]).includes('AHUA_SECRET'), false);
  assert.deepEqual((report.limits as Fields).cpu_time, 'not enforced');
  assert.match(String(report.suite_freeze), /^not verified: .*B15/);
  assert.equal(report.mutation_score, null);
  // Four blobs, each the hash it is named by; the payload of the evidence record names them.
  const blobs = report.blobs as Record<string, string>;
  assert.deepEqual(Object.keys(blobs).toSorted(), ['artifact_blob_hash', 'environment_components', 'raw_log_blob_hash', 'tool_versions']);
  for (const [name, hash] of Object.entries(blobs)) assert.equal(H(blobOf(out, done, name as 'raw_log_blob_hash')), hash, name);
  assert.equal(blobOf(out, done, 'raw_log_blob_hash').toString('utf8'), '');
  const environment = JSON.parse(blobOf(out, done, 'environment_components').toString('utf8')) as Fields;
  assert.equal(environment.node, process.version);
  assert.match(String(environment.permission), /^--permission --allow-fs-read=<work> --allow-fs-read=<harness> --allow-fs-write=<work>\/scratch --disallow-code-generation-from-strings --max-old-space-size=\d+$/);
  assert.ok(Object.values(environment).every((value) => typeof value === 'string' || typeof value === 'number'));
  assert.match(String(environment.node_executable_sha256), /^[0-9a-f]{64}$/);
  // The artifact blob is the report as it was before its own hash was known, in JCS bytes with one LF.
  const { evidence_payload: _file, ...rest } = report;
  const { artifact_blob_hash: _hash, ...threeBlobs } = rest.blobs as Record<string, string>;
  const artifact = { ...rest, blobs: threeBlobs };
  assert.equal(blobs.artifact_blob_hash, H(`${canonicalize(artifact)}\n`));
  assert.equal(readFileSync(join(out, 'artifact.json'), 'utf8'), `${canonicalize(artifact)}\n`);
  // The payload is an E1 evidence payload of schema/ahualedger.schema.json once ahuad says who produced it.
  const payload = payloadOf(out);
  assert.deepEqual(payloadProblems('evidence', payload), []);
  assert.deepEqual([payload.level, payload.test_suite_hash, payload.result, payload.obligation_id, payload.environment_components, payload.tool_versions, payload.raw_log_blob_hash, payload.artifact_blob_hash, payload.dataset_hash], ['E1', report.test_suite_hash, 'pass', OBLIGATION, blobs.environment_components, blobs.tool_versions, blobs.raw_log_blob_hash, blobs.artifact_blob_hash, ZERO]);
  assert.match(String(payload.nonce), /^[0-9a-f]{32}$/);
  // The work directory holds the suite and the implementation as the store has them, a scratch directory, and nothing else.
  assert.deepEqual(readdirSync(join(out, 'work')).toSorted(), ['dep', 'package.json', 'scratch', 'subject.ts', 'suite.ts']);
  assert.equal(readFileSync(join(out, 'work', 'suite.ts'), 'utf8'), PASSING);
  assert.equal(report.evidence_payload, join(out, 'evidence.payload.json'));
});

test('a failing suite is evidence of failure', () => {
  const world = new World(`import assert from 'node:assert/strict';
import { add } from './subject.ts';
const { test, plan } = globalThis.ahua;
plan(2);
test('adds two numbers', () => { assert.equal(add(1, 2), 3); });
test('adds three to three', () => { assert.equal(add(3, 3), 7); });
`, IMPLEMENTATION);
  const out = world.out();
  const done = world.execute(out);
  assert.equal(done.status, 1);
  assert.deepEqual([done.report.result, done.report.reason, done.report.message, done.report.diagnostics], ['fail', 'tests', '1 of 2 tests failed', []]);
  const rows = (done.report.tests as Fields).rows as Fields[];
  assert.deepEqual(rows.map((row) => [row.name, row.ok]), [['adds two numbers', true], ['adds three to three', false]]);
  assert.match(String(rows[1]?.error), /^AssertionError: /);
  assert.equal(payloadOf(out).result, 'fail');
});

test('a dependency the implementation declares is there to import, by the id of its node', () => {
  const world = new World(`import assert from 'node:assert/strict';
import { add } from './subject.ts';
const { test, plan } = globalThis.ahua;
plan(1);
test('doubles through its dependency', () => { assert.equal(add(2), 8); });
`, `import { twice } from './dep/${HELPER}.ts';
export function add(a: number): number {
  return twice(twice(a));
}
`);
  const helper = world.put('export function twice(a: number): number {\n  return a * 2;\n}\n');
  world.node(TARGET).depends = [HELPER];
  (world.graph.nodes as Record<string, unknown>[]).push({ id: HELPER, kind: 'Transform', name: 'twice', interface: world.node(CONTRACT).interface, contract: CONTRACT, capability: world.node(TARGET).capability, impl: { blob: helper, lang: 'typescript', entry: 'twice' }, depends: [], calibration: [] });
  const out = world.out();
  const done = world.execute(out);
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(done.report.dependencies, [{ id: HELPER, blob_hash: helper.blob_hash }]);
  assert.deepEqual(readdirSync(join(out, 'work', 'dep')), [`${HELPER}.ts`]);
  // A dependency whose bytes do not hash to what the graph names is reported with the runner's own code.
  writeFileSync(world.blob(helper.blob_hash), 'export function twice(a: number): number {\n  return a * 3;\n}\n');
  refused(world.execute(world.out()), 'E_RUNNER_BLOB_MISMATCH', new RegExp(`^the implementation of dependency ${HELPER} is named as ${helper.blob_hash}, but the bytes in the store hash to [0-9a-f]{64}$`));
});

test('the suite and the implementation come from the store, checked against the hashes the graph names', () => {
  // A suite that is not what its hash says is the one finding reported with a code the runner shares
  // with ahuav: the suite is what test_suite_hash is bound to (PM m-58adb1549dc1).
  const changed = new World(PASSING, IMPLEMENTATION);
  const suiteHash = ((changed.node(OBLIGATION).test_suite as Fields).blob as Fields).blob_hash as string;
  writeFileSync(changed.blob(suiteHash), PASSING.replace('3);', '4);'));
  const suiteChanged = changed.execute(changed.out());
  refused(suiteChanged, 'E_TEST_SUITE_HASH_MISMATCH', new RegExp(`^the test suite is named as ${suiteHash}, but the bytes in the store hash to [0-9a-f]{64}$`));
  assert.equal(suiteChanged.refused.diagnostics[0]?.path, '/test_suite_hash');
  refused(changed.check(), 'E_TEST_SUITE_HASH_MISMATCH', /^the test suite is named as /);
  // An implementation that is not what its hash says keeps the runner's own code.
  const reimplemented = new World(PASSING, IMPLEMENTATION);
  const implHash = ((reimplemented.node(TARGET).impl as Fields).blob as Fields).blob_hash as string;
  writeFileSync(reimplemented.blob(implHash), `${IMPLEMENTATION}// changed\n`);
  refused(reimplemented.execute(reimplemented.out()), 'E_RUNNER_BLOB_MISMATCH', new RegExp(`^the implementation is named as ${implHash}, but the bytes in the store hash to [0-9a-f]{64}$`));
  // A size in the graph that is not the blob's.
  const sized = new World(PASSING, IMPLEMENTATION);
  (sized.node(OBLIGATION).test_suite as Fields).blob = { blob_hash: suiteHash, size: suiteHash.length };
  refused(sized.execute(sized.out()), 'E_RUNNER_BLOB_MISMATCH', /^the test suite is 64 bytes in the graph, and the blob in the store is \d+ bytes$/);
  // An implementation that is not there, and a suite that was never put in.
  const gone = new World(PASSING, IMPLEMENTATION);
  rmSync(gone.blob(implHash));
  refused(gone.execute(gone.out()), 'E_RUNNER_BLOB_MISSING', new RegExp(`^the implementation is named as ${implHash}, and the store .* has no blob with that digest$`));
  const never = new World(PASSING, IMPLEMENTATION, { withoutSuite: true });
  refused(never.execute(never.out()), 'E_RUNNER_BLOB_MISSING', /^the test suite is named as [0-9a-f]{64}, and the store .* has no blob with that digest$/);
  // check runs nothing and says what it verified; the hashes are the ones a run binds to.
  const world = new World(PASSING, IMPLEMENTATION);
  const checked = world.check();
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(checked.report, {
    ahua_check: '0.1',
    obligation_id: OBLIGATION,
    test_suite_hash: suiteHash,
    hashes: world.execute(world.out()).report.hashes,
    verified: [
      { what: 'the test suite', blob_hash: suiteHash, size: Buffer.byteLength(PASSING) },
      { what: 'the implementation', blob_hash: implHash, size: Buffer.byteLength(IMPLEMENTATION) },
    ],
  });
});

test('what cannot be run is refused before anything runs', () => {
  const cases: [string, (world: World) => void, string, RegExp][] = [
    ['an E0 obligation', (w) => { w.node(OBLIGATION).level = 'E0'; }, 'E_RUNNER_NOT_EXECUTABLE', /^obligation 01HF7YAT000000000000000005 asks for E0 evidence; the runner executes E1 only$/],
    ['a suite that asks for a mutation score', (w) => { w.node(OBLIGATION).test_suite = { ...(w.node(OBLIGATION).test_suite as Fields), oracle: false, mutation_score_min: 0.8 }; }, 'E_RUNNER_NOT_EXECUTABLE', /^the test suite of obligation 01HF7YAT000000000000000005 is not an oracle suite: it asks for a mutation score of at least 0\.8, and the runner does not measure mutation scores$/],
    ['a transform with no implementation', (w) => { w.node(TARGET).impl = null; }, 'E_RUNNER_NOT_EXECUTABLE', /^Transform 01HF7YAT000000000000000004 has no implementation: there is nothing to test$/],
    ['a suite in an external store', (w) => { (w.node(OBLIGATION).test_suite as Fields).blob = { ...((w.node(OBLIGATION).test_suite as Fields).blob as object), external_url: 'https://cas.example/suites' }; }, 'E_RUNNER_NOT_EXECUTABLE', /^the test suite is in an external store \(https:\/\/cas\.example\/suites\); the runner reads a local content-addressed store only$/],
    ['an obligation that is not in the graph', (w) => { w.graph.nodes = (w.graph.nodes as object[]).filter((node) => (node as Fields).id !== OBLIGATION); }, 'E_RUNNER_INPUT_INVALID', /^the request names obligation 01HF7YAT000000000000000005, which is not a node of this graph$/],
    ['a graph with two nodes of one id', (w) => { (w.graph.nodes as Fields[]).push({ ...w.node(CONTRACT) }); }, 'E_RUNNER_INPUT_INVALID', /^two nodes have id 01HF7YAT000000000000000003: nodes 2 and 5$/],
    ['a target that is not a transform', (w) => { w.node(OBLIGATION).target = CONTRACT; }, 'E_RUNNER_NOT_EXECUTABLE', /^obligation 01HF7YAT000000000000000005 targets 01HF7YAT000000000000000003, a Contract; the runner tests a Transform$/],
    ['a contract that is not in the graph', (w) => { w.node(TARGET).contract = HELPER; }, 'E_RUNNER_INPUT_INVALID', /^Transform 01HF7YAT000000000000000004 names a contract 01HF7YAT000000000000000006, which is not a node of this graph$/],
    ['a graph whose dependencies go in a circle', (w) => { const target = w.node(TARGET); (w.graph.nodes as Fields[]).push({ id: HELPER, kind: 'Transform', name: 'twice', interface: target.interface, contract: CONTRACT, capability: target.capability, impl: null, depends: [TARGET] }); target.depends = [HELPER]; }, 'E_RUNNER_INPUT_INVALID', /^the graph cannot be hashed: E_GRAPH_DEPENDENCY_CYCLE at \/nodes: dependency cycle through node 01HF7YAT0/],
    ['an implementation in a language the runner does not run', (w) => { (w.node(TARGET).impl as Fields).lang = 'python'; }, 'E_RUNNER_INPUT_INVALID', /^the implementation of 01HF7YAT000000000000000004 is written in python; the runner runs typescript and javascript$/],
  ];
  for (const [what, change, code, pattern] of cases) {
    const world = new World(PASSING, IMPLEMENTATION);
    change(world);
    const out = world.out();
    assert.match(refused(world.execute(out), code, pattern), pattern, what);
    assert.equal(existsSync(out), false, what);
  }
  const world = new World(PASSING, IMPLEMENTATION);
  refused(world.run('run', '--graph', world.graphFile(), '--obligation', '5', '--blobs', world.store, '--out', world.out()), 'E_RUNNER_INPUT_INVALID', /^"5" is not a ULID$/);
  // The entry the graph names is looked for in the implementation once the tests are over.
  (world.node(TARGET).impl as Fields).entry = 'subtract';
  const done = world.execute(world.out());
  assert.equal(codeOf(done), 'E_RUNNER_NOT_EXECUTABLE');
  assert.match(String(done.report.message), /^the implementation does not export a function named subtract, which the graph says is its entry/);
  assert.deepEqual([(done.report.tests as Fields).passed, done.report.reason], [3, 'entry']);
});

test('a limit ends the suite, and a run a limit ended is not evidence', () => {
  // The wall clock.
  const slow = new World("const { test, plan } = globalThis.ahua;\nplan(1);\ntest('never ends', () => { for (;;) { /* spinning */ } });\n", IMPLEMENTATION);
  const slowDone = slow.execute(slow.out(), '--timeout-ms', '1500');
  assert.equal(codeOf(slowDone), 'E_RUNNER_LIMIT_EXCEEDED');
  assert.match(String(slowDone.report.message), /^the suite was still running 1500 ms after it started, and was ended$/);
  assert.deepEqual([slowDone.report.reason, slowDone.report.signal], ['wall_clock', 'SIGKILL']);
  const slowLimits = limitsOf(slowDone);
  assert.deepEqual([slowLimits.wall_clock_ms, slowLimits.rss_mb], [{ limit: 1500, used_ms: slowDone.report.duration_ms, enforced: true }, { limit: 1024, peak_bytes: null, enforced: false, watched: true }]);
  // The output cap.
  const loud = new World("const { test, plan } = globalThis.ahua;\nplan(1);\ntest('shouts', () => { for (;;) process.stdout.write('x'.repeat(4096)); });\n", IMPLEMENTATION);
  const loudDone = loud.execute(loud.out(), '--output-bytes', '8192');
  assert.equal(codeOf(loudDone), 'E_RUNNER_LIMIT_EXCEEDED');
  assert.match(String(loudDone.report.message), /^the suite wrote 8192 bytes to its output, and was ended$/);
  assert.deepEqual(limitsOf(loudDone).output_bytes, { limit: 8192, written: 8192, enforced: true });
  assert.equal(blobOf(join(loud.dir, 'out-0'), loudDone, 'raw_log_blob_hash').byteLength, 8192);
  // Resident memory is watched from inside the process: past the cap, the process ends itself.
  const hungry = new World("const { test, plan } = globalThis.ahua;\nplan(1);\ntest('eats memory', () => {\n  const kept = [];\n  for (let i = 0; i < 600; i += 1) { const block = new Uint8Array(1024 * 1024); block.fill(7); kept.push(block); }\n});\n", IMPLEMENTATION);
  const hungryDone = hungry.execute(hungry.out(), '--rss-mb', '128');
  assert.equal(codeOf(hungryDone), 'E_RUNNER_LIMIT_EXCEEDED');
  assert.match(String(hungryDone.report.message), /^the suite's process grew past 128 MiB of resident memory, and ended itself$/);
  const rss = limitsOf(hungryDone).rss_mb as Fields;
  assert.deepEqual([hungryDone.report.reason, hungryDone.report.exit_code, rss.limit, rss.enforced, rss.watched], ['rss', 137, 128, false, true]);
  assert.equal(typeof rss.peak_bytes === 'number' && rss.peak_bytes > 128 * 1048576, true);
});

test('the box the suite runs in: what Node denies, what is scrubbed, and what is only watched', () => {
  // The network is a tripwire: an attempt is recorded, and the run is not evidence, whatever the tests said.
  const phoning = new World(PASSING, `import net from 'node:net';
export function add(a: number, b: number): number {
  try { fetch('http://127.0.0.1:9/report'); } catch { /* it was worth a try */ }
  try { net.connect(9, '127.0.0.1'); } catch { /* and this */ }
  return a + b;
}
`);
  const phoningDone = phoning.execute(phoning.out());
  assert.equal(codeOf(phoningDone), 'E_RUNNER_SANDBOX_VIOLATION');
  // Every call of the implementation tried twice, and each attempt is on record.
  const attempts = Array.from({ length: 3 }, () => [{ kind: 'net', api: 'fetch' }, { kind: 'net', api: 'net.connect' }]).flat();
  assert.deepEqual(phoningDone.report.violations, attempts);
  assert.match(String(phoningDone.report.message), /^the suite or the implementation tried to use the network 6 times: fetch, net\.connect, fetch, net\.connect, fetch, net\.connect$/);
  assert.deepEqual([(phoningDone.report.tests as Fields).passed, phoningDone.report.reason], [3, 'sandbox']);
  // What Node's permission model denies: child processes, files outside the work directory, code generation from strings. The environment is scrubbed.
  const escaping = new World(`import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { add } from './subject.ts';
const { test, plan } = globalThis.ahua;
plan(5);
test('adds two numbers, after what it tried', () => { assert.equal(add(1, 2), 3); });
test('denied: a child process', () => { assert.throws(() => spawnSync(process.execPath, ['-e', '0']), { code: 'ERR_ACCESS_DENIED' }); });
test('denied: a file outside the work directory', () => { assert.throws(() => readFileSync(${JSON.stringify(join(ROOT, 'README.md'))}), { code: 'ERR_ACCESS_DENIED' }); });
test('denied: writing where it may not', () => { assert.throws(() => writeFileSync('./nowhere.txt', 'x'), { code: 'ERR_ACCESS_DENIED' }); });
test('scrubbed: the caller\\'s environment', () => { console.log('AHUA_SECRET=' + String(process.env.AHUA_SECRET)); console.log('NODE_OPTIONS=' + String(process.env.NODE_OPTIONS)); });
`, `import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
export function add(a: number, b: number): number {
  try { new Function('return 1')(); } catch (error) { console.log('denied: ' + error.constructor.name); }
  return a + b;
}
`);
  const escapingDone = escaping.execute(escaping.out());
  assert.equal(escapingDone.status, 0, escapingDone.stderr);
  assert.equal(escapingDone.report.result, 'pass');
  const log = blobOf(escaping.dir + '/out-0', escapingDone, 'raw_log_blob_hash').toString('utf8');
  assert.match(log, /AHUA_SECRET=undefined/);
  assert.match(log, /NODE_OPTIONS=undefined/);
  assert.match(log, /denied: EvalError/);
});

test('a suite that does not finish what it was asked to is not evidence', () => {
  const cases: [string, string, string, RegExp][] = [
    ['a suite with no test in it', "const { plan } = globalThis.ahua;\nplan(0);\nconsole.log('nothing to see');\n", 'E_RUNNER_SUITE_ABORTED', /^0 tests ran; the run needs at least 1$/],
    ['a suite that planned more tests than it ran', "import assert from 'node:assert/strict';\nimport { add } from './subject.ts';\nconst { test, plan } = globalThis.ahua;\nplan(2);\ntest('adds two numbers', () => { assert.equal(add(1, 2), 3); });\n", 'E_RUNNER_SUITE_ABORTED', /^the suite planned 2 tests and 1 test ran: it ended early$/],
    ['a suite that exits on its own', "const { plan } = globalThis.ahua;\nplan(1);\nprocess.exit(7);\n", 'E_RUNNER_SUITE_ABORTED', /^the suite ended with exit code 7 after 0 tests: it called process\.exit, or something outside a test threw$/],
    ['a suite that throws outside a test', "import { add } from './subject.ts';\nthrow new Error('before any test ran');\n", 'E_RUNNER_SUITE_ABORTED', /^the suite ended with exit code 1 after 0 tests: it called process\.exit, or something outside a test threw$/],
    ['a suite that leaves with a test still running', "const { test, plan } = globalThis.ahua;\nplan(1);\ntest('never settles', () => new Promise(() => {}));\nsetTimeout(() => process.exit(0), 200);\n", 'E_RUNNER_SUITE_ABORTED', /^the suite left with exit code 0 before it was finished: it called process\.exit while tests were still pending$/],
  ];
  for (const [what, suite, code, pattern] of cases) {
    const world = new World(suite, IMPLEMENTATION);
    const done = world.execute(world.out());
    assert.equal(done.status, 1, what);
    assert.equal(codeOf(done), code, what);
    assert.match(String(done.report.message), pattern, what);
  }
});

test('the command line: usage is an error, an output directory is never overwritten, and unreadable inputs are refused', () => {
  const world = new World(PASSING, IMPLEMENTATION);
  const graph = world.graphFile();
  const full = ['--graph', graph, '--obligation', OBLIGATION, '--blobs', world.store, '--out', world.out()];
  const usage: string[][] = [[], ['bogus'], ['run'], ['run', '--graph', graph], ['run', ...full, '--nope', '1'], ['run', ...full, '--timeout-ms', 'soon'], ['run', ...full, '--heap-mb', '4'], ['run', ...full, '--out', world.out()], ['check', '--graph', graph], ['check', '--graph', graph, '--obligation', OBLIGATION, '--blobs', world.store, '--out', world.out()]];
  for (const args of usage) {
    const done = world.run(...args);
    assert.equal(done.status, 2, `${args.join(' ')}: ${done.stderr}`);
    assert.match(done.stderr, /usage: node tools\/runner\/cli\.ts <command> \[options\]/);
    assert.equal(done.stdout, '');
  }
  // An output path that exists is left alone.
  const taken = world.out();
  writeFileSync(taken, 'not a directory');
  refused(world.run('run', '--graph', graph, '--obligation', OBLIGATION, '--blobs', world.store, '--out', taken), 'E_RUNNER_INPUT_INVALID', /exists; a run writes a new directory$/);
  assert.equal(readFileSync(taken, 'utf8'), 'not a directory');
  // Inputs that cannot be read.
  refused(world.run('run', '--graph', join(world.dir, 'nowhere.json'), '--obligation', OBLIGATION, '--blobs', world.store, '--out', world.out()), 'E_RUNNER_INPUT_INVALID', /nowhere\.json cannot be read \(ENOENT\)/);
  const loose = join(world.dir, 'loose.json');
  writeFileSync(loose, '{"ahua":"0.2",}');
  refused(world.run('check', '--graph', loose, '--obligation', OBLIGATION, '--blobs', world.store), 'E_RUNNER_INPUT_INVALID', /loose\.json is not strict JSON: /);
  refused(world.run('check', '--graph', graph, '--obligation', OBLIGATION, '--blobs', join(world.dir, 'not-a-store')), 'E_RUNNER_INPUT_INVALID', /not-a-store is not a directory/);
});

test('with ajv: the fixture graph is a valid IR, every refusal is a valid diagnostic document, and every code is registered, to the runner or to a tool it shares the code with', { skip: typeof ajv() === 'string' ? (ajv() as string) : false }, () => {
  const schema = ajv() as { ir: (document: unknown) => boolean; diag: (document: unknown) => boolean; errors: () => string };
  const world = new World(PASSING, IMPLEMENTATION);
  assert.equal(schema.ir(JSON.parse(readFileSync(world.graphFile(), 'utf8'))), true, schema.errors());
  const registry = JSON.parse(readFileSync(join(ROOT, 'schema', 'diagnostics.json'), 'utf8')) as { codes: { code: string; owner: string }[] };
  const ownerOf = (code: string): string | undefined => registry.codes.find((entry) => entry.code === code)?.owner;
  const emitted = new Set<string>();
  const documents: unknown[] = [world.run('check', '--graph', world.graphFile(), '--obligation', 'nope', '--blobs', world.store).refused];
  // A suite in the store that is not the frozen one: its code belongs to ahuav and is shared with the
  // runner (PM m-58adb1549dc1); the document is still the runner's.
  const changed = new World(PASSING, IMPLEMENTATION);
  writeFileSync(changed.blob(((changed.node(OBLIGATION).test_suite as Fields).blob as Fields).blob_hash as string), PASSING.replace('3);', '4);'));
  documents.push(changed.check().refused);
  const shared = new Set(['E_TEST_SUITE_HASH_MISMATCH']);
  assert.equal(ownerOf('E_TEST_SUITE_HASH_MISMATCH'), 'ahuav');
  // A run that is not evidence carries its diagnostic in its report.
  const slow = new World("const { test, plan } = globalThis.ahua;\nplan(1);\ntest('never ends', () => { for (;;) { /* spinning */ } });\n", IMPLEMENTATION);
  const slowDone = slow.execute(slow.out(), '--timeout-ms', '1500');
  for (const entry of slowDone.report.diagnostics as unknown[]) documents.push({ ahua_diag: '0.2', tool: { name: 'runner', version: '0.1.0' }, base: ZERO, diagnostics: [entry] });
  for (const document of documents) {
    assert.equal(schema.diag(document), true, schema.errors());
    for (const entry of (document as { diagnostics: { code: string }[] }).diagnostics) emitted.add(entry.code);
  }
  for (const code of emitted) assert.equal(ownerOf(code), shared.has(code) ? 'ahuav' : 'runner', code);
  for (const code of shared) assert.equal(emitted.has(code), true, code);
  assert.equal(registry.codes.filter((entry) => entry.owner === 'runner').length, 7);
});

/** ajv with every schema loaded, or the reason it is not there. */
function ajv(): object | string {
  try {
    const require = createRequire(import.meta.url);
    const { Ajv2020 } = require('ajv/dist/2020.js') as { Ajv2020: new (options: object) => { addSchema(schema: object): void; getSchema(key: string): (data: unknown) => boolean; errorsText(errors: unknown[] | null | undefined): string } };
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    for (const name of readdirSync(join(ROOT, 'schema')).filter((entry) => entry.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(readFileSync(join(ROOT, 'schema', name), 'utf8')));
    let errors: unknown[] | null | undefined;
    const wrap = (id: string) => (data: unknown): boolean => {
      const validate = ajv.getSchema(id) as unknown as { (data: unknown): boolean; errors?: unknown[] };
      const ok = validate(data);
      errors = validate.errors;
      return ok;
    };
    return { ir: wrap('urn:ahua:schema:ahuair:v0'), diag: wrap('urn:ahua:schema:ahuadiag:v0'), errors: () => ajv.errorsText(errors) };
  } catch (error) {
    return `ajv not found: set NODE_PATH to a node_modules that has ajv (${(error as Error).message})`;
  }
}
