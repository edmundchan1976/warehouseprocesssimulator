// Builds templates/*.xlsx. Usage: node tools/make-template.mjs   (needs python3 + openpyxl)
// Column headings come from spreadsheet.mjs so the template and the importer can never disagree.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { execFileSync } from 'child_process';
import { modelToSheets, PROCESS_HEADERS, FLOW_HEADERS, PHASE_HEADERS, SCHEDULE_HEADERS, RESOURCE_HEADERS, CONTROL_ROWS } from '../spreadsheet.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.join(here, '..');
const example = JSON.parse(fs.readFileSync(path.join(root, 'models', 'simple-warehouse-fixed-5min.json')));
const ex = modelToSheets(example); delete ex.warnings;
const blankSheets = { Control: [['Setting', 'Value', 'Help'], ...CONTROL_ROWS.map((r) => [...r])], Processes: [PROCESS_HEADERS], Flow: [FLOW_HEADERS], Phases: [PHASE_HEADERS], Schedule: [SCHEDULE_HEADERS], Resources: [RESOURCE_HEADERS] };
fs.mkdirSync('/tmp/tpl', { recursive: true });
fs.writeFileSync('/tmp/tpl/example.json', JSON.stringify(ex)); fs.writeFileSync('/tmp/tpl/blank.json', JSON.stringify(blankSheets));
for (const [src, out, label] of [['example', 'warehouse-model-template-EXAMPLE.xlsx', 'EXAMPLE'], ['blank', 'warehouse-model-template-BLANK.xlsx', 'BLANK']]) {
  execFileSync('python3', [path.join(here, 'build_template.py'), `/tmp/tpl/${src}.json`, path.join(root, 'templates', out), label], { stdio: 'inherit' });
}
