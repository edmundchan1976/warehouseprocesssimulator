import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { keyMetricsFor, orderElementsForDisplay } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const model = JSON.parse(readFileSync(path.join(__dirname, '../models/simple-example-receiving-dock.json'), 'utf8'));
const result = runSimulations(model);

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Value stream key metrics test ===\n');

const ordered = orderElementsForDisplay(model);
console.log('Flow order:', ordered.map((e) => e.name).join(' -> '));
check('Flow order matches the real process (Incoming first, Outgoing last)', ordered[0].name === 'Incoming' && ordered[ordered.length - 1].name === 'Outgoing');

const incomingMetrics = keyMetricsFor('Entrance', result.overallMeans['Incoming']);
check('Entrance summary shows objectsEntering as "in"', incomingMetrics.length === 1 && incomingMetrics[0].label === 'in' && incomingMetrics[0].value === 25);

const putawayMetrics = keyMetricsFor('WorkStation', result.overallMeans['Putaway']);
check('Work Station summary shows cycles and busy%', putawayMetrics.some((m) => m.label === 'cycles' && m.value === 25) && putawayMetrics.some((m) => m.label === 'busy' && m.isPct));

const storageMetrics = keyMetricsFor('Buffer', result.overallMeans['Storage']);
check('Buffer summary shows avg waiting and ended-with (both 0: the zero-time sink drains Storage instantly)', storageMetrics.some((m) => m.label === 'avg waiting' && m.value === 0) && storageMetrics.some((m) => m.label === 'ended with' && m.value === 0));

const outgoingMetrics = keyMetricsFor('Exit', result.overallMeans['Outgoing']);
check('Exit summary shows objectsLeaving as "out"', outgoingMetrics.length === 1 && outgoingMetrics[0].label === 'out' && outgoingMetrics[0].value === 24);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
