// Option 1 (fixed move step) and Option 3 (forklift carry), checked against closed-form hand calculations.
// Setup: pallet k (k=1..96) arrives at 5k; Receiving 5 min; Putaway/Picking/Packing 5 min each; run length 480.
// Layout cell = 15 m; bay (3,0) -> rack-side (1,0) = 2 cells = 30 m; forklift 60 m/min => 0.5 min each way.
import { readFileSync } from 'fs';
import { runSimulations } from '../engine.mjs';
import { validateModel } from '../model.mjs';
let fail = 0; const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const load = (f) => JSON.parse(readFileSync(new URL(`../models/${f}.json`, import.meta.url), 'utf8'));
const near = (a, b) => Math.abs(a - b) < 1e-9;
const T = 480;
// busy minutes and cycle count of a stage whose pallet k starts at s(k) and takes d minutes
function stage(startOf, d) { let cycles = 0, busy = 0; for (let k = 1; k <= 96; k++) { const s = startOf(k); if (s <= T) { cycles++; busy += Math.min(d, T - s); } } return { cycles, busy }; }

// ---------- Option 1: Receiving ends 5k+5; Move 1 min; Putaway starts 5k+6
const m1 = load('simple-warehouse-move-option1-fixed-step'); const r1 = runSimulations(m1).overallMeans;
const mv = stage((k) => 5 * k + 5, 1), pu = stage((k) => 5 * k + 6, 5), pi = stage((k) => 5 * k + 11, 5), pa = stage((k) => 5 * k + 16, 5);
check('Option 1: Move cycles and busy time match hand calc', r1['Move to rack (pallet jack)'].workCyclesStarted === mv.cycles && near(r1['Move to rack (pallet jack)'].fractionTimeWorking, mv.busy / T));
check('Option 1: Putaway matches', r1.Putaway.workCyclesStarted === pu.cycles && near(r1.Putaway.fractionTimeWorking, pu.busy / T));
check('Option 1: Picking matches', r1.Picking.workCyclesStarted === pi.cycles && near(r1.Picking.fractionTimeWorking, pi.busy / T));
check('Option 1: Packing matches', r1.Packing.workCyclesStarted === pa.cycles && near(r1.Packing.fractionTimeWorking, pa.busy / T));
let done1 = 0; for (let k = 1; k <= 96; k++) if (5 * k + 21 <= T) done1++;
check(`Option 1: ${done1} finished orders in Staging (baseline without movement is 92)`, r1['Staging (outbound)'].finalInventory === done1 && done1 === 91);
check('Option 1: hand calc numbers are 95/94/93/92 cycles and 94 busy minutes at the move step', mv.cycles === 95 && pu.cycles === 94 && pi.cycles === 93 && pa.cycles === 92 && mv.busy === 94);

// ---------- Option 3: forklift
const m3 = load('simple-warehouse-move-option3-forklift'); const res3 = runSimulations(m3); const r3 = res3.overallMeans;
// pallet 1 reaches the bay at t=10; forklift starts 15 m (1 cell) away at 60 m/min = 0.25 min, carries 0.5 => delivered 10.75.
// pallet k>=2 reaches the bay at 5k+5; forklift is at the rack side (30 m): 0.5 empty + 0.5 loaded => delivered 5k+6.
const pickups = []; for (let k = 1; k <= 96; k++) { const t = 5 * k + 5; if (t + (k === 1 ? 0.25 : 0.5) <= T) pickups.push({ k, wait: k === 1 ? 0.25 : 0.5, loaded: 0.5 }); }
check('Option 3: forklift starts 94 pickups (pallets 1..94)', r3.Forklift.tasksStarted === 94 && pickups.length === 94);
// travel minutes inside the run: all pickups complete their empty+loaded legs before 480 except none cut off (pallet 94 delivered at 476)
const travel = pickups.reduce((s, p) => s + p.wait + p.loaded, 0); // 0.75 + 93*1.0 = 93.75
check('Option 3: forklift travel time = 93.75 min = 19.53% of the shift', near(travel, 93.75) && near(r3.Forklift.fractionTimeTraveling, travel / T) && near(r3.Forklift.fractionTimeIdle, 1 - travel / T));
check('Option 3: bay wait for the empty drive = (0.25 + 93*0.5)/94', near(r3['Receiving bay'].meanCycleTime, (0.25 + 93 * 0.5) / 94));
check('Option 3: rack-side staging never waits (Putaway is free when the pallet arrives)', r3['Rack-side staging'].meanCycleTime === 0);
const pu3 = stage((k) => (k === 1 ? 10.75 : 5 * k + 6), 5);
check('Option 3: Putaway cycles and busy time match hand calc', r3.Putaway.workCyclesStarted === pu3.cycles && near(r3.Putaway.fractionTimeWorking, pu3.busy / T));
check('Option 3: same 91 finished orders as Option 1 (one forklift is never the bottleneck here)', r3['Staging (outbound)'].finalInventory === 91);
check('Option 3: every pallet really travelled 30 m (distance recorded on the item log)', res3.itemLog.filter((i) => i.visits.some((v) => /Staging/.test(v.element))).slice(0, 5).every((i) => Math.abs(i.distanceTraveled - 30) < 1e-9));
const first = res3.itemLog[0]; const atPutaway = first.visits.find((v) => v.element === 'Putaway');
check('Option 3: pallet 1 reaches Putaway at 10.75', near(atPutaway.arrive, 10.75));
check('Option 3: model has no validation errors', validateModel(m3).errors.length === 0 && !validateModel(m3).warnings.some((w) => /bypassed/.test(w)));

// ---------- the trap: carrying out of a buffer that feeds a Work Station directly
const trap = JSON.parse(JSON.stringify(m3)); trap.elements.find((e) => e.id === 'bay').outputs = [{ to: 'putaway', groupSize: 1 }];
trap.elements = trap.elements.filter((e) => e.id !== 'rackside');
check('Trap: a carried buffer that feeds a Work Station directly now gets a warning', validateModel(trap).warnings.some((w) => /bypassed/.test(w)));
const rt = runSimulations(trap);
check('Trap (why the warning matters): items travel 0 m, the forklift is not what moves them', rt.itemLog.slice(0, 3).every((i) => i.distanceTraveled === 0));

// ---------- sensitivity: slower forklift. Round trip 2*30/v. At v=10 m/min the round trip is 6 min > 5 min arrivals => forklift is the bottleneck
const slow = JSON.parse(JSON.stringify(m3)); slow.elements.find((e) => e.id === 'forklift').speed = 10;
const rs = runSimulations(slow).overallMeans;
// pallet 1: bay at 10, empty leg 1.5 (15 m), loaded 3 => delivered 14.5; later pickups cycle every 6 min (3 empty + 3 loaded) => delivery j at 14.5 + 6(j-1)
let n = 0; for (let j = 1; j <= 96; j++) { const dlv = 14.5 + 6 * (j - 1); if (dlv + 15 <= T) n++; }
check(`Slow forklift (10 m/min): orders finished = ${n} by hand`, rs['Staging (outbound)'].finalInventory === n);
check('Slow forklift: pallets queue in the bay', rs['Receiving bay'].maxInventory > 5);
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
