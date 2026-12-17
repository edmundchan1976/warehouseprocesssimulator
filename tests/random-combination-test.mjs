// Randomised combination test: builds many canvas-state graphs from every
// element type and connection kind, converts them through modelFromState
// (the real canvas->engine pipeline), runs them, and checks invariants.
import { modelFromState, validateModel } from '../model.mjs';
import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) { if (cond) pass++; else { fail++; console.log('FAIL: ' + label); } }

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function buildCase(seed) {
  const r = mulberry(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const els = [], conns = [];
  let n = 0, x = 0;
  const add = (type, config, y = 0) => { const id = type[0] + (n++); els.push({ id, type, name: id, x: (x += 60), y, placed: true, config }); return id; };
  const cap = () => pick(['Unlimited', 1, 2, 5]);
  const dist = (lo, hi) => ({ dist: 'Fixed', params: [lo + Math.floor(r() * (hi - lo + 1))] });
  const info = { passThrough: true, workers: 0 };
  const workerIds = [];

  const entrance = add('Entrance', { arrival: { mode: 'distribution', interarrival: dist(1, 4), numPerArrival: 1 } });
  let prev = entrance;
  const link = (from, to, extra = {}) => conns.push({ from, to, ...extra });
  const stages = 2 + Math.floor(r() * 4);
  for (let s = 0; s < stages; s++) {
    const kind = pick(['Buffer', 'Conveyor', 'WorkStation', 'WorkStation', 'Decision']);
    const prevType = els.find((e) => e.id === prev).type;
    // Entrance/Conveyor/WorkStation may push into Buffer/Conveyor/Decision/WorkStation; keep graph valid
    if (kind === 'Buffer') { const b = add('Buffer', { capacity: cap(), initial: 0 }); link(prev, b, prevType === 'Buffer' ? undefined : {}); if (prevType === 'Buffer') { /* buffer->buffer invalid */ els.pop(); n--; x -= 60; conns.pop(); continue; } prev = b; }
    else if (kind === 'Conveyor') { const c = add('Conveyor', { capacity: cap(), processingTime: dist(1, 6) }); link(prev, c, prevType === 'Buffer' ? { groupSize: 1 } : {}); prev = c; }
    else if (kind === 'WorkStation') {
      const mode = pick(['plain', 'plain', 'worker', 'carry']);
      const w = add('WorkStation', { workingTime: dist(1, 5), useWorkerRate: mode !== 'plain' && r() < 0.5, workerCarriesOutput: mode === 'carry', resources: [] }, 60);
      link(prev, w, prevType === 'Buffer' ? { groupSize: 1 } : {});
      if (mode !== 'plain') {
        const wr = add('WorkerResource', { count: 1 + Math.floor(r() * 2), speed: 84, serviceTime: dist(1, 3), carryCapacity: pick([null, 1, 2]) }, 120);
        workerIds.push(wr); info.workers++;
        link(wr, w, { instant: r() < 0.3 });
        info.workerFor = info.workerFor || {}; info.workerFor[w] = wr;
      }
      prev = w;
    } else {
      // decision point -> two branches that both rejoin at a Buffer
      if (prevType === 'Buffer') { continue; }
      const d = add('DecisionPoint', {});
      link(prev, d);
      const b1 = add('Buffer', { capacity: cap(), initial: 0 }, -60);
      const b2 = add('Buffer', { capacity: cap(), initial: 0 }, 60);
      link(d, b1, { pct: 60 }); link(d, b2, { pct: 40 });
      // join: both branches feed a shared Conveyor (many-to-one)
      const j = add('Conveyor', { capacity: 'Unlimited', processingTime: dist(1, 3) });
      link(b1, j, { groupSize: 1 }); link(b2, j, { groupSize: 1 });
      prev = j;
    }
  }
  // terminate: Buffer-ended chain or Exit
  const prevType = els.find((e) => e.id === prev).type;
  let tail = prev;
  if (prevType !== 'Buffer' && r() < 0.5) { const b = add('Buffer', { capacity: 'Unlimited', initial: 0 }); link(prev, b); tail = b; }
  const tailType = els.find((e) => e.id === tail).type;
  if (r() < 0.8) {
    const ex = add('Exit', { departure: { mode: 'distribution', interdeparture: dist(1, 3), numPerDeparture: 1 } });
    link(tail, ex, tailType === 'Buffer' ? { groupSize: 1 } : {});
  }
  // a carrying worker also needs the station's downstream element as a destination
  for (const e of els) if (e.type === 'WorkStation' && e.config.workerCarriesOutput) {
    const wr = info.workerFor[e.id];
    const out = conns.find((c) => c.from === e.id);
    if (out && !conns.some((c) => c.from === wr && c.to === out.to)) link(wr, out.to, { instant: r() < 0.3 });
  }
  return { state: { cellSizeUnits: 5, unit: 'm', timeUnitLabel: 'minutes', pixelsPerUnit: r() < 0.5 ? null : 12, elements: els, connections: conns }, info };
}

const N = 400;
let built = 0, ran = 0;
for (let seed = 1; seed <= N; seed++) {
  const { state } = buildCase(seed);
  let model;
  try { model = modelFromState(state, { timeUnits: 200, numSimulations: 2, seed }); built++; }
  catch (e) { check(`seed ${seed}: modelFromState threw ${e.message}`, false); continue; }
  const v = validateModel(model);
  if (v.errors.length) continue; // an invalid graph is a generator artefact, skip
  let res;
  try { res = runSimulations(model); ran++; }
  catch (e) { check(`seed ${seed}: engine threw ${e.stack.split('\n')[1]} ${e.message}`, false); continue; }
  // invariants
  const T = 200;
  let ok = true, why = '';
  for (const [name, s] of Object.entries(res.overallMeans)) for (const [k, val] of Object.entries(s)) {
    if (typeof val === 'number' && (!isFinite(val) || (val < -1e-9 && k !== 'x'))) { ok = false; why = `${name}.${k}=${val}`; }
  }
  const ids = new Set();
  for (const it of res.itemLog) {
    if (ids.has(it.itemId)) { ok = false; why = 'dup item ' + it.itemId; }
    ids.add(it.itemId);
    if (it.endTime != null && it.endTime < it.startTime - 1e-9) { ok = false; why = 'neg duration ' + it.itemId; }
    let t = it.startTime;
    for (const vi of it.visits) {
      if (vi.arrive < t - 1e-6) { ok = false; why = `visit order item ${it.itemId}`; }
      if (vi.leave != null && vi.leave < vi.arrive - 1e-9) { ok = false; why = `visit negative item ${it.itemId}`; }
      t = vi.leave ?? vi.arrive;
    }
    if (it.endTime != null && it.endTime > T + 1e-6) { ok = false; why = 'ends after horizon'; }
  }
  check(`seed ${seed}: invariants (${why})`, ok);
}
// Conservation: every model generated above is 1-in/1-out (no assembly), so
// every admitted item must appear exactly once in the item log (finished or
// still in progress), and every rejected arrival exactly once in the
// rejection log. Single run so the logged run IS the whole result.
let consChecked = 0;
for (let seed = 1; seed <= N; seed++) {
  const { state } = buildCase(seed);
  const model = modelFromState(state, { timeUnits: 200, numSimulations: 1, seed });
  if (validateModel(model).errors.length) continue;
  const res = runSimulations(model);
  const ent = Object.entries(res.perRun[0].perElement).filter(([, s]) => 'objectsEntering' in s)[0][1];
  consChecked++;
  check(`seed ${seed}: admitted ${ent.objectsEntering} items vs ${res.itemLog.length} logged`, res.itemLog.length === ent.objectsEntering);
  check(`seed ${seed}: rejected ${ent.objectsUnableToEnter} vs ${res.rejectionLog.length} logged`, res.rejectionLog.length === ent.objectsUnableToEnter);
}
console.log(`Conservation checked on ${consChecked} models`);
console.log(`Built ${built}/${N}, ran ${ran}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
