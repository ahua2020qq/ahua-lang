// Dev check (not a gate implementation): validate every sample listed in MANIFEST.json against
// its schema and compare with the expected outcome. Also checks that the run example and the
// template task are valid. Samples are data: this script never writes them.
// Needs ajv 8. Run from anywhere: node benchmarks/schemas/tests/validate.mjs
// ajv installed elsewhere: NODE_PATH=<dir containing node_modules> node benchmarks/schemas/tests/validate.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let Ajv2020;
try { ({ Ajv2020 } = require('ajv/dist/2020.js')); } catch {
  console.error('ajv not found: npm install --no-save ajv@8, or set NODE_PATH to a node_modules that has it');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
for (const f of ['task.schema.json', 'run.schema.json']) ajv.addSchema(read(path.join(here, '..', f)));
const v = { task: ajv.getSchema('urn:ahua:schema:bench-task:v0'), run: ajv.getSchema('urn:ahua:schema:bench-run:v0') };
let bad = 0;
const check = (file, schema, expect) => {
  const ok = v[schema](read(file));
  const pass = ok === (expect === 'valid');
  if (!pass) bad++;
  console.log(`${pass ? 'OK  ' : 'FAIL'} ${expect.padEnd(7)} ${path.relative(here, file)}${ok ? '' : '  -> ' + ajv.errorsText(v[schema].errors, { separator: ' | ' }).slice(0, 160)}`);
};
const manifest = read(path.join(here, 'MANIFEST.json'));
for (const s of manifest.samples) check(path.join(here, s.file), s.schema, s.expect);
const n = manifest.samples.length;
check(path.join(here, '..', 'run.example.json'), 'run', 'valid');
check(path.join(here, '..', '..', 'tasks', '_template', 'task.json'), 'task', 'valid');
console.log(`\n${n + 2 - bad}/${n + 2} files behaved as expected`);
process.exit(bad ? 1 : 0);
