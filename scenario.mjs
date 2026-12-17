// scenario.mjs -- baseline vs scenario comparison, and the portable results
// file format. Pure functions only (no DOM), so they run the same in the
// browser, the standalone HTML file, the server and the tests.

export const RESULTS_FORMAT = 'warehouse-sim-results';
export const RESULTS_FORMAT_VERSION = 1;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Headline KPIs -- the few numbers an operator looks at first. `better` says
// which direction is an improvement, so the comparison can colour changes.
export const HEADLINE_KPIS = [
  { key: 'itemsCompleted', label: 'Items completed (reached an Exit or a final buffer)', better: 'higher' },
  { key: 'throughputPerTimeUnit', label: 'Throughput per time unit', better: 'higher' },
  { key: 'itemsArrived', label: 'Items arrived', better: 'neutral' },
  { key: 'itemsTurnedAway', label: 'Items turned away at entrances', better: 'lower' },
  { key: 'serviceLevel', label: 'Service level (share of arrivals accepted)', better: 'higher', pct: true },
  { key: 'itemsWaitingAtEnd', label: 'Items still waiting in buffers at end', better: 'lower' },
  { key: 'avgBufferWait', label: 'Average wait in buffers (time units)', better: 'lower' },
  { key: 'busiestStationUtilisation', label: 'Busiest work station utilisation', better: 'neutral', pct: true },
  { key: 'avgStationUtilisation', label: 'Average work station utilisation', better: 'neutral', pct: true },
  { key: 'avgWorkerUtilisation', label: 'Average worker utilisation', better: 'neutral', pct: true },
];

// Reduce a full engine result to what is needed to compare runs and to store
// alongside a model: headline KPIs plus every numeric per-element average.
export function summarizeResult(model, result, timeUnitLabel = 'minutes') {
  const T = model.control.timeUnits;
  const byType = (type) => model.elements.filter((e) => e.type === type).map((e) => ({ el: e, s: result.overallMeans[e.name] })).filter((x) => x.s);

  const exits = byType('Exit');
  const entrances = byType('Entrance');
  // A buffer with no outputs is where finished items end up (e.g. "Served
  // customers", "Finished boxes"): it counts as completed, not as waiting.
  const allBuffers = byType('Buffer');
  const finalBuffers = allBuffers.filter((x) => !(x.el.outputs || []).length);
  const buffers = allBuffers.filter((x) => (x.el.outputs || []).length);
  const stations = byType('WorkStation');
  const workers = byType('WorkerResource');

  const itemsCompleted = sum(exits.map((x) => x.s.objectsLeaving || 0)) + sum(finalBuffers.map((x) => x.s.finalInventory || 0));
  const hasEnd = exits.length + finalBuffers.length > 0;
  const itemsArrived = sum(entrances.map((x) => x.s.objectsEntering || 0));
  const itemsTurnedAway = sum(entrances.map((x) => x.s.objectsUnableToEnter || 0));
  const offered = itemsArrived + itemsTurnedAway;
  const bufLeaving = sum(buffers.map((x) => (isNum(x.s.meanCycleTime) ? x.s.objectsLeaving || 0 : 0)));
  const busiest = stations.reduce((best, x) => (isNum(x.s.fractionTimeWorking) && (!best || x.s.fractionTimeWorking > best.s.fractionTimeWorking) ? x : best), null);
  const avg = (xs) => (xs.length ? sum(xs) / xs.length : null);

  const headline = {
    itemsCompleted: hasEnd ? itemsCompleted : null,
    throughputPerTimeUnit: hasEnd && T > 0 ? itemsCompleted / T : null,
    itemsArrived: entrances.length ? itemsArrived : null,
    itemsTurnedAway: entrances.length ? itemsTurnedAway : null,
    serviceLevel: offered > 0 ? itemsArrived / offered : null,
    itemsWaitingAtEnd: buffers.length ? sum(buffers.map((x) => x.s.finalInventory || 0)) : null,
    avgBufferWait: bufLeaving > 0 ? sum(buffers.map((x) => (isNum(x.s.meanCycleTime) ? x.s.meanCycleTime * (x.s.objectsLeaving || 0) : 0))) / bufLeaving : null,
    busiestStationUtilisation: busiest ? busiest.s.fractionTimeWorking : null,
    avgStationUtilisation: avg(stations.map((x) => x.s.fractionTimeWorking).filter(isNum)),
    avgWorkerUtilisation: avg(workers.map((x) => x.s.fractionTimeWorking).filter(isNum)),
  };

  const elements = model.elements
    .filter((e) => result.overallMeans[e.name])
    .map((e) => ({
      name: e.name,
      type: e.type,
      stats: Object.fromEntries(Object.entries(result.overallMeans[e.name]).filter(([, v]) => isNum(v))),
    }));
  const resources = Object.entries(result.overallResources || {}).map(([name, s]) => ({ name, stats: Object.fromEntries(Object.entries(s).filter(([, v]) => isNum(v))) }));

  return {
    modelName: (model.meta && model.meta.name) || null,
    control: { timeUnits: T, numSimulations: model.control.numSimulations, seed: model.control.seed ?? null },
    timeUnitLabel,
    busiestStation: busiest ? busiest.el.name : null,
    headline,
    elements,
    resources,
  };
}

function changeRow(base, scen, better) {
  const delta = isNum(base) && isNum(scen) ? scen - base : null;
  const pctChange = delta != null && base !== 0 ? delta / Math.abs(base) : null;
  let verdict = 'n/a';
  if (delta != null) {
    const tiny = Math.max(1e-9, Math.abs(base) * 1e-6);
    if (Math.abs(delta) <= tiny) verdict = 'same';
    else if (better === 'higher') verdict = delta > 0 ? 'better' : 'worse';
    else if (better === 'lower') verdict = delta < 0 ? 'better' : 'worse';
    else verdict = 'changed';
  }
  return { baseline: isNum(base) ? base : null, scenario: isNum(scen) ? scen : null, delta, pctChange, verdict };
}

// Lower-is-better / higher-is-better hints for per-element stats, so the
// detail table can colour the obvious ones. Anything else is 'neutral'.
const STAT_DIRECTION = {
  objectsLeaving: 'higher', objectsEntering: 'higher', serviceLevel: 'higher', workCyclesStarted: 'higher', tasksStarted: 'neutral',
  objectsUnableToEnter: 'lower', meanCycleTime: 'lower', meanInventory: 'lower', maxInventory: 'lower', finalInventory: 'lower',
  fractionTimeBlocked: 'lower', fractionTimeTraveling: 'lower',
};

// Compare two summaries (from summarizeResult). Elements are matched by name
// and type, so renaming an element shows up as "only in baseline" + "only in
// scenario".
export function compareSummaries(base, scen) {
  const headline = HEADLINE_KPIS.map((k) => ({ key: k.key, label: k.label, pct: !!k.pct, ...changeRow(base.headline[k.key], scen.headline[k.key], k.better) }))
    .filter((r) => r.baseline != null || r.scenario != null);

  const keyOf = (e) => `${e.type}\u0000${e.name}`;
  const baseMap = new Map(base.elements.map((e) => [keyOf(e), e]));
  const scenMap = new Map(scen.elements.map((e) => [keyOf(e), e]));
  const elements = [];
  const order = [...base.elements.map(keyOf), ...scen.elements.map(keyOf).filter((k) => !baseMap.has(k))];
  for (const k of order) {
    const b = baseMap.get(k), s = scenMap.get(k);
    const ref = b || s;
    const presence = b && s ? 'both' : b ? 'baseline only' : 'scenario only';
    const statKeys = [...new Set([...Object.keys((b && b.stats) || {}), ...Object.keys((s && s.stats) || {})])];
    for (const stat of statKeys) {
      elements.push({ element: ref.name, type: ref.type, presence, stat, ...changeRow(b && b.stats[stat], s && s.stats[stat], STAT_DIRECTION[stat] || 'neutral') });
    }
  }

  const resMapB = new Map(base.resources.map((r) => [r.name, r]));
  const resMapS = new Map(scen.resources.map((r) => [r.name, r]));
  const resources = [...new Set([...resMapB.keys(), ...resMapS.keys()])].flatMap((name) => {
    const b = resMapB.get(name), s = resMapS.get(name);
    const stats = [...new Set([...Object.keys((b && b.stats) || {}), ...Object.keys((s && s.stats) || {})])];
    return stats.map((stat) => ({ resource: name, stat, ...changeRow(b && b.stats[stat], s && s.stats[stat], 'neutral') }));
  });

  const sameSettings = base.control.timeUnits === scen.control.timeUnits
    && base.control.numSimulations === scen.control.numSimulations
    && base.control.seed === scen.control.seed;

  return {
    baselineName: base.modelName,
    scenarioName: scen.modelName,
    control: scen.control,
    sameSettings,
    timeUnitLabel: scen.timeUnitLabel,
    headline,
    elements,
    resources,
    counts: {
      better: headline.filter((r) => r.verdict === 'better').length,
      worse: headline.filter((r) => r.verdict === 'worse').length,
    },
  };
}

// Run a baseline model under the scenario's run settings (same horizon, number
// of simulations and seed), so differences come from the model changes, not
// from different random numbers. `runSimulations` is passed in to keep this
// module free of the engine import (and easy to test).
export function baselineUnderScenarioSettings(baselineModel, scenarioControl) {
  const copy = JSON.parse(JSON.stringify(baselineModel));
  copy.control = { ...(copy.control || {}), timeUnits: scenarioControl.timeUnits, numSimulations: scenarioControl.numSimulations, seed: scenarioControl.seed };
  return copy;
}

// Rows for spreadsheets / CSV-like exports.
export function comparisonToRows(cmp) {
  const pct = (v) => (v == null ? '' : Math.round(v * 1000) / 10);
  const headline = cmp.headline.map((r) => ({
    'KPI': r.label, 'Baseline': r.baseline ?? '', 'Scenario': r.scenario ?? '', 'Change': r.delta ?? '', 'Change %': pct(r.pctChange), 'Verdict': r.verdict,
  }));
  const detail = cmp.elements.map((r) => ({
    'Element': r.element, 'Type': r.type, 'In': r.presence, 'Stat': r.stat,
    'Baseline': r.baseline ?? '', 'Scenario': r.scenario ?? '', 'Change': r.delta ?? '', 'Change %': pct(r.pctChange), 'Verdict': r.verdict,
  }));
  const resources = cmp.resources.map((r) => ({
    'Resource': r.resource, 'Stat': r.stat, 'Baseline': r.baseline ?? '', 'Scenario': r.scenario ?? '', 'Change': r.delta ?? '', 'Change %': pct(r.pctChange),
  }));
  return { headline, detail, resources };
}

// The portable results file: the model that was run plus its summary (and
// optionally a comparison with a baseline). Loading it back gives the model.
export function buildResultsFile(model, summary, comparison = null, baselineModel = null) {
  return {
    format: RESULTS_FORMAT,
    version: RESULTS_FORMAT_VERSION,
    generatedAt: new Date().toISOString(),
    model,
    summary,
    ...(comparison ? { comparison, baselineModel } : {}),
  };
}

// Accept either a plain model JSON or a results file; return the model.
export function modelFromAnyJson(obj) {
  if (obj && obj.format === RESULTS_FORMAT && obj.model) return obj.model;
  return obj;
}
