import { runSimulations } from '../engine.mjs';

// Exactly one arrival, one task, so we see exactly one trip -- isolates the
// travel-time formula from any queueing/repeat-trip complexity.
const model = {
  meta: { name: 'travel-time-formula', gridCellSizeUnits: 1 },
  control: { timeUnits: 100, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'incoming', type: 'Entrance', name: 'Incoming', position: { row: 0, col: 0 },
      arrival: { mode: 'schedule', schedule: [{ time: 0, quantity: 1 }] },
      outputs: [{ to: 'inqueue' }] },
    { id: 'inqueue', type: 'Buffer', name: 'InQueue', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'picking', groupSize: 1 }] },
    { id: 'picking', type: 'WorkStation', name: 'Picking', position: { row: 0, col: 10 },
      workingTime: { dist: 'Fixed', params: [999] },
      worker: 'picker1', useWorkerRate: true,
      outputs: [{ to: 'storage', numOut: 1 }] },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 0, col: 11 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'picker1', type: 'WorkerResource', name: 'Picker 1', position: { row: 0, col: 0 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [3] },
      destinations: [{ to: 'picking' }] },
  ],
};

const result = runSimulations(model);
const T = model.control.timeUnits;

const expectedDistance = 10;
const expectedTravelTime = expectedDistance / 5;
const expectedServiceTime = 3;

console.log('=== Worker Resource travel-time formula test ===\n');
console.log(`Distance: 10 units, speed: 5 units/time -> expected travel time: ${expectedTravelTime}`);

const picker = result.overallMeans['Picker 1'];
const actualTravelTime = picker.fractionTimeTraveling * T;
const actualBusyTime = picker.fractionTimeWorking * T;

console.log(`Actual travel time: ${actualTravelTime.toFixed(4)} (expected exactly ${expectedTravelTime})`);
const pass1 = Math.abs(actualTravelTime - expectedTravelTime) < 1e-9;
console.log(pass1 ? 'PASS' : 'FAIL');

console.log(`Actual working time: ${actualBusyTime.toFixed(4)} (expected exactly ${expectedServiceTime})`);
const pass2 = Math.abs(actualBusyTime - expectedServiceTime) < 1e-9;
console.log(pass2 ? 'PASS' : 'FAIL');

console.log(`Picking workCyclesStarted: ${result.overallMeans['Picking'].workCyclesStarted} (expected exactly 1)`);
const pass3 = result.overallMeans['Picking'].workCyclesStarted === 1;
console.log(pass3 ? 'PASS' : 'FAIL');

console.log(`Storage finalInventory: ${result.overallMeans['Storage'].finalInventory} (expected exactly 1)`);
const pass4 = result.overallMeans['Storage'].finalInventory === 1;
console.log(pass4 ? 'PASS' : 'FAIL');

console.log((pass1 && pass2 && pass3 && pass4) ? '\nAll checks passed.' : '\nSome checks failed.');
