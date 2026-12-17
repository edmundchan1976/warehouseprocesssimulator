import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Dead-end Buffer test (matches "Storage as final step") ===\n');
const bufferModel = {
  meta: {}, control: { timeUnits: 30, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [5] }, numPerArrival: 1 }, outputs: [{ to: 'storage' }] },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};
const bufferResult = runSimulations(bufferModel);
console.log(JSON.stringify(bufferResult.itemLog.slice(0, 2), null, 2));

check('Every item that entered shows up in the log (6 in, 6 logged, none lost)', bufferResult.itemLog.length === bufferResult.overallMeans['In'].objectsEntering);
check('Every item is marked Completed, not "still in progress" (Storage has no downstream, so arriving there IS completion)', bufferResult.itemLog.every((e) => e.endTime != null));
check('Completion time exactly matches arrival time at the dead-end buffer', bufferResult.itemLog.every((e) => e.endTime === e.visits[e.visits.length - 1].arrive));
check('exitName correctly names the dead-end buffer itself, not a formal Exit', bufferResult.itemLog.every((e) => e.exitName === 'Storage'));

import { buildItemActivityLogExportRows } from '../model.mjs';
const bufferRows = buildItemActivityLogExportRows(bufferResult, 'minutes');
const item1BufferRows = bufferRows.filter((r) => r['Item'] === 'Item 1');
check('A dead-end completion produces exactly ONE row (no duplicate "exited via" row for the same element)', item1BufferRows.length === 1);
check('That single row correctly shows Completed status', item1BufferRows[0]['Status'] === 'Completed');

console.log('\n=== Dead-end Work Station test ===\n');
const wsModel = {
  meta: {}, control: { timeUnits: 30, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [5] }, numPerArrival: 1 }, outputs: [{ to: 'ws' }] },
    { id: 'ws', type: 'WorkStation', name: 'FinalStep', position: { row: 0, col: 1 },
      workingTime: { dist: 'Fixed', params: [1] }, outputs: [] },
  ],
};
const wsResult = runSimulations(wsModel);
console.log(JSON.stringify(wsResult.itemLog, null, 2));

const wsEntered = wsResult.overallMeans['In'].objectsEntering;
const wsCyclesDone = wsResult.overallMeans['FinalStep'].workCyclesStarted;
check('Every item that entered shows up in the log -- none silently vanish (this was the actual bug: 5 of 6 were being lost entirely before this fix)', wsResult.itemLog.length === wsEntered);
check('Exactly 5 items finished their work cycle (item 6 started right at the time boundary and correctly hasn\'t finished yet)', wsResult.itemLog.filter((e) => e.endTime != null).length === 5);
check('Exactly 1 item is still genuinely in progress (started but the cycle hasn\'t completed within the time horizon)', wsResult.itemLog.filter((e) => e.endTime == null).length === 1);
check('Completed items\' exitName correctly names the dead-end station', wsResult.itemLog.filter((e) => e.endTime != null).every((e) => e.exitName === 'FinalStep'));
check('An item still mid-processing at the time horizon correctly still shows "still in progress"', wsResult.itemLog.some((e) => e.endTime == null));

console.log('\n=== Regression check: genuine backlog (buffer WITH a real downstream Exit) still correctly shows unfinished ===\n');
const dockModel = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const dockResult = runSimulations(dockModel);
const dockFinished = dockResult.itemLog.filter((e) => e.endTime != null);
const dockUnfinished = dockResult.itemLog.filter((e) => e.endTime == null);
check('Finished count is 24 now that Exit is a zero-time sink (25 entered, 1 still in Putaway)', dockFinished.length === 24);
check('Only the one item still in Putaway at the end is unfinished', dockUnfinished.length === 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
