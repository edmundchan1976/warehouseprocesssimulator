// Baseline vs scenario comparison and the portable results file.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { runSimulations } from '../engine.mjs';
import { summarizeResult, compareSummaries, baselineUnderScenarioSettings, comparisonToRows, buildResultsFile, modelFromAnyJson, RESULTS_FORMAT } from '../scenario.mjs';

let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../models');
const load = (f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8'));

const base = load('receiving-dock-with-worker.json');
base.control = { ...base.control, numSimulations: 20, seed: 42 };

// 1. Identical model + identical settings => every comparable number is "same"
const s1 = summarizeResult(base, runSimulations(base));
const s2 = summarizeResult(base, runSimulations(JSON.parse(JSON.stringify(base))));
const same = compareSummaries(s1, s2);
check('identical runs: headline has rows', same.headline.length > 0);
check('identical runs: every headline KPI is "same"', same.headline.every((r) => r.verdict === 'same'));
check('identical runs: every element stat is "same"', same.elements.every((r) => r.verdict === 'same' || r.verdict === 'n/a'));
check('identical runs: sameSettings is true', same.sameSettings === true);

// 2. Headline numbers add up from the per-element averages
const exits = base.elements.filter((e) => e.type === 'Exit');
const expCompleted = exits.reduce((a, e) => a + s1.elements.find((x) => x.name === e.name).stats.objectsLeaving, 0);
check('itemsCompleted = sum of Exit objectsLeaving (no final buffers here)', Math.abs(s1.headline.itemsCompleted - expCompleted) < 1e-9);

// A model that ends in a buffer with no outputs: what lands there is completed, not waiting
const bank = load('bank-example.json');
bank.control = { ...bank.control, numSimulations: 10, seed: 3 };
const sb = summarizeResult(bank, runSimulations(bank));
const served = sb.elements.find((x) => x.name === 'Served Customers').stats.finalInventory;
const line = sb.elements.find((x) => x.name === 'Line').stats.finalInventory;
check('final buffer counts as completed', Math.abs(sb.headline.itemsCompleted - served) < 1e-9);
check('only buffers with an outflow count as waiting', Math.abs(sb.headline.itemsWaitingAtEnd - line) < 1e-9);
check('throughput = itemsCompleted / timeUnits', Math.abs(s1.headline.throughputPerTimeUnit - expCompleted / base.control.timeUnits) < 1e-12);
check('busiest station is named', typeof s1.busiestStation === 'string');
check('summary carries no non-numeric stats (e.g. finalStatus)', s1.elements.every((e) => Object.values(e.stats).every((v) => typeof v === 'number')));

// 3. A real change shows up with a direction: arrivals twice as often
const faster = JSON.parse(JSON.stringify(base));
const inc = faster.elements.find((e) => e.type === 'Entrance');
inc.arrival.interarrival.params = inc.arrival.interarrival.params.map((v) => v / 2);
const s3 = summarizeResult(faster, runSimulations(faster));
const diff = compareSummaries(s1, s3);
const arrived = diff.headline.find((r) => r.key === 'itemsArrived');
check('doubling the arrival rate roughly doubles items arrived', arrived && Math.abs(arrived.scenario / arrived.baseline - 2) < 0.1);
check('itemsArrived is marked "changed" (neither better nor worse)', arrived.verdict === 'changed');
const waiting = diff.headline.find((r) => r.key === 'itemsWaitingAtEnd');
check('more arrivals leave more items waiting, marked "worse"', waiting && waiting.delta > 0 && waiting.verdict === 'worse');
check('pctChange = delta / |baseline|', diff.headline.filter((r) => r.pctChange != null).every((r) => Math.abs(r.pctChange - r.delta / Math.abs(r.baseline)) < 1e-12));

// 4. Elements present on one side only
const extra = JSON.parse(JSON.stringify(faster));
extra.elements.find((e) => e.name === 'Storage').name = 'Storage B';
for (const e of extra.elements) for (const o of e.outputs || []) if (o.to === 'Storage') o.to = 'Storage B';
const s4 = summarizeResult(extra, runSimulations(extra));
const d4 = compareSummaries(s1, s4);
check('renamed element appears as "baseline only"', d4.elements.some((r) => r.element === 'Storage' && r.presence === 'baseline only'));
check('renamed element appears as "scenario only"', d4.elements.some((r) => r.element === 'Storage B' && r.presence === 'scenario only'));

// 5. Baseline is re-run under the scenario's settings, without mutating it
const other = { ...base, control: { timeUnits: 999, numSimulations: 3, seed: 7 } };
const aligned = baselineUnderScenarioSettings(other, { timeUnits: 480, numSimulations: 20, seed: 42 });
check('baseline copy uses scenario timeUnits/numSimulations/seed', aligned.control.timeUnits === 480 && aligned.control.numSimulations === 20 && aligned.control.seed === 42);
check('original baseline is untouched', other.control.timeUnits === 999);
check('different settings are flagged', compareSummaries(summarizeResult(other, runSimulations({ ...other, control: { ...other.control } })), s1).sameSettings === false);

// 6. Export rows and results file
const rows = comparisonToRows(diff);
check('export: one headline row per KPI', rows.headline.length === diff.headline.length);
check('export: detail rows match', rows.detail.length === diff.elements.length);
const file = buildResultsFile(faster, s3, diff, base);
const roundTripped = JSON.parse(JSON.stringify(file));
check('results file is tagged', roundTripped.format === RESULTS_FORMAT && roundTripped.version === 1);
check('modelFromAnyJson unwraps a results file', JSON.stringify(modelFromAnyJson(roundTripped)) === JSON.stringify(faster));
check('modelFromAnyJson passes a plain model through', modelFromAnyJson(base) === base);

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
