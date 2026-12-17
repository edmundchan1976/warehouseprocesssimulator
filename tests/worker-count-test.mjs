import { runSimulations } from '../engine.mjs';

function buildModel(count) {
  return {
    meta: { name: `count-${count}`, gridCellSizeUnits: 1 },
    control: { timeUnits: 200, numSimulations: 30, seed: 4 },
    resources: [],
    elements: [
      { id: 'inA', type: 'Entrance', name: 'InA', position: { row: 0, col: 0 },
        arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [3] }, numPerArrival: 1 },
        outputs: [{ to: 'qA' }] },
      { id: 'qA', type: 'Buffer', name: 'QA', position: { row: 0, col: 1 },
        capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'stA', groupSize: 1 }] },
      { id: 'stA', type: 'WorkStation', name: 'StA', position: { row: 0, col: 2 },
        workingTime: { dist: 'Fixed', params: [999] }, worker: 'w1', useWorkerRate: true,
        outputs: [{ to: 'doneA', numOut: 1 }] },
      { id: 'doneA', type: 'Buffer', name: 'DoneA', position: { row: 0, col: 3 },
        capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },

      { id: 'inB', type: 'Entrance', name: 'InB', position: { row: 20, col: 0 },
        arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [3] }, numPerArrival: 1 },
        outputs: [{ to: 'qB' }] },
      { id: 'qB', type: 'Buffer', name: 'QB', position: { row: 20, col: 1 },
        capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'stB', groupSize: 1 }] },
      { id: 'stB', type: 'WorkStation', name: 'StB', position: { row: 20, col: 2 },
        workingTime: { dist: 'Fixed', params: [999] }, worker: 'w1', useWorkerRate: true,
        outputs: [{ to: 'doneB', numOut: 1 }] },
      { id: 'doneB', type: 'Buffer', name: 'DoneB', position: { row: 20, col: 3 },
        capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },

      { id: 'w1', type: 'WorkerResource', name: 'Worker Pool', position: { row: 10, col: 2 },
        count, speed: 50, serviceTime: { dist: 'Fixed', params: [2] },
        destinations: [{ to: 'stA' }, { to: 'stB' }] },
    ],
  };
}

console.log('=== Worker Resource independent-instances test ===\n');

const result1 = runSimulations(buildModel(1));
const result2 = runSimulations(buildModel(2));

const a1 = result1.overallMeans['StA'].workCyclesStarted, b1 = result1.overallMeans['StB'].workCyclesStarted;
const a2 = result2.overallMeans['StA'].workCyclesStarted, b2 = result2.overallMeans['StB'].workCyclesStarted;

console.log(`count=1: StA=${a1.toFixed(1)} cycles, StB=${b1.toFixed(1)} cycles, total=${(a1 + b1).toFixed(1)}`);
console.log(`count=2: StA=${a2.toFixed(1)} cycles, StB=${b2.toFixed(1)} cycles, total=${(a2 + b2).toFixed(1)}`);

// With 1 worker and 2 equally-demanding far-apart stations, one station
// should be starved relative to the other (single worker can't be in two
// places -- expect a lopsided split, priority station dominating).
const lopsided1 = a1 > b1 * 1.5;
console.log(`${lopsided1 ? 'PASS' : 'FAIL'}: count=1 shows a lopsided split (priority station dominates, other is starved) -- StA=${a1.toFixed(1)} vs StB=${b1.toFixed(1)}`);

// With 2 independent workers, both stations should be roughly equally and
// well served -- this is the key check that count>1 isn't just a number
// with no effect: it should look qualitatively different from count=1.
const balanced2 = Math.abs(a2 - b2) / Math.max(a2, b2) < 0.25;
console.log(`${balanced2 ? 'PASS' : 'FAIL'}: count=2 shows a roughly balanced split (both stations well served in parallel) -- StA=${a2.toFixed(1)} vs StB=${b2.toFixed(1)}`);

const totalIncreased = (a2 + b2) > (a1 + b1) * 1.3;
console.log(`${totalIncreased ? 'PASS' : 'FAIL'}: total throughput with count=2 is substantially higher than count=1 (${(a1+b1).toFixed(1)} -> ${(a2+b2).toFixed(1)})`);

console.log((lopsided1 && balanced2 && totalIncreased) ? '\nAll checks passed.' : '\nSome checks failed.');
