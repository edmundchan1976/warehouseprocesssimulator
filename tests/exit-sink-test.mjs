// Exit is a pure, zero-time sink. All numbers hand-calculated.
import { runSimulations } from '../engine.mjs';
let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const fx = (v) => ({ dist: 'Fixed', params: [v] });
const ent = (id, gap, to) => ({ id, type: 'Entrance', name: id, arrival: { mode: 'distribution', interarrival: fx(gap), numPerArrival: 1 }, outputs: [{ to }] });
const exit = (gap = 1000) => ({ id: 'x', type: 'Exit', name: 'x', departure: { mode: 'distribution', interdeparture: fx(gap), numPerDeparture: 1 } });
const buf = (id, init, to, g = 1) => ({ id, type: 'Buffer', name: id, capacity: 'Unlimited', initial: fx(init), outputs: to ? [{ to, groupSize: g }] : [] });
const run = (elements, T = 100) => runSimulations({ meta: {}, control: { timeUnits: T, numSimulations: 1, seed: 1 }, resources: [], elements });

// 1. Entrance -> Exit: arrivals at 5,10,...,100 => 20 items, each leaves at the instant it arrives
let r = run([ent('e', 5, 'x'), exit()]);
check('Entrance->Exit: 20 items leave', r.overallMeans.x.objectsLeaving === 20);
check('Entrance->Exit: every item has duration 0', r.itemLog.length === 20 && r.itemLog.every((i) => i.duration === 0));
check('Entrance->Exit: sink reports only objectsLeaving', Object.keys(r.overallMeans.x).join(',') === 'objectsLeaving');

// 2. Buffer with 5 initial items -> Exit: all drain at t=0 regardless of a huge interdeparture setting
r = run([buf('b', 5, 'x'), exit(1e6)]);
check('Buffer->Exit: 5 leave, buffer empty, interdeparture setting ignored', r.overallMeans.x.objectsLeaving === 5 && r.overallMeans.b.finalInventory === 0);

// 3. groupSize 3, 10 items: 3 pulls x 3 = 9 items counted (not 3 pulls); 1 left behind
r = run([buf('b', 10, 'x', 3), exit()]);
check('Buffer groupSize 3 -> Exit counts 9 ITEMS and leaves 1', r.overallMeans.x.objectsLeaving === 9 && r.overallMeans.b.finalInventory === 1);

// 4. Conveyor(5 min) -> Exit: item entering at t leaves at t+5 exactly, nothing added by the sink
r = run([ent('e', 10, 'c'), { id: 'c', type: 'Conveyor', name: 'c', capacity: 'Unlimited', processingTime: fx(5), outputs: [{ to: 'x' }] }, exit()]);
// arrivals 10..100; ready at 15..105; exits by T=100: arrivals <=95 => 9 items
check('Conveyor->Exit: 9 items leave by t=100', r.overallMeans.x.objectsLeaving === 9);
check('Conveyor->Exit: finished-item duration is exactly the 5-min belt time (zero at the exit)', r.itemLog.filter((i) => i.endTime != null && i.exitName).every((i) => Math.abs(i.duration - 5) < 1e-9));

// 5. WorkStation numOut 2 -> Exit: 2 items per cycle
r = run([ent('e', 10, 'w'), { id: 'w', type: 'WorkStation', name: 'w', workingTime: fx(4), outputs: [{ to: 'x', numOut: 2 }] }, exit()]);
// starts at 10..100 (10), done at 14..: finished by 100 => starts<=96 => 9 cycles => 18 items
check('WorkStation numOut=2 -> Exit: 18 items', r.overallMeans.x.objectsLeaving === 18);

// 6. Exit settings never change results (same seed, different interdeparture/quantity)
const mk = (gap) => run([ent('e', 5, 'q'), buf('q', 0, 'w'), { id: 'w', type: 'WorkStation', name: 'w', workingTime: { dist: 'Exp', params: [3] }, outputs: [{ to: 'x', numOut: 1 }] }, exit(gap)], 300);
check('Exit interdeparture setting (1 vs 9999) has no effect on results', JSON.stringify(mk(1).overallMeans) === JSON.stringify(mk(9999).overallMeans));

// 7. Conservation through a sink: entered = left + still in system
const m = mk(1);
check('Items conserved: entered = left + in system', m.overallMeans.e.objectsEntering === m.overallMeans.x.objectsLeaving + m.itemLog.filter((i) => i.endTime == null || !i.exitName).length);
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
