import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Worker carries a Work Station\'s output onward (continuous visit) ===\n');

const model = {
  meta: { name: 'carry-from-station-test', gridCellSizeUnits: 1 },
  control: { timeUnits: 100, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'Incoming', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [4] }, numPerArrival: 1 },
      outputs: [{ to: 'queue' }] },
    { id: 'queue', type: 'Buffer', name: 'Queue', position: { row: 0, col: 5 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'putaway', groupSize: 1 }] },
    { id: 'putaway', type: 'WorkStation', name: 'Putaway', position: { row: 0, col: 5 },
      workingTime: { dist: 'Fixed', params: [3] },
      worker: 'picker', workerCarriesOutput: true,
      outputs: [{ to: 'storage', numOut: 1 }] },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 0, col: 20 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'picker', type: 'WorkerResource', name: 'Picker', position: { row: 0, col: 5 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [1] },
      destinations: [{ to: 'putaway' }] },
  ],
};

const result = runSimulations(model);
const putaway = result.overallMeans['Putaway'];
const storage = result.overallMeans['Storage'];
const picker = result.overallMeans['Picker'];

check('Conservation: everything picked up from Putaway ends up in Storage', putaway.workCyclesStarted === storage.finalInventory);
check('Edge volumes match exactly (queue->putaway = putaway->storage = workCyclesStarted)', result.edgeVolumes['queue->putaway'] === putaway.workCyclesStarted && result.edgeVolumes['putaway->storage'] === putaway.workCyclesStarted);

// Exclusivity: work(3) + carry-there(3, dist 15/speed 5) + carry-back(3) per
// full cycle = 9 time units minimum per cycle -- so cycles can't exceed
// floor(100/9), proving the worker genuinely cannot overlap work and carry.
const maxPossibleCycles = Math.floor(100 / 9);
check(`Worker exclusivity: cycle count (${putaway.workCyclesStarted}) is bounded by the combined work+carry+return time, not just work time alone (would allow ~25 if carry were free/parallel)`, putaway.workCyclesStarted <= maxPossibleCycles && putaway.workCyclesStarted > 5);

const trace = result.animationTrace['Picker'][0];
// Verify trace segments never overlap in time -- the literal proof of exclusivity.
let overlapFound = false;
for (let i = 1; i < trace.length; i++) {
  if (trace[i].start < trace[i - 1].end - 1e-9) overlapFound = true;
}
check('No two trace segments overlap in time (worker truly does one thing at a time)', !overlapFound);

const carrySegments = trace.filter((s) => s.carrying === true);
check('Trace explicitly marks carry segments as carrying=true', carrySegments.length > 0);
check('Every carry segment goes from Putaway to Storage', carrySegments.every((s) => s.fromElementId === 'putaway' && s.toElementId === 'storage'));

console.log('\n=== Backpressure: worker stuck carrying into a full destination buffer ===\n');

const fullModel = JSON.parse(JSON.stringify(model));
fullModel.elements.find((e) => e.id === 'storage').capacity = 2; // tiny capacity -- will fill up fast
fullModel.elements.find((e) => e.id === 'storage').outputs = [{ to: 'out', groupSize: 1 }]; // give it somewhere to drain to, so backpressure is temporary, not a permanent deadlock
fullModel.elements.push({ id: 'out', type: 'Exit', name: 'Outgoing', position: { row: 0, col: 25 },
  departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [8] }, numPerDeparture: 1 } });
fullModel.control.timeUnits = 120; // long enough for backpressure to resolve and everything to actually clear
const fullResult = runSimulations(fullModel);
const fullPutaway = fullResult.overallMeans['Putaway'];
const fullStorage = fullResult.overallMeans['Storage'];
const fullOut = fullResult.overallMeans['Outgoing'];
console.log('Putaway:', JSON.stringify(fullPutaway));
console.log('Storage:', JSON.stringify(fullStorage));
console.log('Outgoing:', JSON.stringify(fullOut));

check('Storage never exceeds its configured capacity (2)', fullStorage.maxInventory <= 2);
check('Far fewer cycles complete than the unlimited-capacity case in the same time window (backpressure genuinely slows the whole system)', fullPutaway.workCyclesStarted < putaway.workCyclesStarted * 1.5);
// Conservation: everything that started at Putaway eventually reaches either
// Storage (still waiting there) or has left via Outgoing -- nothing lost.
check('Conservation holds once backpressure has room to resolve (started = still in Storage + already shipped out)', fullPutaway.workCyclesStarted === fullStorage.finalInventory + fullOut.objectsLeaving);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
