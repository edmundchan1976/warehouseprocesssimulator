import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Rejection log test ===\n');

const model = {
  meta: {}, control: { timeUnits: 20, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 1 }, outputs: [{ to: 'buf' }] },
    { id: 'buf', type: 'Buffer', name: 'TinyBuf', position: { row: 0, col: 1 },
      capacity: 2, initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};
const result = runSimulations(model);

check('Rejection log length exactly matches the already-tracked objectsUnableToEnter counter (18)', result.rejectionLog.length === result.overallMeans['In'].objectsUnableToEnter);
check('Every rejection names the Entrance it came from', result.rejectionLog.every((r) => r.entranceName === 'In'));
check('Every rejection names the target(s) it tried and failed to enter', result.rejectionLog.every((r) => r.attemptedTargets === 'TinyBuf'));
check('Rejection log is chronologically sorted', result.rejectionLog.every((r, i) => i === 0 || r.time >= result.rejectionLog[i - 1].time));

console.log('\n=== No false positives: a model with no rejections logs nothing ===\n');
const okModel = {
  meta: {}, control: { timeUnits: 20, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 1 }, outputs: [{ to: 'buf' }] },
    { id: 'buf', type: 'Buffer', name: 'RoomyBuf', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};
const okResult = runSimulations(okModel);
check('No rejections logged when nothing was ever rejected', okResult.rejectionLog.length === 0);
check('Matches the already-tracked objectsUnableToEnter (0)', okResult.overallMeans['In'].objectsUnableToEnter === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
