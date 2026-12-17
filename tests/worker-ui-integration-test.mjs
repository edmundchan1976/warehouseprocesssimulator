import { modelFromState, stateFromModel, validateModel, defaultConfig } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

const canvasState = {
  cellSizeUnits: 1, unit: 'm', pixelsPerUnit: 20,
  elements: [
    { id: 'e1', type: 'Entrance', name: 'Incoming', x: 20, y: 20, placed: true,
      config: defaultConfig('Entrance') },
    { id: 'e2', type: 'Buffer', name: 'InQueue', x: 40, y: 20, placed: true,
      config: { capacity: 'Unlimited', initial: 0, bufferTracking: false } },
    { id: 'e3', type: 'WorkStation', name: 'Picking', x: 220, y: 20, placed: true,
      config: { workingTime: { dist: 'Fixed', params: [999] }, useWorkerRate: true } },
    { id: 'e4', type: 'Buffer', name: 'Storage', x: 240, y: 20, placed: true,
      config: { capacity: 'Unlimited', initial: 0, bufferTracking: false } },
    { id: 'w1', type: 'WorkerResource', name: 'Picker 1', x: 20, y: 20, placed: true,
      config: { count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [3] } } },
  ],
  connections: [
    { from: 'e1', to: 'e2' },
    { from: 'e2', to: 'e3', groupSize: 1 },
    { from: 'e3', to: 'e4', numOut: 1 },
    { from: 'w1', to: 'e3' },
  ],
};

canvasState.elements[0].config.arrival = { mode: 'distribution', interarrival: { dist: 'Fixed', params: [1] }, numPerArrival: 1 };

const model = modelFromState(canvasState, { timeUnits: 50, numSimulations: 1, seed: 1 });

const picking = model.elements.find((e) => e.id === 'e3');
check('Work Station gets worker id from the incoming connection', picking.worker === 'w1');
check('Work Station carries useWorkerRate', picking.useWorkerRate === true);

const worker = model.elements.find((e) => e.id === 'w1');
check('WorkerResource has no outputs field (uses destinations instead)', worker.outputs === undefined);
check('WorkerResource destinations list correct', worker.destinations.length === 1 && worker.destinations[0].to === 'e3');
check('WorkerResource count/speed/serviceTime carried through', worker.count === 1 && worker.speed === 5 && worker.serviceTime.dist === 'Fixed');

const { errors } = validateModel(model);
check('validateModel finds no errors', errors.length === 0);

const brokenModel = JSON.parse(JSON.stringify(model));
const brokenPicking = brokenModel.elements.find((e) => e.id === 'e3');
delete brokenPicking.worker;
const { errors: brokenErrors, warnings: brokenWarnings } = validateModel(brokenModel);
check('validateModel does NOT block simulation for useWorkerRate=true with no worker connected (inert config, not broken)', !brokenErrors.some((e) => e.includes('no Worker Resource')));
check('validateModel still surfaces it as a warning', brokenWarnings.some((w) => w.includes('no Worker Resource')));

const doubleModel = JSON.parse(JSON.stringify(model));
doubleModel.elements.push({ id: 'w2', type: 'WorkerResource', name: 'Picker 2', position: { row: 0, col: 0 },
  count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [3] }, destinations: [{ to: 'e3' }] });
const { errors: doubleErrors } = validateModel(doubleModel);
check('validateModel catches two Worker Resources connected to the same station', doubleErrors.some((e) => e.includes('more than one Worker Resource')));

let result;
try {
  result = runSimulations(model);
  check('Model runs through the engine without throwing', true);
} catch (err) {
  check(`Model runs through the engine without throwing (error: ${err.message})`, false);
}
if (result) {
  check('Picking actually ran work cycles (worker successfully dispatched and served it)', result.overallMeans['Picking'].workCyclesStarted > 0);
  check('Storage received completed items', result.overallMeans['Storage'].finalInventory > 0);
}

const reloaded = stateFromModel(model);
const roundTripped = modelFromState(reloaded, model.control);
let resultRoundTrip;
try {
  resultRoundTrip = runSimulations(roundTripped);
  check('Round-tripped model runs without throwing', true);
} catch (err) {
  check(`Round-tripped model runs without throwing (error: ${err.message})`, false);
}
if (result && resultRoundTrip) {
  const same = result.overallMeans['Picking'].workCyclesStarted === resultRoundTrip.overallMeans['Picking'].workCyclesStarted
    && result.overallMeans['Storage'].finalInventory === resultRoundTrip.overallMeans['Storage'].finalInventory;
  check('Round-tripped Worker Resource model gives identical results to the original', same);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
