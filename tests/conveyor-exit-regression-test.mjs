import { modelFromState } from '../model.mjs';
import { runSimulations } from '../engine.mjs';
let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const mk = (cap, exitGap) => ({ cellSizeUnits: 5, unit: 'm', pixelsPerUnit: null, elements: [
  { id: 'in', type: 'Entrance', name: 'In', x: 0, y: 0, placed: true, config: { arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [2] }, numPerArrival: 1 } } },
  { id: 'c', type: 'Conveyor', name: 'C', x: 60, y: 0, placed: true, config: { capacity: cap, processingTime: { dist: 'Fixed', params: [5] } } },
  { id: 'out', type: 'Exit', name: 'Out', x: 120, y: 0, placed: true, config: { departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [exitGap] }, numPerDeparture: 1 } } }],
  connections: [{ from: 'in', to: 'c' }, { from: 'c', to: 'out' }] });
let r = runSimulations(modelFromState(mk(3, 1), { timeUnits: 100, numSimulations: 1, seed: 1 }));
// arrivals t=2..100 (50); item entering at t is ready at t+5; ready by 100 => arrivals <=95 => 47
check('Conveyor -> Exit: 47 items exit (hand-calculated)', r.overallMeans.Out.objectsLeaving === 47);
check('Conveyor -> Exit: 3 still on belt at T', r.overallMeans.C.finalInventory === 3);
// capacity 1: one item per 6 time units (enter 2, leave 7, next arrival 8): entries at 2,8,...,98 = 17
r = runSimulations(modelFromState(mk(1, 1), { timeUnits: 100, numSimulations: 1, seed: 1 }));
check('Capacity-1 belt admits exactly 17 and rejects 33', r.overallMeans.In.objectsEntering === 17 && r.overallMeans.In.objectsUnableToEnter === 33);
check('Every admitted item is in the log', r.itemLog.length === 17);
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
