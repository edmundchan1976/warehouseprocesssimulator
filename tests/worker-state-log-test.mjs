import { buildWorkerStateLogExportRows } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Worker state log test ===\n');
const model = {
  meta: { name: 'Warehouse model', gridCellSizeUnits: 1, unit: 'm', timeUnitLabel: 'minutes' },
  control: { timeUnits: 100, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'Incoming', position: { row: 1, col: 1 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [4] }, numPerArrival: 1 }, outputs: [{ to: 'queue' }] },
    { id: 'queue', type: 'Buffer', name: 'Queue', position: { row: 1, col: 3 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'putaway', groupSize: 1 }] },
    { id: 'putaway', type: 'WorkStation', name: 'Putaway', position: { row: 1, col: 5 },
      workingTime: { dist: 'Fixed', params: [3] }, resources: [], outputs: [{ to: 'storage', numOut: 1 }],
      worker: 'el1', useWorkerRate: true, workerCarriesOutput: true },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 1, col: 9 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'el1', type: 'WorkerResource', name: 'Worker resource 1', position: { row: 2, col: 4 },
      count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [5] },
      destinations: [{ to: 'putaway', instant: false }, { to: 'storage', instant: false }] },
  ],
};
const result = runSimulations(model);
const rows = buildWorkerStateLogExportRows(model, result, 'minutes');
console.log('Row count:', rows.length);
console.log(JSON.stringify(rows.slice(0, 5), null, 2));

const T = 100;
const byState = {};
rows.forEach((r) => { byState[r.State] = (byState[r.State] || 0) + r['Duration (min)']; });
const wStats = result.overallMeans['Worker resource 1'];

check('Total duration across all states sums to exactly the simulation time (100), rounding included', Math.abs(Object.values(byState).reduce((a, b) => a + b, 0) - T) < 0.5);
check('Working fraction matches the engine\'s own fractionTimeWorking closely (rounded to 2dp per row)', Math.abs(byState['working'] / T - wStats.fractionTimeWorking) < 0.001);
check('Idle fraction matches the engine\'s own fractionTimeIdle exactly', Math.abs((byState['idle'] || 0) / T - wStats.fractionTimeIdle) < 0.001);
check('Traveling (carrying + empty) fraction matches the engine\'s own fractionTimeTraveling closely', Math.abs(((byState['carrying'] || 0) + (byState['traveling (empty)'] || 0)) / T - wStats.fractionTimeTraveling) < 0.001);
check('Every state category that appears is one of the four expected labels', rows.every((r) => ['working', 'carrying', 'traveling (empty)', 'idle'].includes(r.State)));
check('Rows are chronologically ordered per worker', rows.every((r, i) => i === 0 || r.Worker !== rows[i - 1].Worker || r['Start (min)'] >= rows[i - 1]['Start (min)']));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
