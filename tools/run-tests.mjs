// tools/run-tests.mjs -- runs every tests/*.mjs file and reports a summary.
//   node tools/run-tests.mjs        (or: npm test)
import { spawnSync } from 'child_process';
import { readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.mjs')).sort();
const failed = [];
for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(root, 'tests', f)], { encoding: 'utf8', cwd: root });
  if (r.status === 0) { process.stdout.write('.'); continue; }
  process.stdout.write('F');
  failed.push({ f, out: `${r.stdout || ''}${r.stderr || ''}`.split('\n').filter((l) => /FAIL|Error/.test(l)).slice(0, 8).join('\n') });
}
console.log(`\n${files.length - failed.length}/${files.length} test files passed.`);
for (const x of failed) console.log(`\n--- ${x.f}\n${x.out}`);
process.exit(failed.length ? 1 : 0);
