import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { buildWorkerActivityLog } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Worker activity log: station-based worker ===\n');
const model1 = JSON.parse(readFileSync(path.join(__dirname, '../models/receiving-dock-with-worker.json'), 'utf8'));
const result1 = runSimulations(model1);
const log1 = buildWorkerActivityLog(model1, result1);
console.log(log1.slice(0, 6).map((e) => `t=${e.start.toFixed(1)}-${e.end.toFixed(1)}  ${e.worker}: ${e.action}`).join('\n'));

check('Log is chronologically sorted', log1.every((e, i) => i === 0 || e.start >= log1[i - 1].start));
check('Log mentions working at Putaway', log1.some((e) => e.action.includes('Working at Putaway')));
check('Log mentions working at Quality Check (genuine alternation)', log1.some((e) => e.action.includes('Working at Quality Check')));
check('Log mentions traveling', log1.some((e) => e.action.startsWith('Traveling to')));
check('No entry incorrectly says "Carrying" in a model with no buffer-carry destinations', !log1.some((e) => e.action.includes('Carrying')));

console.log('\n=== Worker activity log: buffer-carrying worker ===\n');
const model2 = JSON.parse(readFileSync(path.join(__dirname, '../models/worker-carries-cartons.json'), 'utf8'));
const result2 = runSimulations(model2);
const log2 = buildWorkerActivityLog(model2, result2);
console.log(log2.slice(0, 6).map((e) => `t=${e.start.toFixed(1)}-${e.end.toFixed(1)}  ${e.worker}: ${e.action}`).join('\n'));

check('Log explicitly distinguishes carrying from empty travel', log2.some((e) => e.action.includes('Carrying a batch from Inspected Cartons to Storage')));
check('Every logged entry has readable element names, not raw ids', !log2.some((e) => e.action.includes('inspected') || e.action.includes('storage')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
