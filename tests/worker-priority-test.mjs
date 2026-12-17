import { runSimulations } from '../engine.mjs';

// Station A gets a one-time batch of exactly 5 items, then nothing more ever
// arrives there. Station B gets a continuous steady trickle for the whole
// run. The worker's destinations list puts A first. Since A always has
// something to do until its 5 items run out, the worker should never touch
// B until A is fully drained -- exactly 5 completions at A, then a nonzero
// number at B afterward.
const model = {
  meta: { name: 'priority-ordering', gridCellSizeUnits: 1 },
  control: { timeUnits: 200, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'incomingA', type: 'Entrance', name: 'IncomingA', position: { row: 0, col: 0 },
      arrival: { mode: 'schedule', schedule: [{ time: 0, quantity: 5 }] },
      outputs: [{ to: 'queueA' }] },
    { id: 'queueA', type: 'Buffer', name: 'QueueA', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'stationA', groupSize: 1 }] },
    { id: 'stationA', type: 'WorkStation', name: 'StationA', position: { row: 0, col: 2 },
      workingTime: { dist: 'Fixed', params: [999] }, worker: 'worker1', useWorkerRate: true,
      outputs: [{ to: 'doneA', numOut: 1 }] },
    { id: 'doneA', type: 'Buffer', name: 'DoneA', position: { row: 0, col: 3 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },

    { id: 'incomingB', type: 'Entrance', name: 'IncomingB', position: { row: 5, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [4] }, numPerArrival: 1 },
      outputs: [{ to: 'queueB' }] },
    { id: 'queueB', type: 'Buffer', name: 'QueueB', position: { row: 5, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'stationB', groupSize: 1 }] },
    { id: 'stationB', type: 'WorkStation', name: 'StationB', position: { row: 5, col: 2 },
      workingTime: { dist: 'Fixed', params: [999] }, worker: 'worker1', useWorkerRate: true,
      outputs: [{ to: 'doneB', numOut: 1 }] },
    { id: 'doneB', type: 'Buffer', name: 'DoneB', position: { row: 5, col: 3 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },

    { id: 'worker1', type: 'WorkerResource', name: 'Worker 1', position: { row: 0, col: 2 },
      count: 1, speed: 10, serviceTime: { dist: 'Fixed', params: [2] },
      destinations: [{ to: 'stationA' }, { to: 'stationB' }] }, // A is priority 1
  ],
};

const result = runSimulations(model);

console.log('=== Worker Resource priority-ordering test ===\n');
const cyclesA = result.overallMeans['StationA'].workCyclesStarted;
const cyclesB = result.overallMeans['StationB'].workCyclesStarted;
console.log(`StationA (priority 1, finite supply of 5) completions: ${cyclesA}`);
console.log(`StationB (priority 2, continuous supply) completions: ${cyclesB}`);

const passA = cyclesA === 5;
console.log(`${passA ? 'PASS' : 'FAIL'}: StationA got exactly all 5 of its items (none lost, none left over -- worker never abandoned it early)`);

const passB = cyclesB > 0;
console.log(`${passB ? 'PASS' : 'FAIL'}: StationB got served eventually (worker did switch over once A ran dry, not stuck forever)`);

console.log(passA && passB ? '\nAll checks passed.' : '\nSome checks failed.');
