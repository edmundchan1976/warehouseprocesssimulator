import { runSimulations } from '../engine.mjs';

// Model A: a normal, already-validated Work Station with its own Fixed(3) rate.
const normalModel = {
  meta: { name: 'normal', gridCellSizeUnits: 1 },
  control: { timeUnits: 95, numSimulations: 1, seed: 7 },
  resources: [],
  elements: [
    { id: 'incoming', type: 'Entrance', name: 'Incoming', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [10] }, numPerArrival: 1 },
      outputs: [{ to: 'inqueue' }] },
    { id: 'inqueue', type: 'Buffer', name: 'InQueue', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'picking', groupSize: 1 }] },
    { id: 'picking', type: 'WorkStation', name: 'Picking', position: { row: 0, col: 2 },
      workingTime: { dist: 'Fixed', params: [3] },
      outputs: [{ to: 'storage', numOut: 1 }] },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 0, col: 3 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};

// Model B: identical topology, but Picking is worker-driven by a WorkerResource
// standing at the exact same position (zero travel distance) with the same
// Fixed(3) service time -- should be numerically IDENTICAL to Model A.
const workerModel = JSON.parse(JSON.stringify(normalModel));
workerModel.meta.name = 'worker-driven';
workerModel.elements.find((e) => e.id === 'picking').worker = 'picker1';
workerModel.elements.find((e) => e.id === 'picking').useWorkerRate = true;
workerModel.elements.push({
  id: 'picker1', type: 'WorkerResource', name: 'Picker 1', position: { row: 0, col: 2 }, // same position as Picking
  count: 1, speed: 100, serviceTime: { dist: 'Fixed', params: [3] },
  destinations: [{ to: 'picking' }],
});

const resultNormal = runSimulations(normalModel);
const resultWorker = runSimulations(workerModel);

console.log('=== Worker Resource equivalence test (zero travel distance) ===\n');

const checks = [
  ['Incoming objectsEntering', resultNormal.overallMeans['Incoming'].objectsEntering, resultWorker.overallMeans['Incoming'].objectsEntering],
  ['Picking workCyclesStarted', resultNormal.overallMeans['Picking'].workCyclesStarted, resultWorker.overallMeans['Picking'].workCyclesStarted],
  ['Storage finalInventory', resultNormal.overallMeans['Storage'].finalInventory, resultWorker.overallMeans['Storage'].finalInventory],
  ['Storage meanInventory', resultNormal.overallMeans['Storage'].meanInventory, resultWorker.overallMeans['Storage'].meanInventory],
];

let allPass = true;
for (const [label, a, b] of checks) {
  const pass = Math.abs(a - b) < 1e-9;
  allPass = allPass && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${label} -- normal=${a}, worker-driven=${b}`);
}

// The worker itself should be busy exactly as much as Picking was in the normal model
const workerUtil = resultWorker.overallMeans['Picker 1'].fractionTimeWorking;
const stationUtil = resultNormal.overallMeans['Picking'].fractionTimeWorking;
const utilMatch = Math.abs(workerUtil - stationUtil) < 1e-9;
allPass = allPass && utilMatch;
console.log(`${utilMatch ? 'PASS' : 'FAIL'}: Worker fractionTimeWorking (${workerUtil.toFixed(4)}) matches station's own fractionTimeWorking in the normal model (${stationUtil.toFixed(4)})`);

// This is the check that would have caught the busyTime bug: the
// worker-DRIVEN station's own fractionTimeWorking (not the worker's) must
// also equal the normal station's, since it's reporting on the same
// station-level "was I busy" concept, just via a different code path.
const workerDrivenStationUtil = resultWorker.overallMeans['Picking'].fractionTimeWorking;
const stationOwnUtilMatch = Math.abs(workerDrivenStationUtil - stationUtil) < 1e-9;
allPass = allPass && stationOwnUtilMatch;
console.log(`${stationOwnUtilMatch ? 'PASS' : 'FAIL'}: The worker-driven station's OWN fractionTimeWorking (${workerDrivenStationUtil.toFixed(4)}) also matches (${stationUtil.toFixed(4)})`);

console.log(`\nWorker traveled ${(resultWorker.overallMeans['Picker 1'].fractionTimeTraveling * 100).toFixed(2)}% of the time (should be ~0%, zero distance)`);
const travelOk = Math.abs(resultWorker.overallMeans['Picker 1'].fractionTimeTraveling) < 1e-9;
allPass = allPass && travelOk;
console.log(travelOk ? 'PASS' : 'FAIL');

console.log(allPass ? '\nAll checks passed.' : '\nSome checks failed.');
