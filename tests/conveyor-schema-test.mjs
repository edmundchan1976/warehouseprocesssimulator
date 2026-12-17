import { validateModel, modelFromState, stateFromModel, defaultConfig, TYPE_LABEL, TYPE_COLOR } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Conveyor schema integration test ===\n');

check('Conveyor has a default config with capacity and processingTime', defaultConfig('Conveyor').capacity != null && defaultConfig('Conveyor').processingTime != null);
check('Conveyor has a TYPE_LABEL', TYPE_LABEL.Conveyor === 'Conveyor');
check('Conveyor has a TYPE_COLOR, distinct from every other type group', TYPE_COLOR.Conveyor && ['Entrance', 'WorkStation', 'Buffer', 'DecisionPoint', 'WorkerResource'].every((t) => TYPE_COLOR[t].fg !== TYPE_COLOR.Conveyor.fg));

console.log('\n=== validateModel: multiple outputs on a Conveyor ===\n');
const multiOutputModel = {
  meta: {}, control: { timeUnits: 30, numSimulations: 1, seed: 1 }, resources: [],
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', position: { row: 0, col: 0 },
      arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [2] }, numPerArrival: 1 }, outputs: [{ to: 'conv' }] },
    { id: 'conv', type: 'Conveyor', name: 'Conv', position: { row: 0, col: 1 },
      capacity: 3, processingTime: { dist: 'Fixed', params: [10] }, outputs: [{ to: 'a' }, { to: 'b' }] },
    { id: 'a', type: 'Buffer', name: 'A', position: { row: 0, col: 2 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'b', type: 'Buffer', name: 'B', position: { row: 0, col: 3 }, capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
  ],
};
const { errors: multiErrors } = validateModel(multiOutputModel);
check('A Conveyor with 2 outputs correctly errors -- engine would silently ignore the extra one', multiErrors.some((e) => e.includes('single-lane transport')));

const singleOutputModel = JSON.parse(JSON.stringify(multiOutputModel));
singleOutputModel.elements.find((e) => e.id === 'conv').outputs = [{ to: 'a' }];
const { errors: singleErrors } = validateModel(singleOutputModel);
check('A Conveyor with exactly 1 output does NOT error', !singleErrors.some((e) => e.includes('single-lane')));

console.log('\n=== Round-trip: canvas state -> engine model -> canvas state -> engine model ===\n');
const canvasState = {
  cellSizeUnits: 1, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: 90,
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', x: 0, y: 0, placed: true, config: defaultConfig('Entrance') },
    { id: 'conv', type: 'Conveyor', name: 'Conv', x: 180, y: 0, placed: true, config: { capacity: 3, processingTime: { dist: 'Fixed', params: [10] } } },
    { id: 'out', type: 'Buffer', name: 'Out', x: 360, y: 0, placed: true, config: { capacity: 'Unlimited', initial: 0, bufferTracking: false } },
  ],
  connections: [{ from: 'in', to: 'conv' }, { from: 'conv', to: 'out' }],
};
const model1 = modelFromState(canvasState, { timeUnits: 30, numSimulations: 1, seed: 1 });
const r1 = runSimulations(model1);
const state2 = stateFromModel(model1);
const model2 = modelFromState(state2, { timeUnits: 30, numSimulations: 1, seed: 1 });
const r2 = runSimulations(model2);
check('Conveyor element correctly appears in the built engine model', model1.elements.some((e) => e.type === 'Conveyor' && e.capacity === 3));
check('Round-tripping through canvas state and back produces byte-identical simulation results', JSON.stringify(r1.overallMeans) === JSON.stringify(r2.overallMeans));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
