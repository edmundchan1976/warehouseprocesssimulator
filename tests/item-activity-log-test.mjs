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

console.log('=== Item activity log: hand-calculable case (Entrance -> Buffer -> WorkStation -> Buffer -> Exit) ===\n');

const simpleModel = {
  meta: {}, control: { timeUnits: 20, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'schedule', schedule: [{ time: 1, quantity: 1 }, { time: 5, quantity: 1 }] },
      outputs: [{ to: 'buf1' }] },
    { id: 'buf1', type: 'Buffer', name: 'Buf1', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'ws', groupSize: 1 }] },
    { id: 'ws', type: 'WorkStation', name: 'WS', position: { row: 0, col: 2 },
      workingTime: { dist: 'Fixed', params: [1] }, outputs: [{ to: 'buf2', numOut: 1 }] },
    { id: 'buf2', type: 'Buffer', name: 'Buf2', position: { row: 0, col: 3 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'out', groupSize: 1 }] },
    { id: 'out', type: 'Exit', name: 'Out', position: { row: 0, col: 4 },
      departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [1] }, numPerDeparture: 1 } },
  ],
};
const simpleResult = runSimulations(simpleModel);
console.log(JSON.stringify(simpleResult.itemLog, null, 2));

check('Exactly 2 items logged (both arrivals made it through)', simpleResult.itemLog.length === 2);
check('Item 1: started at t=1 (its arrival time), exactly', simpleResult.itemLog[0].itemId === 1 && simpleResult.itemLog[0].startTime === 1);
check('Item 1: ended at t=2 (1 min processing, everything else instant)', simpleResult.itemLog[0].endTime === 2);
check('Item 1: duration = 1, exactly matching the Work Station Fixed(1) processing time', simpleResult.itemLog[0].duration === 1);
check('Item 2: started at t=5, ended at t=6, duration 1', simpleResult.itemLog[1].startTime === 5 && simpleResult.itemLog[1].endTime === 6 && simpleResult.itemLog[1].duration === 1);
check('Items are numbered sequentially starting at 1', simpleResult.itemLog[0].itemId === 1 && simpleResult.itemLog[1].itemId === 2);

console.log('\n=== Item activity log: receiving-dock example (already independently validated) ===\n');
const dockModel = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const dockResult = runSimulations(dockModel);

const finishedItems = dockResult.itemLog.filter((e) => e.endTime != null);
const unfinishedItems = dockResult.itemLog.filter((e) => e.endTime == null);

check('Finished-item count exactly matches Outgoing.objectsLeaving (24)', finishedItems.length === dockResult.overallMeans['Outgoing'].objectsLeaving);
check('Unfinished items are also logged (not silently dropped), matching Storage\'s leftover backlog', unfinishedItems.length > 0);
check('Every unfinished item has null endTime/duration and a reported location', unfinishedItems.every((e) => e.endTime === null && e.duration === null && typeof e.location === 'string'));
check('Every finished item has a positive duration', finishedItems.every((e) => e.duration > 0));
check('Log is sorted by item id (item 1, item 2, item 3...)', dockResult.itemLog.every((e, i) => i === 0 || e.itemId > dockResult.itemLog[i - 1].itemId));

const durations = finishedItems.map((e) => e.duration);
const monotonicallyIncreasing = durations.every((d, i) => i === 0 || d >= durations[i - 1]);
check('Durations increase over time (finished items only), matching the already-explained growing-backlog story', monotonicallyIncreasing);

const avgDuration = durations.reduce((s, d) => s + d, 0) / durations.length;
check(`Average finished-item duration (${avgDuration.toFixed(1)}) = Putaway C/T (3): zero wait at Queue and zero at the sink`, Math.abs(avgDuration - 3) < 0.01);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
