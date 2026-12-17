import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Conveyor: Option A parallel-independent behavior, capacity, FIFO exit ===\n');
const model = {
  meta: {}, control: { timeUnits: 30, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [2] }, numPerArrival: 1 }, outputs: [{ to: 'conv' }] },
    { id: 'conv', type: 'Conveyor', name: 'Conv', position: { row: 0, col: 1 },
      capacity: 3, processingTime: { dist: 'Fixed', params: [10] }, outputs: [{ to: 'out' }] },
    { id: 'out', type: 'Buffer', name: 'Out', position: { row: 0, col: 2 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};
const r = runSimulations(model);
const finished = r.itemLog.filter((e) => e.endTime != null);

check('Every item that entered is accounted for in the log (no items silently lost)', r.itemLog.length === r.overallMeans['In'].objectsEntering);
check('Items 1-3 each take exactly their own processing time (10), independently, not as a batch', finished.slice(0, 3).every((e) => e.duration === 10));
check('Items exit in strict FIFO order matching their entry order (no overtaking)', JSON.stringify(finished.map((e) => e.itemId)) === JSON.stringify([1, 2, 3, 4, 5, 6]));
check('Item 1 (enters t=2) exits at exactly t=12, matching the worked example', finished[0].startTime === 2 && finished[0].endTime === 12);
check('Item 4 is correctly delayed to t=12 (capacity=3 was full until item 1 exited), not admitted at its raw arrival slot', finished[3].startTime === 12);
check('Arrivals that found the conveyor full were correctly rejected, not silently queued', r.rejectionLog.some((rej) => rej.time === 8) && r.rejectionLog.some((rej) => rej.time === 10));

const stats = r.overallMeans['Conv'];
check('objectsLeaving matches the number of finished items (6)', stats.objectsLeaving === 6);
check('meanCycleTime matches the configured processing time exactly (10)', stats.meanCycleTime === 10);
check('maxInventory never exceeds the configured capacity (3)', stats.maxInventory === 3);
check('finalInventory matches the 3 items still mid-transit when the run ends', stats.finalInventory === 3);
check('meanInventory matches the hand-calculated time-weighted average exactly (2.6) -- catches the "final segment never flushed" bug found and fixed during validation', Math.abs(stats.meanInventory - 2.6) < 1e-9);

console.log('\n=== Conveyor: dead end (no configured output) ===\n');
const deadEndModel = {
  meta: {}, control: { timeUnits: 15, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [2] }, numPerArrival: 1 }, outputs: [{ to: 'conv' }] },
    { id: 'conv', type: 'Conveyor', name: 'Conv', position: { row: 0, col: 1 },
      capacity: 5, processingTime: { dist: 'Fixed', params: [10] }, outputs: [] },
  ],
};
const deadEndResult = runSimulations(deadEndModel);
const deFinished = deadEndResult.itemLog.filter((e) => e.endTime != null);
const deUnfinished = deadEndResult.itemLog.filter((e) => e.endTime == null);
check('Items that reached their own readyAt are correctly marked Completed at a dead-end conveyor', deFinished.length === 2 && deFinished.every((e) => e.exitName === 'Conv'));
check('Items still mid-transit (haven\'t reached readyAt yet) are correctly still-in-progress, NOT prematurely completed', deUnfinished.length === 5 && deUnfinished.every((e) => e.location === 'Conv'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
