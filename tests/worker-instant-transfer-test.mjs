import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Per-destination instant transfer test ===\n');

const model = {
  meta: { name: 'instant-test', gridCellSizeUnits: 1 },
  control: { timeUnits: 100, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'inA', type: 'Entrance', name: 'InA', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [5] }, numPerArrival: 1 }, outputs: [{ to: 'qA' }] },
    { id: 'qA', type: 'Buffer', name: 'QA', position: { row: 0, col: 1 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'stA', groupSize: 1 }] },
    { id: 'stA', type: 'WorkStation', name: 'StA', position: { row: 0, col: 50 }, workingTime: { dist: 'Fixed', params: [1] }, worker: 'w1', useWorkerRate: true, outputs: [{ to: 'doneA' }] },
    { id: 'doneA', type: 'Buffer', name: 'DoneA', position: { row: 0, col: 51 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'inB', type: 'Entrance', name: 'InB', position: { row: 5, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [5] }, numPerArrival: 1 }, outputs: [{ to: 'qB' }] },
    { id: 'qB', type: 'Buffer', name: 'QB', position: { row: 5, col: 1 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'stB', groupSize: 1 }] },
    { id: 'stB', type: 'WorkStation', name: 'StB', position: { row: 5, col: 50 }, workingTime: { dist: 'Fixed', params: [1] }, worker: 'w1', useWorkerRate: true, outputs: [{ to: 'doneB' }] },
    { id: 'doneB', type: 'Buffer', name: 'DoneB', position: { row: 5, col: 51 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'w1', type: 'WorkerResource', name: 'Worker1', position: { row: 0, col: 50 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [1] },
      destinations: [{ to: 'stA', instant: true }, { to: 'stB', instant: false }] },
  ],
};

const result = runSimulations(model);
const trace = result.animationTrace['Worker1'][0];
const toA = trace.filter((s) => s.toElementId === 'stA' && s.state === 'traveling');
const toB = trace.filter((s) => s.toElementId === 'stB' && s.state === 'traveling');

check('At least one real trip recorded to each destination', toA.length > 0 && toB.length > 0);
check('Every trip to the instant destination (StA) takes exactly 0 time', toA.every((s) => s.end - s.start === 0));
check('At least one trip to the normal destination (StB) takes real, nonzero time', toB.some((s) => s.end - s.start > 0));
check('The real (nonzero) StB trips take exactly the expected time (distance 5 / speed 5 = 1.0)', toB.filter((s) => s.end - s.start > 0).every((s) => Math.abs((s.end - s.start) - 1.0) < 1e-9));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
