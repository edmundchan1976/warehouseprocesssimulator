// Mock localStorage before importing
const store = {};
global.localStorage = {
  getItem: (k) => (store[k] !== undefined ? store[k] : null),
  setItem: (k, v) => { store[k] = v; },
  removeItem: (k) => { delete store[k]; },
};

const { loadCatalog, DEFAULT_EQUIPMENT_CATALOG, CATEGORIES } = await import('../equipmentCatalog.js');
const { defaultConfig, modelFromState } = await import('../model.mjs');
const { runSimulations } = await import('../engine.mjs');

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Every default catalog entry has a valid baseType ===\n');
const validTypes = ['Entrance', 'Exit', 'Buffer', 'WorkStation', 'DecisionPoint', 'WorkerResource', 'Conveyor'];
check('No entries are missing baseType', DEFAULT_EQUIPMENT_CATALOG.every((e) => !!e.baseType));
check('Every baseType is one of the 7 valid process element types', DEFAULT_EQUIPMENT_CATALOG.every((e) => validTypes.includes(e.baseType)));

console.log('\n=== Spot-check key mappings ===\n');
const byName = (n) => DEFAULT_EQUIPMENT_CATALOG.find((e) => e.name === n);
check('Racking maps to Buffer', byName('Double-deep racking').baseType === 'Buffer');
check('Material handling equipment maps to WorkerResource', byName('Reach truck').baseType === 'WorkerResource');
check('Automated sortation system maps to DecisionPoint', byName('Automated sortation system').baseType === 'DecisionPoint');
check('Manual sorting point maps to DecisionPoint', byName('Manual sorting point').baseType === 'DecisionPoint');
check('Roller shutter door maps to Entrance', byName('Roller shutter door').baseType === 'Entrance');
check('A conveyor belt maps to Conveyor', byName('Belt conveyor').baseType === 'Conveyor');
check('AS/RS-style automation maps to Conveyor (storage + automatic retrieval)', byName('AS/RS (unit-load, mini-load, vertical lift module)').baseType === 'Conveyor');
check('Goods-to-person automation maps to WorkerResource (mobile)', byName('P800 goods-to-person (Geek+)').baseType === 'WorkerResource');

console.log('\n=== Full pipeline: selecting an equipment entry produces a working model ===\n');
const catalog = loadCatalog();
const entry = catalog.find((c) => c.name === 'Double-deep racking');
const config = { ...defaultConfig(entry.baseType), equipmentType: entry.name };
check('Selected entry\'s default config includes both equipmentType and dimensions', config.equipmentType === 'Double-deep racking' && config.dimensions != null);

const canvasState = {
  cellSizeUnits: 5, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: null,
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', x: 60, y: 60, placed: true, config: { arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [2] }, numPerArrival: 1 } } },
    { id: 'rack', type: 'Buffer', name: 'Double-deep racking 1', x: 180, y: 60, placed: true, config },
  ],
  connections: [{ from: 'in', to: 'rack' }],
};
const model = modelFromState(canvasState, { timeUnits: 20, numSimulations: 1, seed: 1 });
let result;
check('A model built from a catalog-selected element runs without throwing', (() => {
  try { result = runSimulations(model); return true; } catch (e) { console.log('  Exception:', e.message); return false; }
})());
check('equipmentType is preserved through the full canvas-to-engine pipeline', model.elements.find((e) => e.name === 'Double-deep racking 1').equipmentType === 'Double-deep racking');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
