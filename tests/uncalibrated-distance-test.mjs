import { modelFromState } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== modelFromState: uncalibrated models must still produce correct {row, col} positions ===\n');
console.log('(A major, widespread bug: pixelsPerUnit: null is the app\'s default for any model built');
console.log(' from scratch without uploading/calibrating a floor plan image. Before this fix,');
console.log(' modelFromState silently fell back to raw {x, y} pixel positions in this case, which');
console.log(' elementDistance() cannot understand -- it only recognizes {row, col}, and defensively');
console.log(' treats anything else as zero distance. Every worker in every from-scratch model would');
console.log(' have silently teleported instantly, with zero travel time, regardless of actual distance.)\n');

const canvasState = {
  cellSizeUnits: 5, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: null,
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', x: 60, y: 60, placed: true,
      config: { arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 1 } } },
    { id: 'a', type: 'Buffer', name: 'A', x: 60, y: 60, placed: true, config: { capacity: 'Unlimited', initial: 0, bufferTracking: false } },
    { id: 'b', type: 'Buffer', name: 'B', x: 360, y: 60, placed: true, config: { capacity: 'Unlimited', initial: 0, bufferTracking: false } },
    { id: 'w', type: 'WorkerResource', name: 'W', x: 60, y: 60, placed: true, config: { count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [1] }, carryCapacity: null } },
  ],
  connections: [{ from: 'in', to: 'a' }, { from: 'a', to: 'b', groupSize: 1 }, { from: 'w', to: 'a', instant: false }],
};

const engineModel = modelFromState(canvasState, { timeUnits: 20, numSimulations: 1, seed: 1 });
check('Position is {row, col}, not {x, y}, even when uncalibrated', typeof engineModel.elements.find((e) => e.name === 'A').position.row === 'number');
check('B is correctly 5 grid cells from A (300px apart at the default 60px/cell)', engineModel.elements.find((e) => e.name === 'B').position.col - engineModel.elements.find((e) => e.name === 'A').position.col === 5);

const result = runSimulations(engineModel);
const carried = result.itemLog.find((e) => e.distanceTraveled > 0);
check('Real-world distance is correctly computed as 25m (5 cells x 5m/cell), not silently zero', carried && carried.distanceTraveled === 25);
const carryVisit = carried.visits.find((v) => v.element.startsWith('carried by'));
const expectedTravelTime = 25 / 84;
check('Travel time exactly matches distance/speed (25m at 84m/min)', Math.abs((carryVisit.leave - carryVisit.arrive) - expectedTravelTime) < 1e-9);

console.log('\n=== Calibrated models (pixelsPerUnit set) still work correctly, unaffected ===\n');
const calibratedState = { ...canvasState, pixelsPerUnit: 12 };
const calibratedModel = modelFromState(calibratedState, { timeUnits: 20, numSimulations: 1, seed: 1 });
check('Calibrated model still produces the same correct {row, col} positions', JSON.stringify(calibratedModel.elements.find((e) => e.name === 'B').position) === JSON.stringify(engineModel.elements.find((e) => e.name === 'B').position));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
