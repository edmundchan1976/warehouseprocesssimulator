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

console.log('=== Distance traveled test: single carry leg ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/worker-carries-cartons.json'), 'utf8'));
const result = runSimulations(model);
console.log(JSON.stringify(result.itemLog.slice(0, 3), null, 2));

check('Every finished item traveled exactly 15 units (the known inspected->storage distance)', result.itemLog.filter((e) => e.endTime != null).every((e) => e.distanceTraveled === 15));
check('distanceTraveled is present on every log entry, finished or not', result.itemLog.every((e) => typeof e.distanceTraveled === 'number'));

console.log('\n=== Distance traveled test: two carry legs, should sum ===\n');
const twoLegModel = {
  meta: { name: 'two-leg-distance-test', gridCellSizeUnits: 1 },
  control: { timeUnits: 100, numSimulations: 1, seed: 1 },
  resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [10] }, numPerArrival: 1 }, outputs: [{ to: 'bufA' }] },
    { id: 'bufA', type: 'Buffer', name: 'BufA', position: { row: 0, col: 10 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'bufB', groupSize: 1 }] },
    { id: 'bufB', type: 'Buffer', name: 'BufB', position: { row: 0, col: 30 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'bufC', groupSize: 1 }] },
    { id: 'bufC', type: 'Buffer', name: 'BufC', position: { row: 0, col: 30 }, // same position as BufB -- this leg should contribute 0
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [{ to: 'out', groupSize: 1 }] },
    { id: 'out', type: 'Exit', name: 'Out', position: { row: 0, col: 30 },
      departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [3] }, numPerDeparture: 1 } }, // reached via a normal (non-worker) pull -- workers can't carry directly into an Exit
    { id: 'w1', type: 'WorkerResource', name: 'W1', position: { row: 0, col: 10 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [1] },
      destinations: [{ to: 'bufA' }, { to: 'bufB' }] },
  ],
};
const twoLegResult = runSimulations(twoLegModel);
console.log(JSON.stringify(twoLegResult.itemLog.slice(0, 2), null, 2));
const twoLegFinished = twoLegResult.itemLog.filter((e) => e.endTime != null);
check('At least one item actually finished (not testing an empty set)', twoLegFinished.length > 0);
check('Two-leg journey sums to the correct total distance (20 + 0 = 20)', twoLegFinished.every((e) => e.distanceTraveled === 20));

console.log('\n=== Distance traveled test: instant destination contributes 0 ===\n');
const instantModel = JSON.parse(JSON.stringify(twoLegModel));
instantModel.elements.find((e) => e.id === 'w1').destinations[0].instant = true;
const instantResult = runSimulations(instantModel);
const instantFinished = instantResult.itemLog.filter((e) => e.endTime != null);
check('At least one item actually finished in the instant variant too', instantFinished.length > 0);
check('Marking a destination instant removes its distance contribution (total drops from 20 to 0)', instantFinished.every((e) => e.distanceTraveled === 0));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
