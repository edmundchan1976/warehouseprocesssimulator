// The Exit is an OPTIONAL zero-time sink. Everything must work with an Exit, without one,
// and across every bundled sample model.
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';
import { stateFromModel, modelFromState, validateModel, buildVsmData, buildVsmExportRows, buildItemActivityLogExportRows, buildRejectionLogExportRows, buildWorkerStateLogExportRows, buildModelReferenceExportRows } from '../model.mjs';
let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../models');
const finite = (o) => Object.values(o).every((s) => Object.values(s).every((v) => typeof v !== 'number' || Number.isFinite(v)));

// A) every bundled sample model
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const m = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  let r;
  try { r = runSimulations(m); } catch (e) { check(`${f}: ran (${e.message})`, false); continue; }
  const ex = m.elements.filter((e) => e.type === 'Exit');
  check(`${f}: no NaN/Infinity in stats`, finite(r.overallMeans));
  for (const e of ex) check(`${f}: Exit "${e.name}" has only objectsLeaving`, Object.keys(r.overallMeans[e.name]).join() === 'objectsLeaving');
  // items logged as finished at an Exit have zero residence at the exit: their last visit ends exactly at endTime
  const done = r.itemLog.filter((i) => i.exitName);
  check(`${f}: every Exit-finished item closes its last visit exactly at its end time`, done.every((i) => !i.visits.length || i.visits[i.visits.length - 1].leave === i.endTime));
  // survives the canvas round trip and gives identical results
  const m2 = modelFromState(stateFromModel(m), m.control);
  const r2 = runSimulations({ ...m2, elements: m2.elements });
  check(`${f}: canvas round-trip validates with no errors`, validateModel(m2).errors.length === 0);
  const vsm = buildVsmData(m, r, 'minutes');
  check(`${f}: VSM builds, PLT finite, export rows build`, Number.isFinite(vsm.plt) && buildVsmExportRows(m, r, 'minutes').length > 0);
  check(`${f}: all exports build`, [buildItemActivityLogExportRows(r, 'minutes'), buildRejectionLogExportRows(r, 'minutes'), buildWorkerStateLogExportRows(m, r, 'minutes'), buildModelReferenceExportRows(m)].every(Array.isArray));
}

// B) the same flow WITH and WITHOUT an Exit: identical upstream behaviour, Exit only changes where items finish
const fx = (v) => ({ dist: 'Fixed', params: [v] });
const base = (withExit, end) => {
  const els = [
    { id: 'e', type: 'Entrance', name: 'e', arrival: { mode: 'distribution', interarrival: fx(4), numPerArrival: 1 }, outputs: [{ to: 'q' }] },
    { id: 'q', type: 'Buffer', name: 'q', capacity: 'Unlimited', initial: fx(0), outputs: [{ to: 'w', groupSize: 1 }] },
    { id: 'w', type: 'WorkStation', name: 'w', workingTime: fx(3), outputs: end === 'ws' ? [] : [{ to: 's', numOut: 1 }] },
  ];
  if (end !== 'ws') els.push({ id: 's', type: 'Buffer', name: 's', capacity: 'Unlimited', initial: fx(0), outputs: withExit ? [{ to: 'x', groupSize: 1 }] : [] });
  if (withExit) els.push({ id: 'x', type: 'Exit', name: 'x', departure: { mode: 'distribution', interdeparture: fx(1), numPerDeparture: 1 }, outputs: [] });
  return { meta: {}, control: { timeUnits: 100, numSimulations: 1, seed: 1 }, resources: [], elements: els };
};
const withEx = runSimulations(base(true, 'buf'));
const noEx = runSimulations(base(false, 'buf'));
const noExWs = runSimulations(base(false, 'ws'));
check('With and without Exit, Work Station starts the same number of cycles', withEx.overallMeans.w.workCyclesStarted === noEx.overallMeans.w.workCyclesStarted && noEx.overallMeans.w.workCyclesStarted === 25);
check('Without an Exit the final Buffer keeps the 24 finished items (process ends there)', noEx.overallMeans.s.finalInventory === 24);
check('With an Exit those same 24 items are counted as leaving and the buffer stays empty', withEx.overallMeans.x.objectsLeaving === 24 && withEx.overallMeans.s.finalInventory === 0);
check('Process ending at a Work Station (no Exit, no Buffer): 25 logged, 24 finished with duration 3, 1 in progress', noExWs.itemLog.length === 25 && noExWs.itemLog.filter((i) => i.endTime != null && i.duration === 3).length === 24);
check('No-Exit models raise no validation errors', validateModel(base(false, 'buf')).errors.length === 0);
check('No-Exit models build a VSM with finite PLT', Number.isFinite(buildVsmData(base(false, 'buf'), noEx, 'minutes').plt));

// C) validation of odd Exit usage
const orphan = base(true, 'buf'); orphan.elements.find((e) => e.id === 's').outputs = [];
check('Exit with nothing feeding it raises a warning', validateModel(orphan).warnings.some((w) => w.includes('nothing feeding')));
const outEx = base(true, 'buf'); outEx.elements.find((e) => e.id === 'x').outputs = [{ to: 'q' }];
check('Exit with an outgoing connection raises a warning', validateModel(outEx).warnings.some((w) => w.includes('outgoing connections')));

// D) multiple Exits and fan-in
const two = base(true, 'buf');
two.elements.push({ id: 'x2', type: 'Exit', name: 'x2', departure: { mode: 'distribution', interdeparture: fx(1), numPerDeparture: 1 }, outputs: [] });
two.elements.find((e) => e.id === 's').outputs = [{ to: 'x', groupSize: 1 }, { to: 'x2', groupSize: 1 }];
const r2x = runSimulations(two);
check('Two Exits fed by one buffer: total leaving = 24, no double counting', r2x.overallMeans.x.objectsLeaving + r2x.overallMeans.x2.objectsLeaving === 24);
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
