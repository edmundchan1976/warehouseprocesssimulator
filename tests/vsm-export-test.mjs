import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { buildVsmExportRows } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== VSM export rows test ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);
const rows = buildVsmExportRows(model, result, 'minutes');
console.log(JSON.stringify(rows, null, 2));

check('One row per real element plus TOTAL/PLT/VAT summary rows (5 elements + 3 summary rows = 8)', rows.length === 8);
check('Row order matches actual flow (Incoming first)', rows[0]['Element'] === 'Incoming');

const putawayRow = rows.find((r) => r['Element'] === 'Putaway');
check('Process row has the configured cycle time exactly (3, not the old noisy 2.88)', putawayRow['Cycle time (native unit)'] === 3);
check('Process row has no inventory/wait/interval columns (blank, not a Buffer or endpoint)', putawayRow['Inventory (units)'] === '' && putawayRow['Wait (days)'] === '' && putawayRow['Interval (native unit)'] === '');

const storageRow = rows.find((r) => r['Element'] === 'Storage');
check('Inventory row has units matching already-validated meanInventory (0 with a zero-time sink)', storageRow['Inventory (units)'] === 0);
check('Inventory row has no cycle-time/operators/interval columns (blank, not a Work Station or endpoint)', storageRow['Cycle time (native unit)'] === '' && storageRow['Operators'] === '' && storageRow['Interval (native unit)'] === '');

const outgoingRow = rows.find((r) => r['Element'] === 'Outgoing');
check('Outgoing (Exit) row says it is an instant sink', outgoingRow['Interval (native unit)'] === '0 (instant sink)');

const pltRow = rows.find((r) => r['Element'] === 'PLT (process lead time)');
const vatRow = rows.find((r) => r['Element'] === 'VAT (value-added time)');
check('PLT summary row present with the correct value', pltRow && Math.abs(pltRow['Wait (days)'] - 0.002) < 0.001);
check('VAT summary row present with the correct value (3, matching Putaway alone)', vatRow && vatRow['Cycle time (native unit)'] === 3);

check('Every row is a flat plain object (safe for XLSX.utils.json_to_sheet)', rows.every((r) => typeof r === 'object' && !Array.isArray(r)));
const allKeys = new Set();
rows.forEach((r) => Object.keys(r).forEach((k) => allKeys.add(k)));
check('Every row has the exact same set of columns (no ragged rows)', rows.every((r) => Object.keys(r).length === allKeys.size));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
