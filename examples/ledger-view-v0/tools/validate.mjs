// Dev check (not a gate implementation): validate every sample listed in MANIFEST.json against its
// schema and compare with the expected outcome. Samples are data: this script never writes them.
// Needs ajv 8. Run from anywhere: node examples/ledger-view-v0/tools/validate.mjs
// ajv installed elsewhere: NODE_PATH=<dir containing node_modules> node examples/ledger-view-v0/tools/validate.mjs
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
const schemaDir = path.join(here, '..', '..', '..', 'schema');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

const ajv = new Ajv2020({ strict: false, allErrors: true });
// All schema files load together: they reference each other by URN.
for (const f of fs.readdirSync(schemaDir).filter((x) => x.endsWith('.schema.json')).sort()) ajv.addSchema(read(path.join(schemaDir, f)));

// A sample names its schema by short name, or by full URN with a pointer into one of its $defs entries.
const schemaId = (name) => (name.startsWith('urn:') ? name : `urn:ahua:schema:${name}:v0`);

let bad = 0;
const manifest = read(path.join(here, '..', 'MANIFEST.json'));
for (const s of manifest.samples) {
  const id = schemaId(s.schema);
  const validate = ajv.getSchema(id);
  let ok = false, why = validate ? '' : '  -> schema not loaded: ' + id;
  if (validate) {
    ok = validate(read(path.join(here, '..', s.file)));
    if (!ok) why = '  -> ' + ajv.errorsText(validate.errors, { separator: ' | ' }).slice(0, 220);
  }
  const pass = ok === (s.expect === 'valid');
  if (!pass) bad++;
  console.log(`${pass ? 'OK  ' : 'FAIL'} ${s.expect.padEnd(7)} ${s.file}${ok ? '' : why}`);
}
console.log(`\n${manifest.samples.length - bad}/${manifest.samples.length} samples behaved as expected`);
process.exit(bad ? 1 : 0);
