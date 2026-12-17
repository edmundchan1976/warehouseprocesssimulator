// layoutPicture.mjs -- pure, DOM-free. Draws the model as a floor-plan style
// picture (one box per step at its Layout row/column, arrows for the flow) and,
// when a result is given, prints each step's numbers on its box. Returns a
// standalone SVG string; the browser turns it into a PNG if asked.

import { TYPE_COLOR, TYPE_LABEL, autoLayoutPositions, outLinksOf } from './model.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const f1 = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));
const pct = (v) => `${Math.round(v * 100)}%`;
const UNIT_SHORT = { seconds: 's', minutes: 'min', hours: 'h', days: 'd' };
const WORKING = '#1d9e75'; const BLOCKED = '#e08a1e'; const FLAG = '#b3261e';

// the text lines printed on each box, from that step's averaged statistics
export function statLines(el, s, unitLabel) {
  if (!s) return [];
  const u = UNIT_SHORT[unitLabel] || unitLabel || '';
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);
  const out = [];
  switch (el.type) {
    case 'Entrance':
      out.push(`${f1(s.objectsEntering)} arrive`);
      if (s.objectsUnableToEnter > 0) out.push(`${f1(s.objectsUnableToEnter)} turned away`);
      break;
    case 'WorkStation':
      out.push(`${f1(s.workCyclesStarted)} cycles · busy ${pct(s.fractionTimeWorking)}`);
      if (s.fractionTimeBlocked > 0.005) out.push(`blocked ${pct(s.fractionTimeBlocked)}`);
      break;
    case 'Buffer':
      out.push(`avg ${f1(s.meanInventory)} · max ${f1(s.maxInventory)}`);
      out.push(fin(s.meanCycleTime) ? `avg wait ${f1(s.meanCycleTime)} ${u}` : `${f1(s.finalInventory)} left at end`);
      break;
    case 'Conveyor':
      out.push(`${f1(s.objectsLeaving ?? 0)} carried`);
      if (fin(s.meanCycleTime)) out.push(`avg ${f1(s.meanCycleTime)} ${u} on belt`);
      break;
    case 'DecisionPoint': out.push(`${f1(s.objectsLeaving ?? 0)} routed`); break;
    case 'Exit': out.push(`${f1(s.objectsLeaving ?? 0)} leave`); break;
    case 'WorkerResource':
      out.push(`work ${pct(s.fractionTimeWorking)} · walk ${pct(s.fractionTimeTraveling)}`);
      out.push(`idle ${pct(s.fractionTimeIdle)}`);
      break;
    default: break;
  }
  return out;
}

// A busy station fed by a queue that actually builds up is the likely bottleneck.
// (A busy station with nothing waiting in front of it is just well loaded.)
export function likelyBottlenecks(model, result) {
  const flagged = new Set();
  if (!result) return flagged;
  const stat = (e) => result.overallMeans[e.name];
  for (const e of model.elements) {
    if (e.type !== 'WorkStation') continue;
    const s = stat(e);
    if (!s || !(s.fractionTimeWorking >= 0.85)) continue;
    const feeders = model.elements.filter((x) => (x.type === 'Buffer' || x.type === 'Conveyor') && outLinksOf(x).some((o) => o.to === e.id));
    if (feeders.some((b) => (stat(b)?.meanInventory ?? 0) >= 1)) flagged.add(e.id);
  }
  return flagged;
}

export function buildLayoutSvg(model, result, opts = {}) {
  const auto = autoLayoutPositions(model);
  const pos = new Map();
  const anyMissing = model.elements.some((e) => !(e.position && Number.isFinite(e.position.row) && Number.isFinite(e.position.col)));
  for (const e of model.elements) pos.set(e.id, anyMissing ? auto.get(e.id) : e.position);
  const rows = [...pos.values()].map((p) => p.row); const cols = [...pos.values()].map((p) => p.col);
  const r0 = Math.min(...rows); const c0 = Math.min(...cols);
  const nR = Math.max(...rows) - r0 + 1; const nC = Math.max(...cols) - c0 + 1;

  const unitLabel = (model.meta && model.meta.timeUnitLabel) || 'minutes';
  const boxH = 86;
  const pitchX = 236; // wide enough that arrow labels fit between boxes
  const boxW = 170;
  const pitchY = 142;
  const padX = 50; const padTop = 118; const padBottom = 92;
  const W = Math.max(760, padX * 2 + (nC - 1) * pitchX + boxW + 40);
  const H = padTop + (nR - 1) * pitchY + boxH + padBottom;
  const left = padX + 20; const top = padTop;
  const X = (id) => left + (pos.get(id).col - c0) * pitchX;
  const Y = (id) => top + (pos.get(id).row - r0) * pitchY;
  const flagged = likelyBottlenecks(model, result);

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif">`);
  parts.push(`<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#5f5e5a"/></marker></defs>`);
  parts.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  const name = (model.meta && model.meta.name) || 'Warehouse model';
  parts.push(`<text x="${padX}" y="40" font-size="22" font-weight="700" fill="#1f1e1c">${esc(opts.title || name)}</text>`);
  let sub = 'Layout only (run the simulation to see results on this picture)';
  if (result) {
    const n = model.control.numSimulations; const T = model.control.timeUnits;
    sub = `${n} run${n === 1 ? '' : 's'} of ${T} ${unitLabel}${n > 1 ? ' · numbers are averages across runs' : ''} · busy % = share of time working`;
  }
  parts.push(`<text x="${padX}" y="62" font-size="13" fill="#5f5e5a">${esc(sub)}</text>`);

  // the building outline hugging the steps
  const bx = left - 28; const by = top - 30; const bw = (nC - 1) * pitchX + boxW + 56; const bh = (nR - 1) * pitchY + boxH + 60;
  parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="14" fill="#faf9f5" stroke="#b4b2a9" stroke-width="2.5" stroke-dasharray="none"/>`);
  parts.push(`<text x="${bx + 14}" y="${by - 8}" font-size="11" fill="#888780">Warehouse floor (each box sits at its Layout row / column)</text>`);

  // arrows first so boxes sit on top
  const edges = []; const labelParts = [];
  for (const e of model.elements) for (const o of outLinksOf(e)) if (pos.has(o.to)) edges.push({ from: e, to: model.elements.find((x) => x.id === o.to), o });
  for (const { from, to, o } of edges) {
    const ax = X(from.id); const ay = Y(from.id); const bx2 = X(to.id); const by2 = Y(to.id);
    const dx = bx2 - ax; const dy = by2 - ay;
    if (dx === 0 && dy === 0) continue;
    const horiz = Math.abs(dx) >= Math.abs(dy) && dx !== 0;
    let pts;
    if (horiz) {
      const sx = dx > 0 ? ax + boxW : ax; const tx = dx > 0 ? bx2 : bx2 + boxW;
      const sy = ay + boxH / 2; const ty = by2 + boxH / 2; const mx = (sx + tx) / 2;
      pts = sy === ty ? [[sx, sy], [tx, ty]] : [[sx, sy], [mx, sy], [mx, ty], [tx, ty]];
    } else {
      const sy = dy > 0 ? ay + boxH : ay; const ty = dy > 0 ? by2 : by2 + boxH;
      const sx = ax + boxW / 2; const tx = bx2 + boxW / 2; const my = (sy + ty) / 2;
      pts = sx === tx ? [[sx, sy], [tx, ty]] : [[sx, sy], [sx, my], [tx, my], [tx, ty]];
    }
    const dash = from.type === 'WorkerResource' ? ' stroke-dasharray="6 4"' : '';
    parts.push(`<polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#5f5e5a" stroke-width="2"${dash} marker-end="url(#ah)"/>`);
    let label = '';
    if (from.type === 'DecisionPoint' && Number.isFinite(o.pct)) label = `${f1(o.pct)}%`;
    const vol = result && result.edgeVolumes && result.edgeVolumes[`${from.id}->${to.id}`];
    if (Number.isFinite(vol) && vol > 0) label = label ? `${label} · ${f1(vol)}` : f1(vol);
    if (label) {
      const mid = pts[Math.floor((pts.length - 1) / 2)]; const nxt = pts[Math.floor((pts.length - 1) / 2) + 1];
      const lx = (mid[0] + nxt[0]) / 2; const ly = (mid[1] + nxt[1]) / 2;
      const w = label.length * 6 + 10;
      labelParts.push(`<rect x="${lx - w / 2}" y="${ly - 9}" width="${w}" height="16" rx="8" fill="#ffffff" stroke="#d3d1c7"/><text x="${lx}" y="${ly + 3}" font-size="11" text-anchor="middle" fill="#444441">${esc(label)}</text>`);
    }
  }

  parts.push(...labelParts);
  for (const e of model.elements) {
    const x = X(e.id); const y = Y(e.id);
    const col = TYPE_COLOR[e.type] || { bg: '#eee', fg: '#333' };
    const isFlag = flagged.has(e.id);
    const s = result && result.overallMeans[e.name];
    parts.push(`<g><title>${esc(e.name)} (${esc(TYPE_LABEL[e.type] || e.type)})</title>`);
    parts.push(`<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="9" fill="${col.bg}" stroke="${isFlag ? FLAG : col.fg}" stroke-width="${isFlag ? 3.5 : 1.8}"/>`);
    const maxChars = Math.floor((boxW - 14) / 7.6);
    parts.push(`<text x="${x + boxW / 2}" y="${y + 22}" font-size="13.5" font-weight="700" text-anchor="middle" fill="${col.fg}">${esc(cut(e.name, maxChars))}</text>`);
    parts.push(`<text x="${x + boxW / 2}" y="${y + 37}" font-size="10.5" text-anchor="middle" fill="#6b6a64">${esc(TYPE_LABEL[e.type] || e.type)}${e.equipmentType ? ' · ' + esc(cut(e.equipmentType, Math.max(6, maxChars - 14))) : ''}</text>`);
    const lines = statLines(e, s, unitLabel);
    const smallChars = Math.floor((boxW - 10) / 5.7);
    lines.slice(0, 2).forEach((ln, i) => parts.push(`<text x="${x + boxW / 2}" y="${y + 54 + i * 14}" font-size="11" text-anchor="middle" fill="#2c2c2a">${esc(cut(ln, smallChars))}</text>`));
    if (e.type === 'WorkStation' && s) {
      const bw2 = boxW - 20; const wv = Math.max(0, Math.min(1, s.fractionTimeWorking)); const bv = Math.max(0, Math.min(1 - wv, s.fractionTimeBlocked || 0));
      parts.push(`<rect x="${x + 10}" y="${y + boxH - 11}" width="${bw2}" height="5" rx="2.5" fill="#ffffff" stroke="#d3d1c7" stroke-width="0.8"/>`);
      if (wv > 0) parts.push(`<rect x="${x + 10}" y="${y + boxH - 11}" width="${bw2 * wv}" height="5" rx="2.5" fill="${WORKING}"/>`);
      if (bv > 0) parts.push(`<rect x="${x + 10 + bw2 * wv}" y="${y + boxH - 11}" width="${bw2 * bv}" height="5" fill="${BLOCKED}"/>`);
    }
    if (isFlag) parts.push(`<text x="${x + boxW / 2}" y="${y - 6}" font-size="11" font-weight="700" text-anchor="middle" fill="${FLAG}">likely bottleneck</text>`);
    parts.push('</g>');
  }

  // legend
  const ly = H - 46;
  parts.push(`<rect x="${padX}" y="${ly}" width="26" height="6" rx="3" fill="${WORKING}"/><text x="${padX + 34}" y="${ly + 7}" font-size="11.5" fill="#444441">working</text>`);
  parts.push(`<rect x="${padX + 110}" y="${ly}" width="26" height="6" rx="3" fill="${BLOCKED}"/><text x="${padX + 144}" y="${ly + 7}" font-size="11.5" fill="#444441">blocked (finished, nowhere to put it)</text>`);
  parts.push(`<rect x="${padX + 400}" y="${ly - 4}" width="26" height="14" rx="4" fill="#ffffff" stroke="${FLAG}" stroke-width="3"/><text x="${padX + 434}" y="${ly + 7}" font-size="11.5" fill="#444441">likely bottleneck: busy 85%+ with a queue building in front</text>`);
  parts.push(`<text x="${padX}" y="${ly + 28}" font-size="11.5" fill="#6b6a64">Buffer: avg / max items held. Numbers on arrows = items that moved along that link${model.elements.some((e) => e.type === 'DecisionPoint') ? ' (percent = routing split)' : ''}.</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}
