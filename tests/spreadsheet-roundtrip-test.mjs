// Every sample model -> tables -> model must run to identical results.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { modelToSheets, modelFromSheets } from '../spreadsheet.mjs';
import { runSimulations } from '../engine.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
function check(l, c) { if (c) pass++; else { fail++; console.log('FAIL:', l); } }
const dir = path.join(here, '..', 'models');
const strip = (r) => JSON.stringify(r.overallMeans, (k, v) => (k === 'trackingSeries' ? undefined : v)) + JSON.stringify(r.edgeVolumes) + JSON.stringify(r.itemLog.length);
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, f)));
  m.control = { ...m.control, seed: m.control.seed ?? 3, numSimulations: Math.min(m.control.numSimulations, 20) };
  const sheets = modelToSheets(m);
  const { warnings, ...tables } = sheets;
  // simulate what a spreadsheet does to cells: numbers stay numbers, everything else is text
  const back = modelFromSheets(JSON.parse(JSON.stringify(tables)));
  check(f + ' imports without errors: ' + back.errors.join(' | '), back.ok);
  if (!back.ok) continue;
  check(f + ' same element count', back.model.elements.length === m.elements.length);
  check(f + ' identical results', strip(runSimulations(m)) === strip(runSimulations(back.model)));
  check(f + ' control kept', back.model.control.timeUnits === m.control.timeUnits && back.model.control.seed === m.control.seed);
}
console.log(`spreadsheet-roundtrip: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
