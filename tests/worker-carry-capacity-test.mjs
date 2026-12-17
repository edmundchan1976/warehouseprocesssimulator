import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== carryCapacity test: buffer-carry mechanism ===\n');
const model1 = {
  meta: {}, control: { timeUnits: 100, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 1 }, outputs: [{ to: 'buf' }] },
    { id: 'buf', type: 'Buffer', name: 'Buf', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'out', groupSize: 5 }] },
    { id: 'out', type: 'Buffer', name: 'Out', position: { row: 0, col: 2 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'w', type: 'WorkerResource', name: 'W', position: { row: 0, col: 1 },
      count: 1, speed: 100, serviceTime: { dist: 'Fixed', params: [1] }, carryCapacity: 2,
      destinations: [{ to: 'buf', instant: false }] },
  ],
};
const r1 = runSimulations(model1);
const carryStarts = {};
r1.itemLog.forEach((e) => {
  const v = (e.visits || []).find((v) => v.element.startsWith('carried by'));
  if (v) carryStarts[v.arrive] = (carryStarts[v.arrive] || 0) + 1;
});
const groupSizes = Object.values(carryStarts);
check('At least some trips occurred', groupSizes.length > 5);
check('No single trip ever carries more than carryCapacity (2), even though the buffer groupSize is configured at 5', Math.max(...groupSizes) === 2);
check('Most trips actually carry the full capped amount (2), not less', groupSizes.filter((g) => g === 2).length > groupSizes.length * 0.8);

console.log('\n=== carryCapacity test: station-output-carry mechanism, with leftover blocking ===\n');
const model2 = {
  meta: {}, control: { timeUnits: 50, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 4 }, outputs: [{ to: 'q' }] },
    { id: 'q', type: 'Buffer', name: 'Q', position: { row: 0, col: 1 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'ws', groupSize: 4 }] },
    { id: 'ws', type: 'WorkStation', name: 'WS', position: { row: 0, col: 2 },
      workingTime: { dist: 'Fixed', params: [1] }, outputs: [{ to: 'store', numOut: 4 }],
      worker: 'w2', useWorkerRate: true, workerCarriesOutput: true },
    { id: 'store', type: 'Buffer', name: 'Store', position: { row: 0, col: 3 }, capacity: 1, initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'w2', type: 'WorkerResource', name: 'W2', position: { row: 0, col: 2 },
      count: 1, speed: 100, serviceTime: { dist: 'Fixed', params: [1] }, carryCapacity: 1,
      destinations: [{ to: 'ws', instant: false }, { to: 'store', instant: false }] },
  ],
};
const r2 = runSimulations(model2);
check('Store never exceeds its own capacity (1), even though the station tries to output 4 at once', r2.overallMeans['Store'].finalInventory <= 1 && r2.overallMeans['Store'].maxInventory <= 1);
check('The station is genuinely blocked most of the time, since only 1 of every 4 units produced can actually leave with the worker per trip', r2.overallMeans['WS'].fractionTimeBlocked > 0.5);

console.log('\n=== carryCapacity test: default (unset) preserves exact prior behavior ===\n');
const model3 = JSON.parse(JSON.stringify(model1));
delete model3.elements.find((e) => e.id === 'w').carryCapacity;
const r3 = runSimulations(model3);
const carryStarts3 = {};
r3.itemLog.forEach((e) => {
  const v = (e.visits || []).find((v) => v.element.startsWith('carried by'));
  if (v) carryStarts3[v.arrive] = (carryStarts3[v.arrive] || 0) + 1;
});
check('With carryCapacity unset, the worker carries the full buffer groupSize (5) per trip, unaffected', Math.max(...Object.values(carryStarts3)) === 5);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
