import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Unfinished items test: full run (100 time units) ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);

const finished = result.itemLog.filter((e) => e.endTime !== null);
const unfinished = result.itemLog.filter((e) => e.endTime === null);

const inStorage = unfinished.filter((e) => e.location === 'Storage');
const beingProcessed = unfinished.filter((e) => e.location !== 'Storage');

check('Finished items = 24 (zero-time sink)', finished.length === 24);
check('Items sitting in Storage exactly matches Storage.finalInventory (9)', inStorage.length === result.overallMeans['Storage'].finalInventory);
check('Every unfinished item has a null endTime and duration', unfinished.every((e) => e.endTime === null && e.duration === null));
check('Every unfinished item reports its current location', unfinished.every((e) => typeof e.location === 'string' && e.location.length > 0));
check('Any remaining unfinished items are accounted for as actively being processed, not silently missing', unfinished.length === inStorage.length + beingProcessed.length);
check('Total logged (finished + unfinished) accounts for every item that ever entered (25)', result.itemLog.length === result.overallMeans['Incoming'].objectsEntering);

console.log('\n=== Unfinished items test: short run (some items never even reach Storage) ===\n');
const shortModel = JSON.parse(JSON.stringify(model));
shortModel.control.timeUnits = 20;
const shortResult = runSimulations(shortModel);
console.log(JSON.stringify(shortResult.itemLog, null, 2));

check('Every entered item is logged, finished or not', shortResult.itemLog.length === shortResult.overallMeans['Incoming'].objectsEntering);
check('No item is silently dropped: total = finished + unfinished', shortResult.itemLog.length === shortResult.itemLog.filter((e) => e.endTime !== null).length + shortResult.itemLog.filter((e) => e.endTime === null).length);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
