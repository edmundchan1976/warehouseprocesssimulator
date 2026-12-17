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

console.log('=== Transfer events test ===\n');
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);

check('transferEvents exists and is non-empty', result.transferEvents.length > 0);
check('Events are chronologically sorted', result.transferEvents.every((e, i) => i === 0 || e.t >= result.transferEvents[i - 1].t));

for (const [edgeKey, expectedVolume] of Object.entries(result.edgeVolumes)) {
  const [fromId, toId] = edgeKey.split('->');
  const matchingEvents = result.transferEvents.filter((e) => e.fromId === fromId && e.toId === toId);
  const summedQty = matchingEvents.reduce((s, e) => s + e.qty, 0);
  check(`Transfer events for ${edgeKey} sum to exactly the already-validated edge volume (${expectedVolume})`, summedQty === expectedVolume);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
