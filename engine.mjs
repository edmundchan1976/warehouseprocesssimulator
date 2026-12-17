// engine.mjs
// Dependency-free discrete-event simulation engine implementing SimQuick's
// five element types (Entrance, Exit, Buffer, Work Station, Decision Point).
// This exact file is meant to run both inside the web app and inside the
// offline export bundle, so it must never import anything external.

// ---------------------------------------------------------------------------
// Random number generation (seedable for reproducibility)
// ---------------------------------------------------------------------------

function createRng(seed) {
  if (seed === null || seed === undefined) {
    return Math.random;
  }
  // mulberry32 - small, fast, deterministic PRNG
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Distributions
// ---------------------------------------------------------------------------

function sampleDistribution(rng, spec) {
  if (spec == null) throw new Error('Missing distribution spec');
  switch (spec.dist) {
    case 'Fixed':
      return spec.params[0];
    case 'Uni': {
      const [a, b] = spec.params;
      return a + rng() * (b - a);
    }
    case 'Exp': {
      const [m] = spec.params;
      return -m * Math.log(1 - rng());
    }
    case 'Nor': {
      const [m, s] = spec.params;
      // Box-Muller
      const u1 = Math.max(rng(), 1e-12);
      const u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      return Math.max(m + z * s, 0.001); // SimQuick times can't go negative
    }
    case 'Dis': {
      const roll = rng() * 100;
      let cum = 0;
      for (const row of spec.table) {
        cum += row.pct;
        if (roll <= cum) return row.value;
      }
      return spec.table[spec.table.length - 1].value;
    }
    default:
      throw new Error(`Unknown distribution: ${spec.dist}`);
  }
}

// ---------------------------------------------------------------------------
// Priority queue (min-heap) for events
// ---------------------------------------------------------------------------

class EventHeap {
  constructor() { this.items = []; }
  push(item) {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].time <= this.items[i].time) break;
      [this.items[p], this.items[i]] = [this.items[i], this.items[p]];
      i = p;
    }
  }
  pop() {
    if (this.items.length === 0) return null;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      while (true) {
        let l = 2 * i + 1, r = 2 * i + 2, smallest = i;
        if (l < n && this.items[l].time < this.items[smallest].time) smallest = l;
        if (r < n && this.items[r].time < this.items[smallest].time) smallest = r;
        if (smallest === i) break;
        [this.items[smallest], this.items[i]] = [this.items[i], this.items[smallest]];
        i = smallest;
      }
    }
    return top;
  }
  get length() { return this.items.length; }
}

// ---------------------------------------------------------------------------
// Runtime construction
// ---------------------------------------------------------------------------

function buildRuntime(model, rng) {
  const byId = new Map();
  model.elements.forEach((el, idx) => byId.set(el.id, { def: el, order: idx }));

  // inputsOf(id): elements that list `id` as an output destination, in
  // model-array (table) order — this mirrors SimQuick's element priority.
  const inputsOf = new Map();
  for (const el of model.elements) inputsOf.set(el.id, []);
  for (const el of model.elements) {
    for (const out of (el.outputs || [])) {
      inputsOf.get(out.to).push({ fromId: el.id, groupSize: out.groupSize || 1, pct: out.pct, numOut: out.numOut || 1 });
    }
  }

  const resourcePool = new Map();
  for (const r of (model.resources || [])) resourcePool.set(r.name, { total: r.count, available: r.count, inUseArea: 0, lastT: 0 });

  const runtime = new Map();
  for (const el of model.elements) {
    const base = { type: el.type, name: el.name, lastT: 0 };
    if (el.type === 'Entrance') {
      runtime.set(el.id, { ...base, entered: 0, rejected: 0 });
    } else if (el.type === 'Exit') {
      runtime.set(el.id, { ...base, left: 0 });
    } else if (el.type === 'Buffer') {
      const initial = sampleDistribution(rng, el.initial);
      const q = [];
      for (let i = 0; i < Math.round(initial); i++) q.push({ enterTime: 0 });
      runtime.set(el.id, {
        ...base, queue: q, capacity: el.capacity === 'Unlimited' ? Infinity : el.capacity,
        leaving: 0, cycleTimeSum: 0, cycleTimeCount: 0,
        areaLevel: 0, minLevel: q.length, maxLevel: q.length,
        tracking: el.bufferTracking ? [{ t: 0, level: q.length }] : null,
        mailbox: new Map(), // for direct Entrance feeds
      });
    } else if (el.type === 'WorkStation') {
      runtime.set(el.id, {
        ...base, busy: false, state: 'idle', // idle | busy | blocked
        busyTime: 0, blockedTime: 0, workCyclesStarted: 0,
        pendingOutputs: new Map(), // targetId -> [{enterTime}]
        pendingCount: 0,
        internalAreaLevel: 0, internalCycleSum: 0, internalCycleCount: 0,
        mailbox: new Map(),
        reservedBy: null, // {workerElId, idx} while a worker is en route, so no second worker is dispatched here
      });
    } else if (el.type === 'DecisionPoint') {
      runtime.set(el.id, {
        ...base, held: null, leaving: 0,
        cycleTimeSum: 0, cycleTimeCount: 0, areaLevel: 0,
        mailbox: new Map(),
      });
    } else if (el.type === 'WorkerResource') {
      const count = el.count || 1;
      runtime.set(el.id, {
        ...base,
        workers: Array.from({ length: count }, (_, idx) => ({
          idx, state: 'idle', pos: el.position, posElementId: el.id, stateSince: 0, trace: [], pendingDelivery: null,
        })),
        busyTime: 0, travelTime: 0, tasksStarted: 0,
      });
    } else if (el.type === 'Conveyor') {
      runtime.set(el.id, {
        ...base, items: [], capacity: el.capacity === 'Unlimited' ? Infinity : el.capacity,
        leaving: 0, cycleTimeSum: 0, cycleTimeCount: 0,
        areaLevel: 0, minLevel: 0, maxLevel: 0,
      });
    } else {
      throw new Error(`Unknown element type: ${el.type}`);
    }
  }

  return { byId, inputsOf, resourcePool, runtime };
}

function elementDistance(model, posA, posB) {
  if (!posA || !posB || typeof posA.row !== 'number' || typeof posB.row !== 'number') return 0;
  const cellSize = (model.meta && model.meta.gridCellSizeUnits) || 1;
  const dRow = (posA.row - posB.row) * cellSize;
  const dCol = (posA.col - posB.col) * cellSize;
  return Math.sqrt(dRow * dRow + dCol * dCol);
}

// ---------------------------------------------------------------------------
// Passive pull/push interface shared by Buffer / WorkStation / DecisionPoint
// ---------------------------------------------------------------------------

function canPullFor(ctx, sourceId, requestingId) {
  const rt = ctx.runtime.get(sourceId);
  if (rt.type === 'Buffer') {
    const gs = groupSizeFor(ctx, sourceId, requestingId);
    return rt.queue.length >= gs;
  }
  if (rt.type === 'WorkStation') {
    const arr = rt.pendingOutputs.get(requestingId);
    if (arr && arr.length > 0) return true;
    // workerCarriesOutput delivers straight into the requester's own
    // mailbox via tryDeliver, never touching pendingOutputs at all
    const requesterRt = ctx.runtime.get(requestingId);
    return !!(requesterRt.mailbox && requesterRt.mailbox.get(sourceId) != null);
  }
  if (rt.type === 'DecisionPoint') {
    return rt.held !== null && rt.held.destination === requestingId;
  }
  if (rt.type === 'Conveyor') {
    // An Exit (or any other puller) can take the front item once it is ready,
    // but only if this conveyor's single output actually points at the requester
    const outs = ctx.byId.get(sourceId).def.outputs || [];
    return rt.items.length > 0 && rt.items[0].readyAt <= ctx.now && outs.length > 0 && outs[0].to === requestingId;
  }
  if (rt.type === 'Entrance') return false; // Entrances push, never pulled
  return false;
}

function groupSizeFor(ctx, bufferId, requestingId) {
  const outs = ctx.byId.get(bufferId).def.outputs || [];
  const spec = outs.find((o) => o.to === requestingId);
  return spec ? (spec.groupSize || 1) : 1;
}

function updateBufferLevelTracking(ctx, rt, now) {
  const dt = now - rt.lastT;
  rt.areaLevel += rt.queue.length * dt;
  rt.lastT = now;
  if (rt.tracking) rt.tracking.push({ t: now, level: rt.queue.length });
  if (ctx.recordTrace) {
    if (!ctx.bufferLevelTraces.has(rt.name)) ctx.bufferLevelTraces.set(rt.name, [{ t: 0, level: 0 }]);
    ctx.bufferLevelTraces.get(rt.name).push({ t: now, level: rt.queue.length });
  }
  rt.minLevel = Math.min(rt.minLevel, rt.queue.length);
  rt.maxLevel = Math.max(rt.maxLevel, rt.queue.length);
}

function updateConveyorLevelTracking(ctx, rt, now) {
  const dt = now - rt.lastT;
  rt.areaLevel += rt.items.length * dt;
  rt.lastT = now;
  if (ctx.recordTrace) {
    if (!ctx.bufferLevelTraces.has(rt.name)) ctx.bufferLevelTraces.set(rt.name, [{ t: 0, level: 0 }]);
    ctx.bufferLevelTraces.get(rt.name).push({ t: now, level: rt.items.length });
  }
  rt.minLevel = Math.min(rt.minLevel, rt.items.length);
  rt.maxLevel = Math.max(rt.maxLevel, rt.items.length);
}

function updateResourceTracking(pool, now) {
  pool.inUseArea += (pool.total - pool.available) * (now - pool.lastT);
  pool.lastT = now;
}

// Records how many objects actually moved along a specific connection, when
// edge-recording is enabled (representative run only, same convention as
// worker trace recording) -- used to size connector thickness by real volume.
function recordEdge(ctx, fromId, toId, qty, now) {
  if (ctx.recordEdges) {
    const key = `${fromId}->${toId}`;
    ctx.edgeCounts.set(key, (ctx.edgeCounts.get(key) || 0) + qty);
  }
  if (ctx.recordTrace) {
    ctx.transferEvents.push({ t: now, fromId, toId, qty });
  }
}

// Decide the itemId/itemStartTime for each output unit a process generates,
// given what it just consumed (if anything). A single-in/single-out cycle
// is a pure pass-through -- literally the same item, just relocated. Any
// other shape (assembly: multiple inputs -> fewer outputs; disassembly:
// fewer inputs -> multiple outputs; or a from-scratch station with no
// material inputs) creates new item identities, inheriting the earliest
// start time among whatever was consumed (or "now" if nothing was, e.g. a
// station with no configured inputs at all).
// Schedules the actual carry leg (travel time from fromId to toId, then a
// workerDeliver event) -- shared by the immediate-pickup path and the
// after-handling-time path, so both behave identically once the worker
// actually starts moving.
function startBufferCarry(ctx, el, workerResourceRt, worker, fromId, toId, tokens, now, rng) {
  const fromDef = ctx.byId.get(fromId).def;
  const destDef = ctx.byId.get(toId).def;
  const destEntry = (el.destinations || []).find((d) => d.to === fromId);
  const dist = destEntry && destEntry.instant ? 0 : elementDistance(ctx.model, fromDef.position, destDef.position);
  const speed = el.speed && el.speed > 0 ? el.speed : Infinity;
  const carryTime = speed === Infinity ? 0 : dist / speed;
  for (const token of tokens) token.distanceTraveled = (token.distanceTraveled || 0) + dist;
  worker.state = 'carrying';
  worker.stateSince = now;
  if (ctx.recordTrace) {
    worker.trace.push({ start: now, end: now + carryTime, state: 'traveling', fromElementId: fromId, toElementId: toId, carrying: true });
  }
  ctx.heap.push({ time: now + carryTime, type: 'workerDeliver', elementId: el.id, workerIdx: worker.idx, fromId, toId, tokens });
}

function outputItemTokens(ctx, consumedItems, totalOutputUnits, now) {
  const consumed = (consumedItems || []).filter((c) => c.itemId != null);
  const passThrough = consumed.length === 1 && totalOutputUnits === 1;
  const baseStart = consumed.length > 0 ? Math.min(...consumed.map((c) => c.itemStartTime)) : now;
  const tokens = [];
  for (let i = 0; i < totalOutputUnits; i++) {
    if (passThrough) {
      tokens.push({ enterTime: now, itemId: consumed[0].itemId, itemStartTime: consumed[0].itemStartTime, distanceTraveled: consumed[0].distanceTraveled || 0 });
    } else {
      tokens.push({ enterTime: now, itemId: ctx.nextItemId++, itemStartTime: baseStart, distanceTraveled: 0 });
    }
  }
  return tokens;
}

// Per-item visit log: for each item, a chronological list of every place it
// visited -- {element: name, arrive: time, leave: time-or-null}. This is
// what lets the item log show a full per-process timeline, not just the
// item's overall start/end.
function openVisit(ctx, itemId, elementName, now) {
  if (!ctx.itemVisits || itemId == null) return;
  if (!ctx.itemVisits.has(itemId)) ctx.itemVisits.set(itemId, []);
  const visits = ctx.itemVisits.get(itemId);
  const last = visits[visits.length - 1];
  if (last && last.leave == null && last.element === elementName) return; // already here, don't duplicate
  visits.push({ element: elementName, arrive: now, leave: null });
}
// Exit is a pure SINK: an item that reaches it is removed at the same
// simulated instant (zero time, no timer). This finalises the item's log row
// and counts it. Never touches the event heap or the clock.
function sinkItems(ctx, el, rt, items, now) {
  for (const item of items) {
    if (!item) continue;
    closeVisit(ctx, item.itemId, now);
    if (ctx.itemLog && item.itemId != null) {
      ctx.itemLog.push({ itemId: item.itemId, startTime: item.itemStartTime, endTime: now, duration: now - item.itemStartTime, exitName: el.name, distanceTraveled: item.distanceTraveled || 0, visits: ctx.itemVisits ? (ctx.itemVisits.get(item.itemId) || []) : [] });
    }
    rt.left += 1;
  }
}

function closeVisit(ctx, itemId, now) {
  if (!ctx.itemVisits || itemId == null) return;
  const visits = ctx.itemVisits.get(itemId);
  if (!visits || visits.length === 0) return;
  const last = visits[visits.length - 1];
  if (last.leave == null) {
    last.leave = now;
    // a "(blocked...)" visit that closed at zero duration means delivery
    // succeeded immediately -- no real blocking happened, so drop the
    // placeholder rather than leave a meaningless clutter row in the log
    if (last.leave === last.arrive && last.element.includes('(blocked')) visits.pop();
  }
}

function pullFor(ctx, sourceId, requestingId, now) {
  const rt = ctx.runtime.get(sourceId);
  if (rt.type === 'Buffer') {
    updateBufferLevelTracking(ctx, rt, now); // flush area up to `now` before removing
    const gs = groupSizeFor(ctx, sourceId, requestingId);
    const items = [];
    for (let i = 0; i < gs; i++) {
      const item = rt.queue.shift();
      rt.cycleTimeSum += (now - item.enterTime);
      rt.cycleTimeCount += 1;
      closeVisit(ctx, item.itemId, now);
      items.push({ enterTime: now, itemId: item.itemId, itemStartTime: item.itemStartTime, distanceTraveled: item.distanceTraveled || 0 });
    }
    rt.leaving += gs;
    updateBufferLevelTracking(ctx, rt, now); // record post-removal level
    return items; // one entry per individual physical item in the batch
  }
  if (rt.type === 'WorkStation') {
    const arr = rt.pendingOutputs.get(requestingId);
    if (arr && arr.length > 0) {
      const item = arr.shift();
      rt.pendingCount -= 1;
      rt.internalCycleSum += (now - item.enterTime);
      rt.internalCycleCount += 1;
      if (rt.pendingCount === 0 && rt.state === 'blocked') {
        rt.blockedTime += (now - rt.stateSince);
        rt.state = 'idle';
        rt.stateSince = now;
      }
      closeVisit(ctx, item.itemId, now);
      return [{ enterTime: now, itemId: item.itemId, itemStartTime: item.itemStartTime, distanceTraveled: item.distanceTraveled || 0 }];
    }
    // item arrived via workerCarriesOutput, sitting in the requester's own
    // mailbox -- its visit is already correctly open at the requester's
    // name (tryDeliver opened it at delivery time), so don't close it here
    const requesterRt = ctx.runtime.get(requestingId);
    const token = requesterRt.mailbox.get(sourceId);
    requesterRt.mailbox.set(sourceId, null);
    return [{ enterTime: now, itemId: token.itemId, itemStartTime: token.itemStartTime, distanceTraveled: token.distanceTraveled || 0 }];
  }
  if (rt.type === 'Conveyor') {
    updateConveyorLevelTracking(ctx, rt, now);
    const front = rt.items.shift();
    updateConveyorLevelTracking(ctx, rt, now);
    rt.leaving += 1;
    rt.cycleTimeSum += (now - front.enterTime);
    rt.cycleTimeCount += 1;
    closeVisit(ctx, front.itemId, now);
    return [{ enterTime: now, itemId: front.itemId, itemStartTime: front.itemStartTime, distanceTraveled: front.distanceTraveled || 0 }];
  }
  if (rt.type === 'DecisionPoint') {
    const token = rt.held;
    rt.held = null;
    rt.leaving += 1;
    rt.cycleTimeSum += (now - token.enterTime);
    rt.cycleTimeCount += 1;
    closeVisit(ctx, token.itemId, now);
    return [{ enterTime: now, itemId: token.itemId, itemStartTime: token.itemStartTime, distanceTraveled: token.distanceTraveled || 0 }];
  }
  throw new Error('Cannot pull from this element type');
}

// tryDeliver: only used for Entrance -> {Buffer | WorkStation mailbox | DecisionPoint mailbox}
function tryDeliver(ctx, targetId, fromId, token, now, rng) {
  const rt = ctx.runtime.get(targetId);
  if (rt.type === 'Buffer') {
    if (rt.queue.length >= rt.capacity) return false;
    updateBufferLevelTracking(ctx, rt, now);
    rt.queue.push({ enterTime: now, itemId: token.itemId, itemStartTime: token.itemStartTime, distanceTraveled: token.distanceTraveled || 0 });
    updateBufferLevelTracking(ctx, rt, now);
    recordEdge(ctx, fromId, targetId, 1, now);
    closeVisit(ctx, token.itemId, now);
    openVisit(ctx, token.itemId, rt.name, now);
    return true;
  }
  if (rt.type === 'WorkStation' || rt.type === 'DecisionPoint') {
    if (rt.mailbox.has(fromId) && rt.mailbox.get(fromId) !== null) return false;
    rt.mailbox.set(fromId, token);
    recordEdge(ctx, fromId, targetId, 1, now);
    closeVisit(ctx, token.itemId, now);
    openVisit(ctx, token.itemId, rt.name, now);
    return true;
  }
  if (rt.type === 'Conveyor') {
    if (rt.items.length >= rt.capacity) return false;
    const conveyorDef = ctx.byId.get(targetId).def;
    updateConveyorLevelTracking(ctx, rt, now);
    const readyAt = now + sampleDistribution(rng, conveyorDef.processingTime);
    rt.items.push({ enterTime: now, itemId: token.itemId, itemStartTime: token.itemStartTime, distanceTraveled: token.distanceTraveled || 0, readyAt });
    updateConveyorLevelTracking(ctx, rt, now);
    recordEdge(ctx, fromId, targetId, 1, now);
    closeVisit(ctx, token.itemId, now);
    openVisit(ctx, token.itemId, rt.name, now);
    ctx.heap.push({ time: readyAt, type: 'conveyorItemReady', elementId: targetId });
    return true;
  }
  if (rt.type === 'Exit') {
    // sink: always accepts, instantly
    recordEdge(ctx, fromId, targetId, 1, now);
    sinkItems(ctx, ctx.byId.get(targetId).def, rt, [token], now);
    return true;
  }
  return false;
}

// Is there an available token for `requestingId` to take from `sourceId`,
// accounting for both the passive pull interface and the Entrance mailbox?
function inputAvailable(ctx, sourceId, requestingId) {
  const srcDef = ctx.byId.get(sourceId).def;
  const reqRt = ctx.runtime.get(requestingId);
  if (srcDef.type === 'Entrance' || (srcDef.type === 'Conveyor' && reqRt.mailbox)) {
    return !!(reqRt.mailbox && reqRt.mailbox.get(sourceId) != null);
  }
  return canPullFor(ctx, sourceId, requestingId);
}
// Always returns an array of item tokens (even for single-item sources),
// so every call site handles "one or more physical items moved" uniformly.
function takeInput(ctx, sourceId, requestingId, now) {
  const srcDef = ctx.byId.get(sourceId).def;
  const qty = srcDef.type === 'Buffer' ? groupSizeFor(ctx, sourceId, requestingId) : 1;
  recordEdge(ctx, sourceId, requestingId, qty, now);
  if (srcDef.type === 'Entrance' || (srcDef.type === 'Conveyor' && ctx.runtime.get(requestingId).mailbox)) {
    const rt = ctx.runtime.get(requestingId);
    const token = rt.mailbox.get(sourceId);
    rt.mailbox.set(sourceId, null);
    return [token];
  }
  return pullFor(ctx, sourceId, requestingId, now);
}

// ---------------------------------------------------------------------------
// Propagation: attempt Work Station starts and Decision Point routing until
// a full pass produces no further change (mirrors SimQuick's repeated scans).
// ---------------------------------------------------------------------------

function propagate(ctx, now, rng) {
  ctx.now = now;
  let changed = true;
  let guard = 0;
  while (changed && guard < 10000) {
    changed = false;
    guard++;

    for (const el of ctx.byIdOrderedList) {
      if (el.type === 'Exit') {
        // Sink: drain every input that has something available, right now.
        const rt = ctx.runtime.get(el.id);
        let drained = true;
        while (drained) {
          drained = false;
          for (const inp of ctx.inputsOf.get(el.id)) {
            if (inputAvailable(ctx, inp.fromId, el.id)) {
              sinkItems(ctx, el, rt, takeInput(ctx, inp.fromId, el.id, now), now);
              drained = true; changed = true;
              break;
            }
          }
        }
        continue;
      }
      if (el.type === 'DecisionPoint') {
        const rt = ctx.runtime.get(el.id);
        if (rt.held === null) {
          for (const inp of ctx.inputsOf.get(el.id)) {
            if (inputAvailable(ctx, inp.fromId, el.id)) {
              const token = takeInput(ctx, inp.fromId, el.id, now)[0];
              const roll = rng() * 100;
              let cum = 0, destination = null;
              const outs = el.outputs;
              for (const o of outs) { cum += o.pct; if (roll <= cum) { destination = o.to; break; } }
              if (!destination) destination = outs[outs.length - 1].to;
              rt.held = { enterTime: token.enterTime, destination, itemId: token.itemId, itemStartTime: token.itemStartTime, distanceTraveled: token.distanceTraveled || 0 };
              openVisit(ctx, token.itemId, rt.name, now);
              changed = true;
              break;
            }
          }
        }
        // Buffer and Conveyor never actively pull, so a held item destined
        // for either must be actively pushed -- Exit (pulls via its own
        // departure event) and another WorkStation/DecisionPoint (auto-pulls
        // via canPullFor) are left to the existing pull mechanism above.
        if (rt.held !== null) {
          const destType = ctx.byId.get(rt.held.destination).def.type;
          if (destType === 'Buffer' || destType === 'Conveyor') {
            const item = rt.held;
            const token = { itemId: item.itemId, itemStartTime: item.itemStartTime, distanceTraveled: item.distanceTraveled };
            const delivered = tryDeliver(ctx, rt.held.destination, el.id, token, now, rng);
            if (delivered) {
              rt.leaving += 1;
              rt.cycleTimeSum += (now - item.enterTime);
              rt.cycleTimeCount += 1;
              rt.held = null;
              changed = true;
            }
            // if not delivered (target full), held item stays, correctly
            // blocking this Decision Point from pulling a new item in
          }
        }
      } else if (el.type === 'WorkStation') {
        const rt = ctx.runtime.get(el.id);
        // Buffers are passive and never pull, so a finished Work Station
        // must actively push its pending output into any Buffer targets.
        for (const [targetId, arr] of rt.pendingOutputs) {
          if (arr.length === 0) continue;
          const targetDef = ctx.byId.get(targetId).def;
          if (targetDef.type === 'Buffer') {
            const targetRt = ctx.runtime.get(targetId);
            while (arr.length > 0 && targetRt.queue.length < targetRt.capacity) {
              const item = arr.shift();
              updateBufferLevelTracking(ctx, targetRt, now);
              targetRt.queue.push({ enterTime: now, itemId: item.itemId, itemStartTime: item.itemStartTime, distanceTraveled: item.distanceTraveled || 0 });
              updateBufferLevelTracking(ctx, targetRt, now);
              closeVisit(ctx, item.itemId, now);
              openVisit(ctx, item.itemId, targetRt.name, now);
              rt.pendingCount -= 1;
              rt.internalCycleSum += (now - item.enterTime);
              rt.internalCycleCount += 1;
              recordEdge(ctx, el.id, targetId, 1, now);
              changed = true;
            }
          }
        }
        if (rt.pendingCount === 0 && rt.state === 'blocked') {
          rt.blockedTime += (now - rt.stateSince);
          rt.state = 'idle';
          rt.stateSince = now;
        }
        if (rt.state === 'idle' && !el.worker) {
          const inputs = ctx.inputsOf.get(el.id);
          const allAvailable = inputs.length > 0 && inputs.every((inp) => inputAvailable(ctx, inp.fromId, el.id));
          const resourcesOk = (el.resources || []).every((r) => ctx.resourcePool.get(r.name).available >= r.qty);
          if (allAvailable && resourcesOk) {
            rt.pendingConsumedItems = inputs.flatMap((inp) => takeInput(ctx, inp.fromId, el.id, now));
            for (const item of rt.pendingConsumedItems) openVisit(ctx, item.itemId, rt.name, now);
            for (const r of (el.resources || [])) {
              const pool = ctx.resourcePool.get(r.name);
              updateResourceTracking(pool, now);
              pool.available -= r.qty;
            }
            const workTime = sampleDistribution(rng, el.workingTime);
            rt.state = 'busy';
            rt.stateSince = now;
            rt.workCyclesStarted += 1;
            ctx.heap.push({ time: now + workTime, type: 'workDone', elementId: el.id });
            changed = true;
          }
        }
      } else if (el.type === 'Conveyor') {
        const rt = ctx.runtime.get(el.id);
        // A Buffer is passive and never pushes on its own -- a Conveyor fed
        // directly by a Buffer (or anything else that must be pulled from)
        // must actively pull, the same way a Work Station's auto-start does.
        // Pushes from an Entrance, a worker delivery, or a Work Station's
        // flush still arrive via tryDeliver above, unaffected by this.
        if (rt.items.length < rt.capacity) {
          for (const inp of (ctx.inputsOf.get(el.id) || [])) {
            if (rt.items.length >= rt.capacity) break;
            const srcDef = ctx.byId.get(inp.fromId).def;
            if (srcDef.type !== 'Buffer') continue; // only a Buffer needs active pulling -- an Entrance pushes directly via tryDeliver, and a Work Station pushes via its own flush
            if (inputAvailable(ctx, inp.fromId, el.id)) {
              const [token] = takeInput(ctx, inp.fromId, el.id, now);
              const readyAt = now + sampleDistribution(rng, el.processingTime);
              updateConveyorLevelTracking(ctx, rt, now);
              rt.items.push({ enterTime: now, itemId: token.itemId, itemStartTime: token.itemStartTime, distanceTraveled: token.distanceTraveled || 0, readyAt });
              updateConveyorLevelTracking(ctx, rt, now);
              closeVisit(ctx, token.itemId, now);
              openVisit(ctx, token.itemId, rt.name, now);
              ctx.heap.push({ time: readyAt, type: 'conveyorItemReady', elementId: el.id });
              changed = true;
            }
          }
        }
        if (rt.items.length > 0 && rt.items[0].readyAt <= now) {
          const front = rt.items[0];
          const outputs = el.outputs || [];
          if (outputs.length === 0) {
            // dead end: nothing configured downstream -- the item is done, completed right here
            updateConveyorLevelTracking(ctx, rt, now);
            rt.items.shift();
            updateConveyorLevelTracking(ctx, rt, now);
            rt.leaving += 1;
            rt.cycleTimeSum += (now - front.enterTime);
            rt.cycleTimeCount += 1;
            closeVisit(ctx, front.itemId, now);
            if (ctx.itemLog && front.itemId != null) {
              ctx.itemLog.push({ itemId: front.itemId, startTime: front.itemStartTime, endTime: now, duration: now - front.itemStartTime, exitName: el.name, distanceTraveled: front.distanceTraveled || 0, visits: ctx.itemVisits ? (ctx.itemVisits.get(front.itemId) || []) : [] });
            }
            changed = true;
          } else {
            const out = outputs[0];
            const token = { enterTime: now, itemId: front.itemId, itemStartTime: front.itemStartTime, distanceTraveled: front.distanceTraveled || 0 };
            const delivered = tryDeliver(ctx, out.to, el.id, token, now, rng);
            if (delivered) {
              updateConveyorLevelTracking(ctx, rt, now);
              rt.items.shift();
              updateConveyorLevelTracking(ctx, rt, now);
              rt.leaving += 1;
              rt.cycleTimeSum += (now - front.enterTime);
              rt.cycleTimeCount += 1;
              changed = true;
            }
            // if not delivered (downstream full), the front item correctly stays put,
            // blocking new arrivals -- matches real conveyor backup behavior
          }
        }
      } else if (el.type === 'WorkerResource') {
        const rt = ctx.runtime.get(el.id);
        for (const w of rt.workers) {
          if (w.pendingDelivery) {
            const pd = w.pendingDelivery;
            let deliveredCount = 0;
            while (deliveredCount < pd.tokens.length && tryDeliver(ctx, pd.toId, pd.fromId, pd.tokens[deliveredCount], now, rng)) {
              deliveredCount += 1;
            }
            if (deliveredCount > 0) { pd.tokens = pd.tokens.slice(deliveredCount); changed = true; }
            if (pd.tokens.length === 0) {
              w.pendingDelivery = null;
              w.state = 'idle';
              w.stateSince = now;
              changed = true;
            }
            continue; // this worker is occupied with delivery -- don't also consider new dispatch this pass
          }
          if (w.state !== 'idle') continue;
          for (const dest of (el.destinations || [])) {
            const targetInfo = ctx.byId.get(dest.to);
            if (!targetInfo) continue;

            if (targetInfo.def.type === 'WorkStation') {
              const targetRt = ctx.runtime.get(dest.to);
              if (targetRt.state !== 'idle' || targetRt.reservedBy) continue;
              const inputs = ctx.inputsOf.get(dest.to);
              const materialInputsReady = inputs.length > 0 && inputs.every((inp) => inputAvailable(ctx, inp.fromId, dest.to));
              if (!materialInputsReady) continue;

              targetRt.reservedBy = { workerElId: el.id, idx: w.idx };
              const dist = dest.instant ? 0 : elementDistance(ctx.model, w.pos, targetInfo.def.position);
              const speed = el.speed && el.speed > 0 ? el.speed : Infinity;
              const travelTime = speed === Infinity ? 0 : dist / speed;
              if (ctx.recordTrace) {
                w.trace.push({ start: now, end: now + travelTime, state: 'traveling', fromElementId: w.posElementId, toElementId: dest.to, carrying: false });
              }
              w.state = 'traveling';
              w.stateSince = now;
              ctx.heap.push({ time: now + travelTime, type: 'workerArrive', elementId: el.id, workerIdx: w.idx, targetId: dest.to });
              changed = true;
              break;
            }

            if (targetInfo.def.type === 'Buffer') {
              const bufRt = ctx.runtime.get(dest.to);
              if (bufRt.reservedBy) continue; // another worker is already carrying from here
              const bufOutput = (targetInfo.def.outputs || [])[0];
              if (!bufOutput) continue; // nothing configured for this buffer to carry onward to
              const gs = Math.min(bufOutput.groupSize || 1, el.carryCapacity ?? Infinity);
              if (bufRt.queue.length < gs) continue; // not enough accumulated to carry yet

              bufRt.reservedBy = { workerElId: el.id, idx: w.idx };
              const dist = dest.instant ? 0 : elementDistance(ctx.model, w.pos, targetInfo.def.position);
              const speed = el.speed && el.speed > 0 ? el.speed : Infinity;
              const travelTime = speed === Infinity ? 0 : dist / speed;
              if (ctx.recordTrace) {
                w.trace.push({ start: now, end: now + travelTime, state: 'traveling', fromElementId: w.posElementId, toElementId: dest.to, carrying: false });
              }
              w.state = 'traveling';
              w.stateSince = now;
              ctx.heap.push({ time: now + travelTime, type: 'workerArriveAtBuffer', elementId: el.id, workerIdx: w.idx, targetId: dest.to });
              changed = true;
              break;
            }
          }
        }
      }
    }
  }
}

function samplePhasedGap(rng, phases, from) {
  let t = from;
  while (true) {
    const phase = findPhase(phases, t);
    const isLastPhase = phase === phases[phases.length - 1];
    const candidate = t + sampleDistribution(rng, phase.interarrival ?? phase.interdeparture);
    if (isLastPhase || candidate < phase.to) {
      return candidate;
    }
    t = phase.to; // candidate overshot this phase's boundary -- discard it and
    // resample fresh from the boundary under the new phase's rate, rather
    // than letting one gap sampled under the old rate silently swallow
    // arrivals/departures that should have happened at the new rate
  }
}

function findPhase(phases, t) {
  for (const p of phases) {
    if (t >= p.from && t < p.to) return p;
  }
  return phases[phases.length - 1]; // covers t exactly at the final boundary
}

// ---------------------------------------------------------------------------
// Single simulation run
// ---------------------------------------------------------------------------

function runOnce(model, rng, recordTrace = false) {
  const T = model.control.timeUnits;
  const ctx = buildRuntime(model, rng);
  ctx.byIdOrderedList = model.elements;
  ctx.model = model;
  ctx.recordTrace = recordTrace;
  ctx.recordEdges = true;
  ctx.edgeCounts = new Map();
  ctx.nextItemId = 1;
  ctx.itemLog = recordTrace ? [] : null;
  ctx.bufferLevelTraces = new Map();
  ctx.itemVisits = recordTrace ? new Map() : null;
  ctx.rejectionLog = recordTrace ? [] : null;
  ctx.transferEvents = [];
  ctx.heap = new EventHeap();

  for (const el of model.elements) {
    if (el.type === 'Entrance') {
      if (el.arrival.mode === 'schedule') {
        for (const row of el.arrival.schedule) {
          ctx.heap.push({ time: row.time, type: 'arrival', elementId: el.id, quantity: row.quantity });
        }
      } else if (el.arrival.mode === 'phased') {
        const t = samplePhasedGap(rng, el.arrival.phases, 0);
        ctx.heap.push({ time: t, type: 'arrival', elementId: el.id });
      } else {
        const t = sampleDistribution(rng, el.arrival.interarrival);
        ctx.heap.push({ time: t, type: 'arrival', elementId: el.id });
      }
    }
    // Exit: nothing to schedule -- it is a zero-time sink, driven by propagate()
  }

  propagate(ctx, 0, rng);

  while (ctx.heap.length > 0) {
    const ev = ctx.heap.pop();
    if (ev.time > T) { ctx.heap.push(ev); break; } // put it back: items mid-carry in this event must still be swept into the log
    const now = ev.time;
    ctx.now = now;
    const el = ctx.byId.get(ev.elementId).def;
    const rt = ctx.runtime.get(ev.elementId);

    if (ev.type === 'arrival') {
      let numPerArrivalSpec = el.arrival.numPerArrival;
      if (el.arrival.mode === 'phased') {
        numPerArrivalSpec = findPhase(el.arrival.phases, now).numPerArrival;
      }
      const num = ev.quantity !== undefined
        ? ev.quantity
        : Math.max(1, Math.round(sampleDistribution(rng, numPerArrivalSpec.dist ? numPerArrivalSpec : { dist: 'Fixed', params: [numPerArrivalSpec] })));
      for (let i = 0; i < num; i++) {
        let delivered = false;
        for (const out of el.outputs) {
          const candidateId = ctx.nextItemId; // peek -- only consumed on confirmed success
          if (tryDeliver(ctx, out.to, el.id, { enterTime: now, itemId: candidateId, itemStartTime: now, distanceTraveled: 0 }, now, rng)) {
            ctx.nextItemId++;
            delivered = true;
            break;
          }
        }
        if (delivered) {
          rt.entered += 1;
        } else {
          rt.rejected += 1;
          if (ctx.rejectionLog) {
            const targets = el.outputs.map((o) => ctx.byId.get(o.to).def.name).join(', ');
            ctx.rejectionLog.push({ time: now, entranceName: el.name, attemptedTargets: targets });
          }
        }
      }
      if (el.arrival.mode === 'phased') {
        const nextT = samplePhasedGap(rng, el.arrival.phases, now);
        ctx.heap.push({ time: nextT, type: 'arrival', elementId: el.id });
      } else if (el.arrival.mode !== 'schedule') {
        const nextT = now + sampleDistribution(rng, el.arrival.interarrival);
        ctx.heap.push({ time: nextT, type: 'arrival', elementId: el.id });
      }
    }

    else if (ev.type === 'workDone') {
      for (const r of (el.resources || [])) {
        const pool = ctx.resourcePool.get(r.name);
        updateResourceTracking(pool, now);
        pool.available += r.qty;
      }
      rt.busyTime += (now - rt.stateSince);
      const totalOutputUnits = el.outputs.reduce((s, o) => s + o.numOut, 0);
      if (totalOutputUnits === 0) {
        // dead end: this station has no configured output at all, so an
        // item finishing here has nowhere to go -- it's done, completed
        // right here, not "still in progress" and not silently lost
        for (const item of (rt.pendingConsumedItems || [])) {
          closeVisit(ctx, item.itemId, now);
          if (ctx.itemLog && item.itemId != null) {
            ctx.itemLog.push({ itemId: item.itemId, startTime: item.itemStartTime, endTime: now, duration: now - item.itemStartTime, exitName: el.name, distanceTraveled: item.distanceTraveled || 0, visits: ctx.itemVisits ? (ctx.itemVisits.get(item.itemId) || []) : [] });
          }
        }
      }
      const outTokens = outputItemTokens(ctx, rt.pendingConsumedItems, totalOutputUnits, now);
      for (const token of outTokens) {
        closeVisit(ctx, token.itemId, now);
        openVisit(ctx, token.itemId, `${el.name} (blocked, waiting for space)`, now);
      }
      let tokenIdx = 0;
      for (const out of el.outputs) {
        if (!rt.pendingOutputs.has(out.to)) rt.pendingOutputs.set(out.to, []);
        const arr = rt.pendingOutputs.get(out.to);
        for (let i = 0; i < out.numOut; i++) arr.push(outTokens[tokenIdx++]);
        rt.pendingCount += out.numOut;
      }
      rt.pendingConsumedItems = null;
      rt.state = rt.pendingCount > 0 ? 'blocked' : 'idle';
      rt.stateSince = now;
    }

    else if (ev.type === 'workerArrive') {
      const worker = rt.workers[ev.workerIdx];
      const targetDef = ctx.byId.get(ev.targetId).def;
      const targetRt = ctx.runtime.get(ev.targetId);
      rt.travelTime += (now - worker.stateSince);
      worker.pos = targetDef.position;
      worker.posElementId = ev.targetId;

      const stillReservedByThisWorker = targetRt.reservedBy && targetRt.reservedBy.workerElId === el.id && targetRt.reservedBy.idx === ev.workerIdx;
      const inputs = ctx.inputsOf.get(ev.targetId);
      const materialInputsReady = stillReservedByThisWorker && targetRt.state === 'idle' && inputs.length > 0 && inputs.every((inp) => inputAvailable(ctx, inp.fromId, ev.targetId));

      if (materialInputsReady) {
        targetRt.pendingConsumedItems = inputs.flatMap((inp) => takeInput(ctx, inp.fromId, ev.targetId, now));
        for (const item of targetRt.pendingConsumedItems) openVisit(ctx, item.itemId, targetRt.name, now);
        const workTime = targetDef.useWorkerRate ? sampleDistribution(rng, el.serviceTime) : sampleDistribution(rng, targetDef.workingTime);
        targetRt.state = 'busy';
        targetRt.stateSince = now;
        targetRt.workCyclesStarted += 1;
        targetRt.reservedBy = null;
        worker.state = 'working';
        worker.stateSince = now;
        rt.tasksStarted += 1;
        if (ctx.recordTrace) {
          worker.trace.push({ start: now, end: now + workTime, state: 'working', fromElementId: ev.targetId, toElementId: ev.targetId });
        }
        ctx.heap.push({ time: now + workTime, type: 'workerTaskDone', elementId: el.id, workerIdx: ev.workerIdx, targetId: ev.targetId });
      } else {
        // demand evaporated (or was claimed away) before the worker arrived --
        // become idle right here and let propagation re-dispatch on the next pass
        if (stillReservedByThisWorker) targetRt.reservedBy = null;
        worker.state = 'idle';
        worker.stateSince = now;
      }
    }

    else if (ev.type === 'workerArriveAtBuffer') {
      const worker = rt.workers[ev.workerIdx];
      const bufDef = ctx.byId.get(ev.targetId).def;
      const bufRt = ctx.runtime.get(ev.targetId);
      rt.travelTime += (now - worker.stateSince);
      worker.pos = bufDef.position;
      worker.posElementId = ev.targetId;

      const stillReserved = bufRt.reservedBy && bufRt.reservedBy.workerElId === el.id && bufRt.reservedBy.idx === ev.workerIdx;
      const bufOutput = (bufDef.outputs || [])[0];
      const gs = bufOutput ? Math.min(bufOutput.groupSize || 1, el.carryCapacity ?? Infinity) : 1;

      if (stillReserved && bufOutput && bufRt.queue.length >= gs) {
        updateBufferLevelTracking(ctx, bufRt, now);
        const carriedTokens = [];
        for (let i = 0; i < gs; i++) {
          const item = bufRt.queue.shift();
          bufRt.cycleTimeSum += (now - item.enterTime);
          bufRt.cycleTimeCount += 1;
          closeVisit(ctx, item.itemId, now);
          openVisit(ctx, item.itemId, `carried by ${el.name}`, now);
          carriedTokens.push({ enterTime: now, itemId: item.itemId, itemStartTime: item.itemStartTime, distanceTraveled: item.distanceTraveled || 0 });
        }
        bufRt.leaving += gs;
        updateBufferLevelTracking(ctx, bufRt, now);
        bufRt.reservedBy = null;
        rt.tasksStarted += 1;

        if (bufDef.handlingTime) {
          // some hands-on time at the buffer itself (packing, scanning,
          // prepping the batch) before the worker actually departs with it
          const handlingTime = sampleDistribution(rng, bufDef.handlingTime);
          worker.state = 'working';
          worker.stateSince = now;
          if (ctx.recordTrace) {
            worker.trace.push({ start: now, end: now + handlingTime, state: 'working', fromElementId: ev.targetId, toElementId: ev.targetId });
          }
          ctx.heap.push({ time: now + handlingTime, type: 'workerBufferHandlingDone', elementId: el.id, workerIdx: ev.workerIdx, fromId: ev.targetId, toId: bufOutput.to, tokens: carriedTokens });
        } else {
          startBufferCarry(ctx, el, rt, worker, ev.targetId, bufOutput.to, carriedTokens, now, rng);
        }
      } else {
        if (stillReserved) bufRt.reservedBy = null;
        worker.state = 'idle';
        worker.stateSince = now;
      }
    }

    else if (ev.type === 'workerBufferHandlingDone') {
      const worker = rt.workers[ev.workerIdx];
      rt.busyTime += (now - worker.stateSince);
      startBufferCarry(ctx, el, rt, worker, ev.fromId, ev.toId, ev.tokens, now, rng);
    }

    else if (ev.type === 'workerDeliver') {
      const worker = rt.workers[ev.workerIdx];
      rt.travelTime += (now - worker.stateSince);
      const destDef = ctx.byId.get(ev.toId).def;
      worker.pos = destDef.position;
      worker.posElementId = ev.toId;

      let deliveredCount = 0;
      const tokens = ev.tokens;
      while (deliveredCount < tokens.length && tryDeliver(ctx, ev.toId, ev.fromId, tokens[deliveredCount], now, rng)) {
        deliveredCount += 1;
      }
      const remainingTokens = tokens.slice(deliveredCount);
      if (remainingTokens.length > 0) {
        // destination is momentarily full -- hold the rest and retry every
        // propagate() pass until it's all delivered, so nothing is ever lost
        worker.pendingDelivery = { fromId: ev.fromId, toId: ev.toId, tokens: remainingTokens };
        worker.state = 'idle'; // eligible to be picked up by the retry branch above every pass
        worker.stateSince = now;
      } else {
        worker.state = 'idle';
        worker.stateSince = now;
      }
    }

    else if (ev.type === 'workerTaskDone') {
      const worker = rt.workers[ev.workerIdx];
      const targetDef = ctx.byId.get(ev.targetId).def;
      const targetRt = ctx.runtime.get(ev.targetId);
      rt.busyTime += (now - worker.stateSince);
      targetRt.busyTime += (now - targetRt.stateSince);

      const outputs = targetDef.outputs || [];
      const carryFirst = targetDef.workerCarriesOutput && outputs.length > 0;
      const totalOutputUnits = outputs.reduce((s, o) => s + o.numOut, 0);
      if (totalOutputUnits === 0) {
        for (const item of (targetRt.pendingConsumedItems || [])) {
          closeVisit(ctx, item.itemId, now);
          if (ctx.itemLog && item.itemId != null) {
            ctx.itemLog.push({ itemId: item.itemId, startTime: item.itemStartTime, endTime: now, duration: now - item.itemStartTime, exitName: targetDef.name, distanceTraveled: item.distanceTraveled || 0, visits: ctx.itemVisits ? (ctx.itemVisits.get(item.itemId) || []) : [] });
          }
        }
      }
      const outTokens = outputItemTokens(ctx, targetRt.pendingConsumedItems, totalOutputUnits, now);
      targetRt.pendingConsumedItems = null;
      let tokenIdx = 0;

      if (carryFirst) {
        // worker immediately carries the just-finished output onward, as a
        // continuous part of the same visit -- it stays busy the whole
        // time, so (matching real life) it genuinely cannot start anything
        // else, including a new cycle at this same station, until this
        // delivery is done
        const out = outputs[0];
        const totalQty = out.numOut || 1;
        const carryQty = Math.min(totalQty, el.carryCapacity ?? Infinity);
        const carriedTokens = outTokens.slice(tokenIdx, tokenIdx + carryQty);
        tokenIdx += carryQty;
        for (const token of carriedTokens) { closeVisit(ctx, token.itemId, now); openVisit(ctx, token.itemId, `carried by ${el.name}`, now); }
        const destDef = ctx.byId.get(out.to).def;
        worker.pos = targetDef.position;
        worker.posElementId = ev.targetId;
        const destEntry = (el.destinations || []).find((d) => d.to === ev.targetId);
        const dist = destEntry && destEntry.instant ? 0 : elementDistance(ctx.model, targetDef.position, destDef.position);
        const speed = el.speed && el.speed > 0 ? el.speed : Infinity;
        const carryTime = speed === Infinity ? 0 : dist / speed;
        for (const token of carriedTokens) token.distanceTraveled = (token.distanceTraveled || 0) + dist;
        worker.state = 'carrying';
        worker.stateSince = now;
        if (ctx.recordTrace) {
          worker.trace.push({ start: now, end: now + carryTime, state: 'traveling', fromElementId: ev.targetId, toElementId: out.to, carrying: true });
        }
        ctx.heap.push({ time: now + carryTime, type: 'workerDeliver', elementId: el.id, workerIdx: ev.workerIdx, fromId: ev.targetId, toId: out.to, tokens: carriedTokens });

        // any units beyond this worker's own carry capacity can't go with
        // it this trip -- they flow through the normal automatic
        // push/pull mechanism instead, just like a second configured output would
        const leftoverQty = totalQty - carryQty;
        if (leftoverQty > 0) {
          if (!targetRt.pendingOutputs.has(out.to)) targetRt.pendingOutputs.set(out.to, []);
          const arr = targetRt.pendingOutputs.get(out.to);
          for (let i = 0; i < leftoverQty; i++) {
            const token = outTokens[tokenIdx++];
            closeVisit(ctx, token.itemId, now);
            openVisit(ctx, token.itemId, `${targetDef.name} (blocked, waiting for space)`, now);
            arr.push(token);
          }
          targetRt.pendingCount += leftoverQty;
        }

        // any further outputs beyond the first still flow through the
        // normal automatic push/pull mechanism, unaffected
        for (let oi = 1; oi < outputs.length; oi++) {
          const out2 = outputs[oi];
          if (!targetRt.pendingOutputs.has(out2.to)) targetRt.pendingOutputs.set(out2.to, []);
          const arr = targetRt.pendingOutputs.get(out2.to);
          for (let i = 0; i < out2.numOut; i++) {
            const token = outTokens[tokenIdx++];
            closeVisit(ctx, token.itemId, now);
            openVisit(ctx, token.itemId, `${targetDef.name} (blocked, waiting for space)`, now);
            arr.push(token);
          }
          targetRt.pendingCount += out2.numOut;
        }
      } else {
        worker.state = 'idle';
        worker.stateSince = now;
        for (const out of outputs) {
          if (!targetRt.pendingOutputs.has(out.to)) targetRt.pendingOutputs.set(out.to, []);
          const arr = targetRt.pendingOutputs.get(out.to);
          for (let i = 0; i < out.numOut; i++) {
            const token = outTokens[tokenIdx++];
            closeVisit(ctx, token.itemId, now);
            openVisit(ctx, token.itemId, `${targetDef.name} (blocked, waiting for space)`, now);
            arr.push(token);
          }
          targetRt.pendingCount += out.numOut;
        }
      }
      targetRt.state = targetRt.pendingCount > 0 ? 'blocked' : 'idle';
      targetRt.stateSince = now;
    }

    propagate(ctx, now, rng);
  }

  // flush remaining time into whichever state each element ended in
  for (const el of model.elements) {
    const rt = ctx.runtime.get(el.id);
    if (el.type === 'Buffer') updateBufferLevelTracking(ctx, rt, T);
    if (el.type === 'Conveyor') updateConveyorLevelTracking(ctx, rt, T);
    if (el.type === 'WorkStation') {
      if (rt.state === 'busy') rt.busyTime += (T - rt.stateSince);
      if (rt.state === 'blocked') rt.blockedTime += (T - rt.stateSince);
    }
    if (el.type === 'WorkerResource') {
      for (const w of rt.workers) {
        if (w.state === 'working') rt.busyTime += (T - w.stateSince);
        if (w.state === 'traveling' || w.state === 'carrying') rt.travelTime += (T - w.stateSince);
      }
    }
  }
  for (const pool of ctx.resourcePool.values()) updateResourceTracking(pool, T);

  // assemble per-run results
  const perElement = {};
  for (const el of model.elements) {
    const rt = ctx.runtime.get(el.id);
    if (el.type === 'Entrance') {
      perElement[el.name] = {
        objectsEntering: rt.entered, objectsUnableToEnter: rt.rejected,
        serviceLevel: (rt.entered + rt.rejected) > 0 ? rt.entered / (rt.entered + rt.rejected) : null,
      };
    } else if (el.type === 'Exit') {
      perElement[el.name] = {
        objectsLeaving: rt.left,
      };
    } else if (el.type === 'Buffer') {
      perElement[el.name] = {
        objectsLeaving: rt.leaving, finalInventory: rt.queue.length,
        minInventory: rt.minLevel, maxInventory: rt.maxLevel,
        meanInventory: rt.areaLevel / T,
        meanCycleTime: rt.cycleTimeCount > 0 ? rt.cycleTimeSum / rt.cycleTimeCount : Infinity,
        trackingSeries: rt.tracking,
      };
    } else if (el.type === 'WorkStation') {
      perElement[el.name] = {
        finalStatus: rt.state === 'busy' ? 'Working' : 'Not Working',
        finalInventoryIntBuff: rt.pendingCount,
        workCyclesStarted: rt.workCyclesStarted,
        fractionTimeWorking: rt.busyTime / T,
        fractionTimeBlocked: rt.blockedTime / T,
        meanCycleTimeIntBuff: rt.internalCycleCount > 0 ? rt.internalCycleSum / rt.internalCycleCount : 0,
      };
    } else if (el.type === 'DecisionPoint') {
      perElement[el.name] = {
        objectsLeaving: rt.leaving,
        meanCycleTimeIntBuff: rt.cycleTimeCount > 0 ? rt.cycleTimeSum / rt.cycleTimeCount : 0,
      };
    } else if (el.type === 'Conveyor') {
      perElement[el.name] = {
        objectsLeaving: rt.leaving, finalInventory: rt.items.length,
        minInventory: rt.minLevel, maxInventory: rt.maxLevel,
        meanInventory: rt.areaLevel / T,
        meanCycleTime: rt.cycleTimeCount > 0 ? rt.cycleTimeSum / rt.cycleTimeCount : Infinity,
      };
    } else if (el.type === 'WorkerResource') {
      const totalWorkerTime = (el.count || 1) * T;
      perElement[el.name] = {
        tasksStarted: rt.tasksStarted,
        fractionTimeWorking: rt.busyTime / totalWorkerTime,
        fractionTimeTraveling: rt.travelTime / totalWorkerTime,
        fractionTimeIdle: 1 - (rt.busyTime + rt.travelTime) / totalWorkerTime,
      };
    }
  }
  const resources = {};
  for (const [name, pool] of ctx.resourcePool) resources[name] = { meanNumberInUse: pool.inUseArea / T };

  let workerTraces = null;
  if (ctx.recordTrace) {
    workerTraces = {};
    for (const el of model.elements) {
      if (el.type !== 'WorkerResource') continue;
      const rt = ctx.runtime.get(el.id);
      workerTraces[el.name] = rt.workers.map((w) => w.trace);
    }
  }

  // Log every item still in the system when the run ends, unfinished --
  // "regardless of whether the run is completed" means every item that
  // entered should show up somewhere, not just the ones that made it all
  // the way through.
  if (ctx.itemLog) {
    const stillHere = (item, locationName) => {
      if (item && item.itemId != null) {
        ctx.itemLog.push({ itemId: item.itemId, startTime: item.itemStartTime, endTime: null, duration: null, exitName: null, location: locationName, distanceTraveled: item.distanceTraveled || 0, visits: ctx.itemVisits ? (ctx.itemVisits.get(item.itemId) || []) : [] });
      }
    };
    // an item sitting in a dead-end element (no configured output at all)
    // has nowhere further to go -- it's completed, not "still in progress"
    const completeHere = (item, elementName) => {
      if (item && item.itemId != null) {
        closeVisit(ctx, item.itemId, item.enterTime != null ? item.enterTime : T);
        ctx.itemLog.push({ itemId: item.itemId, startTime: item.itemStartTime, endTime: item.enterTime != null ? item.enterTime : T, duration: (item.enterTime != null ? item.enterTime : T) - item.itemStartTime, exitName: elementName, distanceTraveled: item.distanceTraveled || 0, visits: ctx.itemVisits ? (ctx.itemVisits.get(item.itemId) || []) : [] });
      }
    };
    for (const el of model.elements) {
      const rt = ctx.runtime.get(el.id);
      if (el.type === 'Buffer') {
        const isDeadEnd = !el.outputs || el.outputs.length === 0;
        for (const item of rt.queue) { if (isDeadEnd) completeHere(item, el.name); else stillHere(item, el.name); }
      } else if (el.type === 'WorkStation') {
        for (const token of rt.mailbox.values()) stillHere(token, el.name);
        for (const arr of rt.pendingOutputs.values()) for (const token of arr) stillHere(token, el.name);
        if (rt.pendingConsumedItems) for (const token of rt.pendingConsumedItems) stillHere(token, `${el.name} (being processed)`);
      } else if (el.type === 'DecisionPoint') {
        stillHere(rt.held, el.name);
        for (const token of rt.mailbox.values()) stillHere(token, el.name);
      } else if (el.type === 'WorkerResource') {
        for (const w of rt.workers) {
          if (w.pendingDelivery) for (const token of w.pendingDelivery.tokens) stillHere(token, `carried by ${el.name}, waiting to deliver`);
        }
      } else if (el.type === 'Conveyor') {
        for (const item of rt.items) stillHere(item, el.name);
      }
    }
    // items mid-carry (worker traveling, hasn't arrived yet) live in a
    // still-pending 'workerDeliver' event on the heap
    for (const ev of ctx.heap.items) {
      if (ev.type === 'workerDeliver' && ev.tokens) {
        const workerName = ctx.byId.get(ev.elementId).def.name;
        for (const token of ev.tokens) stillHere(token, `in transit, carried by ${workerName}`);
      }
    }
  }

  return { perElement, resources, workerTraces, edgeCounts: Object.fromEntries(ctx.edgeCounts), itemLog: ctx.itemLog, bufferLevelTraces: Object.fromEntries(ctx.bufferLevelTraces), transferEvents: ctx.transferEvents, rejectionLog: ctx.rejectionLog };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function runSimulations(model) {
  const { numSimulations, seed } = model.control;
  const rng = createRng(seed);
  const runs = [];
  for (let i = 0; i < numSimulations; i++) runs.push(runOnce(model, rng, i === 0));

  // aggregate: overall mean of each numeric stat across runs
  const elementNames = Object.keys(runs[0].perElement);
  const aggPerElement = {};
  for (const name of elementNames) {
    const statKeys = Object.keys(runs[0].perElement[name]).filter((k) => k !== 'trackingSeries');
    const agg = {};
    for (const key of statKeys) {
      const allVals = runs.map((r) => r.perElement[name][key]);
      if (typeof allVals[0] === 'string') {
        // e.g. Work Station "finalStatus" — report the fraction ending in each state
        const counts = {};
        for (const v of allVals) counts[v] = (counts[v] || 0) + 1;
        agg[key] = Object.fromEntries(Object.entries(counts).map(([k, c]) => [k, c / allVals.length]));
        continue;
      }
      const vals = allVals.filter((v) => v !== null && v !== Infinity);
      agg[key] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    }
    if (runs[0].perElement[name].trackingSeries) {
      agg.trackingSeries = runs[0].perElement[name].trackingSeries; // show first run's series as representative
    }
    aggPerElement[name] = agg;
  }

  const resourceNames = Object.keys(runs[0].resources);
  const aggResources = {};
  for (const name of resourceNames) {
    const vals = runs.map((r) => r.resources[name].meanNumberInUse);
    aggResources[name] = { meanNumberInUse: vals.reduce((a, b) => a + b, 0) / vals.length };
  }

  const allEdgeKeys = new Set();
  runs.forEach((r) => Object.keys(r.edgeCounts).forEach((k) => allEdgeKeys.add(k)));
  const edgeVolumes = {};
  for (const key of allEdgeKeys) {
    const total = runs.reduce((sum, r) => sum + (r.edgeCounts[key] || 0), 0);
    edgeVolumes[key] = total / runs.length;
  }

  const itemLog = (runs[0].itemLog || []).slice().sort((a, b) => a.itemId - b.itemId);
  const transferEvents = (runs[0].transferEvents || []).slice().sort((a, b) => a.t - b.t);
  const rejectionLog = (runs[0].rejectionLog || []).slice().sort((a, b) => a.time - b.time);
  return { overallMeans: aggPerElement, overallResources: aggResources, perRun: runs, animationTrace: runs[0].workerTraces, edgeVolumes, itemLog, bufferLevelTraces: runs[0].bufferLevelTraces, transferEvents, rejectionLog };
}

export { sampleDistribution, createRng };
