import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, actual, expected, tol = 1e-9) {
  const ok = Math.abs(actual - expected) <= tol;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label} -- got ${actual}, expected ${expected}`);
  if (ok) pass++; else fail++;
}

console.log('=== Edge volume test (single-rep model, exact cross-check) ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);
console.log('Edge volumes:', JSON.stringify(result.edgeVolumes, null, 2));

check('Incoming->Queue matches objectsEntering', result.edgeVolumes['in->queue'], result.overallMeans['Incoming'].objectsEntering);
check('Queue->Putaway matches Queue objectsLeaving', result.edgeVolumes['queue->putaway'], result.overallMeans['Queue'].objectsLeaving);
check('Storage->Outgoing matches Outgoing objectsLeaving', result.edgeVolumes['storage->out'], result.overallMeans['Outgoing'].objectsLeaving);

const storageInflow = result.overallMeans['Storage'].finalInventory + result.overallMeans['Storage'].objectsLeaving;
check('Putaway->Storage matches Storage\'s actual inflow (finalInventory + objectsLeaving)', result.edgeVolumes['putaway->storage'], storageInflow);

console.log('\n=== Edge volume test (averaged across multiple replications) ===\n');
const multiModel = JSON.parse(JSON.stringify(model));
multiModel.control.numSimulations = 50;
multiModel.elements.find((e) => e.id === 'in').arrival.interarrival = { dist: 'Exp', params: [4] };
const multiResult = runSimulations(multiModel);
console.log('Averaged edge volumes:', JSON.stringify(multiResult.edgeVolumes, null, 2));

check('Averaged Incoming->Queue matches averaged objectsEntering (Unlimited buffer, nothing ever rejected)', multiResult.edgeVolumes['in->queue'], multiResult.overallMeans['Incoming'].objectsEntering, 0.01);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
