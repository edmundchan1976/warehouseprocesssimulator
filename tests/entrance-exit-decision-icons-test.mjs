import { modelFromState, stateFromModel, defaultConfig } from '../model.mjs';
import { DEFAULT_EQUIPMENT_CATALOG, CATEGORIES } from '../equipmentCatalog.js';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Catalog additions for entrance/exit and manual sorting ===\n');
check('New "Entrance & exit structures" category exists', CATEGORIES.includes('Entrance & exit structures'));
check('Roller shutter door entry exists', DEFAULT_EQUIPMENT_CATALOG.some((e) => e.name === 'Roller shutter door'));
check('Dock door with leveller entry exists', DEFAULT_EQUIPMENT_CATALOG.some((e) => e.name === 'Dock door with leveller'));
check('Manual sorting point entry exists (for DecisionPoint\'s default-looking option)', DEFAULT_EQUIPMENT_CATALOG.some((e) => e.name === 'Manual sorting point'));

console.log('\n=== equipmentType schema support for Entrance, Exit, DecisionPoint ===\n');
check('Entrance has equipmentType in its default config', 'equipmentType' in defaultConfig('Entrance'));
check('Exit has equipmentType in its default config', 'equipmentType' in defaultConfig('Exit'));
check('DecisionPoint has a proper default config (previously had none at all)', 'equipmentType' in defaultConfig('DecisionPoint'));

console.log('\n=== Full round-trip: canvas state -> engine model -> canvas state ===\n');
const canvasState = {
  cellSizeUnits: 1, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: null,
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', x: 60, y: 60, placed: true, config: { ...defaultConfig('Entrance'), equipmentType: 'Roller shutter door' } },
    { id: 'dp', type: 'DecisionPoint', name: 'Sort', x: 180, y: 60, placed: true, config: { ...defaultConfig('DecisionPoint'), equipmentType: 'Automated sortation system' } },
    { id: 'out', type: 'Exit', name: 'Out', x: 300, y: 60, placed: true, config: { ...defaultConfig('Exit'), equipmentType: null } },
  ],
  connections: [{ from: 'in', to: 'dp' }, { from: 'dp', to: 'out', pct: 100 }],
};
const model1 = modelFromState(canvasState, { timeUnits: 30, numSimulations: 1, seed: 1 });
check('Entrance equipmentType flows through to the built engine model', model1.elements.find((e) => e.type === 'Entrance').equipmentType === 'Roller shutter door');
check('DecisionPoint equipmentType flows through to the built engine model', model1.elements.find((e) => e.type === 'DecisionPoint').equipmentType === 'Automated sortation system');
check('Exit with no assigned equipmentType correctly shows null, not undefined', model1.elements.find((e) => e.type === 'Exit').equipmentType === null);

const state2 = stateFromModel(model1);
check('Entrance equipmentType survives a full round-trip', state2.elements.find((e) => e.type === 'Entrance').config.equipmentType === 'Roller shutter door');
check('DecisionPoint equipmentType survives a full round-trip', state2.elements.find((e) => e.type === 'DecisionPoint').config.equipmentType === 'Automated sortation system');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
