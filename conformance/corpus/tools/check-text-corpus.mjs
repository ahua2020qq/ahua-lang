// Dev check (not a gate implementation): compile spec/grammar/ahua-0.1.pegjs with Peggy
// and parse every text-corpus file. Valid files must parse; invalid files must be rejected.
// Needs peggy 5.x (5.1.1 is the version the grammar is written against). Run from anywhere:
//   node conformance/corpus/tools/check-text-corpus.mjs
// peggy installed elsewhere: NODE_PATH=<dir containing node_modules> node conformance/corpus/tools/check-text-corpus.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let peggy;
try { peggy = require('peggy'); } catch {
  console.error('peggy not found: npm install --no-save peggy@5.1.1, or set NODE_PATH to a node_modules that has it');
  process.exit(2);
}
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const corpus = path.join(here, '..', 'text');
const parser = peggy.generate(fs.readFileSync(path.join(here, '..', '..', '..', 'spec', 'grammar', 'ahua-0.1.pegjs'), 'utf8'), { cache: true });
let bad = 0;
const run = (sub, expect) => {
  const dir = path.join(corpus, sub);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ahua')).sort()) {
    let ok, where = '';
    try { parser.parse(fs.readFileSync(path.join(dir, f), 'utf8')); ok = true; } catch (e) { ok = false; where = ' -> ' + (e.location ? e.location.start.line + ':' + e.location.start.column : '?') + ' ' + String(e.message).slice(0, 100); }
    const pass = ok === (expect === 'valid');
    if (!pass) bad++;
    console.log(`${pass ? 'OK  ' : 'FAIL'} ${expect.padEnd(7)} ${sub}/${f}${ok ? '' : where}`);
  }
};
run('valid', 'valid');
run('invalid', 'invalid');
console.log(bad ? bad + ' mismatch(es)' : 'all text corpus files behaved as expected');
process.exit(bad ? 1 : 0);
