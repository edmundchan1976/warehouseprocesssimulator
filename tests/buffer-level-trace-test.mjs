import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Buffer level trace test ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);

check('bufferLevelTraces exists and has an entry for every Buffer', result.bufferLevelTraces['Queue'] && result.bufferLevelTraces['Storage']);

const storageTrace = result.bufferLevelTraces['Storage'];
const last = storageTrace[storageTrace.length - 1];
check('Trace starts at level 0, t=0', storageTrace[0].t === 0 && storageTrace[0].level === 0);
check('Final trace entry level matches the already-validated finalInventory (9) exactly', last.level === result.overallMeans['Storage'].finalInventory);
check('Final trace entry time matches the model timeUnits (100)', last.t === model.control.timeUnits);
check('Trace is chronologically ordered', storageTrace.every((e, i) => i === 0 || e.t >= storageTrace[i - 1].t));
check('Levels only ever move by whole units (no fractional items)', storageTrace.every((e) => Number.isInteger(e.level)));

const maxInTrace = Math.max(...storageTrace.map((e) => e.level));
check('Max level in trace matches already-validated maxInventory exactly', maxInTrace === result.overallMeans['Storage'].maxInventory);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
