import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { explainStat, STAT_ORDER } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const modelsDir = path.join(__dirname, '../models');
const files = readdirSync(modelsDir).filter((f) => f.endsWith('.json'));

let pass = 0, fail = 0;
const missing = new Set();

for (const file of files) {
  const model = JSON.parse(readFileSync(path.join(modelsDir, file), 'utf8'));
  const result = runSimulations({ ...model, control: { ...model.control, numSimulations: Math.min(model.control.numSimulations, 5) } });
  for (const el of model.elements) {
    const stats = result.overallMeans[el.name];
    if (!stats) continue;
    for (const key of Object.keys(stats)) {
      if (key === 'trackingSeries') continue;
      const explanation = explainStat(el.type, key, stats, { T: model.control.timeUnits });
      if (!explanation) missing.add(`${el.type}.${key}`);
    }
  }
  if (result.overallResources) {
    for (const key of Object.keys(result.overallResources)) {
      const explanation = explainStat('Resource', 'meanNumberInUse', result.overallResources[key], {});
      if (!explanation) missing.add('Resource.meanNumberInUse');
    }
  }
}

console.log('=== Stat explanation coverage test ===\n');
if (missing.size === 0) {
  console.log('PASS: every stat key actually produced by any test model has a hover explanation.');
  pass++;
} else {
  console.log('FAIL: missing explanations for:', [...missing].join(', '));
  fail++;
}

let allOrderedKeysCovered = true;
for (const [type, keys] of Object.entries(STAT_ORDER)) {
  const fakeStats = Object.fromEntries(keys.map((k) => [k, 1]));
  for (const key of keys) {
    const explanation = explainStat(type, key, fakeStats, { T: 100 });
    if (!explanation) { allOrderedKeysCovered = false; console.log(`FAIL: no explanation for ${type}.${key}`); }
  }
}
console.log(allOrderedKeysCovered ? 'PASS: every curated STAT_ORDER key has an explanation.' : 'FAIL: some STAT_ORDER keys have no explanation.');
allOrderedKeysCovered ? pass++ : fail++;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
