import { modelFromState, validateModel } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

// --- Build a fake canvas state: Incoming -> Receiving -> Storage -> Routing -> Outgoing1/Outgoing2 ---
const canvasState = {
  cellSizeUnits: 5, unit: 'm', pixelsPerUnit: 20,
  elements: [
    { id: 'e1', type: 'Entrance', name: 'Incoming', x: 40, y: 40, placed: true,
      config: { arrival: { mode: 'distribution', interarrival: { dist: 'Exp', params: [3] }, numPerArrival: 1 } } },
    { id: 'e2', type: 'WorkStation', name: 'Receiving', x: 140, y: 40, placed: true,
      config: { workingTime: { dist: 'Nor', params: [2, 0.4] } } },
    { id: 'e3', type: 'Buffer', name: 'Storage', x: 240, y: 40, placed: true,
      config: { capacity: 'Unlimited', initial: 0, bufferTracking: true } },
    { id: 'e4', type: 'DecisionPoint', name: 'Routing', x: 340, y: 40, placed: true, config: {} },
    { id: 'e5', type: 'Exit', name: 'Outgoing1', x: 440, y: 20, placed: true,
      config: { departure: { mode: 'distribution', interdeparture: { dist: 'Exp', params: [5] }, numPerDeparture: 1 } } },
    { id: 'e6', type: 'Exit', name: 'Outgoing2', x: 440, y: 60, placed: true,
      config: { departure: { mode: 'distribution', interdeparture: { dist: 'Exp', params: [20] }, numPerDeparture: 1 } } },
    { id: 'e7', type: 'WorkStation', name: 'Unplaced Station', x: null, y: null, placed: false, config: {} },
  ],
  connections: [
    { from: 'e1', to: 'e2' },
    { from: 'e2', to: 'e3', numOut: 1 },
    { from: 'e3', to: 'e4', groupSize: 1 },
    { from: 'e4', to: 'e5', pct: 70 },
    { from: 'e4', to: 'e6', pct: 30 },
  ],
};

// --- Test 1: unplaced elements must not leak into the model ---
const model = modelFromState(canvasState, { timeUnits: 480, numSimulations: 200, seed: 3 });
check('Unplaced element excluded from model', model.elements.length === 6);
check('Element count matches placed elements', model.elements.every((e) => e.id !== 'e7'));

// --- Test 2: field mapping per type is correct ---
const incoming = model.elements.find((e) => e.id === 'e1');
check('Entrance arrival config carried through', incoming.arrival.interarrival.dist === 'Exp' && incoming.arrival.interarrival.params[0] === 3);
const receiving = model.elements.find((e) => e.id === 'e2');
check('Work Station workingTime config carried through', receiving.workingTime.dist === 'Nor' && receiving.workingTime.params[0] === 2);
const storage = model.elements.find((e) => e.id === 'e3');
check('Buffer capacity/tracking config carried through', storage.capacity === 'Unlimited' && storage.bufferTracking === true);
check('Buffer initial wrapped as a Fixed distribution', storage.initial.dist === 'Fixed' && storage.initial.params[0] === 0);
const routing = model.elements.find((e) => e.id === 'e4');
check('Decision Point outputs carry pct', routing.outputs.find((o) => o.to === 'e5').pct === 70 && routing.outputs.find((o) => o.to === 'e6').pct === 30);
const wsOut = receiving.outputs[0];
check('Work Station output carries numOut', wsOut.numOut === 1);
const bufOut = storage.outputs[0];
check('Buffer output carries groupSize', bufOut.groupSize === 1);

// --- Test 3: grid position derived correctly from pixel coords + scale ---
check('Position derived from pixel coords / grid spacing', incoming.position.col === Math.round(40 / (5 * 20)) && incoming.position.row === Math.round(40 / (5 * 20)));

// --- Test 4: validateModel catches a bad Decision Point split ---
const badModel = JSON.parse(JSON.stringify(model));
badModel.elements.find((e) => e.id === 'e4').outputs[0].pct = 60; // 60 + 30 = 90, not 100
const { errors: badErrors } = validateModel(badModel);
check('validateModel catches percentages not summing to 100', badErrors.some((e) => e.includes('90')));

// --- Test 5: validateModel is happy with the good model ---
const { errors: goodErrors, warnings: goodWarnings } = validateModel(model);
check('validateModel finds no errors on a valid model', goodErrors.length === 0);
check('validateModel finds no warnings on a fully-connected model', goodWarnings.length === 0);

// --- Test 6: the built model actually runs through the real, validated engine ---
let result;
try {
  result = runSimulations(model);
  check('Model runs through the engine without throwing', true);
} catch (err) {
  check(`Model runs through the engine without throwing (error: ${err.message})`, false);
}
if (result) {
  const o1 = result.overallMeans['Outgoing1'].objectsLeaving;
  const o2 = result.overallMeans['Outgoing2'].objectsLeaving;
  const ratio = o1 / (o1 + o2);
  check(`Decision Point 70/30 split roughly honored (got ${(ratio * 100).toFixed(1)}%)`, ratio > 0.6 && ratio < 0.8);
  check('Storage has a tracking series (Buffer Tracking was enabled)', Array.isArray(result.overallMeans['Storage'].trackingSeries));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
