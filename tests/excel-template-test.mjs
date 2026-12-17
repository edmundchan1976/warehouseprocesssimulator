// Reads the real .xlsx templates with SheetJS (as the browser does) and checks the import rules.
// SheetJS is not shipped with the app (the browser loads it from a CDN); this test needs it installed
// somewhere resolvable (npm i xlsx), otherwise it reports SKIPPED rather than passing silently.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { createRequire } from 'module';
import { modelFromSheets } from '../spreadsheet.mjs'; import { runSimulations } from '../engine.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
let XLSX = null;
for (const base of [here, '/tmp/xl/', process.env.NODE_PATH || '/nonexistent/']) { try { XLSX = createRequire(path.join(base, 'x.js'))('xlsx'); break; } catch { /* next */ } }
if (!XLSX) { console.log('excel-template: SKIPPED (xlsx package not installed)'); process.exit(0); }
let pass = 0, fail = 0; const check = (l, c) => { if (c) pass++; else { fail++; console.log('FAIL:', l); } };
const load = (f) => { const wb = XLSX.readFile(path.join(here, '..', 'templates', f)); const o = {}; for (const n of wb.SheetNames) o[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', blankrows: true }); return o; };

const ex = load('warehouse-model-template-EXAMPLE.xlsx');
const r = modelFromSheets(ex);
check('example imports: ' + r.errors.join('|'), r.ok);
const truth = JSON.parse(fs.readFileSync(path.join(here, '..', 'models', 'simple-warehouse-fixed-5min.json')));
const a = runSimulations(r.model); const b = runSimulations(truth);
check('example = shipped model results', JSON.stringify(a.overallMeans) === JSON.stringify(b.overallMeans));
// hand-calculated ground truth for the example (see fixed-5min-warehouse-test)
const m = a.overallMeans;
check('96 arrivals', m['Inbound pallets'].objectsEntering === 96);
check('Receiving 96 cycles, 475/480 busy', m['Receiving'].workCyclesStarted === 96 && Math.abs(m['Receiving'].fractionTimeWorking - 475 / 480) < 1e-9);
check('Staging holds 92', m['Staging (outbound)'].finalInventory === 92);
check('layout rows/cols kept', r.model.elements.find((e) => e.id === 'storage').position.col === 4);

const blank = load('warehouse-model-template-BLANK.xlsx');
const rb = modelFromSheets(blank);
check('blank template is refused with a clear message', !rb.ok && rb.errors.some((e) => /no steps/i.test(e)));

const clone = () => JSON.parse(JSON.stringify(ex));
const idx = (s, h) => s[0].indexOf(h);
function expectErr(label, mutate, re) { const s = clone(); mutate(s); const x = modelFromSheets(s); check(label + ' -> ' + x.errors.join('|'), !x.ok && x.errors.some((e) => re.test(e))); }
expectErr('unknown flow target', (s) => { s.Flow[1][1] = 'NOPE'; }, /Flow row 2.*NOPE/);
expectErr('duplicate id', (s) => { s.Processes[3][0] = s.Processes[2][0]; }, /used twice/);
expectErr('bad type', (s) => { s.Processes[2][2] = 'Robot'; }, /unknown Type/);
expectErr('missing param', (s) => { s.Processes[3][idx(s.Processes, 'Param 1')] = ''; }, /needs numbers/);
expectErr('text param', (s) => { s.Processes[3][idx(s.Processes, 'Param 1')] = 'five'; }, /needs numbers/);
expectErr('bad distribution', (s) => { s.Processes[3][idx(s.Processes, 'Time distribution')] = 'Gauss'; }, /unknown time distribution/);
expectErr('negative time', (s) => { s.Processes[3][idx(s.Processes, 'Param 1')] = -3; }, /negative/);
expectErr('bad control', (s) => { s.Control[2][1] = 'lots'; }, /Time units/);
expectErr('missing sheet', (s) => { delete s.Flow; }, /no "Flow" sheet/);
// accepted variations
{ const s = clone(); s.Processes[3][2] = 'work station'; s.Processes[3][1] = '  Receiving  '; s.Processes.push(['#idea', 'ignored', 'Buffer']); const x = modelFromSheets(s); check('type alias + comment row accepted: ' + x.errors.join('|'), x.ok && x.model.elements.length === 8); }
// decision point percentages
{ const s = clone(); s.Processes.push(['DEC', 'Split', 'DecisionPoint', 2, 6, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']); s.Processes.push(['EXA', 'Exit A', 'Exit', 3, 6]); s.Processes.push(['EXB', 'Exit B', 'Exit', 4, 6]);
  s.Flow.push(['DEC', 'EXA', '', 70, '', '']); s.Flow.push(['DEC', 'EXB', '', 20, '', '']);
  const x = modelFromSheets(s); check('percent not 100 refused', !x.ok && x.errors.some((e) => /add up to 90/.test(e)));
  s.Flow[s.Flow.length - 1][3] = 30; const y = modelFromSheets(s); check('percent 70/30 accepted: ' + y.errors.join('|'), y.ok); }
console.log(`excel-template: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
