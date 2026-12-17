import { validateModel } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Deadlock-trap warning test ===\n');

const baseElements = [
  { id: 'in', type: 'Entrance', name: 'Incoming', position: { row: 1, col: 1 },
    arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [4] }, numPerArrival: 1 }, outputs: [{ to: 'queue' }] },
  { id: 'queue', type: 'Buffer', name: 'Queue', position: { row: 1, col: 3 },
    capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'putaway', groupSize: 1 }] },
  { id: 'putaway', type: 'WorkStation', name: 'Putaway', position: { row: 1, col: 6 },
    workingTime: { dist: 'Fixed', params: [3] }, resources: [], outputs: [{ to: 'storage', numOut: 1 }],
    worker: 'el1', useWorkerRate: true, workerCarriesOutput: true },
  { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 1, col: 9 },
    capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'out', groupSize: 1 }] },
  { id: 'out', type: 'Exit', name: 'Outgoing', position: { row: 1, col: 12 },
    departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [4] }, numPerDeparture: 1 } },
];

const trapModel = {
  meta: {}, control: { timeUnits: 100, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    ...baseElements,
    { id: 'el1', type: 'WorkerResource', name: 'Worker resource 1', position: { row: 3, col: 4 },
      count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [5] },
      destinations: [{ to: 'queue', instant: false }, { to: 'putaway', instant: false }, { to: 'storage', instant: false }] },
  ],
};
const { warnings: trapWarnings } = validateModel(trapModel);
check('Fires the deadlock-trap warning when a worker carries from a buffer feeding a station it\'s also assigned to', trapWarnings.some((w) => w.includes('permanently stalling that station')));
check('Warning correctly names both the buffer and the station', trapWarnings.some((w) => w.includes('"Queue"') && w.includes('"Putaway"')));

const safeModel = {
  meta: {}, control: { timeUnits: 100, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    ...baseElements,
    { id: 'el1', type: 'WorkerResource', name: 'Worker resource 1', position: { row: 3, col: 4 },
      count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [5] },
      destinations: [{ to: 'putaway', instant: false }, { to: 'storage', instant: false }] },
  ],
};
const { warnings: safeWarnings } = validateModel(safeModel);
check('Does NOT fire when the worker\'s Serves list omits the redundant buffer entry (the correct, working configuration)', !safeWarnings.some((w) => w.includes('permanently stalling that station')));

const differentWorkerModel = {
  meta: {}, control: { timeUnits: 100, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    ...baseElements.map((e) => e.id === 'putaway' ? { ...e, worker: 'el2' } : e),
    { id: 'el1', type: 'WorkerResource', name: 'Worker resource 1', position: { row: 3, col: 4 },
      count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [5] },
      destinations: [{ to: 'queue', instant: false }] },
    { id: 'el2', type: 'WorkerResource', name: 'Worker resource 2', position: { row: 3, col: 6 },
      count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [5] },
      destinations: [{ to: 'putaway', instant: false }] },
  ],
};
const { warnings: diffWarnings } = validateModel(differentWorkerModel);
check('Does NOT fire when a DIFFERENT worker is assigned to the station (no actual conflict)', !diffWarnings.some((w) => w.includes('permanently stalling that station')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
