// Dev check (not a gate implementation): validate every sample listed in MANIFEST.json against its
// schema, then, for ledger records, check the binding: the three digests, every signature over
// record_digest against keys.json, and the blobs a record names. Compare both outcomes with what
// the manifest expects. Samples are data: this script never writes them.
// Needs ajv 8 and Node 24 or later (it runs the JCS of tools/ahuac, which is TypeScript, natively).
// Run from anywhere: node examples/ledger-v0/tools/validate.mjs
// ajv installed elsewhere: NODE_PATH=<dir containing node_modules> node examples/ledger-v0/tools/validate.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let Ajv2020;
try { ({ Ajv2020 } = require('ajv/dist/2020.js')); } catch {
  console.error('ajv not found: npm install --no-save ajv@8, or set NODE_PATH to a node_modules that has it');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..', '..');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
let canonicalize;
try {
  ({ canonicalize } = await import(pathToFileURL(path.join(repo, 'tools', 'ahuac', 'src', 'jcs.ts')).href));
} catch (error) {
  console.error(`cannot load tools/ahuac/src/jcs.ts (needs Node 24 or later): ${error.message}`);
  process.exit(2);
}

const ajv = new Ajv2020({ strict: false, allErrors: true });
// All schema files load together: they reference each other by URN.
const schemaDir = path.join(repo, 'schema');
for (const f of fs.readdirSync(schemaDir).filter((x) => x.endsWith('.schema.json')).sort()) ajv.addSchema(read(path.join(schemaDir, f)));
// A sample names its schema by short name, or by full URN with a pointer into one of its $defs entries.
const schemaId = (name) => (name.startsWith('urn:') ? name : `urn:ahua:schema:${name}:v0`);

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const digest = (value) => sha256(canonicalize(value));
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const keys = new Map(Object.entries(read(path.join(here, '..', 'keys.json')).keys).map(([fingerprint, k]) => [
  fingerprint,
  crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(k.public_key, 'base64')]), format: 'der', type: 'spki' }),
]));

/** What does not hold for one record. Empty means the digests, the signatures and the blobs all check out. */
function bindingProblems(record, blobs) {
  const problems = [];
  const { entry_hash, ...rest } = record;
  if (digest(rest) !== entry_hash) problems.push('entry_hash');
  const { signatures, record_digest, payload, ...envelope } = rest;
  if (digest({ ahua_ledger: envelope.ahua_ledger, seq: envelope.seq, prev_hash: envelope.prev_hash, id: envelope.id, kind: envelope.kind, payload_digest: envelope.payload_digest }) !== record_digest) problems.push('record_digest');
  if (digest(payload) !== envelope.payload_digest) problems.push('payload_digest');
  for (const s of signatures) {
    const key = keys.get(s.key_fingerprint);
    let verified = false;
    try { verified = !!key && crypto.verify(null, Buffer.from(record_digest, 'hex'), key, Buffer.from(s.value, 'base64')); } catch { verified = false; }
    if (!verified) problems.push(`signature:${s.key_fingerprint.slice(0, 8)}`);
  }
  for (const [field, file] of Object.entries(blobs || {})) {
    if (digest(read(path.join(here, '..', file))) !== payload[field]) problems.push(`blob:${field}`);
  }
  return problems;
}

let bad = 0;
const manifest = read(path.join(here, '..', 'MANIFEST.json'));
for (const s of manifest.samples) {
  const id = schemaId(s.schema);
  const validate = ajv.getSchema(id);
  const record = read(path.join(here, '..', s.file));
  let ok = false, why = validate ? '' : `  -> schema not loaded: ${id}`;
  if (validate) {
    ok = validate(record);
    if (!ok) why = '  -> ' + ajv.errorsText(validate.errors, { separator: ' | ' }).slice(0, 220);
  }
  const schemaPass = ok === (s.expect === 'valid');
  let pass = schemaPass;
  let binding = '';
  if (s.binding !== undefined && ok) {
    const problems = bindingProblems(record, s.blobs);
    const sound = problems.length === 0;
    pass = pass && sound === (s.binding === 'sound');
    binding = `  binding ${sound ? 'sound' : 'broken: ' + problems.join(', ')}`;
  }
  if (!pass) bad++;
  console.log(`${pass ? 'OK  ' : 'FAIL'} ${s.expect.padEnd(7)} ${s.file}${ok ? binding : why}`);
}
console.log(`\n${manifest.samples.length - bad}/${manifest.samples.length} samples behaved as expected`);
process.exit(bad ? 1 : 0);
