import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { stateFromModel, modelFromState } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const modelsDir = path.join(__dirname, '../models');
const files = readdirSync(modelsDir).filter((f) => f.endsWith('.json'));

let pass = 0, fail = 0;

function deepClose(a, b, path0 = '') {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) < 1e-9 || a === b;
  }
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a), keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => deepClose(a[k], b[k], `${path0}.${k}`));
  }
  return false;
}

for (const file of files) {
  const original = JSON.parse(readFileSync(path.join(modelsDir, file), 'utf8'));
  // force a fixed seed so both runs are deterministic and directly comparable
  const control = { ...original.control, seed: 12345, numSimulations: Math.min(original.control.numSimulations, 200) };
  const originalForRun = { ...original, control };

  const canvasState = stateFromModel(original);
  const roundTripped = modelFromState(canvasState, control);

  let resultOriginal, resultRoundTrip, engineError = null;
  try {
    resultOriginal = runSimulations(originalForRun);
    resultRoundTrip = runSimulations(roundTripped);
  } catch (err) {
    engineError = err.message;
  }

  console.log(`\n=== ${file} ===`);
  if (engineError) {
    console.log(`FAIL: engine threw an error -- ${engineError}`);
    fail++;
    continue;
  }

  const namesOriginal = Object.keys(resultOriginal.overallMeans);
  const namesRoundTrip = Object.keys(resultRoundTrip.overallMeans);
  const sameNames = namesOriginal.length === namesRoundTrip.length && namesOriginal.every((n) => namesRoundTrip.includes(n));
  console.log(`${sameNames ? 'PASS' : 'FAIL'}: same set of elements in results`);
  sameNames ? pass++ : fail++;

  let allStatsMatch = true;
  const mismatches = [];
  for (const name of namesOriginal) {
    const a = resultOriginal.overallMeans[name];
    const b = resultRoundTrip.overallMeans[name];
    for (const key of Object.keys(a)) {
      if (key === 'trackingSeries') continue; // array of {t,level} objects; order-sensitive but not the point of this check
      if (!deepClose(a[key], b[key])) {
        allStatsMatch = false;
        mismatches.push(`${name}.${key}: ${JSON.stringify(a[key])} vs ${JSON.stringify(b[key])}`);
      }
    }
  }
  console.log(`${allStatsMatch ? 'PASS' : 'FAIL'}: all result stats identical between original and round-tripped model`);
  if (!allStatsMatch) mismatches.forEach((m) => console.log(`  mismatch: ${m}`));
  allStatsMatch ? pass++ : fail++;

  // also confirm resources round-tripped (the bug we specifically fixed)
  if (original.resources && original.resources.length > 0) {
    const resourcesMatch = JSON.stringify(original.resources) === JSON.stringify(roundTripped.resources);
    console.log(`${resourcesMatch ? 'PASS' : 'FAIL'}: model-level resources preserved through round trip`);
    resourcesMatch ? pass++ : fail++;
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
