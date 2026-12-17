import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { buildVsmData, distributionMean } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== distributionMean unit tests ===\n');
check('Fixed distribution mean = its value', distributionMean({ dist: 'Fixed', params: [7] }) === 7);
check('Exp distribution mean = its rate parameter', distributionMean({ dist: 'Exp', params: [3] }) === 3);
check('Nor distribution mean = its mean parameter (ignores std dev)', distributionMean({ dist: 'Nor', params: [5, 1] }) === 5);
check('Uni distribution mean = midpoint of range', distributionMean({ dist: 'Uni', params: [2, 8] }) === 5);
check('Dis distribution mean = probability-weighted average', distributionMean({ dist: 'Dis', table: [{ value: 10, pct: 70 }, { value: 20, pct: 30 }] }) === 13);

console.log('\n=== VSM data test: receiving dock (no worker) ===\n');
const model1 = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result1 = runSimulations(model1);
const vsm1 = buildVsmData(model1, result1, 'minutes');
console.log(JSON.stringify(vsm1, null, 2));

check('Nodes include every real element', vsm1.nodes.length === 5);
check('Putaway is a process node with no operators (self-rate, no worker)', vsm1.nodes.find((n) => n.name === 'Putaway').operators === null);
check('Storage is an inventory node with the already-known meanInventory (0 with a zero-time sink)', Math.abs(vsm1.nodes.find((n) => n.name === 'Storage').units - 0) < 0.01);

const storageNode = vsm1.nodes.find((n) => n.name === 'Storage');
check('Storage waitDays = 0 (zero-time sink)', Math.abs(storageNode.waitDays - 0) < 1e-9);

// The fix for "why is Putaway 2.9 instead of the configured 3": cycle time
// now reads the CONFIGURED distribution directly (Fixed(3) here), not an
// empirical average subject to boundary-effect noise.
const putawayNode = vsm1.nodes.find((n) => n.name === 'Putaway');
check('Putaway cycleTimeNative = exactly the configured Fixed(3), not a noisy empirical average', putawayNode.cycleTimeNative === 3);

const incomingNode = vsm1.nodes.find((n) => n.name === 'Incoming');
check('Incoming shows its configured interval (Fixed(4)) exactly', incomingNode.intervalNative === 4);
const outgoingNode = vsm1.nodes.find((n) => n.name === 'Outgoing');
check('Outgoing (Exit) is an instant sink: interval 0 and flagged isSink', outgoingNode.intervalNative === 0 && outgoingNode.isSink === true);

check('Ladder now includes every element (Incoming, Queue, Putaway, Storage, Outgoing) for full visual alignment with the top row', vsm1.ladder.length === 5);
check('Ladder pattern: Incoming(interval) Queue(wait) Putaway(process) Storage(wait) Outgoing(interval)',
  vsm1.ladder.map((s) => s.unit).join(',') === 'interval,wait,C/T,wait,interval');

check('Arrows carry batch size (groupSize) where a Buffer connects onward', vsm1.arrows.find((a) => a.fromId === 'queue').batchSize === 1);

// --- PLT / VAT: correct calculations, hand-derived ---
// VAT = only value-add (process) segments = Putaway's 3 min exactly.
check('VAT = 3 (only Putaway counts -- Incoming/Outgoing intervals are pacing, not value-add work)', vsm1.vat === 3);
// PLT = all wait days + Putaway's 3 min converted to days = (0 + 0 + 3/1440) days.
const expectedPlt = (0 + 0 + 3 / 1440);
check(`PLT = sum of all wait time + value-add time, converted to days (${expectedPlt.toFixed(6)})`, Math.abs(vsm1.plt - expectedPlt) < 1e-9);
check('PLT does NOT include Incoming/Outgoing intervals (they are pacing, not lead time experienced by a unit)', vsm1.plt < 1); // would be much larger if 4+6 min were wrongly included at scale

console.log('\n=== VSM data test: receiving dock WITH a worker ===\n');
const model2 = JSON.parse(readFileSync(path.join(__dirname, '../models/receiving-dock-with-worker.json'), 'utf8'));
const result2 = runSimulations(model2);
const vsm2 = buildVsmData(model2, result2, 'minutes');

check('WorkerResource itself is excluded from the node sequence', !vsm2.nodes.some((n) => n.id === 'picker'));
check('Putaway shows operators=1 (the connected Picker worker pool)', vsm2.nodes.find((n) => n.name === 'Putaway').operators === 1);
check('Quality Check also shows operators=1 (same shared worker)', vsm2.nodes.find((n) => n.name === 'Quality Check').operators === 1);
// Both worker-driven stations are configured with the same worker's Fixed(3) serviceTime.
check('Putaway cycle time comes from the connected worker\'s serviceTime (Fixed(3)) when useWorkerRate is set', vsm2.nodes.find((n) => n.name === 'Putaway').cycleTimeNative === 3);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
