import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { buildLayoutSvg, statLines, likelyBottlenecks } from '../layoutPicture.mjs'; import { runSimulations } from '../engine.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)); let pass = 0, fail = 0; const check = (l, c) => { if (c) pass++; else { fail++; console.log('FAIL:', l); } };
const load = (f) => JSON.parse(fs.readFileSync(path.join(here, '..', 'models', f + '.json')));
const m = load('simple-warehouse-fixed-5min'); const r = runSimulations(m);
const svg = buildLayoutSvg(m, r);
check('is svg', svg.startsWith('<svg') && svg.trim().endsWith('</svg>'));
for (const t of ['96 cycles · busy 99%', '95 cycles · busy 98%', '94 cycles · busy 97%', '93 cycles · busy 96%', '92 left at end', '96 arrive']) check('shows ' + t, svg.includes(t));
check('edge counts 96/95/94/93/92 shown', ['>96<', '>95<', '>94<', '>93<', '>92<'].every((x) => svg.includes(x)));
check('fully loaded fixed line: no bottleneck flagged', likelyBottlenecks(m, r).size === 0 && !svg.includes('likely bottleneck</text>'));
const m2 = load('simple-warehouse-process'); const r2 = runSimulations(m2);
const fl = likelyBottlenecks(m2, r2); check('random model flags Picking only', fl.size === 1 && fl.has('picking'));
check('layout-only picture works', buildLayoutSvg(m, null).includes('Layout only') && !buildLayoutSvg(m, null).includes('cycles'));
check('names are escaped', buildLayoutSvg({ ...m, elements: m.elements.map((e, i) => (i === 0 ? { ...e, name: '<b>&"x' } : e)) }, null).includes('&lt;b&gt;&amp;&quot;x'));
for (const f of fs.readdirSync(path.join(here, '..', 'models')).filter((x) => x.endsWith('.json'))) {
  const mm = load(f.replace('.json', '')); const s = buildLayoutSvg(mm, runSimulations({ ...mm, control: { ...mm.control, numSimulations: 3, seed: mm.control.seed ?? 1 } }));
  check(f + ' draws, no NaN/undefined', !/NaN|undefined|Infinity/.test(s));
}
console.log(`layout-picture: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
