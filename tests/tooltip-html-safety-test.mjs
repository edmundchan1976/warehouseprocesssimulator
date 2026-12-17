import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { escapeAttr, explainStat } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== escapeAttr unit tests ===\n');
check('escapes double quotes', escapeAttr('say "hi"') === 'say &quot;hi&quot;');
check('escapes ampersands', escapeAttr('a & b') === 'a &amp; b');
check('does not double-escape', escapeAttr('"') === '&quot;' && !escapeAttr('"').includes('&amp;quot;'));
check('escapes angle brackets', escapeAttr('<script>') === '&lt;script&gt;');
check('leaves apostrophes alone (safe inside double-quoted attributes)', escapeAttr("it's fine") === "it's fine");
check('leaves newlines intact (rendered as line breaks by the tooltip)', escapeAttr('a\nb') === 'a\nb');

function buildAttr(raw) {
  return `data-explain="${escapeAttr(raw)}"`;
}
function attrValueIsSafe(attrString) {
  const match = attrString.match(/^data-explain="([\s\S]*)"$/);
  if (!match) return false;
  return !match[1].includes('"');
}

console.log('\n=== Real explanation strings, checked for attribute-breaking characters ===\n');
const modelsDir = path.join(__dirname, '../models');
const files = readdirSync(modelsDir).filter((f) => f.endsWith('.json'));
let allSafe = true;
for (const file of files) {
  const model = JSON.parse(readFileSync(path.join(modelsDir, file), 'utf8'));
  const result = runSimulations({ ...model, control: { ...model.control, numSimulations: Math.min(model.control.numSimulations, 3) } });
  for (const el of model.elements) {
    const stats = result.overallMeans[el.name];
    if (!stats) continue;
    for (const key of Object.keys(stats)) {
      if (key === 'trackingSeries') continue;
      const explanation = explainStat(el.type, key, stats, { T: model.control.timeUnits });
      if (!explanation) continue;
      const attr = buildAttr(explanation);
      if (!attrValueIsSafe(attr)) { allSafe = false; console.log(`UNSAFE: ${el.type}.${key} -> ${attr}`); }
    }
  }
}
check('every real explanation string produces a safe, unbreakable HTML attribute', allSafe);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
