import { buildModelReferenceExportRows } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Model reference export test ===\n');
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
const rows = buildModelReferenceExportRows(model);
console.log(JSON.stringify(rows, null, 2));

check('One row per model element', rows.length === model.elements.length);
check('Flow order matches the model\'s own element order', rows.every((r, i) => r['Flow order'] === i + 1));
check('Every element\'s Type is correctly reported', rows.map((r) => r['Type']).join(',') === 'Entrance,Buffer,WorkStation,Buffer,WorkerResource');
check('Feeds into / Fed by correctly reconstruct the topology', rows[1]['Fed by'] === 'Incoming' && rows[1]['Feeds into'] === 'Putaway');
check('A dead-end buffer (Storage) is clearly marked, not left blank', rows[3]['Feeds into'].includes('dead end'));
check('Putaway\'s designed cycle time correctly uses the WORKER\'s rate (5), not the station\'s own workingTime (3), since useWorkerRate is set', rows[2]['Designed cycle time'].startsWith('5'));
check('Putaway\'s operator count correctly comes from the connected worker\'s count', rows[2]['Operator count'] === 1);
check('Buffer capacity is reported for both buffers', rows[1]['Capacity'] === 'Unlimited' && rows[3]['Capacity'] === 'Unlimited');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
