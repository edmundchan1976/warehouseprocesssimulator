// Value Stream Map: an inventory (waiting) step between every two directly
// connected flow steps, even when the model has no Buffer there and the wait
// is 0 -- so the map shows the triangle and the ladder steps down.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';
import { buildVsmData, buildVsmExportRows, computeVsmLayout } from '../model.mjs';

let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../models');
const load = (f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
const vsmOf = (m) => { m.control = { ...m.control, numSimulations: 3, seed: 1 }; return buildVsmData(m, runSimulations(m), 'minutes'); };

// Inbound -> Dock queue -> Receiving -> Putaway -> Storage -> Picking -> Packing -> Staging
const v = vsmOf(load('simple-warehouse-fixed-5min.json'));
const seq = v.nodes.map((n) => (n.implicit ? '[wait]' : n.name));
check('a wait step sits between Receiving and Putaway', seq.join(' > ').includes('Receiving > [wait] > Putaway'));
check('a wait step sits between Picking and Packing', seq.join(' > ').includes('Picking > [wait] > Packing'));
check('no wait step added where a real buffer already is', !seq.join(' > ').includes('Dock queue > [wait]') && !seq.join(' > ').includes('[wait] > Dock queue'));
check('exactly 2 added wait steps', v.nodes.filter((n) => n.implicit).length === 2);
const gap = v.nodes.find((n) => n.implicit);
check('added step looks like an empty buffer: inventory kind, 0 units, 0 wait', gap.kind === 'inventory' && gap.units === 0 && gap.waitDays === 0);

// ladder alternates: every process is followed by a wait step before the next process
const units = v.ladder.map((s) => s.unit);
let alternates = true;
for (let i = 1; i < units.length; i++) if (units[i] === 'C/T' && units[i - 1] === 'C/T') alternates = false;
check('ladder never has two process steps side by side (always a wait/down step between)', alternates);
check('added wait steps are in the ladder at 0 time', v.ladder.filter((s) => s.id.startsWith('gap:')).every((s) => s.unit === 'wait' && s.days === 0));

// totals unchanged by 0-time steps
const vat = v.ladder.filter((s) => s.valueAdd).reduce((a, s) => a + s.native * s.weight, 0);
check('VAT still = sum of process cycle times (4 x 5 min)', Math.abs(v.vat - 20) < 1e-9 && Math.abs(vat - 20) < 1e-9);

// arrows go through the added step and keep the batch label
check('arrow Receiving -> wait step', v.arrows.some((a) => a.fromId === 'receiving' && a.toId.startsWith('gap:receiving')));
check('arrow wait step -> Putaway', v.arrows.some((a) => a.fromId.startsWith('gap:receiving') && a.toId === 'putaway'));
check('no direct Receiving -> Putaway arrow any more', !v.arrows.some((a) => a.fromId === 'receiving' && a.toId === 'putaway'));

// export lists only real model elements
const rows = buildVsmExportRows(load('simple-warehouse-fixed-5min.json'), runSimulations({ ...load('simple-warehouse-fixed-5min.json'), control: { timeUnits: 480, numSimulations: 2, seed: 1 } }), 'minutes');
check('export has no rows for added wait steps', rows.every((r) => r.Element !== ''));

// Entrance/Exit connected straight to a process also get a wait step
const direct = {
  meta: { name: 'direct' },
  control: { timeUnits: 100, numSimulations: 2, seed: 1 },
  elements: [
    { id: 'in', type: 'Entrance', name: 'In', arrival: { mode: 'distribution', interarrival: { dist: 'Fixed', params: [10] }, numPerArrival: 1 }, outputs: [{ to: 'ws' }] },
    { id: 'ws', type: 'WorkStation', name: 'Work', workingTime: { dist: 'Fixed', params: [2] }, outputs: [{ to: 'out', numOut: 1 }] },
    { id: 'out', type: 'Exit', name: 'Out' },
  ],
};
const vd = vsmOf(direct);
check('Entrance -> process and process -> Exit both get a wait step', vd.nodes.map((n) => (n.implicit ? 'w' : n.id)).join(',') === 'in,w,ws,w,out');

// layout: consecutive buffers spread out instead of stacking
const lay = computeVsmLayout([{ id: 'p', kind: 'process' }, { id: 'b1', kind: 'inventory' }, { id: 'b2', kind: 'inventory' }, { id: 'q', kind: 'process' }]);
check('two buffers in a row get different positions (1/3 and 2/3)', Math.abs(lay.get('b1') - 1 / 3) < 1e-9 && Math.abs(lay.get('b2') - 2 / 3) < 1e-9);

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
