import { modelFromState, buildVsmData } from '../model.mjs';
import { runSimulations } from '../engine.mjs';
let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const E = (id, type, config, i, y = 0) => ({ id, type, name: id, x: i * 60, y, placed: true, config });
const arr = (g) => ({ arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [g] }, numPerArrival: 1 } });
const ex = (g) => ({ departure: { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [g] }, numPerDeparture: 1 } });
const ws = (t) => ({ workingTime: { dist: 'Fixed', params: [t] }, resources: [] });
const buf = { capacity: 'Unlimited', initial: 0 };
const run = (elements, connections, T = 2000) => {
  const m = modelFromState({ cellSizeUnits: 5, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: null, elements, connections }, { timeUnits: T, numSimulations: 1, seed: 3 });
  return buildVsmData(m, runSimulations(m), 'minutes');
};
const DAY = 1440;

// A) Serial line with a Conveyor: Conveyor must appear and its transit time count toward PLT
let v = run([E('in', 'Entrance', arr(10), 0), E('c', 'Conveyor', { capacity: 'Unlimited', processingTime: { dist: 'Fixed', params: [5] } }, 1), E('w', 'WorkStation', ws(3), 2), E('out', 'Exit', ex(10), 3)],
  [{ from: 'in', to: 'c' }, { from: 'c', to: 'w' }, { from: 'w', to: 'out', numOut: 1 }]);
check('A: conveyor present as a VSM node', v.nodes.some((n) => n.id === 'c'));
check('A: conveyor wait = its 5 min transit', Math.abs(v.nodes.find((n) => n.id === 'c').waitDays - 5 / DAY) < 1e-9);
check('A: PLT = 5 + 3 minutes; VAT = 3', Math.abs(v.plt - 8 / DAY) < 1e-9 && v.vat === 3);

// B) Three parallel identical stations behind one buffer: VAT must be one C/T, not three
v = run([E('in', 'Entrance', arr(1), 0), E('q', 'Buffer', buf, 1), E('a', 'WorkStation', ws(4), 2, -60), E('b', 'WorkStation', ws(4), 2), E('c', 'WorkStation', ws(4), 2, 60), E('out', 'Exit', ex(1), 3)],
  [{ from: 'in', to: 'q' }, { from: 'q', to: 'a', groupSize: 1 }, { from: 'q', to: 'b', groupSize: 1 }, { from: 'q', to: 'c', groupSize: 1 }, { from: 'a', to: 'out', numOut: 1 }, { from: 'b', to: 'out', numOut: 1 }, { from: 'c', to: 'out', numOut: 1 }]);
check(`B: parallel stations VAT = one cycle time 4 (got ${v.vat})`, Math.abs(v.vat - 4) < 1e-9);

// C) 80/20 decision point, branch stations 2 and 10 minutes: VAT ~ 0.8*2 + 0.2*10 = 3.6
v = run([E('in', 'Entrance', arr(20), 0), E('d', 'DecisionPoint', {}, 1), E('a', 'WorkStation', ws(2), 2, -60), E('b', 'WorkStation', ws(10), 2, 60), E('out', 'Exit', ex(1), 3)],
  [{ from: 'in', to: 'd' }, { from: 'd', to: 'a', pct: 80 }, { from: 'd', to: 'b', pct: 20 }, { from: 'a', to: 'out', numOut: 1 }, { from: 'b', to: 'out', numOut: 1 }], 20000);
check(`C: decision-weighted VAT ~3.6 (got ${v.vat.toFixed(2)})`, Math.abs(v.vat - 3.6) < 0.4);

// D) Slow line that piles up stock must NOT shrink weights (serial => VAT is the plain sum)
v = run([E('in', 'Entrance', arr(1), 0), E('q', 'Buffer', buf, 1), E('w1', 'WorkStation', ws(5), 2), E('w2', 'WorkStation', ws(2), 3), E('out', 'Exit', ex(1), 4)],
  [{ from: 'in', to: 'q' }, { from: 'q', to: 'w1', groupSize: 1 }, { from: 'w1', to: 'w2', numOut: 1 }, { from: 'w2', to: 'out', numOut: 1 }], 500);
check(`D: serial bottleneck line VAT = 5+2 (got ${v.vat})`, v.vat === 7);

// E) Nothing ever leaves a buffer: PLT stays finite
v = run([E('in', 'Entrance', arr(5), 0), E('q', 'Buffer', buf, 1)], [{ from: 'in', to: 'q' }], 100);
check('E: dead-end buffer keeps PLT finite', Number.isFinite(v.plt));
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
