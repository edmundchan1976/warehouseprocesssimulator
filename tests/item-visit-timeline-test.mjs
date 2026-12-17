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

console.log('=== Item visit timeline test: receiving-dock example ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);
console.log(JSON.stringify(result.itemLog[0], null, 2));

const finished = result.itemLog.filter((e) => e.endTime != null);
check('Every finished item has a visits array', finished.every((e) => Array.isArray(e.visits)));
check('Every finished item visits exactly the model\'s 3 intermediate stops (Queue, Putaway, Storage)', finished.every((e) => e.visits.length === 3 && e.visits.map((v) => v.element).join(',') === 'Queue,Putaway,Storage'));
check('Every visit in a finished item\'s timeline is fully closed (no null leave times)', finished.every((e) => e.visits.every((v) => v.leave != null)));

check('Visit timeline is perfectly continuous (each leave = next arrive, no gaps or overlaps)', finished.every((e) => e.visits.every((v, i) => i === 0 || v.arrive === e.visits[i - 1].leave)));

check('First visit\'s arrival time matches the item\'s overall startTime', finished.every((e) => e.visits[0].arrive === e.startTime));
check('Last visit\'s leave time matches the item\'s overall endTime', finished.every((e) => e.visits[e.visits.length - 1].leave === e.endTime));

check('Sum of every visit\'s duration equals the item\'s overall duration', finished.every((e) => {
  const sum = e.visits.reduce((s, v) => s + (v.leave - v.arrive), 0);
  return Math.abs(sum - e.duration) < 1e-9;
}));

console.log('\n=== Item visit timeline test: unfinished items ===\n');
const unfinished = result.itemLog.filter((e) => e.endTime == null);
console.log(JSON.stringify(unfinished[0], null, 2));
check('Unfinished items have a visits array too', unfinished.every((e) => Array.isArray(e.visits) && e.visits.length > 0));
check('Unfinished items\' last visit is still open (null leave)', unfinished.every((e) => e.visits[e.visits.length - 1].leave === null));
check('Unfinished items\' last visit element matches their reported location (ignoring the intentional "(being processed)" suffix)', unfinished.every((e) => e.visits[e.visits.length - 1].element === e.location.replace(' (being processed)', '')));

console.log('\n=== Item visit timeline test: worker-carried journey ===\n');
const carryModel = JSON.parse(readFileSync(path.join(__dirname, '../models/worker-carries-cartons.json'), 'utf8'));
const carryResult = runSimulations(carryModel);
const carryFinished = carryResult.itemLog.filter((e) => e.endTime != null);
console.log(JSON.stringify(carryFinished[0], null, 2));
check('A worker-carried item\'s timeline includes an explicit "carried by" leg, not a silent gap', carryFinished.every((e) => e.visits.some((v) => v.element.startsWith('carried by'))));
check('Worker-carried items also have a perfectly continuous timeline', carryFinished.every((e) => e.visits.every((v, i) => i === 0 || v.arrive === e.visits[i - 1].leave)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
