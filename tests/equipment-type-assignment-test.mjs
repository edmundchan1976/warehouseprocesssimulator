import { modelFromState, stateFromModel, defaultConfig, buildModelReferenceExportRows } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Equipment type assignment test ===\n');

check('Buffer defaults to no equipment type assigned', defaultConfig('Buffer').equipmentType === null);
check('WorkerResource defaults to no equipment type assigned', defaultConfig('WorkerResource').equipmentType === null);
check('WorkStation defaults to no equipment type assigned', defaultConfig('WorkStation').equipmentType === null);
check('Conveyor defaults to no equipment type assigned', defaultConfig('Conveyor').equipmentType === null);

const canvasState = {
  cellSizeUnits: 1, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: 90,
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', x: 0, y: 0, placed: true, config: defaultConfig('Entrance') },
    { id: 'buf', type: 'Buffer', name: 'Storage', x: 180, y: 0, placed: true, config: { ...defaultConfig('Buffer'), equipmentType: 'Double-deep racking' } },
    { id: 'w', type: 'WorkerResource', name: 'Worker', x: 180, y: 90, placed: true, config: { ...defaultConfig('WorkerResource'), equipmentType: 'Reach truck' } },
  ],
  connections: [{ from: 'in', to: 'buf' }],
};
const model = modelFromState(canvasState, { timeUnits: 30, numSimulations: 1, seed: 1 });

check('Assigned equipment type flows through to the built engine model (Buffer)', model.elements.find((e) => e.type === 'Buffer').equipmentType === 'Double-deep racking');
check('Assigned equipment type flows through to the built engine model (WorkerResource)', model.elements.find((e) => e.type === 'WorkerResource').equipmentType === 'Reach truck');

const rows = buildModelReferenceExportRows(model);
check('Equipment type appears correctly in the Model Reference export', rows.find((r) => r.Name === 'Storage')['Equipment type'] === 'Double-deep racking');
check('Unassigned elements show clearly as not assigned, not blank/undefined', rows.find((r) => r.Name === 'In')['Equipment type'] === '(not assigned)');

const state2 = stateFromModel(model);
const model2 = modelFromState(state2, { timeUnits: 30, numSimulations: 1, seed: 1 });
check('Equipment type survives a full round-trip through canvas state and back', model2.elements.find((e) => e.type === 'Buffer').equipmentType === 'Double-deep racking');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
