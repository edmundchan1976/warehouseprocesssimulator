// The standalone single-file build: everything packed in, nothing loaded from
// this server, and the bundled code actually runs the engine correctly.
import { spawnSync } from 'child_process';
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import vm from 'vm';

let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const build = spawnSync(process.execPath, [path.join(root, 'tools/build-standalone.mjs')], { encoding: 'utf8' });
check('build succeeds', build.status === 0);
const html = readFileSync(path.join(root, 'dist/warehouse-simulator.html'), 'utf8');

check('no reference to separate app files', !/src="(app\.js|[^"]*\.mjs)"/.test(html));
check('no module imports left in the bundle', !/^\s*import\s*\{/m.test(html) && !/^\s*export\s/m.test(html));
check('marked as standalone', html.includes('window.__STANDALONE__ = true'));
const sampleCount = readdirSync(path.join(root, 'models')).filter((f) => f.endsWith('.json')).length;
const embedded = html.match(/window\.__EMBEDDED_MODELS__ = (.*);<\/script>/);
check('sample models embedded', embedded && Object.keys(JSON.parse(embedded[1].replace(/<\\\//g, '</'))).length === sampleCount);
check('templates embedded as data links', (html.match(/href="data:application\/vnd\.openxmlformats/g) || []).length === 2);
check('no relative links to templates/ remain', !/href="templates\//.test(html));
check('"download standalone" link removed from the standalone itself', !html.includes('id="standaloneDownload"'));
check('exactly one closing tag per script (nothing breaks out early)', (() => {
  const opens = (html.match(/<script\b/g) || []).length, closes = (html.match(/<\/script>/g) || []).length;
  return opens === closes;
})());

// Run the bundled engine + scenario modules (no DOM needed) and compare with the source modules.
const bundle = html.match(/<script type="module">\n([\s\S]*?)<\/script>/)[1].replace(/<\\\/script/g, '</script').replace(/<\\!--/g, '<!--');
const upTo = bundle.indexOf('// ---- ./app.js ----');
check('bundle ends with the app', upTo > 0);
const ctx = vm.createContext({ console, Math, JSON, Date, Number, Object, Array, Set, Map, String, Error, Infinity, NaN, isFinite, parseFloat, parseInt, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
vm.runInContext(`${bundle.slice(0, upTo)}\nglobalThis.__out = { engine: __mod_engine_mjs, scenario: __mod_scenario_mjs };`, ctx);
const { engine, scenario } = ctx.__out;
const { runSimulations } = await import('../engine.mjs');
const model = JSON.parse(readFileSync(path.join(root, 'models/warehouse-starter.json'), 'utf8'));
model.control = { ...model.control, numSimulations: 5, seed: 11 };
const a = JSON.stringify(engine.runSimulations(JSON.parse(JSON.stringify(model))).overallMeans);
const b = JSON.stringify(runSimulations(JSON.parse(JSON.stringify(model))).overallMeans);
check('bundled engine gives byte-identical results to the source engine', a === b);
check('bundled scenario module works', typeof scenario.compareSummaries === 'function' && typeof scenario.summarizeResult === 'function');

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
