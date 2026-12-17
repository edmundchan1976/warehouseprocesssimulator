import { modelFromState, stateFromModel, defaultConfig } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Comprehensive permutation test: branching, conveyor, multiple workers, dead-end, all together ===\n');

const canvasState = {
  cellSizeUnits: 5, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: null,
  elements: [
    { id: 'in', type: 'Entrance', name: 'Incoming', x: 60, y: 60, placed: true,
      config: { arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [2] }, numPerArrival: 1 } } },
    { id: 'q', type: 'Buffer', name: 'Queue', x: 180, y: 60, placed: true,
      config: { capacity: 'Unlimited', initial: 0, bufferTracking: false, equipmentType: 'Selective pallet racking' } },
    { id: 'conv', type: 'Conveyor', name: 'Belt', x: 300, y: 60, placed: true,
      config: { capacity: 3, processingTime: { dist: 'Fixed', params: [5] }, equipmentType: 'Belt conveyor' } },
    { id: 'ws', type: 'WorkStation', name: 'Pack', x: 420, y: 60, placed: true,
      config: { workingTime: { dist: 'Fixed', params: [3] }, useWorkerRate: true, workerCarriesOutput: true, resources: [], equipmentType: 'Pack / carton-sealing station' } },
    { id: 'dp', type: 'DecisionPoint', name: 'Sort', x: 540, y: 60, placed: true, config: {} },
    { id: 'bufA', type: 'Buffer', name: 'PathA', x: 660, y: 0, placed: true, config: { capacity: 'Unlimited', initial: 0, bufferTracking: false, equipmentType: null } },
    { id: 'bufB', type: 'Buffer', name: 'DeadEnd', x: 660, y: 120, placed: true, config: { capacity: 'Unlimited', initial: 0, bufferTracking: false, equipmentType: null } },
    { id: 'out', type: 'Exit', name: 'Outgoing', x: 780, y: 0, placed: true,
      config: { departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [2] }, numPerDeparture: 1 } } },
    { id: 'w1', type: 'WorkerResource', name: 'Picker', x: 420, y: 120, placed: true,
      config: { count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [3] }, carryCapacity: null, equipmentType: 'Reach truck' } },
    { id: 'w2', type: 'WorkerResource', name: 'Roamer', x: 300, y: 120, placed: true,
      config: { count: 1, speed: 84, serviceTime: { dist: 'Fixed', params: [2] }, carryCapacity: 2, equipmentType: null } },
  ],
  connections: [
    { from: 'in', to: 'q' },
    { from: 'q', to: 'conv', groupSize: 1 },
    { from: 'conv', to: 'ws' },
    { from: 'ws', to: 'dp', numOut: 1 },
    { from: 'dp', to: 'bufA', pct: 70 },
    { from: 'dp', to: 'bufB', pct: 30 },
    { from: 'bufA', to: 'out', groupSize: 1 },
    { from: 'w1', to: 'ws', instant: false },
    { from: 'w1', to: 'bufA', instant: false },
    { from: 'w2', to: 'conv', instant: false },
  ],
};

let engineModel;
check('modelFromState builds without throwing on this comprehensive permutation', (() => {
  try { engineModel = modelFromState(canvasState, { timeUnits: 100, numSimulations: 1, seed: 1 }); return true; }
  catch (e) { console.log('  Exception:', e.message); return false; }
})());

let result;
check('runSimulations runs this full model without throwing', (() => {
  try { result = runSimulations(engineModel); return true; }
  catch (e) { console.log('  Exception:', e.message); return false; }
})());

check('Items genuinely reach the dead-end buffer (branching works)', result.overallMeans['DeadEnd'] && result.overallMeans['DeadEnd'].maxInventory > 0);
check('Items genuinely reach the formal Exit via the other branch (branching works both ways)', result.overallMeans['Outgoing'] && result.overallMeans['Outgoing'].objectsLeaving > 0);
check('The Conveyor genuinely processed items (not just passed through unused)', result.overallMeans['Belt'] && result.overallMeans['Belt'].objectsLeaving > 0);
check('The worker-driven Work Station genuinely started work cycles', result.overallMeans['Pack'] && result.overallMeans['Pack'].workCyclesStarted > 0);

console.log('\n=== Round-trip: this comprehensive model survives state<->model conversion ===\n');
const state2 = stateFromModel(engineModel);
let engineModel2, result2;
check('Round-tripped model rebuilds without throwing', (() => {
  try { engineModel2 = modelFromState(state2, { timeUnits: 100, numSimulations: 1, seed: 1 }); return true; }
  catch (e) { console.log('  Exception:', e.message); return false; }
})());
check('Round-tripped model produces identical simulation results', (() => {
  try { result2 = runSimulations(engineModel2); return JSON.stringify(result.overallMeans) === JSON.stringify(result2.overallMeans); }
  catch (e) { console.log('  Exception:', e.message); return false; }
})());
check('Equipment type assignments survive the round trip', state2.elements.find((e) => e.id === 'q').config.equipmentType === 'Selective pallet racking');

console.log('\n=== Positioning: every element and every connection resolves to valid, finite coordinates ===\n');
const GRID_PX_DEFAULT = 60;
const spacingPx = state2.pixelsPerUnit ? state2.cellSizeUnits * state2.pixelsPerUnit : GRID_PX_DEFAULT;
const cellSizeUnits = state2.cellSizeUnits || 1;
const toWorld = (px) => (px / spacingPx) * cellSizeUnits;

const worldPosById = new Map();
let allFinite = true;
for (const el of state2.elements.filter((e) => e.placed)) {
  const wx = toWorld(el.x), wz = toWorld(el.y);
  worldPosById.set(el.id, { x: wx, z: wz });
  if (!isFinite(wx) || !isFinite(wz)) allFinite = false;
}
check('Every placed element resolves to finite, valid world coordinates', allFinite);

let allConnectorsValid = true;
let workerServesCount = 0, processFlowCount = 0;
for (const conn of canvasState.connections) {
  const from = worldPosById.get(conn.from), to = worldPosById.get(conn.to);
  if (!from || !to) { allConnectorsValid = false; continue; }
  const fromType = canvasState.elements.find((e) => e.id === conn.from).type;
  if (fromType === 'WorkerResource') workerServesCount++; else processFlowCount++;
}
check('Every connection in this model resolves both endpoints to known, placed elements', allConnectorsValid);
check('This model genuinely mixes worker-serves and process-flow connections (both counted)', workerServesCount === 3 && processFlowCount === 7);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
