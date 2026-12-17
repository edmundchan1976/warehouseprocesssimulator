// The sample picker lists every model in models/ exactly once, and each one
// loads and passes the import check.
import { readdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { ALL_SAMPLES, SAMPLE_GROUPS } from '../samples.mjs';
import { checkImportedModel } from '../model.mjs';

let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const onDisk = readdirSync(path.join(root, 'models')).filter((f) => f.endsWith('.json')).map((f) => `models/${f}`).sort();
const listed = ALL_SAMPLES.map((s) => s.file);

check('every model file is in the picker', onDisk.every((f) => listed.includes(f)));
check('every picker entry has a model file', listed.every((f) => onDisk.includes(f)));
check('no sample listed twice', new Set(listed).size === listed.length);
check('every sample has a title and description', ALL_SAMPLES.every((s) => s.title && s.description));
check('every group has a title', SAMPLE_GROUPS.every((g) => g.title && g.samples.length));
for (const s of ALL_SAMPLES) {
  const m = JSON.parse(readFileSync(path.join(root, s.file), 'utf8'));
  check(`${s.file} passes the import check`, checkImportedModel(m).ok);
}

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
