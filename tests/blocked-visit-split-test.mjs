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

console.log('=== Working/blocked visit split: genuine blocking ===\n');
const model = {
  meta: {}, control: { timeUnits: 30, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 1 }, outputs: [{ to: 'buf1' }] },
    { id: 'buf1', type: 'Buffer', name: 'Buf1', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'ws', groupSize: 1 }] },
    { id: 'ws', type: 'WorkStation', name: 'WS', position: { row: 0, col: 2 },
      workingTime: { dist: 'Fixed', params: [1] }, outputs: [{ to: 'tinybuf', numOut: 1 }] },
    { id: 'tinybuf', type: 'Buffer', name: 'TinyBuf', position: { row: 0, col: 3 },
      capacity: 1, initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};
const result = runSimulations(model);
const blockedVisits = result.itemLog.flatMap((e) => e.visits || []).filter((v) => v.element.includes('blocked'));
const totalBlockedFraction = blockedVisits.reduce((s, v) => s + ((v.leave ?? 30) - v.arrive), 0) / 30;

check('Blocked visits appear when real blocking occurs', blockedVisits.length > 0);
check('Sum of logged blocked durations exactly matches the engine\'s own fractionTimeBlocked (0.9)', Math.abs(totalBlockedFraction - result.overallMeans['WS'].fractionTimeBlocked) < 1e-9);
check('Blocked visit is clearly labeled', blockedVisits.every((v) => v.element === 'WS (blocked, waiting for space)'));

console.log('\n=== No clutter: unlimited downstream capacity never produces a blocked visit ===\n');
const dockModel = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const dockResult = runSimulations(dockModel);
const dockBlockedVisits = dockResult.itemLog.flatMap((e) => e.visits || []).filter((v) => v.element.includes('blocked'));
check('No blocked visits appear when the downstream buffer has unlimited capacity (nothing to block on)', dockBlockedVisits.length === 0);
check('Engine\'s own fractionTimeBlocked for Putaway is genuinely 0 in this model, confirming the log matches reality', dockResult.overallMeans['Putaway'].fractionTimeBlocked === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
