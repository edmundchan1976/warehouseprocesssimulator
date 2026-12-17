import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Worker Resource: carry batch between two Buffers ===\n');

const model = {
  meta: { name: 'carry-test', gridCellSizeUnits: 1 },
  control: { timeUnits: 100, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'Incoming', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [4] }, numPerArrival: 1 },
      outputs: [{ to: 'inspected' }] },
    { id: 'inspected', type: 'Buffer', name: 'Inspected Cartons', position: { row: 0, col: 5 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'storage', groupSize: 3 }] },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 0, col: 15 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'carrier', type: 'WorkerResource', name: 'Carrier', position: { row: 0, col: 5 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [1] },
      destinations: [{ to: 'inspected' }] },
  ],
};

const result = runSimulations(model);
const inspected = result.overallMeans['Inspected Cartons'];
const storage = result.overallMeans['Storage'];

check('Conservation: everything picked up from Inspected ends up in Storage (nothing lost)', inspected.objectsLeaving === storage.finalInventory);
check('Edge volume EXACTLY matches objectsLeaving, not double-counted (regression check for a real bug found during development)', result.edgeVolumes['inspected->storage'] === inspected.objectsLeaving);
check('Carrier actually did real carrying tasks', result.overallMeans['Carrier'].tasksStarted > 0);

console.log('\n=== End-of-run flush: worker mid-carry when simulation ends ===\n');
const flushModel = {
  meta: { name: 'flush-test', gridCellSizeUnits: 1 },
  control: { timeUnits: 10, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'source', type: 'Buffer', name: 'Source', position: { row: 0, col: 0 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [1] },
      outputs: [{ to: 'dest', groupSize: 1 }] },
    { id: 'dest', type: 'Buffer', name: 'Dest', position: { row: 0, col: 100 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'mover', type: 'WorkerResource', name: 'Mover', position: { row: 0, col: 0 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [1] },
      destinations: [{ to: 'source' }] },
  ],
};
const flushResult = runSimulations(flushModel);
const mover = flushResult.overallMeans['Mover'];
console.log('Mover:', JSON.stringify(mover));
check('Worker mid-carry when the run ends is credited with the full elapsed time (fractionTimeTraveling = 1.0)', Math.abs(mover.fractionTimeTraveling - 1.0) < 1e-9);
check('Dest received nothing yet (the carry genuinely did not finish within the run)', flushResult.overallMeans['Dest'].finalInventory === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
