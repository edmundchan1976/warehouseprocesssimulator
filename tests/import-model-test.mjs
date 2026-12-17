import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';
import { stateFromModel, modelFromState, checkImportedModel } from '../model.mjs';
let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../models');
const toCanvas = (m) => { const s = stateFromModel(m); return { ...s, pixelsPerUnit: s.pixelsPerUnit }; };

for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const orig = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  const exported1 = JSON.parse(JSON.stringify(modelFromState(toCanvas(orig), orig.control)));   // "Download model JSON"
  check(`${f}: exported file passes the import check`, checkImportedModel(exported1).ok);
  const exported2 = JSON.parse(JSON.stringify(modelFromState(toCanvas(exported1), exported1.control))); // import it, export again
  const pos = (m) => m.elements.map((e) => `${e.id}:${e.position.row},${e.position.col}`).join('|');
  check(`${f}: export -> import -> export keeps layout positions identical (no drift)`, pos(exported1) === pos(exported2));
  const seeded = (m) => ({ ...m, control: { ...m.control, seed: 1 } }); // some samples are unseeded (random)
  const a = runSimulations(seeded(orig)), b = runSimulations(seeded(exported1)), c = runSimulations(seeded(exported2));
  // Worker travel depends on real distances, which auto-layout on first load decides; the exported file must reproduce itself exactly
  check(`${f}: re-imported file gives identical seeded results to the first export`, JSON.stringify(b.overallMeans) === JSON.stringify(c.overallMeans));
  if (!orig.elements.some((e) => e.type === 'WorkerResource')) check(`${f}: results match the original model`, JSON.stringify(a.overallMeans) === JSON.stringify(b.overallMeans));
}

// error handling
check('not an object is rejected', !checkImportedModel([1, 2]).ok && !checkImportedModel(null).ok);
check('missing elements is rejected', !checkImportedModel({}).ok && !checkImportedModel({ elements: [] }).ok);
check('unknown type is rejected', checkImportedModel({ elements: [{ id: 'a', type: 'Robot' }] }).errors.some((e) => e.includes('unknown type')));
check('duplicate id is rejected', checkImportedModel({ elements: [{ id: 'a', type: 'Exit' }, { id: 'a', type: 'Exit' }] }).errors.some((e) => e.includes('Duplicate')));
check('dangling connection is rejected', checkImportedModel({ elements: [{ id: 'a', type: 'Buffer', capacity: 5, outputs: [{ to: 'zzz' }] }] }).errors.some((e) => e.includes('zzz')));
check('missing required settings are reported', checkImportedModel({ elements: [{ id: 'w', type: 'WorkStation' }] }).errors.some((e) => e.includes('workingTime')));
console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
