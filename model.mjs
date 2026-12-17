// model.mjs -- pure, DOM-free logic shared between the browser app and tests.

export const TYPE_LABEL = { Entrance: 'Entrance', WorkStation: 'Work station', Buffer: 'Buffer', DecisionPoint: 'Decision point', Exit: 'Exit', WorkerResource: 'Worker resource', Conveyor: 'Conveyor' };

export const TYPE_COLOR = {
  Entrance: { bg: '#e6f1fb', fg: '#0c447c' }, Exit: { bg: '#e6f1fb', fg: '#0c447c' },
  WorkStation: { bg: '#e1f5ee', fg: '#085041' },
  Buffer: { bg: '#eeedfe', fg: '#3c3489' },
  DecisionPoint: { bg: '#faece7', fg: '#993c1d' },
  WorkerResource: { bg: '#fdf1d9', fg: '#8a5a00' },
  Conveyor: { bg: '#e3f1ef', fg: '#1f6b60' },
};

export function defaultConfig(type) {
  switch (type) {
    case 'Entrance': return { arrival: { mode: 'distribution', interarrival: { dist: 'Exp', params: [5] }, numPerArrival: 1 }, equipmentType: null };
    case 'WorkStation': return { workingTime: { dist: 'Exp', params: [5] }, useWorkerRate: false, workerCarriesOutput: false, equipmentType: null, dimensions: { width: 1.4, depth: 0.9, height: 0.9 } };
    case 'Buffer': return { capacity: 'Unlimited', initial: 0, bufferTracking: false, equipmentType: null, dimensions: { width: 1.3, depth: 1.1, height: 2.2, tierHeight: 0.7, numTiers: 3 } };
    case 'Exit': return { departure: { mode: 'distribution', interdeparture: { dist: 'Exp', params: [5] }, numPerDeparture: 1 }, equipmentType: null };
    case 'DecisionPoint': return { equipmentType: null };
    case 'WorkerResource': return { count: 1, speed: 10, serviceTime: { dist: 'Exp', params: [3] }, carryCapacity: null, equipmentType: null, dimensions: { width: 0.5, depth: 0.5, height: 1.7 } };
    case 'Conveyor': return { capacity: 5, processingTime: { dist: 'Fixed', params: [10] }, equipmentType: null, dimensions: { width: 0.7, length: 1.6, height: 0.46 } };
    default: return {};
  }
}

// WorkerResource uses `destinations` instead of `outputs` -- this lets graph
// layout code treat both uniformly without special-casing everywhere.
// Given one worker instance's trace (chronological segments from the engine's
// animationTrace) and a moment in simulated time, return where it is and what
// it's doing. `getPos(elementId)` resolves an element id to a {x,y} position
// -- kept as a parameter (rather than reaching into app state) so this stays
// pure and testable.
// Finds a buffer's level at a specific moment in simulated time, from its
// recorded level trace (a chronological list of {t, level} snapshots taken
// every time the level actually changed). Returns the most recent level at
// or before t -- if t is before the first entry, or the trace is empty,
// returns 0 (a buffer starts empty unless configured otherwise).
export function bufferLevelAtTime(trace, t) {
  if (!trace || trace.length === 0) return 0;
  let level = trace[0].level;
  for (const entry of trace) {
    if (entry.t > t) break;
    level = entry.level;
  }
  return level;
}

export function interpolateWorkerPosition(trace, homeElementId, t, getPos) {
  if (!trace || trace.length === 0) return { pos: getPos(homeElementId), workState: 'idle' };

  for (const seg of trace) {
    const isLastSegment = seg === trace[trace.length - 1];
    const inRange = isLastSegment ? (t >= seg.start && t <= seg.end) : (t >= seg.start && t < seg.end);
    if (inRange) {
      if (seg.state === 'traveling') {
        const fromPos = getPos(seg.fromElementId);
        const toPos = getPos(seg.toElementId);
        if (!fromPos || !toPos) return { pos: toPos || fromPos, workState: 'traveling' };
        const frac = seg.end === seg.start ? 1 : (t - seg.start) / (seg.end - seg.start);
        return { pos: { x: fromPos.x + (toPos.x - fromPos.x) * frac, y: fromPos.y + (toPos.y - fromPos.y) * frac }, workState: 'traveling' };
      }
      return { pos: getPos(seg.toElementId), workState: 'working' };
    }
  }
  let lastEnded = null;
  for (const seg of trace) { if (seg.end <= t) lastEnded = seg; else break; }
  if (lastEnded) return { pos: getPos(lastEnded.toElementId), workState: 'idle' };
  return { pos: getPos(homeElementId), workState: 'idle' };
}

export function outLinksOf(e) {
  return e.outputs || e.destinations || [];
}

// Curated field order per element type, chosen so results read top-to-bottom
// as a narrative: how much happened -> how busy/blocked was it -> what that
// caused downstream -> final snapshot. Not just whatever order the engine
// happens to build the stats object in.
export const STAT_ORDER = {
  Entrance: ['objectsEntering', 'objectsUnableToEnter', 'serviceLevel'],
  Exit: ['objectsLeaving'],
  Buffer: ['objectsLeaving', 'meanCycleTime', 'meanInventory', 'minInventory', 'maxInventory', 'finalInventory'],
  WorkStation: ['workCyclesStarted', 'fractionTimeWorking', 'fractionTimeBlocked', 'meanCycleTimeIntBuff', 'finalInventoryIntBuff', 'finalStatus'],
  DecisionPoint: ['objectsLeaving', 'meanCycleTimeIntBuff'],
  WorkerResource: ['tasksStarted', 'fractionTimeWorking', 'fractionTimeTraveling', 'fractionTimeIdle'],
};

function fmtN(v) {
  if (v == null) return '?';
  return Number.isInteger(v) ? String(v) : v.toFixed(3);
}

// Explanation for each stat, shown as a hover tooltip in the results table.
// Where a stat is genuinely calculated from other displayed stats, the
// function plugs in this result's real numbers so it reads as a worked
// derivation, not just a generic definition.
export const STAT_EXPLANATIONS = {
  Entrance: {
    objectsEntering: () => 'How many objects successfully arrived and were accepted, over the whole run.',
    objectsUnableToEnter: () => 'How many arrivals were rejected because there was no room (e.g. the next Buffer was full).',
    serviceLevel: (s) => `= objectsEntering \u00f7 (objectsEntering + objectsUnableToEnter)\n= ${fmtN(s.objectsEntering)} \u00f7 (${fmtN(s.objectsEntering)} + ${fmtN(s.objectsUnableToEnter)})\n= ${fmtN(s.serviceLevel)}`,
  },
  Exit: {
    objectsLeaving: () => 'How many objects reached this Exit and were removed, over the whole run. The Exit is an instant sink: it takes zero time and never holds anything back.',
  },
  Buffer: {
    objectsLeaving: () => 'How many objects were pulled out of this buffer by whatever is downstream, over the whole run.',
    meanCycleTime: () => "Average time an object spent waiting here before being pulled onward. Measured directly from each object's own arrival and departure time, not derived from the other numbers below.",
    meanInventory: (s, ctx) => `Time-weighted average level: the area under the "how many objects were here, over time" curve, divided by the run length (${fmtN(ctx.T)}). A level held for a long time counts more than one held only briefly. See the Sanity Checks panel for how this compares to throughput \u00d7 cycle time (Little's Law).`,
    minInventory: () => 'The lowest level this buffer reached at any point during the run.',
    maxInventory: () => 'The highest level this buffer reached at any point during the run.',
    finalInventory: () => 'How many objects were left sitting here the instant the run ended -- a snapshot, not an average.',
  },
  WorkStation: {
    workCyclesStarted: () => 'How many times this station started processing something. Includes a final cycle that may not have finished before the run ended.',
    fractionTimeWorking: (s, ctx) => `= total time spent actively processing \u00f7 total run time\n\u2248 (workCyclesStarted \u00d7 average time per cycle) \u00f7 ${fmtN(ctx.T)}\n= ${fmtN(s.fractionTimeWorking)}`,
    fractionTimeBlocked: (s) => `= total time spent "finished but waiting for pickup" \u00f7 total run time\n= ${fmtN(s.fractionTimeBlocked)}\n\nThis time is NOT counted as working -- it's dead time caused by whatever is downstream not keeping up.`,
    meanCycleTimeIntBuff: () => "Average time a finished item sat in this station's own output slot before downstream picked it up.",
    finalInventoryIntBuff: () => "How many finished items were still sitting in this station's output slot, unpicked, the instant the run ended.",
    finalStatus: () => 'What this station was doing at the exact instant the run ended, shown as % of replications ending in each state -- a snapshot, not a time-average.',
  },
  DecisionPoint: {
    objectsLeaving: () => 'How many objects were routed onward through this decision point, over the whole run.',
    meanCycleTimeIntBuff: () => 'Average time an object spent held here before being routed onward (usually close to instantaneous).',
  },
  WorkerResource: {
    tasksStarted: () => 'How many tasks this worker pool started, across all of its individual workers combined.',
    fractionTimeWorking: (s) => `= total time spent actively performing tasks \u00f7 (number of workers \u00d7 run time)\n= ${fmtN(s.fractionTimeWorking)}`,
    fractionTimeTraveling: (s) => `= total time spent moving between locations \u00f7 (number of workers \u00d7 run time)\n= ${fmtN(s.fractionTimeTraveling)}`,
    fractionTimeIdle: (s) => `= 1 \u2212 fractionTimeWorking \u2212 fractionTimeTraveling\n= 1 \u2212 ${fmtN(s.fractionTimeWorking)} \u2212 ${fmtN(s.fractionTimeTraveling)}\n= ${fmtN(s.fractionTimeIdle)}`,
  },
  Resource: {
    meanNumberInUse: () => 'Time-weighted average number of units of this shared resource in use at once (out of the total count defined for it) -- same idea as Buffer mean inventory, applied to a shared pool instead of a queue.',
  },
};

export function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// How many of the model's native time units make up one day -- the
// "mandatory input" needed to turn simulated time into real waiting-time /
// days-of-supply figures. Defaults to minutes if unset.
export const TIME_UNIT_OPTIONS = ['minutes', 'hours', 'days'];
const UNITS_PER_DAY = { minutes: 1440, hours: 24, days: 1 };
const UNIT_SUFFIX = { minutes: 'min', hours: 'hr', days: 'day' };

export function toDays(simulatedTime, timeUnitLabel) {
  const perDay = UNITS_PER_DAY[timeUnitLabel] || UNITS_PER_DAY.minutes;
  return simulatedTime / perDay;
}

export function fmtDays(simulatedTime, timeUnitLabel) {
  return `${toDays(simulatedTime, timeUnitLabel).toFixed(2)} days`;
}

export function fmtNative(simulatedTime, timeUnitLabel) {
  const suffix = UNIT_SUFFIX[timeUnitLabel] || UNIT_SUFFIX.minutes;
  const isWhole = Math.abs(simulatedTime - Math.round(simulatedTime)) < 1e-9;
  const formatted = isWhole ? String(Math.round(simulatedTime)) : simulatedTime.toFixed(1);
  return `${formatted} ${suffix}`;
}

// PLT is computed and stored internally in days, but a short lead time
// (e.g. 0.02 days) reads awkwardly -- switch to minutes below half a day,
// where the number is actually easy to picture.
export function fmtPlt(pltDays) {
  if (pltDays < 0.5) return `${(pltDays * 1440).toFixed(1)} min`;
  return `${pltDays.toFixed(2)} days`;
}

// Turns the raw animation trace into a readable, chronological activity log
// -- reading a table is much faster than watching an animation play out, so
// this is the primary way to quickly validate a worker is doing what you
// configured, not just a transcript of the animation.
// A full worker state timeline, including idle gaps -- unlike
// buildWorkerActivityLog (which skips idle time and reads as a narrative),
// this exists specifically to make fractionTimeTraveling and
// fractionTimeIdle computable from a spreadsheet: every moment of the run
// is accounted for by exactly one row, with State one of
// 'working' / 'carrying' / 'traveling (empty)' / 'idle'.
export function buildWorkerStateLogExportRows(model, result, timeUnitLabel) {
  const suffix = { minutes: 'min', hours: 'hr', days: 'day' }[timeUnitLabel] || 'min';
  const T = model.control.timeUnits;
  const rows = [];
  if (!result.animationTrace) return rows;
  for (const [workerName, instanceTraces] of Object.entries(result.animationTrace)) {
    instanceTraces.forEach((trace, idx) => {
      const label = instanceTraces.length > 1 ? `${workerName} #${idx + 1}` : workerName;
      const sorted = trace.filter((seg) => seg.start < seg.end).slice().sort((a, b) => a.start - b.start);
      let cursor = 0;
      for (const seg of sorted) {
        const segStart = Math.min(seg.start, T);
        const segEnd = Math.min(seg.end, T);
        if (segEnd <= segStart) continue; // this segment's predicted duration falls entirely past the simulation horizon
        if (segStart > cursor) {
          rows.push({ Worker: label, State: 'idle', [`Start (${suffix})`]: Number(cursor.toFixed(2)), [`End (${suffix})`]: Number(segStart.toFixed(2)), [`Duration (${suffix})`]: Number((segStart - cursor).toFixed(2)) });
        }
        const state = seg.state === 'working' ? 'working' : (seg.carrying ? 'carrying' : 'traveling (empty)');
        rows.push({ Worker: label, State: state, [`Start (${suffix})`]: Number(segStart.toFixed(2)), [`End (${suffix})`]: Number(segEnd.toFixed(2)), [`Duration (${suffix})`]: Number((segEnd - segStart).toFixed(2)) });
        cursor = Math.max(cursor, segEnd);
      }
      if (cursor < T) {
        rows.push({ Worker: label, State: 'idle', [`Start (${suffix})`]: Number(cursor.toFixed(2)), [`End (${suffix})`]: Number(T.toFixed(2)), [`Duration (${suffix})`]: Number((T - cursor).toFixed(2)) });
      }
    });
  }
  return rows;
}

// The pieces of a VSM that live in the model's own configuration, not in
// any runtime log -- element type, designed (not empirical) cycle time,
// operator count, batch size, and flow order. A log alone can approximate
// some of these (e.g. a Fixed distribution's empirical average happens to
// equal its designed value) but can't distinguish "happened to be
// consistent" from "is actually configured that way", and has no way at
// all to show operator count or batch size, which aren't timing data.
export function buildModelReferenceExportRows(model) {
  const inputsOf = new Map();
  model.elements.forEach((e) => (e.outputs || []).forEach((o) => {
    if (!inputsOf.has(o.to)) inputsOf.set(o.to, []);
    inputsOf.get(o.to).push(e.id);
  }));
  const nameOf = (id) => { const el = model.elements.find((e) => e.id === id); return el ? el.name : id; };

  return model.elements.map((e, i) => {
    const row = {
      'Flow order': i + 1,
      'Name': e.name,
      'Type': e.type,
      'Equipment type': e.equipmentType || '(not assigned)',
      'Feeds into': (e.outputs || []).map((o) => nameOf(o.to)).join(', ') || '(nothing -- dead end / final step)',
      'Fed by': (inputsOf.get(e.id) || []).map(nameOf).join(', ') || '(nothing -- entry point)',
      'Designed cycle time': '',
      'Operator count': '',
      'Batch size (groupSize / numOut)': '',
      'Capacity': '',
    };
    if (e.type === 'WorkStation') {
      row['Designed cycle time'] = `${distributionMean(e.useWorkerRate ? (model.elements.find((w) => w.id === e.worker) || {}).serviceTime || e.workingTime : e.workingTime)} (${e.useWorkerRate ? "worker's own rate" : e.workingTime.dist})`;
      const worker = model.elements.find((w) => w.id === e.worker);
      row['Operator count'] = worker ? worker.count : '(no worker assigned)';
      row['Batch size (groupSize / numOut)'] = (e.outputs || []).map((o) => o.numOut || 1).join(', ');
    } else if (e.type === 'Buffer') {
      row['Capacity'] = e.capacity;
      row['Batch size (groupSize / numOut)'] = (e.outputs || []).map((o) => o.groupSize || 1).join(', ');
    } else if (e.type === 'Entrance') {
      row['Designed cycle time'] = e.arrival.mode === 'distribution' ? `${distributionMean(e.arrival.interarrival)} (${e.arrival.interarrival.dist}, interarrival)` : e.arrival.mode;
    } else if (e.type === 'Exit') {
      row['Designed cycle time'] = '0 (instant sink)';
    } else if (e.type === 'DecisionPoint') {
      row['Batch size (groupSize / numOut)'] = (e.outputs || []).map((o) => `${nameOf(o.to)}: ${o.pct}%`).join(', ');
    } else if (e.type === 'WorkerResource') {
      row['Operator count'] = e.count;
      row['Designed cycle time'] = `${distributionMean(e.serviceTime)} (${e.serviceTime.dist}, service time)`;
    }
    return row;
  });
}

export function buildRejectionLogExportRows(result, timeUnitLabel) {
  const suffix = { minutes: 'min', hours: 'hr', days: 'day' }[timeUnitLabel] || 'min';
  return (result.rejectionLog || []).map((r) => ({
    'Entrance': r.entranceName,
    [`Time (${suffix})`]: Number(r.time.toFixed(2)),
    'Tried to enter': r.attemptedTargets,
    'Status': 'Rejected -- no room',
  }));
}

export function buildWorkerActivityLog(model, result) {
  if (!result.animationTrace) return [];
  const nameOf = (id) => { const el = model.elements.find((e) => e.id === id); return el ? el.name : id; };
  const entries = [];
  for (const [workerName, instanceTraces] of Object.entries(result.animationTrace)) {
    instanceTraces.forEach((trace, idx) => {
      const label = instanceTraces.length > 1 ? `${workerName} #${idx + 1}` : workerName;
      for (const seg of trace) {
        if (seg.start === seg.end) continue; // skip zero-duration (e.g. zero-distance dispatch)
        let action;
        if (seg.state === 'working') {
          action = `Working at ${nameOf(seg.toElementId)}`;
        } else if (seg.carrying) {
          action = `Carrying a batch from ${nameOf(seg.fromElementId)} to ${nameOf(seg.toElementId)}`;
        } else {
          action = `Traveling to ${nameOf(seg.toElementId)}`;
        }
        entries.push({ worker: label, start: seg.start, end: seg.end, action });
      }
    });
  }
  entries.sort((a, b) => a.start - b.start || a.worker.localeCompare(b.worker));
  return entries;
}

// Flat, spreadsheet-ready rows for exporting the full activity log -- the
// in-app panel is scrollable but only ~170px tall, so a full export is a
// much more practical way to systematically check every logged action
// against what was actually configured.
export function buildWorkerActivityLogExportRows(model, result, timeUnitLabel) {
  const suffix = { minutes: 'min', hours: 'hr', days: 'day' }[timeUnitLabel] || 'min';
  return buildWorkerActivityLog(model, result).map((e) => ({
    'Worker': e.worker,
    [`Start (${suffix})`]: Number(e.start.toFixed(2)),
    [`End (${suffix})`]: Number(e.end.toFixed(2)),
    [`Duration (${suffix})`]: Number((e.end - e.start).toFixed(2)),
    'Action': e.action,
  }));
}

// The item activity log: start time, end time, and duration for every
// individual item that made it all the way through the process, in item
// order (item 1, item 2, item 3...). result.itemLog is already built by the
// engine in this shape ({itemId, startTime, endTime, duration, exitName})
// and is directly usable for rendering; this just formats it for export.
// One row per process visited (not one row per item's whole journey) --
// shows every item's full timeline: which process, when it arrived, when
// it left, how long it stayed, and its status there.
export function buildItemActivityLogExportRows(result, timeUnitLabel) {
  const suffix = { minutes: 'min', hours: 'hr', days: 'day' }[timeUnitLabel] || 'min';
  const rows = [];
  for (const e of (result.itemLog || [])) {
    const visits = e.visits && e.visits.length > 0 ? e.visits : [{ element: e.location || '(unknown)', arrive: e.startTime, leave: e.endTime }];
    for (const v of visits) {
      const finished = v.leave != null;
      rows.push({
        'Item': `Item ${e.itemId}`,
        'Process': v.element,
        [`Start (${suffix})`]: Number(v.arrive.toFixed(2)),
        [`End (${suffix})`]: finished ? Number(v.leave.toFixed(2)) : '',
        [`Duration (${suffix})`]: finished ? Number((v.leave - v.arrive).toFixed(2)) : '',
        'Status': finished ? 'Completed' : 'Still in progress',
      });
    }
    const lastVisit = visits[visits.length - 1];
    if (e.endTime != null && e.exitName !== lastVisit.element) {
      rows.push({
        'Item': `Item ${e.itemId}`,
        'Process': e.exitName,
        [`Start (${suffix})`]: Number(e.endTime.toFixed(2)),
        [`End (${suffix})`]: Number(e.endTime.toFixed(2)),
        [`Duration (${suffix})`]: 0,
        'Status': 'Exited',
      });
    }
  }
  return rows;
}

export function keyMetricsFor(type, stats) {
  switch (type) {
    case 'Entrance': return [{ label: 'in', value: stats.objectsEntering }];
    case 'Exit': return [{ label: 'out', value: stats.objectsLeaving }];
    case 'Buffer': return [{ label: 'avg waiting', value: stats.meanInventory }, { label: 'ended with', value: stats.finalInventory }];
    case 'WorkStation': return [{ label: 'cycles', value: stats.workCyclesStarted }, { label: 'busy', value: stats.fractionTimeWorking, isPct: true }];
    case 'DecisionPoint': return [{ label: 'routed', value: stats.objectsLeaving }];
    case 'WorkerResource': return [{ label: 'tasks', value: stats.tasksStarted }, { label: 'busy', value: stats.fractionTimeWorking, isPct: true }];
    default: return [];
  }
}

export function explainStat(type, key, stats, ctx) {
  const fn = STAT_EXPLANATIONS[type] && STAT_EXPLANATIONS[type][key];
  return fn ? fn(stats, ctx) : null;
}

export function orderedStatKeys(type, statsObj) {
  const order = STAT_ORDER[type] || [];
  const known = order.filter((k) => k in statsObj);
  const rest = Object.keys(statsObj).filter((k) => !order.includes(k) && k !== 'trackingSeries');
  return [...known, ...rest];
}

// Elements in flow order (Entrances first, then whatever they feed, etc.),
// so the results panel reads in the same order you'd naturally trace the
// process by eye -- not insertion order, which just reflects the order
// things happened to be added to the canvas.
// Prepares the data for a classic Value Stream Map: process boxes (Work
// Stations, with cycle time and operator count -- NOT busy%), inventory
// triangles (Buffers, with units and days-of-supply), and batch-size labels
// on the connecting arrows. Worker Resources aren't part of the flow
// sequence themselves -- classic VSM shows operator count ON the process
// box, not as a separate node.
// The mean of a distribution spec, used for a process's DESIGNED cycle time
// (matching classic VSM convention -- a clean, stated rate) rather than an
// empirical simulated average, which is subject to a small downward bias
// from any final work cycle that hadn't finished when the run ended.
// Worker speed is stored internally (and used by the engine) as "grid units
// per time unit", but that's an awkward thing to type in directly -- these
// convert to/from a human-friendly "distance per second" figure, so the
// Configure modal can show a real walking speed instead. Default human
// walking pace is ~1.4 m/s; converted to ft/s if the model's spatial unit
// is feet, so the DEFAULT always represents the same real-world pace
// regardless of which unit the grid uses.
export const HUMAN_WALKING_MPS = 1.4;
const SECONDS_PER_TIME_UNIT = { minutes: 60, hours: 3600, days: 86400 };

export function defaultWalkingSpeedPerSecond(spatialUnit) {
  return spatialUnit === 'ft' ? HUMAN_WALKING_MPS * 3.28084 : HUMAN_WALKING_MPS;
}

export function nativeSpeedFromPerSecond(perSecond, timeUnitLabel) {
  const secondsPerUnit = SECONDS_PER_TIME_UNIT[timeUnitLabel] || SECONDS_PER_TIME_UNIT.minutes;
  return perSecond * secondsPerUnit;
}

export function perSecondFromNativeSpeed(native, timeUnitLabel) {
  const secondsPerUnit = SECONDS_PER_TIME_UNIT[timeUnitLabel] || SECONDS_PER_TIME_UNIT.minutes;
  return native / secondsPerUnit;
}

export function distributionMean(spec) {
  if (!spec) return 0;
  switch (spec.dist) {
    case 'Fixed': case 'Exp': case 'Nor': return spec.params[0];
    case 'Uni': return (spec.params[0] + spec.params[1]) / 2;
    case 'Dis': return (spec.table || []).reduce((sum, row) => sum + row.value * (row.pct / 100), 0);
    default: return 0;
  }
}

// Prepares the data for a classic Value Stream Map: process boxes (Work
// Stations, with cycle time and operator count -- NOT busy%), inventory
// triangles (Buffers, with units and days-of-supply), batch-size labels on
// the connecting arrows, and the lead-time ladder including every element
// (Entrance/Exit shown as their own pacing "interval", correctly excluded
// from the PLT/VAT totals since they aren't wait or value-add time for any
// individual unit passing through). Worker Resources aren't part of the
// flow sequence themselves -- classic VSM shows operator count ON the
// process box, not as a separate node.
// Assigns a horizontal "slot" position to each VSM node for rendering:
// main-sequence nodes (process, decision, endpoint) get equal, whole-number
// spacing; inventory (buffer) nodes sit at the fractional midpoint between
// whichever two main-sequence nodes surround them in the flow -- so a
// buffer visually hovers on the connecting arrow between two processes
// instead of taking its own separate slot, matching the standard VSM
// convention (equal spacing between actual process boxes).
export function computeVsmLayout(nodes) {
  const slots = new Map();
  let mainCounter = 0;
  nodes.forEach((n) => {
    if (n.kind !== 'inventory') {
      slots.set(n.id, mainCounter);
      mainCounter++;
    }
  });
  // A run of k inventory nodes between two main nodes is spread evenly across
  // the gap (one buffer -> the midpoint), so consecutive buffers never overlap.
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].kind !== 'inventory') continue;
    let end = i;
    while (end + 1 < nodes.length && nodes[end + 1].kind === 'inventory') end++;
    const k = end - i + 1;
    const prevSlot = i > 0 ? slots.get(nodes[i - 1].id) : null;
    const nextSlot = end + 1 < nodes.length ? slots.get(nodes[end + 1].id) : null;
    for (let j = 0; j < k; j++) {
      let s;
      if (prevSlot != null && nextSlot != null) s = prevSlot + ((j + 1) / (k + 1)) * (nextSlot - prevSlot);
      else if (prevSlot != null) s = prevSlot + (j + 1) * 0.5;
      else if (nextSlot != null) s = nextSlot - (k - j) * 0.5;
      else s = j;
      slots.set(nodes[i + j].id, s);
    }
    i = end;
  }
  return slots;
}

export function buildVsmData(model, result, timeUnitLabel) {
  const ordered = orderElementsForDisplay(model).filter((e) => e.type !== 'WorkerResource');
  const nodes = [];

  for (const el of ordered) {
    const stats = result.overallMeans[el.name];
    if (!stats) continue;
    if (el.type === 'WorkStation') {
      const workerEl = model.elements.find((w) => w.type === 'WorkerResource' && (w.destinations || []).some((d) => d.to === el.id));
      const spec = (el.useWorkerRate && workerEl) ? workerEl.serviceTime : el.workingTime;
      nodes.push({ id: el.id, kind: 'process', name: el.name, cycleTimeNative: distributionMean(spec), operators: workerEl ? workerEl.count : null,  });
    } else if (el.type === 'Buffer' || el.type === 'Conveyor') {
      // A Conveyor is drawn like an inventory triangle: items sit on it for
      // its observed mean transit time (which includes any backup), so its
      // time belongs in the lead-time ladder as non-value-added time.
      // A mean cycle time of Infinity means nothing ever left (nothing to
      // average) -- treat as 0 rather than poisoning the PLT total.
      const wait = Number.isFinite(stats.meanCycleTime) ? stats.meanCycleTime : 0;
      nodes.push({ id: el.id, kind: 'inventory', name: el.name, units: stats.meanInventory, waitDays: toDays(wait, timeUnitLabel), waitUnknown: !Number.isFinite(stats.meanCycleTime), isConveyor: el.type === 'Conveyor' });
    } else if (el.type === 'DecisionPoint') {
      nodes.push({ id: el.id, kind: 'decision', name: el.name });
    } else if (el.type === 'Entrance') {
      const native = el.arrival.mode === 'distribution' ? distributionMean(el.arrival.interarrival) : (stats.objectsEntering > 0 ? model.control.timeUnits / stats.objectsEntering : 0);
      nodes.push({ id: el.id, kind: 'endpoint', name: el.name, elType: el.type, intervalNative: native });
    } else if (el.type === 'Exit') {
      // Exit is an instant sink: it takes zero time, so there's no interval to show
      nodes.push({ id: el.id, kind: 'endpoint', name: el.name, elType: el.type, intervalNative: 0, isSink: true });
    }
  }

  // VSM convention: there is always an inventory (waiting) step between two
  // flow steps, even when nothing waits there. Where a Work Station, Entrance
  // or Exit feeds the next one directly (no Buffer in the model), insert a
  // zero-wait inventory node so the map shows the triangle and the ladder
  // drops down for that (0) wait. `implicit` marks it as added for the map
  // only -- it is not part of the model and is left out of exports.
  const STEP_KINDS = new Set(['process', 'endpoint']);
  const linkBetween = (fromId, toId) => {
    const fromEl = model.elements.find((e) => e.id === fromId);
    return fromEl ? (fromEl.outputs || []).find((o) => o.to === toId) : null;
  };
  for (let i = nodes.length - 2; i >= 0; i--) {
    const a = nodes[i], b = nodes[i + 1];
    if (!STEP_KINDS.has(a.kind) || !STEP_KINDS.has(b.kind) || !linkBetween(a.id, b.id)) continue;
    nodes.splice(i + 1, 0, { id: `gap:${a.id}->${b.id}`, kind: 'inventory', name: '', units: 0, waitDays: 0, waitUnknown: false, isConveyor: false, implicit: true, fromId: a.id, toId: b.id });
  }

  const arrows = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i], b = nodes[i + 1];
    // an implicit wait step stands in for the direct link it sits on
    const link = b.implicit ? linkBetween(a.id, b.toId) : a.implicit ? linkBetween(a.fromId, b.id) : linkBetween(a.id, b.id);
    // only draw an arrow where the two neighbours are really connected --
    // parallel stations or branches sit side by side without a false link
    if (link) arrows.push({ fromId: a.id, toId: b.id, batchSize: link.groupSize || link.numOut || 1 });
  }

  // Every process/inventory/endpoint node gets a ladder segment, so the
  // ladder visually lines up with every box in the top row (Decision
  // Points are the one exception -- routing is treated as instantaneous,
  // same as classic VSM has no timeline segment for a branch).
  const ladder = nodes.map((n) => {
    if (n.kind === 'inventory') return { id: n.id, name: n.name, high: false, days: n.waitDays, valueAdd: false, unit: 'wait' };
    if (n.kind === 'process') return { id: n.id, name: n.name, high: true, native: n.cycleTimeNative, valueAdd: true, unit: 'C/T' };
    if (n.kind === 'endpoint') return { id: n.id, name: n.name, high: false, native: n.intervalNative, valueAdd: false, unit: 'interval', isSink: !!n.isSink };
    return null;
  }).filter(Boolean);

  // PLT (process lead time, in days) = every wait + every VALUE-ADD process
  // segment. VAT (value-added time, in the model's native unit) = only the
  // value-add process segments. Entrance/Exit intervals describe how often
  // things arrive/depart -- pacing, not a duration any individual unit
  // waits in or is worked on -- so they're shown for reference but
  // deliberately excluded from both totals.
  //
  // Parallel stations and Decision Point branches: a typical unit visits
  // only ONE of several parallel paths, so each segment's contribution is
  // weighted by the share of units routed through it. Weights come from the
  // model's real connections: where one element feeds several targets that
  // compete for its items (Entrance, Buffer, Decision Point), each target
  // gets its observed share of the units; a Work Station feeds all of its
  // outputs (it makes numOut units for each), and several parents add up,
  // capped at 1. A purely serial line has weight 1 everywhere, so nothing
  // changes for it. (Observed shares, not queue build-up, drive the weights
  // -- a slow line that accumulates stock still has weight 1.)
  const flowIn = (el) => {
    const st = result.overallMeans[el.name] || {};
    if (el.type === 'Buffer' || el.type === 'Conveyor') return (st.objectsLeaving || 0) + (st.finalInventory || 0);
    if (el.type === 'WorkStation') return st.workCyclesStarted || 0;
    if (el.type === 'DecisionPoint') return st.objectsLeaving || 0;
    return 0;
  };
  const byIdEl = new Map(model.elements.map((x) => [x.id, x]));
  const incomingCount = new Map(model.elements.map((x) => [x.id, 0]));
  for (const x of model.elements) for (const o of (x.outputs || [])) incomingCount.set(o.to, (incomingCount.get(o.to) || 0) + 1);
  const weights = new Map();
  const pending = new Map(incomingCount);
  const queue = model.elements.filter((x) => x.type !== 'WorkerResource' && incomingCount.get(x.id) === 0).map((x) => x.id);
  for (const id of queue) weights.set(id, 1);
  while (queue.length) {
    const id = queue.shift();
    const x = byIdEl.get(id);
    const outs = x.outputs || [];
    const w = Math.min(1, weights.get(id) || 0);
    let shares;
    if (x.type === 'WorkStation' || outs.length <= 1) shares = outs.map(() => 1);
    else {
      const flows = outs.map((o) => flowIn(byIdEl.get(o.to)));
      const tot = flows.reduce((a, b) => a + b, 0);
      shares = flows.map((f) => (tot > 0 ? f / tot : 1 / outs.length));
    }
    outs.forEach((o, i) => {
      weights.set(o.to, Math.min(1, (weights.get(o.to) || 0) + w * shares[i]));
      pending.set(o.to, pending.get(o.to) - 1);
      if (pending.get(o.to) === 0) queue.push(o.to);
    });
  }
  const weightOf = (id) => (weights.has(id) ? weights.get(id) : 1); // nodes in a loop: unweighted
  for (const s of ladder) s.weight = (s.unit === 'wait' || s.unit === 'C/T') ? weightOf(s.id) : 1;
  const vat = ladder.filter((s) => s.valueAdd).reduce((sum, s) => sum + s.native * s.weight, 0);
  const plt = ladder.filter((s) => s.unit === 'wait' || s.unit === 'C/T').reduce((sum, s) => sum + s.weight * (s.unit === 'wait' ? s.days : toDays(s.native, timeUnitLabel)), 0);

  return { nodes, arrows, ladder, vat, plt };
}

// Flattens VSM data into plain rows suitable for a spreadsheet export --
// one row per element, in flow order, with whichever columns apply to that
// element's kind left blank for the rest (a natural tabular VSM summary).
export function buildVsmExportRows(model, result, timeUnitLabel) {
  const vsm = buildVsmData(model, result, timeUnitLabel);
  const arrowFrom = new Map(vsm.arrows.map((a) => [a.fromId, a]));
  const rows = vsm.nodes.filter((n) => !n.implicit).map((n) => { // map-only wait steps are not model elements
    const outArrow = arrowFrom.get(n.id);
    return {
      'Element': n.name,
      'Kind': n.kind,
      'Cycle time (native unit)': n.kind === 'process' ? Number(n.cycleTimeNative.toFixed(2)) : '',
      'Operators': n.kind === 'process' && n.operators != null ? n.operators : '',
      'Inventory (units)': n.kind === 'inventory' ? Number(n.units.toFixed(2)) : '',
      'Wait (days)': n.kind === 'inventory' ? Number(n.waitDays.toFixed(3)) : '',
      'Interval (native unit)': n.kind === 'endpoint' ? (n.isSink ? '0 (instant sink)' : Number(n.intervalNative.toFixed(2))) : '',
      'Batch size to next': outArrow && outArrow.batchSize != null ? outArrow.batchSize : '',
    };
  });
  rows.push({ 'Element': 'TOTAL', 'Kind': '', 'Cycle time (native unit)': '', 'Operators': '', 'Inventory (units)': '', 'Wait (days)': '', 'Interval (native unit)': '', 'Batch size to next': '' });
  rows.push({ 'Element': 'PLT (process lead time)', 'Kind': '', 'Cycle time (native unit)': '', 'Operators': '', 'Inventory (units)': '', 'Wait (days)': Number(vsm.plt.toFixed(3)), 'Interval (native unit)': '', 'Batch size to next': '' });
  rows.push({ 'Element': 'VAT (value-added time)', 'Kind': '', 'Cycle time (native unit)': Number(vsm.vat.toFixed(3)), 'Operators': '', 'Inventory (units)': '', 'Wait (days)': '', 'Interval (native unit)': '', 'Batch size to next': '' });
  return rows;
}

export function orderElementsForDisplay(model) {
  const positions = autoLayoutPositions(model);
  return [...model.elements].sort((a, b) => {
    const pa = positions.get(a.id) || { col: 0, row: 0 };
    const pb = positions.get(b.id) || { col: 0, row: 0 };
    return pa.col - pb.col || pa.row - pb.row;
  });
}

export function autoLayoutPositions(model) {
  const inputsOf = new Map();
  model.elements.forEach((e) => inputsOf.set(e.id, []));
  model.elements.forEach((e) => outLinksOf(e).forEach((o) => inputsOf.get(o.to)?.push(e.id)));

  const level = new Map();
  const queue = [];
  model.elements.forEach((e) => {
    if (inputsOf.get(e.id).length === 0) { level.set(e.id, 0); queue.push(e.id); }
  });
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const el = model.elements.find((e) => e.id === id);
    outLinksOf(el).forEach((o) => {
      const candidate = level.get(id) + 1;
      if (!level.has(o.to) || candidate > level.get(o.to)) { level.set(o.to, candidate); queue.push(o.to); }
    });
  }
  model.elements.forEach((e) => { if (!level.has(e.id)) level.set(e.id, 0); });

  const rowCounters = new Map();
  const positions = new Map();
  model.elements.forEach((e) => {
    const col = level.get(e.id);
    const row = rowCounters.get(col) || 0;
    rowCounters.set(col, row + 1);
    positions.set(e.id, { col, row });
  });
  return positions;
}

export const GRID_PX_DEFAULT = 60;

const IMPORTABLE_TYPES = ['Entrance', 'WorkStation', 'Buffer', 'DecisionPoint', 'Exit', 'WorkerResource', 'Conveyor'];

// Checks a parsed JSON value is a usable model before it replaces the canvas.
// Returns { ok, errors } with plain-language errors.
export function checkImportedModel(model) {
  const errors = [];
  if (!model || typeof model !== 'object' || Array.isArray(model)) return { ok: false, errors: ['The file is not a model (expected a JSON object with an "elements" list).'] };
  if (!Array.isArray(model.elements) || model.elements.length === 0) return { ok: false, errors: ['The model has no "elements" list, or it is empty.'] };
  const ids = new Set();
  model.elements.forEach((e, i) => {
    if (!e || typeof e !== 'object') { errors.push(`Element #${i + 1} is not an object.`); return; }
    if (!e.id) errors.push(`Element #${i + 1} has no "id".`);
    else if (ids.has(e.id)) errors.push(`Duplicate element id "${e.id}".`);
    else ids.add(e.id);
    if (!IMPORTABLE_TYPES.includes(e.type)) errors.push(`Element "${e.id || '#' + (i + 1)}" has unknown type "${e.type}" (allowed: ${IMPORTABLE_TYPES.join(', ')}).`);
    if (!e.name) e.name = e.id; // harmless default
  });
  model.elements.forEach((e) => {
    if (!e || !e.type) return;
    for (const o of outLinksOf(e)) if (o && !ids.has(o.to)) errors.push(`"${e.name || e.id}" connects to "${o.to}", which doesn't exist in the file.`);
    if (e.type === 'Entrance' && !(e.arrival && (e.arrival.interarrival || e.arrival.mode))) errors.push(`Entrance "${e.name || e.id}" has no "arrival" settings.`);
    if (e.type === 'WorkStation' && !e.workingTime) errors.push(`Work Station "${e.name || e.id}" has no "workingTime".`);
    if (e.type === 'Conveyor' && !e.processingTime) errors.push(`Conveyor "${e.name || e.id}" has no "processingTime".`);
    if (e.type === 'Buffer' && e.capacity === undefined) errors.push(`Buffer "${e.name || e.id}" has no "capacity".`);
  });
  return { ok: errors.length === 0, errors };
}

export function stateFromModel(model) {
  const positions = autoLayoutPositions(model);
  // Saved layouts: shift so the top-left element sits one cell in from the edge.
  // Done uniformly (not a fixed +1) so export -> import -> export never drifts.
  const rc = model.elements.filter((e) => e.position && typeof e.position.col === 'number' && typeof e.position.row === 'number');
  const minCol = rc.length ? Math.min(...rc.map((e) => e.position.col)) : 0;
  const minRow = rc.length ? Math.min(...rc.map((e) => e.position.row)) : 0;
  const elements = model.elements.map((e) => {
    let x, y;
    if (e.position && typeof e.position.col === 'number' && typeof e.position.row === 'number') {
      x = (e.position.col - minCol + 1) * GRID_PX_DEFAULT;
      y = (e.position.row - minRow + 1) * GRID_PX_DEFAULT;
    } else if (e.position && typeof e.position.x === 'number') {
      x = e.position.x; y = e.position.y;
    } else {
      const p = positions.get(e.id) || { col: 0, row: 0 };
      x = p.col * GRID_PX_DEFAULT * 2 + GRID_PX_DEFAULT;
      y = p.row * GRID_PX_DEFAULT + GRID_PX_DEFAULT;
    }
    const config = {};
    if (e.type === 'Entrance') { config.arrival = e.arrival; config.equipmentType = e.equipmentType || null; }
    if (e.type === 'WorkStation') {
      config.workingTime = e.workingTime;
      config.useWorkerRate = !!e.useWorkerRate;
      config.workerCarriesOutput = !!e.workerCarriesOutput;
      if (e.resources && e.resources.length > 0) config.resources = e.resources;
      config.equipmentType = e.equipmentType || null;
      config.dimensions = e.dimensions || { width: 1.4, depth: 0.9, height: 0.9 };
    }
    if (e.type === 'Buffer') {
      config.capacity = e.capacity;
      config.initial = e.initial && Array.isArray(e.initial.params) ? e.initial.params[0] : 0;
      config.bufferTracking = !!e.bufferTracking;
      config.equipmentType = e.equipmentType || null;
      config.dimensions = e.dimensions || { width: 1.3, depth: 1.1, height: 2.2, tierHeight: 0.7, numTiers: 3 };
    }
    if (e.type === 'Exit') { config.departure = e.departure; config.equipmentType = e.equipmentType || null; }
    if (e.type === 'DecisionPoint') config.equipmentType = e.equipmentType || null;
    if (e.type === 'WorkerResource') {
      config.count = e.count || 1;
      config.speed = e.speed || 1;
      config.serviceTime = e.serviceTime;
      config.carryCapacity = e.carryCapacity ?? null;
      config.equipmentType = e.equipmentType || null;
      config.dimensions = e.dimensions || { width: 0.5, depth: 0.5, height: 1.7 };
    }
    if (e.type === 'Conveyor') {
      config.capacity = e.capacity;
      config.processingTime = e.processingTime;
      config.equipmentType = e.equipmentType || null;
      config.dimensions = e.dimensions || { width: 0.7, length: 1.6, height: 0.46 };
    }
    return { id: e.id, type: e.type, name: e.name, x, y, placed: true, scale: 1, config };
  });

  const connections = [];
  model.elements.forEach((e) => outLinksOf(e).forEach((o) => {
    const conn = { from: e.id, to: o.to };
    if (e.type === 'DecisionPoint') conn.pct = o.pct;
    if (e.type === 'Buffer') conn.groupSize = o.groupSize || 1;
    if (e.type === 'WorkStation') conn.numOut = o.numOut || 1;
    if (e.type === 'WorkerResource') conn.instant = !!o.instant;
    connections.push(conn);
  }));

  const cellSizeUnits = (model.meta && model.meta.gridCellSizeUnits) || 1;
  return {
    elements, connections, resources: model.resources || [],
    cellSizeUnits, unit: (model.meta && model.meta.unit) || 'm',
    timeUnitLabel: (model.meta && model.meta.timeUnitLabel) || 'minutes',
    pixelsPerUnit: GRID_PX_DEFAULT / cellSizeUnits, // matches the row/col->pixel spacing used above
  };
}

export function modelFromState(canvasState, control) {
  // Always resolves to a real number -- calibrated pixelsPerUnit if set,
  // otherwise the same fixed default the 2D canvas itself uses. This must
  // never be null: elementDistance() only understands {row, col} positions,
  // and silently treats anything else as zero distance, which would make
  // every worker's travel time vanish for any uncalibrated model.
  const spacing = canvasState.pixelsPerUnit ? canvasState.cellSizeUnits * canvasState.pixelsPerUnit : GRID_PX_DEFAULT;
  const placed = canvasState.elements.filter((e) => e.placed);
  const byId = new Map(placed.map((e) => [e.id, e]));

  const elements = placed.map((e) => {
    const outConns = canvasState.connections.filter((c) => c.from === e.id);
    const outputs = outConns.map((c) => {
      const o = { to: c.to };
      // Missing values fall back to safe defaults so a half-configured
      // connection can never produce NaN stats or an empty batch
      if (e.type === 'DecisionPoint') o.pct = Number.isFinite(c.pct) ? c.pct : null;
      if (e.type === 'Buffer') o.groupSize = c.groupSize >= 1 ? c.groupSize : 1;
      if (e.type === 'WorkStation') o.numOut = c.numOut >= 1 ? c.numOut : 1;
      return o;
    });
    if (e.type === 'DecisionPoint' && outputs.some((o) => o.pct === null)) {
      // any unset percentage -> split evenly (a fully specified set is left untouched)
      const even = 100 / outputs.length;
      for (const o of outputs) o.pct = even;
    }
    const base = {
      id: e.id, type: e.type, label: TYPE_LABEL[e.type], name: e.name,
      position: { row: Math.round(e.y / spacing), col: Math.round(e.x / spacing) },
    };
    if (e.type === 'Entrance') return { ...base, arrival: e.config.arrival, outputs, equipmentType: e.config.equipmentType || null };
    if (e.type === 'WorkStation') {
      // a Work Station's worker is whichever WorkerResource has a connection
      // pointing AT it -- not stored on the station itself
      const workerConn = canvasState.connections.find((c) => c.to === e.id && byId.get(c.from)?.type === 'WorkerResource');
      const ws = { ...base, workingTime: e.config.workingTime, resources: e.config.resources || [], outputs, equipmentType: e.config.equipmentType || null, dimensions: e.config.dimensions || null };
      if (workerConn) { ws.worker = workerConn.from; ws.useWorkerRate = !!e.config.useWorkerRate; ws.workerCarriesOutput = !!e.config.workerCarriesOutput; }
      return ws;
    }
    if (e.type === 'Buffer') return { ...base, capacity: e.config.capacity, initial: { dist: 'Fixed', params: [e.config.initial] }, bufferTracking: e.config.bufferTracking, outputs, equipmentType: e.config.equipmentType || null, dimensions: e.config.dimensions || null };
    if (e.type === 'DecisionPoint') return { ...base, outputs, equipmentType: e.config.equipmentType || null };
    if (e.type === 'Exit') return { ...base, departure: e.config.departure, equipmentType: e.config.equipmentType || null };
    if (e.type === 'WorkerResource') {
      return { ...base, count: e.config.count, speed: e.config.speed, serviceTime: e.config.serviceTime, carryCapacity: e.config.carryCapacity ?? null, destinations: outConns.map((c) => ({ to: c.to, instant: !!c.instant })), equipmentType: e.config.equipmentType || null, dimensions: e.config.dimensions || null };
    }
    if (e.type === 'Conveyor') return { ...base, capacity: e.config.capacity, processingTime: e.config.processingTime, outputs, equipmentType: e.config.equipmentType || null, dimensions: e.config.dimensions || null };
    return base;
  });

  return {
    meta: { name: 'Warehouse model', gridCellSizeUnits: canvasState.cellSizeUnits, unit: canvasState.unit, timeUnitLabel: canvasState.timeUnitLabel || 'minutes' },
    control, resources: canvasState.resources || [], elements,
  };
}

export function validateModel(model) {
  const errors = [];
  const warnings = [];
  if (model.elements.length === 0) errors.push('No elements placed yet.');
  if (!model.elements.some((e) => e.type === 'Entrance')) warnings.push('No Entrance yet -- add one (it is where items arrive), otherwise nothing flows through the model.');
  for (const el of model.elements) {
    // A Buffer that items flow into but not out of is a normal end point
    // (e.g. "Finished goods", "Outbound staging"), so it is not flagged.
    const isFedFinalBuffer = el.type === 'Buffer' && model.elements.some((o) => (o.outputs || []).some((x) => x.to === el.id));
    if (el.type !== 'Exit' && outLinksOf(el).length === 0 && !isFedFinalBuffer) {
      warnings.push(el.type === 'WorkerResource'
        ? `"${el.name}" has no destinations set -- it won't serve any Work Station.`
        : `"${el.name}" has no outgoing connection.`);
    }
    if (el.type === 'Exit') {
      if (outLinksOf(el).length > 0) warnings.push(`"${el.name}" is an Exit (it ends the process) but has outgoing connections -- they will be ignored.`);
      if (!model.elements.some((o) => (o.outputs || []).some((x) => x.to === el.id))) warnings.push(`"${el.name}" has nothing feeding it -- no items will ever reach this Exit.`);
    }
    if (el.type === 'DecisionPoint' && el.outputs.length > 0) {
      const sum = el.outputs.reduce((a, o) => a + Number(o.pct || 0), 0);
      if (sum !== 100) errors.push(`"${el.name}": output percentages sum to ${sum}, should be 100.`);
    }
    if (el.type === 'Conveyor' && el.outputs && el.outputs.length > 1) {
      errors.push(`"${el.name}": a Conveyor can only have one output (single-lane transport) -- it currently has ${el.outputs.length}. The engine would silently use only the first and ignore the rest.`);
    }
    if (el.type === 'WorkStation' && el.useWorkerRate && !el.worker) {
      warnings.push(`"${el.name}": set to follow a worker's rate, but no Worker Resource is connected to it -- it will just use its own configured rate instead.`);
    }
    if (el.type === 'WorkStation' && el.workerCarriesOutput && !el.worker) {
      warnings.push(`"${el.name}": set to have a worker carry its output onward, but no Worker Resource is connected to it -- output will just flow automatically instead.`);
    }
    if (el.type === 'WorkerResource') {
      for (const dest of (el.destinations || [])) {
        const target = model.elements.find((e) => e.id === dest.to);
        if (!target) continue;
        if (target.type !== 'WorkStation' && target.type !== 'Buffer') {
          warnings.push(`"${el.name}": is set to serve "${target.name}", but that's a ${target.type} -- a worker can only be dispatched to a Work Station or a Buffer, so it will simply skip this entry. The rest of the model still runs fine.`);
        }
        if (target.type === 'Buffer' && (!target.outputs || target.outputs.length === 0)) {
          warnings.push(`"${el.name}": is set to carry from "${target.name}", but that buffer has no configured output -- the worker will simply never visit it, since there's nowhere to carry a batch to. The rest of the process flow is unaffected; connect "${target.name}" to a downstream element if you do want the worker carrying from it.`);
        }
        if (target.type === 'Buffer' && target.outputs && target.outputs.length > 0) {
          const feedsInto = model.elements.find((e) => e.id === target.outputs[0].to);
          if (feedsInto && feedsInto.type === 'WorkStation' && feedsInto.worker === el.id) {
            warnings.push(`"${el.name}": is set to carry from "${target.name}", which feeds directly into "${feedsInto.name}" -- and this same worker is also assigned to "${feedsInto.name}". "${feedsInto.name}" already automatically pulls from "${target.name}" on its own, being worker-driven, so this entry is likely unnecessary -- and risky: if "${target.name}" keeps refilling, this worker may end up always prioritizing carrying from it and never actually visiting "${feedsInto.name}" to do the work there, permanently stalling that station. Consider removing "${target.name}" from this worker's Serves list.`);
          } else if (feedsInto && feedsInto.type === 'WorkStation') {
            warnings.push(`"${el.name}": is set to carry from "${target.name}", but "${target.name}" feeds straight into the Work Station "${feedsInto.name}", which pulls from it by itself -- so the carrying is bypassed or only partly used and no travel time is added for those items. To make "${el.name}" really carry them, send "${target.name}" to a Buffer next to "${feedsInto.name}" (a Buffer-to-Buffer carry) and let "${feedsInto.name}" pull from that Buffer.`);
          }
        }
      }
    }
  }
  // a station should only be served by one Worker Resource
  const workerCountByStation = new Map();
  for (const el of model.elements) {
    if (el.type !== 'WorkerResource') continue;
    for (const dest of (el.destinations || [])) {
      workerCountByStation.set(dest.to, (workerCountByStation.get(dest.to) || 0) + 1);
    }
  }
  for (const [stationId, count] of workerCountByStation) {
    if (count > 1) {
      const station = model.elements.find((e) => e.id === stationId);
      errors.push(`"${station ? station.name : stationId}" has more than one Worker Resource connected -- only one is supported.`);
    }
  }
  return { errors, warnings };
}
