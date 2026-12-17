import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { buildItemActivityLogExportRows } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Item activity log export test: per-process breakdown ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);
const rows = buildItemActivityLogExportRows(result, 'minutes');
const item1Rows = rows.filter((r) => r['Item'] === 'Item 1');
console.log(JSON.stringify(item1Rows, null, 2));

check('Item 1 has one row per process visited, plus a final exit row (Queue, Putaway, Storage, Outgoing = 4 rows)', item1Rows.length === 4);
check('Rows are in visiting order: Queue, Putaway, Storage, then the exit', item1Rows.map((r) => r['Process']).join(',') === 'Queue,Putaway,Storage,Outgoing');
check('Every row has a numeric Start', item1Rows.every((r) => typeof r['Start (min)'] === 'number'));
check('Every row for a finished item has numeric End and Duration', item1Rows.every((r) => typeof r['End (min)'] === 'number' && typeof r['Duration (min)'] === 'number'));
check('Duration is exactly End minus Start for every row', item1Rows.every((r) => Math.abs(r['Duration (min)'] - (r['End (min)'] - r['Start (min)'])) < 1e-9));
check('Intermediate process rows say Completed', item1Rows.slice(0, 3).every((r) => r['Status'] === 'Completed'));
check('The final row says Exited', item1Rows[3]['Status'] === 'Exited');
check('Consecutive rows chain perfectly (each End = next Start, a readable continuous story)', item1Rows.every((r, i) => i === 0 || r['Start (min)'] === item1Rows[i - 1]['End (min)']));

const unfinishedItemLog = result.itemLog.find((e) => e.endTime == null);
const unfinishedRows = rows.filter((r) => r['Item'] === `Item ${unfinishedItemLog.itemId}`);
console.log('\nUnfinished item rows:', JSON.stringify(unfinishedRows, null, 2));
check('An unfinished item has no final exit row (it never exited)', unfinishedRows[unfinishedRows.length - 1]['Status'] === 'Still in progress');
check('The unfinished item\'s last row has blank End/Duration', unfinishedRows[unfinishedRows.length - 1]['End (min)'] === '' && unfinishedRows[unfinishedRows.length - 1]['Duration (min)'] === '');

const allKeys = new Set();
rows.forEach((r) => Object.keys(r).forEach((k) => allKeys.add(k)));
check('Every row has the exact same set of columns (safe for XLSX.utils.json_to_sheet)', rows.every((r) => Object.keys(r).length === allKeys.size));

const hourRows = buildItemActivityLogExportRows(result, 'hours');
check('Column headers adapt to the currently configured time unit', Object.keys(hourRows[0]).some((k) => k.includes('(hr)')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
