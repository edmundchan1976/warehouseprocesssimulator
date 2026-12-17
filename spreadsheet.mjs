// spreadsheet.mjs -- pure, DOM-free. Converts between a model object and the
// plain tables (arrays of arrays) that make up the Excel template.
//
// The same tables are (a) what the blank/example template contains, (b) what
// the app reads when an operator uploads a filled-in workbook, and (c) what
// the results workbook carries, so a results file can be edited and uploaded
// again. SheetJS (browser) or openpyxl (template builder) only move cells in
// and out; every rule about what a cell means lives here, so it is testable.

import { checkImportedModel, TYPE_LABEL } from './model.mjs';

export const SHEETS = { control: 'Control', processes: 'Processes', flow: 'Flow', phases: 'Phases', schedule: 'Schedule', resources: 'Resources' };

export const PROCESS_HEADERS = [
  'Step ID', 'Step name', 'Type', 'Layout row', 'Layout column',
  'Time distribution', 'Param 1', 'Param 2',
  'Arrival pattern', 'Items per arrival',
  'Capacity', 'Starting quantity', 'Track level over time',
  'Worker (Step ID)', 'Worker sets the time', 'Worker carries the output', 'Other resources needed',
  'Workers (count)', 'Speed (distance per time unit)', 'Carry capacity',
  'Equipment / automation type', 'Notes',
];
export const FLOW_HEADERS = ['From (Step ID)', 'To (Step ID)', 'Items per move', 'Routing %', 'Instant hand-off', 'Notes'];
export const PHASE_HEADERS = ['Entrance (Step ID)', 'From time', 'To time', 'Time distribution', 'Param 1', 'Param 2', 'Items per arrival'];
export const SCHEDULE_HEADERS = ['Entrance (Step ID)', 'Time', 'Quantity'];
export const RESOURCE_HEADERS = ['Resource name', 'Count'];
export const CONTROL_ROWS = [
  ['Model name', 'Warehouse model', 'Any name you like.'],
  ['Time units to simulate', 480, 'How long one run lasts, in the time unit below (480 minutes = one 8-hour shift).'],
  ['Number of simulations', 1, 'Use 1 for fixed times. Use 30-100 when any time is random (Exp, Nor, Uni, Dis) and read the averages.'],
  ['Random seed', 1, 'Same seed gives the same answer every time. Leave blank for a different random run each time.'],
  ['Time unit', 'minutes', 'seconds, minutes, hours or days. Every time in this workbook uses this unit.'],
  ['Distance unit', 'm', 'm or ft. Only matters when workers walk between steps.'],
  ['Distance per layout cell', 5, 'How many distance units one layout row/column step represents (used for worker travel).'],
];

export const DIST_NAMES = ['Fixed', 'Exp', 'Nor', 'Uni', 'Dis'];
export const TYPE_NAMES = ['Entrance', 'WorkStation', 'Buffer', 'Conveyor', 'DecisionPoint', 'Exit', 'WorkerResource'];
export const ARRIVAL_PATTERNS = ['Steady', 'Phased', 'Schedule'];

// ------------------------------------------------------------------ helpers
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const str = (v) => (blank(v) ? '' : String(v).trim());
const yes = (v) => /^(y|yes|true|1|x)$/i.test(str(v));
const toNum = (v) => { if (blank(v)) return NaN; const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim()); return Number.isFinite(n) ? n : NaN; };
const num = (v) => (Number.isFinite(v) ? Math.round(v * 1e9) / 1e9 : v);

const DIST_ALIASES = { fixed: 'Fixed', constant: 'Fixed', exp: 'Exp', exponential: 'Exp', nor: 'Nor', normal: 'Nor', uni: 'Uni', uniform: 'Uni', dis: 'Dis', discrete: 'Dis' };
const TYPE_ALIASES = {
  entrance: 'Entrance', workstation: 'WorkStation', 'work station': 'WorkStation', process: 'WorkStation', buffer: 'Buffer', storage: 'Buffer', queue: 'Buffer',
  conveyor: 'Conveyor', decisionpoint: 'DecisionPoint', 'decision point': 'DecisionPoint', decision: 'DecisionPoint', exit: 'Exit',
  workerresource: 'WorkerResource', 'worker resource': 'WorkerResource', worker: 'WorkerResource',
};

// A distribution spec -> the three cells (dist, param1, param2)
function distToCells(spec) {
  if (!spec) return ['', '', ''];
  if (spec.dist === 'Dis') return ['Dis', (spec.table || []).map((r) => `${num(r.value)}:${num(r.pct)}`).join('; '), ''];
  const p = spec.params || [];
  return [spec.dist, p[0] ?? '', p[1] ?? ''];
}

// The three cells -> a distribution spec, or pushes a plain-language error
function cellsToDist(dist, p1, p2, where, errors, { required = true } = {}) {
  const d = DIST_ALIASES[str(dist).toLowerCase()];
  if (blank(dist)) { if (required) errors.push(`${where}: "Time distribution" is empty (choose Fixed, Exp, Nor, Uni or Dis).`); return null; }
  if (!d) { errors.push(`${where}: unknown time distribution "${str(dist)}" (use Fixed, Exp, Nor, Uni or Dis).`); return null; }
  if (d === 'Dis') {
    const table = [];
    for (const part of str(p1).split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
      const m = part.split(':').map((s) => toNum(s));
      if (m.length !== 2 || !Number.isFinite(m[0]) || !Number.isFinite(m[1])) { errors.push(`${where}: Dis needs "value:percent" pairs like "3:50; 5:50" in Param 1 (got "${part}").`); return null; }
      table.push({ value: m[0], pct: m[1] });
    }
    if (table.length === 0) { errors.push(`${where}: Dis needs "value:percent" pairs like "3:50; 5:50" in Param 1.`); return null; }
    const total = table.reduce((s, r) => s + r.pct, 0);
    if (Math.abs(total - 100) > 0.01) errors.push(`${where}: the Dis percentages add up to ${num(total)}, not 100.`);
    return { dist: 'Dis', table };
  }
  const a = toNum(p1); const b = toNum(p2);
  const need = d === 'Nor' || d === 'Uni' ? 2 : 1;
  if (!Number.isFinite(a) || (need === 2 && !Number.isFinite(b))) {
    const label = { Fixed: 'Param 1 = the exact time', Exp: 'Param 1 = the mean', Nor: 'Param 1 = mean, Param 2 = standard deviation', Uni: 'Param 1 = minimum, Param 2 = maximum' }[d];
    errors.push(`${where}: ${d} needs numbers (${label}).`); return null;
  }
  if (a < 0 || (need === 2 && b < 0)) { errors.push(`${where}: times cannot be negative.`); return null; }
  if (d === 'Exp' && a <= 0) { errors.push(`${where}: Exp mean must be above 0.`); return null; }
  if (d === 'Uni' && b < a) { errors.push(`${where}: Uni maximum is smaller than the minimum.`); return null; }
  return { dist: d, params: need === 2 ? [a, b] : [a] };
}

// ----------------------------------------------------------- model -> tables
export function modelToSheets(model) {
  const warnings = [];
  const control = [['Setting', 'Value', 'Help'], ...CONTROL_ROWS.map((r) => [...r])];
  const set = (label, v) => { control.find((r) => r[0] === label)[1] = v; };
  const meta = model.meta || {}; const c = model.control || {};
  set('Model name', meta.name || 'Warehouse model');
  set('Time units to simulate', c.timeUnits ?? 480);
  set('Number of simulations', c.numSimulations ?? 1);
  set('Random seed', c.seed ?? '');
  set('Time unit', meta.timeUnitLabel || 'minutes');
  set('Distance unit', meta.unit || 'm');
  set('Distance per layout cell', meta.gridCellSizeUnits ?? 1);

  const processes = [PROCESS_HEADERS];
  const flow = [FLOW_HEADERS];
  const phases = [PHASE_HEADERS];
  const schedule = [SCHEDULE_HEADERS];
  const resources = [RESOURCE_HEADERS, ...(model.resources || []).map((r) => [r.name, r.count])];

  for (const e of model.elements) {
    const row = new Array(PROCESS_HEADERS.length).fill('');
    const put = (h, v) => { row[PROCESS_HEADERS.indexOf(h)] = v; };
    put('Step ID', e.id); put('Step name', e.name); put('Type', e.type);
    if (e.position && Number.isFinite(e.position.row)) { put('Layout row', e.position.row); put('Layout column', e.position.col); }
    put('Equipment / automation type', e.equipmentType || '');
    const setDist = (spec) => { const [d, a, b] = distToCells(spec); put('Time distribution', d); put('Param 1', a); put('Param 2', b); };
    if (e.type === 'Entrance') {
      const a = e.arrival || {};
      if (a.mode === 'phased') {
        put('Arrival pattern', 'Phased');
        for (const ph of a.phases || []) { const [d, p1, p2] = distToCells(ph.interarrival); phases.push([e.id, ph.from, ph.to, d, p1, p2, ph.numPerArrival ?? 1]); }
      } else if (a.mode === 'schedule') {
        put('Arrival pattern', 'Schedule');
        for (const s of a.schedule || []) schedule.push([e.id, s.time, s.quantity]);
      } else {
        put('Arrival pattern', 'Steady'); setDist(a.interarrival); put('Items per arrival', a.numPerArrival ?? 1);
      }
    }
    if (e.type === 'WorkStation') {
      setDist(e.workingTime);
      if (e.worker) { put('Worker (Step ID)', e.worker); put('Worker sets the time', e.useWorkerRate ? 'Yes' : 'No'); put('Worker carries the output', e.workerCarriesOutput ? 'Yes' : 'No'); }
      if (e.resources && e.resources.length) put('Other resources needed', e.resources.map((r) => `${r.name}:${r.qty}`).join('; '));
    }
    if (e.type === 'Buffer') {
      put('Capacity', e.capacity === undefined ? 'Unlimited' : e.capacity);
      const ini = e.initial && Array.isArray(e.initial.params) ? e.initial.params[0] : 0;
      if (e.initial && e.initial.dist && e.initial.dist !== 'Fixed') warnings.push(`Buffer "${e.name}": its starting quantity is random (${e.initial.dist}); the table keeps one number.`);
      put('Starting quantity', ini ?? 0); put('Track level over time', e.bufferTracking ? 'Yes' : 'No');
    }
    if (e.type === 'Conveyor') { setDist(e.processingTime); put('Capacity', e.capacity ?? ''); }
    if (e.type === 'WorkerResource') {
      setDist(e.serviceTime); put('Workers (count)', e.count ?? 1); put('Speed (distance per time unit)', e.speed ?? '');
      put('Carry capacity', e.carryCapacity ?? '');
    }
    processes.push(row);

    for (const o of e.type === 'WorkerResource' ? e.destinations || [] : e.outputs || []) {
      let items = ''; let pct = ''; let instant = '';
      if (e.type === 'Buffer') items = o.groupSize ?? 1;
      if (e.type === 'WorkStation') items = o.numOut ?? 1;
      if (e.type === 'DecisionPoint') pct = o.pct ?? '';
      if (e.type === 'WorkerResource') instant = o.instant ? 'Yes' : 'No';
      flow.push([e.id, o.to, items, pct, instant, '']);
    }
  }
  return { [SHEETS.control]: control, [SHEETS.processes]: processes, [SHEETS.flow]: flow, [SHEETS.phases]: phases, [SHEETS.schedule]: schedule, [SHEETS.resources]: resources, warnings };
}

// ----------------------------------------------------------- tables -> model
// `sheets` maps a sheet name to an array of rows. Sheet and column names are
// matched ignoring case and surrounding spaces; extra sheets are ignored.
function findSheet(sheets, name) {
  const key = Object.keys(sheets).find((k) => k.trim().toLowerCase() === name.toLowerCase());
  return key ? sheets[key] : null;
}
function tableRows(aoa, headers, sheetName, errors, { optional = false } = {}) {
  if (!aoa) { if (!optional) errors.push(`The workbook has no "${sheetName}" sheet.`); return []; }
  const hi = aoa.findIndex((r) => r.some((c) => !blank(c)));
  if (hi < 0) return [];
  const head = aoa[hi].map((c) => str(c).toLowerCase());
  const col = {};
  for (const h of headers) col[h] = head.indexOf(h.toLowerCase());
  const missing = headers.filter((h) => col[h] < 0).filter((h) => ['Step ID', 'Type', 'From (Step ID)', 'To (Step ID)', 'Entrance (Step ID)'].includes(h));
  if (missing.length) { errors.push(`Sheet "${sheetName}" is missing the column(s): ${missing.join(', ')}. Use the headings from the template.`); return []; }
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r || r.every((c) => blank(c))) continue;
    const first = str(r[0]);
    if (first.startsWith('#')) continue; // a comment row
    const o = { _row: i + 1 };
    for (const h of headers) o[h] = col[h] >= 0 ? r[col[h]] : '';
    out.push(o);
  }
  return out;
}

export function modelFromSheets(sheets) {
  const errors = []; const warnings = [];

  // Control
  const ctrl = {};
  const cAoa = findSheet(sheets, SHEETS.control);
  if (cAoa) for (const r of cAoa) { if (r && !blank(r[0])) ctrl[str(r[0]).toLowerCase()] = r[1]; }
  else errors.push(`The workbook has no "${SHEETS.control}" sheet.`);
  const cnum = (label, dflt, { int = false, min = 0 } = {}) => {
    const v = ctrl[label.toLowerCase()];
    if (blank(v)) return dflt;
    const n = toNum(v);
    if (!Number.isFinite(n) || n < min || (int && !Number.isInteger(n))) { errors.push(`Control: "${label}" must be a ${int ? 'whole ' : ''}number${min > 0 ? ' above 0' : ''} (got "${str(v)}").`); return dflt; }
    return n;
  };
  const timeUnits = cnum('Time units to simulate', 480, { min: 0.000001 });
  const numSims = cnum('Number of simulations', 1, { int: true, min: 1 });
  const seedRaw = ctrl['random seed'];
  const seed = blank(seedRaw) ? null : toNum(seedRaw);
  if (seed !== null && !Number.isFinite(seed)) errors.push(`Control: "Random seed" must be a number or blank (got "${str(seedRaw)}").`);
  const timeLabel = (str(ctrl['time unit']) || 'minutes').toLowerCase();
  if (!['seconds', 'minutes', 'hours', 'days'].includes(timeLabel)) errors.push(`Control: "Time unit" must be seconds, minutes, hours or days (got "${str(ctrl['time unit'])}").`);
  const unit = (str(ctrl['distance unit']) || 'm').toLowerCase();
  const cellSize = cnum('Distance per layout cell', 1, { min: 0.000001 });

  // Processes
  const prows = tableRows(findSheet(sheets, SHEETS.processes), PROCESS_HEADERS, SHEETS.processes, errors);
  const elements = []; const byId = new Map();
  for (const p of prows) {
    const where = `Processes row ${p._row}`;
    const id = str(p['Step ID']);
    if (!id) { errors.push(`${where}: "Step ID" is empty.`); continue; }
    if (byId.has(id)) { errors.push(`${where}: Step ID "${id}" is used twice.`); continue; }
    const typeRaw = str(p['Type']);
    const type = TYPE_ALIASES[typeRaw.toLowerCase()] || TYPE_NAMES.find((t) => t.toLowerCase() === typeRaw.toLowerCase());
    if (!type) { errors.push(`${where} (${id}): unknown Type "${typeRaw}" (use ${TYPE_NAMES.join(', ')}).`); continue; }
    const e = { id, type, label: TYPE_LABEL[type], name: str(p['Step name']) || id };
    const r = toNum(p['Layout row']); const c = toNum(p['Layout column']);
    if (Number.isFinite(r) && Number.isFinite(c)) e.position = { row: Math.round(r), col: Math.round(c) };
    else if (!blank(p['Layout row']) || !blank(p['Layout column'])) errors.push(`${where} (${id}): Layout row and Layout column must both be numbers.`);
    const eq = str(p['Equipment / automation type']); e.equipmentType = eq || null;
    const tag = `${where} (${e.name})`;

    if (type === 'Entrance') {
      const pat = ARRIVAL_PATTERNS.find((a) => a.toLowerCase() === (str(p['Arrival pattern']) || 'steady').toLowerCase());
      if (!pat) { errors.push(`${tag}: Arrival pattern must be Steady, Phased or Schedule.`); }
      else if (pat === 'Steady') {
        const d = cellsToDist(p['Time distribution'], p['Param 1'], p['Param 2'], tag + ' (time between arrivals)', errors);
        const n = blank(p['Items per arrival']) ? 1 : toNum(p['Items per arrival']);
        if (!(n >= 1) || !Number.isInteger(n)) errors.push(`${tag}: "Items per arrival" must be a whole number of 1 or more.`);
        e.arrival = { mode: 'distribution', interarrival: d, numPerArrival: n };
      } else if (pat === 'Phased') e.arrival = { mode: 'phased', phases: [] };
      else e.arrival = { mode: 'schedule', schedule: [] };
    }
    if (type === 'WorkStation') {
      const wr = str(p['Worker (Step ID)']);
      e.workingTime = cellsToDist(p['Time distribution'], p['Param 1'], p['Param 2'], tag + ' (working time)', errors);
      e.resources = [];
      for (const part of str(p['Other resources needed']).split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
        const [nm, q] = part.split(':').map((s) => s.trim());
        const qty = blank(q) ? 1 : toNum(q);
        if (!nm || !(qty >= 1)) errors.push(`${tag}: "Other resources needed" must look like "Forklift:1; Scanner:2" (got "${part}").`);
        else e.resources.push({ name: nm, qty });
      }
      if (wr) { e.worker = wr; e.useWorkerRate = yes(p['Worker sets the time']); e.workerCarriesOutput = yes(p['Worker carries the output']); }
    }
    if (type === 'Buffer') {
      const cap = str(p['Capacity']);
      if (!cap || /^(unlimited|inf|infinity|none)$/i.test(cap)) e.capacity = 'Unlimited';
      else { const n = toNum(cap); if (!(n >= 1) || !Number.isInteger(n)) errors.push(`${tag}: Capacity must be a whole number of 1 or more, or Unlimited.`); e.capacity = n; }
      const q = blank(p['Starting quantity']) ? 0 : toNum(p['Starting quantity']);
      if (!(q >= 0) || !Number.isInteger(q)) errors.push(`${tag}: Starting quantity must be a whole number (0 or more).`);
      else if (e.capacity !== 'Unlimited' && q > e.capacity) errors.push(`${tag}: Starting quantity (${q}) is larger than Capacity (${e.capacity}).`);
      e.initial = { dist: 'Fixed', params: [Number.isFinite(q) ? q : 0] };
      e.bufferTracking = yes(p['Track level over time']);
    }
    if (type === 'Conveyor') {
      e.processingTime = cellsToDist(p['Time distribution'], p['Param 1'], p['Param 2'], tag + ' (transit time)', errors);
      const n = toNum(p['Capacity']);
      if (!(n >= 1) || !Number.isInteger(n)) errors.push(`${tag}: a Conveyor needs a whole-number Capacity of 1 or more.`);
      e.capacity = n;
    }
    if (type === 'WorkerResource') {
      e.serviceTime = cellsToDist(p['Time distribution'], p['Param 1'], p['Param 2'], tag + ' (task time)', errors);
      const n = blank(p['Workers (count)']) ? 1 : toNum(p['Workers (count)']);
      if (!(n >= 1) || !Number.isInteger(n)) errors.push(`${tag}: "Workers (count)" must be a whole number of 1 or more.`);
      e.count = n;
      const sp = toNum(p['Speed (distance per time unit)']);
      if (!(sp > 0)) errors.push(`${tag}: "Speed" must be a number above 0.`);
      e.speed = sp;
      const cc = toNum(p['Carry capacity']);
      e.carryCapacity = Number.isFinite(cc) && cc >= 1 ? cc : null;
      e.destinations = [];
    }
    if (type === 'Exit') e.departure = { mode: 'distribution', interdeparture: { dist: 'Fixed', params: [1] }, numPerDeparture: 1 };
    if (type !== 'Exit' && type !== 'WorkerResource') e.outputs = [];
    elements.push(e); byId.set(id, e);
  }

  // Phases / Schedule (only for entrances that asked for them)
  for (const p of tableRows(findSheet(sheets, SHEETS.phases), PHASE_HEADERS, SHEETS.phases, errors, { optional: true })) {
    const where = `Phases row ${p._row}`; const e = byId.get(str(p['Entrance (Step ID)']));
    if (!e || e.type !== 'Entrance') { errors.push(`${where}: "${str(p['Entrance (Step ID)'])}" is not an Entrance step.`); continue; }
    if (e.arrival.mode !== 'phased') { warnings.push(`${where}: ${e.name} is not set to the Phased arrival pattern, so this row is ignored.`); continue; }
    const from = toNum(p['From time']); const to = toNum(p['To time']);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) { errors.push(`${where}: "From time" and "To time" must be numbers with To after From.`); continue; }
    const d = cellsToDist(p['Time distribution'], p['Param 1'], p['Param 2'], where, errors);
    const n = blank(p['Items per arrival']) ? 1 : toNum(p['Items per arrival']);
    if (!(n >= 1) || !Number.isInteger(n)) errors.push(`${where}: "Items per arrival" must be a whole number of 1 or more.`);
    e.arrival.phases.push({ from, to, interarrival: d, numPerArrival: n });
  }
  for (const p of tableRows(findSheet(sheets, SHEETS.schedule), SCHEDULE_HEADERS, SHEETS.schedule, errors, { optional: true })) {
    const where = `Schedule row ${p._row}`; const e = byId.get(str(p['Entrance (Step ID)']));
    if (!e || e.type !== 'Entrance') { errors.push(`${where}: "${str(p['Entrance (Step ID)'])}" is not an Entrance step.`); continue; }
    if (e.arrival.mode !== 'schedule') { warnings.push(`${where}: ${e.name} is not set to the Schedule arrival pattern, so this row is ignored.`); continue; }
    const t = toNum(p['Time']); const q = toNum(p['Quantity']);
    if (!(t >= 0) || !(q >= 1) || !Number.isInteger(q)) { errors.push(`${where}: "Time" must be 0 or more and "Quantity" a whole number of 1 or more.`); continue; }
    e.arrival.schedule.push({ time: t, quantity: q });
  }
  for (const e of elements) {
    if (e.type !== 'Entrance') continue;
    if (e.arrival.mode === 'phased' && e.arrival.phases.length === 0) errors.push(`Entrance "${e.name}" uses the Phased pattern but the Phases sheet has no rows for "${e.id}".`);
    if (e.arrival.mode === 'schedule' && e.arrival.schedule.length === 0) errors.push(`Entrance "${e.name}" uses the Schedule pattern but the Schedule sheet has no rows for "${e.id}".`);
    if (e.arrival.mode === 'schedule') e.arrival.schedule.sort((a, b) => a.time - b.time);
    if (e.arrival.mode === 'phased') e.arrival.phases.sort((a, b) => a.from - b.from);
  }

  // Flow
  for (const f of tableRows(findSheet(sheets, SHEETS.flow), FLOW_HEADERS, SHEETS.flow, errors)) {
    const where = `Flow row ${f._row}`;
    const from = byId.get(str(f['From (Step ID)'])); const to = byId.get(str(f['To (Step ID)']));
    if (!from) { errors.push(`${where}: From "${str(f['From (Step ID)'])}" is not a Step ID on the Processes sheet.`); continue; }
    if (!to) { errors.push(`${where}: To "${str(f['To (Step ID)'])}" is not a Step ID on the Processes sheet.`); continue; }
    if (from.type === 'Exit') { warnings.push(`${where}: ${from.name} is an Exit, which has no outgoing flow; row ignored.`); continue; }
    const o = { to: to.id };
    const items = blank(f['Items per move']) ? 1 : toNum(f['Items per move']);
    if ((from.type === 'Buffer' || from.type === 'WorkStation') && (!(items >= 1) || !Number.isInteger(items))) { errors.push(`${where}: "Items per move" must be a whole number of 1 or more.`); continue; }
    if (from.type === 'Buffer') o.groupSize = items;
    if (from.type === 'WorkStation') o.numOut = items;
    if (from.type === 'DecisionPoint') {
      const pct = toNum(f['Routing %']);
      o.pct = Number.isFinite(pct) ? pct : null;
      if (o.pct !== null && (o.pct < 0 || o.pct > 100)) { errors.push(`${where}: Routing % must be between 0 and 100.`); continue; }
    }
    if (from.type === 'WorkerResource') { o.instant = yes(f['Instant hand-off']); from.destinations.push(o); } else from.outputs.push(o);
  }
  for (const e of elements) {
    if (e.type !== 'DecisionPoint') continue;
    if (e.outputs.length && e.outputs.some((o) => o.pct === null)) {
      if (e.outputs.every((o) => o.pct === null)) { const even = 100 / e.outputs.length; e.outputs.forEach((o) => { o.pct = even; }); warnings.push(`Decision point "${e.name}": no Routing % given, so the flow is split evenly.`); }
      else errors.push(`Decision point "${e.name}": give a Routing % for every outgoing row (or for none, to split evenly).`);
    } else if (e.outputs.length) {
      const total = e.outputs.reduce((s, o) => s + o.pct, 0);
      if (Math.abs(total - 100) > 0.01) errors.push(`Decision point "${e.name}": the Routing % values add up to ${num(total)}, not 100.`);
    }
  }
  // worker references
  for (const e of elements) {
    if (e.type === 'WorkStation' && e.worker) {
      const w = byId.get(e.worker);
      if (!w || w.type !== 'WorkerResource') errors.push(`Work station "${e.name}": Worker "${e.worker}" is not a WorkerResource step.`);
    }
  }

  // Resources
  const resources = [];
  for (const r of tableRows(findSheet(sheets, SHEETS.resources), RESOURCE_HEADERS, SHEETS.resources, errors, { optional: true })) {
    const n = toNum(r['Count']);
    if (blank(r['Resource name'])) continue;
    if (!(n >= 1) || !Number.isInteger(n)) { errors.push(`Resources row ${r._row}: Count must be a whole number of 1 or more.`); continue; }
    resources.push({ name: str(r['Resource name']), count: n });
  }
  for (const e of elements) for (const need of e.resources || []) {
    if (!resources.find((r) => r.name === need.name)) errors.push(`Work station "${e.name}" needs resource "${need.name}", which is not listed on the Resources sheet.`);
  }

  if (elements.length === 0 && errors.length === 0) errors.push('The Processes sheet has no steps. Add at least one row.');
  const model = {
    meta: { name: str(ctrl['model name']) || 'Warehouse model', unit, gridCellSizeUnits: cellSize, timeUnitLabel: timeLabel },
    control: { timeUnits, numSimulations: numSims, seed },
    resources, elements,
  };
  if (errors.length === 0) { const chk = checkImportedModel(model); errors.push(...chk.errors); }
  return { ok: errors.length === 0, errors, warnings, model };
}
