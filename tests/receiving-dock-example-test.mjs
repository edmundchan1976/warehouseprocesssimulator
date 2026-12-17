import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));

const result = runSimulations(model);

let pass = 0, fail = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label} -- got ${actual}, expected ${expected}`);
  if (ok) pass++; else fail++;
}

console.log('=== Receiving dock teaching example -- locking in the explained numbers ===\n');

const incoming = result.overallMeans['Incoming'];
const queue = result.overallMeans['Queue'];
const putaway = result.overallMeans['Putaway'];
const storage = result.overallMeans['Storage'];
const outgoing = result.overallMeans['Outgoing'];

check('Incoming objectsEntering', incoming.objectsEntering, 25);
check('Incoming serviceLevel', incoming.serviceLevel, 1);
check('Queue meanInventory', queue.meanInventory, 0);
check('Putaway workCyclesStarted', putaway.workCyclesStarted, 25);
check('Putaway fractionTimeWorking', putaway.fractionTimeWorking, 0.72);
check('Putaway fractionTimeBlocked', putaway.fractionTimeBlocked, 0);
// Exit is a zero-time sink (hand-calculated): arrivals every 4 => 25 enter; Putaway takes 3,
// so items 1..24 finish by t=99 and leave the instant they finish; item 25 starts at 100 (still
// in progress at T). Storage therefore never holds anything.
check('Storage finalInventory (sink drains instantly)', storage.finalInventory, 0);
check('Storage meanInventory', storage.meanInventory, 0);
check('Storage meanCycleTime (zero wait before the sink)', storage.meanCycleTime, 0);
check('Outgoing objectsLeaving', outgoing.objectsLeaving, 24);
check('Exit reports only objectsLeaving (no missed-departure / service-level stats for a sink)', Object.keys(outgoing).join(','), 'objectsLeaving');
check('Items conserved: entered = left + in progress at end', incoming.objectsEntering, outgoing.objectsLeaving + 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
