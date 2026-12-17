import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { buildWorkerActivityLog, buildWorkerActivityLogExportRows } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Worker activity log export test ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/receiving-dock-with-worker.json'), 'utf8'));
const result = runSimulations(model);
const log = buildWorkerActivityLog(model, result);
const rows = buildWorkerActivityLogExportRows(model, result, 'minutes');
console.log(JSON.stringify(rows.slice(0, 4), null, 2));

check('One export row per log entry (nothing dropped, full log is exportable)', rows.length === log.length);
check('Row count matches the full log, not just what the ~170px panel could show at once', rows.length > 10);

const firstRow = rows[0];
check('Columns use the model\'s actual time unit label (minutes here)', Object.keys(firstRow).some((k) => k.includes('(min)')));
check('Start/End/Duration are numeric, not strings (usable for sorting/filtering in a spreadsheet)', typeof firstRow['Start (min)'] === 'number' && typeof firstRow['End (min)'] === 'number' && typeof firstRow['Duration (min)'] === 'number');
check('Duration is exactly End minus Start for every row', rows.every((r) => Math.abs(r['Duration (min)'] - (r['End (min)'] - r['Start (min)'])) < 1e-9));
check('Every row is a flat plain object (safe for XLSX.utils.json_to_sheet)', rows.every((r) => typeof r === 'object' && !Array.isArray(r)));

const allKeys = new Set();
rows.forEach((r) => Object.keys(r).forEach((k) => allKeys.add(k)));
check('Every row has the exact same set of columns (no ragged rows)', rows.every((r) => Object.keys(r).length === allKeys.size));

// Confirm the time-unit label actually changes the column headers.
const hourRows = buildWorkerActivityLogExportRows(model, result, 'hours');
check('Column headers adapt to the currently configured time unit', Object.keys(hourRows[0]).some((k) => k.includes('(hr)')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
