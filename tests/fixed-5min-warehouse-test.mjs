// Deterministic warehouse: 1 pallet every 5 min, every process exactly 5 min. Hand-calculated.
import { readFileSync } from 'fs';
import { runSimulations } from '../engine.mjs';
let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const m = JSON.parse(readFileSync(new URL('../models/simple-warehouse-fixed-5min.json', import.meta.url), 'utf8'));
const r = runSimulations(m).overallMeans;
const near = (a, b) => Math.abs(a - b) < 0.006;
// Pallet k arrives 5k, receiving ends 5k+5, putaway 5k+10, picking 5k+15, packing 5k+20 (a stage sees no wait: all 5 min).
check('96 pallets arrive (t=5..480), none rejected', r['Inbound pallets'].objectsEntering === 96 && r['Inbound pallets'].objectsUnableToEnter === 0);
check('Receiving starts 96 cycles (first at 5, last at 480)', r.Receiving.workCyclesStarted === 96);
check('Putaway starts 95 (10..480)', r.Putaway.workCyclesStarted === 95);
check('Picking starts 94 (15..480)', r.Picking.workCyclesStarted === 94);
check('Packing starts 93 (20..480)', r.Packing.workCyclesStarted === 93);
check('Staging holds 92 finished orders (5k+20 <= 480 => k<=92)', r['Staging (outbound)'].finalInventory === 92);
check('Receiving busy (480-5)/480', near(r.Receiving.fractionTimeWorking, 475 / 480));
check('Putaway busy (480-10)/480', near(r.Putaway.fractionTimeWorking, 470 / 480));
check('Picking busy (480-15)/480', near(r.Picking.fractionTimeWorking, 465 / 480));
check('Packing busy (480-20)/480', near(r.Packing.fractionTimeWorking, 460 / 480));
check('No stage is ever blocked and no pallet waits (all zero)', ['Receiving', 'Putaway', 'Picking', 'Packing'].every((k) => r[k].fractionTimeBlocked === 0) && r['Dock queue'].meanCycleTime === 0 && r['Storage (racking)'].meanCycleTime === 0);
check('Staging mean inventory = (92*460 - 5*92*93/2)/480 = 43.6', near(r['Staging (outbound)'].meanInventory, 43.6));
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
