import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/receiving-dock-with-worker.json'), 'utf8'));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

const result = runSimulations(model);

console.log('=== Receiving dock with a worker ===\n');
console.log('Putaway:', JSON.stringify(result.overallMeans['Putaway']));
console.log('Quality Check:', JSON.stringify(result.overallMeans['Quality Check']));
console.log('Picker:', JSON.stringify(result.overallMeans['Picker']));

check('Putaway actually ran real cycles', result.overallMeans['Putaway'].workCyclesStarted > 0);
check('Quality Check actually ran real cycles (worker did visit it, not just Putaway)', result.overallMeans['Quality Check'].workCyclesStarted > 0);
check("Putaway's own fractionTimeWorking is nonzero (not the old busyTime bug)", result.overallMeans['Putaway'].fractionTimeWorking > 0);
check("Quality Check's own fractionTimeWorking is nonzero (not the old busyTime bug)", result.overallMeans['Quality Check'].fractionTimeWorking > 0);

const putaway = result.overallMeans['Putaway'];
const expectedPutawayBusy = Math.min(putaway.workCyclesStarted, 19) * 3;
check('Putaway busy time is consistent with cycle count x fixed duration', Math.abs(putaway.fractionTimeWorking * model.control.timeUnits - expectedPutawayBusy) < 3.5);

const picker = result.overallMeans['Picker'];
check('Worker spent real, nonzero time traveling (genuine back-and-forth movement)', picker.fractionTimeTraveling > 0);
check('Worker spent real, nonzero time working', picker.fractionTimeWorking > 0);

const trace = result.animationTrace['Picker'][0];
const visitedPutaway = trace.some((s) => s.toElementId === 'putaway' && s.state === 'working');
const visitedQC = trace.some((s) => s.toElementId === 'qualitycheck' && s.state === 'working');
check('Trace shows the worker actually performing work at Putaway', visitedPutaway);
check('Trace shows the worker actually performing work at Quality Check (genuine alternation)', visitedQC);

const travelSegments = trace.filter((s) => s.state === 'traveling' && s.start !== s.end);
check(`Trace contains multiple real (nonzero-duration) travel segments (found ${travelSegments.length})`, travelSegments.length >= 3);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
