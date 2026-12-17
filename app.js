import { runSimulations } from './engine.mjs';
import { TYPE_LABEL, TYPE_COLOR, defaultConfig, modelFromState, validateModel, stateFromModel, orderedStatKeys, orderElementsForDisplay, interpolateWorkerPosition, explainStat, escapeAttr, buildVsmData, fmtNative, buildVsmExportRows, defaultWalkingSpeedPerSecond, nativeSpeedFromPerSecond, perSecondFromNativeSpeed, buildItemActivityLogExportRows, fmtPlt, bufferLevelAtTime, toDays, buildRejectionLogExportRows, checkImportedModel, buildWorkerStateLogExportRows, buildModelReferenceExportRows, GRID_PX_DEFAULT } from './model.mjs';
import { modelFromSheets, modelToSheets, SHEETS } from './spreadsheet.mjs';
import { buildLayoutSvg } from './layoutPicture.mjs';
import { loadCatalog, saveCatalog, resetCatalog, CATEGORIES, DEFAULT_EQUIPMENT_CATALOG } from './equipmentCatalog.js';
import { SAMPLE_GROUPS, ALL_SAMPLES } from './samples.mjs';
import { summarizeResult, compareSummaries, baselineUnderScenarioSettings, comparisonToRows, buildResultsFile, modelFromAnyJson } from './scenario.mjs';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  imgWidth: 0, imgHeight: 0, hasImage: false,
  pixelsPerUnit: null, unit: 'm', cellSizeUnits: 5, gridVisible: true,
  elements: [],       // {id, type, name, x, y, placed}
  connections: [],    // {from, to}
  resources: [],      // {name, count} -- shared equipment referenced by Work Stations
  timeUnitLabel: 'minutes', // what 1 simulated time unit represents in real life
  selectedId: null,   // element shown in the inspector
  counters: { Entrance: 0, WorkStation: 0, Buffer: 0, DecisionPoint: 0, Exit: 0, WorkerResource: 0, Conveyor: 0 },
  calibrating: false, calibPoints: [],
};

// Ids of every currently selected element (one or many). Elements in here are
// highlighted and move together when any one of them is dragged.
let multiSel = new Set();

let uidCounter = 0;
const RATE_CONFIGURABLE_TYPES = ['Entrance', 'WorkStation', 'Buffer', 'Exit', 'WorkerResource', 'Conveyor', 'DecisionPoint'];
const uid = () => `el${++uidCounter}`;

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const stage = document.getElementById('stage');
const canvasWrap = document.getElementById('canvasWrap');
const fileInput = document.getElementById('fileInput');
const calibrateBtn = document.getElementById('calibrateBtn');
const toggleGridBtn = document.getElementById('toggleGridBtn');
const cellSizeInput = document.getElementById('cellSize');
const unitSelect = document.getElementById('unit');
const timeUnitLabelSelect = document.getElementById('timeUnitLabel');
const scaleStatus = document.getElementById('scaleStatus');
const unplacedTray = document.getElementById('unplacedTray');
const unplacedHeading = document.getElementById('unplacedHeading');
const inspector = document.getElementById('inspector');
const exportBtn = document.getElementById('exportBtn');
const modelSelect = document.getElementById('modelSelect');
const jsonOut = document.getElementById('jsonOut');

let bgCanvas = null;
let svg = null;
let animSvg = null; // separate overlay SVG, never touched by the main render() cycle
let lastRunModel = null;
let lastRunResult = null;
let lastSummary = null;
var lastRunSignature = null;  // JSON of the model as last run, to tell when results are out of date
var cleanSignature = null;    // JSON of the model as last opened or saved, to warn before replacing edits
var savedSignature = null;    // JSON of the model as last saved or downloaded (step 5 done)      // summarizeResult() of the last run
let lastComparison = null;   // compareSummaries(baseline, last run), when a baseline is set
let lastBaselineRun = null;  // the baseline model exactly as it was run for that comparison
const animState = { playing: false, simTime: 0, speed: 10, rafId: null, lastWallTime: null };

// ---------------------------------------------------------------------------
// Stage setup (background canvas + SVG overlay, same pixel dimensions)
// ---------------------------------------------------------------------------
function buildStageDom() {
  stage.innerHTML = '';
  stage.style.width = state.imgWidth + 'px';
  stage.style.height = state.imgHeight + 'px';

  bgCanvas = document.createElement('canvas');
  bgCanvas.width = state.imgWidth;
  bgCanvas.height = state.imgHeight;
  bgCanvas.style.position = 'absolute';
  bgCanvas.style.top = '0'; bgCanvas.style.left = '0';
  stage.appendChild(bgCanvas);

  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', state.imgWidth);
  svg.setAttribute('height', state.imgHeight);
  svg.style.position = 'absolute';
  svg.style.top = '0'; svg.style.left = '0';
  svg.innerHTML = `<defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M2 1L8 5L2 9" fill="none" stroke="#5f5e5a" stroke-width="1.5"/>
    </marker>
  </defs>`;
  stage.appendChild(svg);

  animSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  animSvg.setAttribute('width', state.imgWidth);
  animSvg.setAttribute('height', state.imgHeight);
  animSvg.style.position = 'absolute';
  animSvg.style.top = '0'; animSvg.style.left = '0';
  animSvg.style.pointerEvents = 'none'; // never intercepts clicks/drags meant for the editing layer
  stage.appendChild(animSvg);

  if (animState.playing && animState.rafId) cancelAnimationFrame(animState.rafId);
  animState.playing = false;
  animState.simTime = 0;

  stage.addEventListener('click', onStageClick);
  applyZoom();
}

let zoomLevel = 1;
const stageZoomWrap = document.getElementById('stageZoomWrap');

function applyZoom() {
  stage.style.transform = `scale(${zoomLevel})`;
  stage.style.transformOrigin = 'top left';
  stageZoomWrap.style.width = (state.imgWidth * zoomLevel) + 'px';
  stageZoomWrap.style.height = (state.imgHeight * zoomLevel) + 'px';
  document.getElementById('zoomLabel').textContent = Math.round(zoomLevel * 100) + '%';
}

document.getElementById('zoomInBtn').addEventListener('click', () => { zoomLevel = Math.min(3, zoomLevel + 0.1); applyZoom(); });
document.getElementById('zoomOutBtn').addEventListener('click', () => { zoomLevel = Math.max(0.2, zoomLevel - 0.1); applyZoom(); });
document.getElementById('zoomResetBtn').addEventListener('click', () => { zoomLevel = 1; applyZoom(); });

// ---------------------------------------------------------------------------
// Empty-background gestures. Only start when the press lands on truly empty
// space (the stage, svg, or background canvas itself) -- never on a node,
// handle, or connection line, all of which have their own pointerdown handlers.
//   - Left-drag: draws a selection box; every element inside it is selected,
//     so they can then be dragged together. Shift/Ctrl adds to the selection.
//     A plain click (no drag) clears the selection.
//   - Space + left-drag, or middle-button drag: pans (scrolls) the view.
// ---------------------------------------------------------------------------
let panState = null;
let marquee = null; // {x0, y0, x1, y1, baseSel} in stage coordinates while box-selecting
let spaceHeld = false;

function isTypingTarget(t) {
  return t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(t.tagName));
}
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || isTypingTarget(e.target)) return;
  e.preventDefault(); // don't scroll the page
  if (!spaceHeld) { spaceHeld = true; stage.classList.add('pan-ready'); }
});
document.addEventListener('keyup', (e) => {
  if (e.code !== 'Space') return;
  spaceHeld = false; stage.classList.remove('pan-ready');
});
window.addEventListener('blur', () => { spaceHeld = false; stage.classList.remove('pan-ready'); });

function stagePoint(ev) {
  const rect = stage.getBoundingClientRect();
  return { x: (ev.clientX - rect.left) / zoomLevel, y: (ev.clientY - rect.top) / zoomLevel };
}

stage.addEventListener('pointerdown', (e) => {
  const onEmpty = e.target === stage || e.target === svg || e.target === bgCanvas;
  const wantsPan = e.button === 1 || (e.button === 0 && spaceHeld);
  if (wantsPan) {
    // middle-drag / space-drag pans from anywhere on the canvas
    e.preventDefault(); e.stopPropagation();
    panState = { startX: e.clientX, startY: e.clientY, startScrollLeft: canvasWrap.scrollLeft, startScrollTop: canvasWrap.scrollTop };
    stage.classList.add('panning');
    return;
  }
  if (!onEmpty || e.button !== 0 || state.calibrating) return;
  e.preventDefault();
  const p = stagePoint(e);
  const additive = e.shiftKey || e.ctrlKey || e.metaKey;
  marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, baseSel: additive ? new Set(multiSel) : new Set() };
}, true); // capture phase, so space/middle-drag pans even when starting on an element
// Stop the browser's own middle-button autoscroll so middle-drag pans instead.
stage.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
window.addEventListener('pointermove', (e) => {
  if (marquee) {
    updateMarquee(e);
    render();
    return;
  }
  if (!panState) return;
  canvasWrap.scrollLeft = panState.startScrollLeft - (e.clientX - panState.startX);
  canvasWrap.scrollTop = panState.startScrollTop - (e.clientY - panState.startY);
});
window.addEventListener('pointerup', (e) => {
  if (marquee) {
    updateMarquee(e);
    marquee = null;
    afterSelectionChange();
    return;
  }
  panState = null;
  stage.classList.remove('panning');
});

// Selection = what was selected before (Shift/Ctrl only) + every element whose
// centre lies inside the box.
function updateMarquee(ev) {
  const p = stagePoint(ev);
  marquee.x1 = p.x; marquee.y1 = p.y;
  const minX = Math.min(marquee.x0, marquee.x1), maxX = Math.max(marquee.x0, marquee.x1);
  const minY = Math.min(marquee.y0, marquee.y1), maxY = Math.max(marquee.y0, marquee.y1);
  multiSel = new Set(marquee.baseSel);
  if (maxX - minX < 3 && maxY - minY < 3) return; // just a click, not a box
  state.elements.forEach((el) => {
    if (el.placed && el.x >= minX && el.x <= maxX && el.y >= minY && el.y <= maxY) multiSel.add(el.id);
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || multiSel.size === 0) return;
  if (document.getElementById('modalOverlay').classList.contains('open')) return; // ignore while a dialog is open
  clearSelection();
});

document.getElementById('leftPanelToggleBtn').addEventListener('click', () => {
  const panel = document.getElementById('sidebar');
  const btn = document.getElementById('leftPanelToggleBtn');
  const collapsed = panel.classList.toggle('collapsed');
  document.getElementById('leftResizer').style.display = collapsed ? 'none' : '';
  btn.textContent = collapsed ? 'Show panel \u2192' : '\u2190 Hide panel';
});

// Top panel (title, layout, run settings): hide/show, remembered between visits.
// While hidden, a slim strip keeps "Show top panel" and "Run simulation" in reach.
const TOP_KEY = 'wsim.topCollapsed';
function setTopCollapsed(collapsed) {
  document.body.classList.toggle('top-collapsed', collapsed);
  try { localStorage.setItem(TOP_KEY, collapsed ? '1' : '0'); } catch { /* not remembered */ }
}
document.getElementById('hideTopBtn').addEventListener('click', () => setTopCollapsed(true));
document.getElementById('showTopBtn').addEventListener('click', () => setTopCollapsed(false));
document.getElementById('collapsedRunBtn').addEventListener('click', () => document.getElementById('runBtn').click());
try { if (localStorage.getItem(TOP_KEY) === '1') setTopCollapsed(true); } catch { /* default: shown */ }

document.getElementById('panelToggleBtn').addEventListener('click', () => {
  const panel = document.getElementById('resultsPanel');
  const btn = document.getElementById('panelToggleBtn');
  const collapsed = panel.classList.toggle('collapsed');
  document.getElementById('rightResizer').style.display = collapsed ? 'none' : '';
  btn.textContent = collapsed ? '\u2190 Show panel' : 'Hide panel \u2192';
});

// Drag-to-resize for the left and right panels. Horizontal movement only;
// the panel's text and controls scale with its width (CSS zoom on the inner
// wrapper) so everything stays readable at any width.
function setupPanelResizer(resizerId, panelId, side, defaultW, minW, maxW) {
  const resizer = document.getElementById(resizerId);
  const panel = document.getElementById(panelId);
  const apply = (w) => {
    w = Math.max(minW, Math.min(maxW, Math.round(w)));
    panel.style.width = w + 'px';
    panel.style.setProperty('--pz', String(Math.max(0.75, Math.min(1.6, w / defaultW))));
  };
  let startX = 0, startW = 0, dragging = false;
  resizer.addEventListener('pointerdown', (e) => {
    dragging = true; startX = e.clientX; startW = panel.getBoundingClientRect().width;
    resizer.classList.add('dragging'); panel.style.transition = 'none';
    resizer.setPointerCapture(e.pointerId); e.preventDefault();
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX; // horizontal only; vertical movement is ignored
    apply(side === 'left' ? startW + dx : startW - dx);
  });
  const stop = () => { dragging = false; resizer.classList.remove('dragging'); panel.style.transition = ''; };
  resizer.addEventListener('pointerup', stop);
  resizer.addEventListener('pointercancel', stop);
}
setupPanelResizer('leftResizer', 'sidebar', 'left', 220, 160, 520);
setupPanelResizer('rightResizer', 'resultsPanel', 'right', 340, 220, 760);

// Grow the canvas if needed (e.g. a loaded model's auto-layout extends past
// the current blank canvas) without losing any uploaded background image.
function ensureCanvasSize(minW, minH) {
  if (minW <= state.imgWidth && minH <= state.imgHeight) return;
  state.imgWidth = Math.max(minW, state.imgWidth);
  state.imgHeight = Math.max(minH, state.imgHeight);
  buildStageDom();
  if (lastLoadedFile) drawBackgroundAgain(); else render();
}

// ---------------------------------------------------------------------------
// File loading (image or PDF)
// ---------------------------------------------------------------------------
fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  if (!file) return;
  if (file.type === 'application/pdf') {
    await loadPdf(file);
  } else {
    await loadImage(file);
  }
  state.hasImage = true;
  buildStageDom();
  drawBackgroundAgain();
});

let lastLoadedFile = null;

async function loadImage(file) {
  lastLoadedFile = { kind: 'image', file };
  const img = await new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.src = URL.createObjectURL(file);
  });
  state.imgWidth = img.width;
  state.imgHeight = img.height;
  lastLoadedFile.img = img;
}

async function loadPdf(file) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: 1.5 });
  state.imgWidth = viewport.width;
  state.imgHeight = viewport.height;
  lastLoadedFile = { kind: 'pdf', page, viewport };
}

function drawBackgroundAgain() {
  const ctx = bgCanvas.getContext('2d');
  if (lastLoadedFile.kind === 'image') {
    ctx.drawImage(lastLoadedFile.img, 0, 0);
  } else {
    lastLoadedFile.page.render({ canvasContext: ctx, viewport: lastLoadedFile.viewport });
  }
  render();
}

// ---------------------------------------------------------------------------
// Calibration (click two points, enter real-world distance)
// ---------------------------------------------------------------------------
calibrateBtn.addEventListener('click', () => {
  state.calibrating = true;
  state.calibPoints = [];
  scaleStatus.textContent = 'Click two points on the floor plan…';
});

function onStageClick(e) {
  if (!state.calibrating) return;
  const rect = stage.getBoundingClientRect();
  const x = (e.clientX - rect.left) / zoomLevel, y = (e.clientY - rect.top) / zoomLevel;
  state.calibPoints.push({ x, y });
  render();
  if (state.calibPoints.length === 2) {
    showCalibratePrompt();
  }
}

function showCalibratePrompt() {
  const [p1, p2] = state.calibPoints;
  const pixelDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const panel = document.createElement('div');
  panel.id = 'calibratePanel';
  panel.style.left = ((p1.x + p2.x) / 2) + 'px';
  panel.style.top = ((p1.y + p2.y) / 2) + 'px';
  panel.innerHTML = `
    <div>Real-world distance between these two points:</div>
    <div style="margin-top:6px; display:flex; gap:6px; align-items:center;">
      <input type="number" id="calibDistance" value="10" /> <span id="calibUnitLabel"></span>
      <button class="small" id="calibConfirm">Set</button>
      <button class="secondary small" id="calibCancel">Cancel</button>
    </div>`;
  stage.appendChild(panel);
  document.getElementById('calibUnitLabel').textContent = state.unit;

  document.getElementById('calibConfirm').addEventListener('click', () => {
    const dist = Number(document.getElementById('calibDistance').value);
    if (dist > 0) {
      state.pixelsPerUnit = pixelDist / dist;
      state.scaleFromModel = false; // a real calibration now
      scaleStatus.textContent = `Scale set: ${state.pixelsPerUnit.toFixed(1)} px/${state.unit}`;
    }
    state.calibrating = false;
    state.calibPoints = [];
    panel.remove();
    render();
  });
  document.getElementById('calibCancel').addEventListener('click', () => {
    state.calibrating = false;
    state.calibPoints = [];
    panel.remove();
    render();
  });
}

cellSizeInput.addEventListener('change', () => { state.cellSizeUnits = Number(cellSizeInput.value) || 5; render(); });
unitSelect.addEventListener('change', () => { state.unit = unitSelect.value; render(); });
timeUnitLabelSelect.addEventListener('change', () => { state.timeUnitLabel = timeUnitLabelSelect.value; });
toggleGridBtn.addEventListener('click', () => { state.gridVisible = !state.gridVisible; render(); });

function gridSpacingPx() {
  if (!state.pixelsPerUnit) return null;
  return state.cellSizeUnits * state.pixelsPerUnit;
}

function snapToGrid(x, y) {
  const spacing = gridSpacingPx();
  if (!spacing) return { x, y };
  return { x: Math.round(x / spacing) * spacing, y: Math.round(y / spacing) * spacing };
}

// ---------------------------------------------------------------------------
// Palette -> create unplaced element
// ---------------------------------------------------------------------------
document.querySelectorAll('.palette-btn').forEach((btn) => {
  btn.addEventListener('click', () => addElementOfType(btn.dataset.type));
});

function populateEquipmentSelect() {
  const select = document.getElementById('addEquipmentSelect');
  if (!select) return;
  const catalog = loadCatalog();
  select.innerHTML = '<option value="">Choose equipment…</option>' + CATEGORIES.map((cat) => {
    const items = catalog.filter((c) => c.category === cat && c.baseType);
    if (items.length === 0) return '';
    const opts = items.map((c) => `<option value="${escapeAttr(c.name)}">${escapeAttr(c.name)}</option>`).join('');
    return `<optgroup label="${escapeAttr(cat)}">${opts}</optgroup>`;
  }).join('');
}
populateEquipmentSelect();

document.getElementById('addEquipmentSelect').addEventListener('change', () => {
  const select = document.getElementById('addEquipmentSelect');
  const name = select.value;
  if (!name) return;
  const catalog = loadCatalog();
  const entry = catalog.find((c) => c.name === name);
  select.value = '';
  if (!entry || !entry.baseType) return;
  addElementOfType(entry.baseType, { baseName: name, config: { ...defaultConfig(entry.baseType), equipmentType: name } });
});

function renderTray() {
  const unplaced = state.elements.filter((e) => !e.placed);
  unplacedHeading.textContent = `Unplaced (${unplaced.length})`;
  document.getElementById('unplacedBlock').hidden = unplaced.length === 0;
  scheduleStatus();
  unplacedTray.innerHTML = '';
  unplaced.forEach((el) => {
    const chip = document.createElement('div');
    chip.className = 'tray-chip';
    chip.textContent = `${el.name}`;
    chip.addEventListener('pointerdown', (e) => startChipDrag(e, el));
    unplacedTray.appendChild(chip);
  });
}

// ---------------------------------------------------------------------------
// Drag a chip from the tray onto the canvas (pointer-based, touch-friendly)
// ---------------------------------------------------------------------------
function startChipDrag(e, el) {
  e.preventDefault();
  const ghost = document.createElement('div');
  ghost.textContent = el.name;
  ghost.style.position = 'fixed';
  ghost.style.pointerEvents = 'none';
  ghost.style.padding = '4px 8px';
  ghost.style.background = 'white';
  ghost.style.border = '1px solid #185fa5';
  ghost.style.borderRadius = '6px';
  ghost.style.fontSize = '12px';
  ghost.style.zIndex = 1000;
  document.body.appendChild(ghost);

  function move(ev) {
    ghost.style.left = (ev.clientX + 8) + 'px';
    ghost.style.top = (ev.clientY + 8) + 'px';
  }
  function up(ev) {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    ghost.remove();
    const rect = stage.getBoundingClientRect();
    const rawX = (ev.clientX - rect.left) / zoomLevel, rawY = (ev.clientY - rect.top) / zoomLevel;
    if (rawX < 0 || rawY < 0 || rawX > state.imgWidth || rawY > state.imgHeight) return;
    const { x, y } = snapToGrid(rawX, rawY);
    el.x = x; el.y = y; el.placed = true;
    renderTray();
    render();
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  move(e);
}

// ---------------------------------------------------------------------------
// Render nodes + connections + grid
// ---------------------------------------------------------------------------
function render() {
  if (!svg) return;
  const defs = svg.querySelector('defs');
  svg.innerHTML = '';
  svg.appendChild(defs);

  if (state.gridVisible) drawGrid();
  drawCalibrationPoints();
  drawConnections();
  state.elements.filter((e) => e.placed).forEach(drawNode);
  if (marquee) drawMarquee();
  scheduleStatus();
}

function drawMarquee() {
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('x', Math.min(marquee.x0, marquee.x1)); r.setAttribute('y', Math.min(marquee.y0, marquee.y1));
  r.setAttribute('width', Math.abs(marquee.x1 - marquee.x0)); r.setAttribute('height', Math.abs(marquee.y1 - marquee.y0));
  r.setAttribute('fill', 'rgba(24,95,165,0.08)'); r.setAttribute('stroke', '#185fa5');
  r.setAttribute('stroke-width', 1); r.setAttribute('stroke-dasharray', '4 3');
  r.style.pointerEvents = 'none';
  svg.appendChild(r);
}

function drawGrid() {
  const spacing = gridSpacingPx();
  if (!spacing || spacing < 4) return;
  for (let x = 0; x <= state.imgWidth; x += spacing) {
    svg.appendChild(svgLine(x, 0, x, state.imgHeight, '#888780', 0.5));
  }
  for (let y = 0; y <= state.imgHeight; y += spacing) {
    svg.appendChild(svgLine(0, y, state.imgWidth, y, '#888780', 0.5));
  }
}

function drawCalibrationPoints() {
  state.calibPoints.forEach((p) => {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); c.setAttribute('r', 4);
    c.setAttribute('fill', '#d95926');
    svg.appendChild(c);
  });
  if (state.calibPoints.length === 2) {
    svg.appendChild(svgLine(state.calibPoints[0].x, state.calibPoints[0].y, state.calibPoints[1].x, state.calibPoints[1].y, '#d95926', 2));
  }
}

function svgLine(x1, y1, x2, y2, stroke, width) {
  const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  l.setAttribute('x1', x1); l.setAttribute('y1', y1); l.setAttribute('x2', x2); l.setAttribute('y2', y2);
  l.setAttribute('stroke', stroke); l.setAttribute('stroke-width', width);
  return l;
}

function drawConnections() {
  const volumes = (lastRunResult && lastRunResult.edgeVolumes) || {};
  const maxVolume = Math.max(1, ...Object.values(volumes));
  state.connections.forEach((c) => {
    const from = state.elements.find((e) => e.id === c.from);
    const to = state.elements.find((e) => e.id === c.to);
    if (!from || !to) return;
    const dx = to.x - from.x, dy = to.y - from.y;
    const fromSize = nodeHalfSize(from), toSize = nodeHalfSize(to);
    const start = rectBoundaryPoint(from.x, from.y, fromSize.halfW, fromSize.halfH, dx, dy);
    const end = rectBoundaryPoint(to.x, to.y, toSize.halfW, toSize.halfH, -dx, -dy);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', start.x); line.setAttribute('y1', start.y);
    line.setAttribute('x2', end.x); line.setAttribute('y2', end.y);
    const vol = volumes[`${c.from}->${c.to}`];
    const width = vol != null ? 1.5 + (vol / maxVolume) * 7 : 2;
    line.setAttribute('stroke', '#5f5e5a'); line.setAttribute('stroke-width', width);
    line.setAttribute('marker-end', 'url(#arrow)');
    if (vol != null) {
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = `~${vol.toFixed(1)} objects passed through here (average per run)`;
      line.appendChild(title);
    }
    svg.appendChild(line);
  });
}

const NODE_R_BASE = 26;   // half-width at scale 1
const NODE_H_BASE = 16;   // half-height at scale 1

function nodeHalfSize(el) {
  const dim = el.config && el.config.dimensions;
  if (dim && dim.width) {
    const spacingPx = gridSpacingPx() || GRID_PX_DEFAULT;
    const pxPerMeter = spacingPx / (state.cellSizeUnits || 1);
    const depthOrLength = dim.depth ?? dim.length ?? dim.width;
    const halfW = Math.max(12, (dim.width / 2) * pxPerMeter) * el.scale;
    const halfH = Math.max(10, (depthOrLength / 2) * pxPerMeter) * el.scale;
    return { halfW, halfH };
  }
  return { halfW: NODE_R_BASE * el.scale, halfH: NODE_H_BASE * el.scale };
}

// Point where a ray from (cx,cy) in direction (dx,dy) exits a halfW x halfH
// rectangle centered at (cx,cy) -- used to make connector lines stop exactly
// at an element's edge instead of running underneath it to the center.
function rectBoundaryPoint(cx, cy, halfW, halfH, dx, dy) {
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scaleX = dx !== 0 ? halfW / Math.abs(dx) : Infinity;
  const scaleY = dy !== 0 ? halfH / Math.abs(dy) : Infinity;
  const scale = Math.min(scaleX, scaleY);
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function deleteElementById(id) { deleteElements([id]); }

// ---------------------------------------------------------------------------
// Delete (Delete/Backspace key, right-click menu, inspector button) with
// undo (Ctrl+Z) and redo (Ctrl+Y or Ctrl+Shift+Z). Undo puts back exactly what
// was removed -- the elements and their connections -- without touching any
// other change made since.
// ---------------------------------------------------------------------------
var undoStack = [];
var redoStack = [];
const UNDO_LIMIT = 50;

function removeElements(ids) {
  const set = new Set(ids);
  const elements = state.elements.map((el, i) => ({ el, i })).filter((x) => set.has(x.el.id));
  if (!elements.length) return null;
  const connections = state.connections.map((c, i) => ({ c, i })).filter((x) => set.has(x.c.from) || set.has(x.c.to));
  state.elements = state.elements.filter((e) => !set.has(e.id));
  state.connections = state.connections.filter((c) => !set.has(c.from) && !set.has(c.to));
  const names = elements.map((x) => x.el.name);
  return { elements, connections, label: names.length === 1 ? `"${names[0]}"` : `${names.length} elements` };
}

function putBack(entry) {
  const els = [...entry.elements].sort((a, b) => a.i - b.i);
  els.forEach(({ el, i }) => { if (!state.elements.some((e) => e.id === el.id)) state.elements.splice(Math.min(i, state.elements.length), 0, el); });
  const exists = (id) => state.elements.some((e) => e.id === id);
  [...entry.connections].sort((a, b) => a.i - b.i).forEach(({ c, i }) => {
    if (exists(c.from) && exists(c.to) && !state.connections.some((x) => x.from === c.from && x.to === c.to)) state.connections.splice(Math.min(i, state.connections.length), 0, c);
  });
  return els.map((x) => x.el.id);
}

function afterDeleteOrRestore(selectIds) {
  multiSel = new Set(selectIds);
  state.selectedId = null;
  renderTray();
  if (multiSel.size) afterSelectionChange();
  else { inspector.innerHTML = '<p class="hint">Click an element on the canvas to edit it.</p>'; render(); }
  if (typeof scheduleStatus === 'function') scheduleStatus();
}

function deleteElements(ids) {
  const entry = removeElements(ids);
  if (!entry) return;
  undoStack.push(entry);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack = [];
  afterDeleteOrRestore([]);
  showToast(`Deleted ${entry.label}.`, 'Undo (Ctrl+Z)', undoDelete);
}

function undoDelete() {
  const entry = undoStack.pop();
  if (!entry) { showToast('Nothing to undo.'); return; }
  const ids = putBack(entry);
  redoStack.push({ ids, label: entry.label });
  afterDeleteOrRestore(ids);
  showToast(`Restored ${entry.label}.`, 'Redo (Ctrl+Y)', redoDelete);
}

function redoDelete() {
  const r = redoStack.pop();
  if (!r) { showToast('Nothing to redo.'); return; }
  const entry = removeElements(r.ids);
  if (!entry) return;
  undoStack.push(entry);
  afterDeleteOrRestore([]);
  showToast(`Deleted ${entry.label} again.`, 'Undo (Ctrl+Z)', undoDelete);
}

function clearUndoHistory() { undoStack = []; redoStack = []; }

let toastTimer = 0;
function showToast(message, actionLabel, action) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.innerHTML = `<span>${escapeAttr(message)}</span>${actionLabel ? `<button type="button">${escapeAttr(actionLabel)}</button>` : ''}`;
  if (actionLabel) t.querySelector('button').addEventListener('click', () => { hide(); action(); });
  t.classList.add('show');
  function hide() { t.classList.remove('show'); }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, 6000);
}

const TEXT_INPUT_TYPES = new Set(['text', 'number', 'search', 'email', 'password', 'url', 'tel', 'date', 'time', 'datetime-local', 'month', 'week', '']);
function isTextEntry(t) {
  if (!t) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  return t.tagName === 'INPUT' && TEXT_INPUT_TYPES.has((t.getAttribute('type') || '').toLowerCase());
}
document.addEventListener('keydown', (e) => {
  if (isTextEntry(e.target)) return; // typing in a field keeps the browser's own keys
  if (document.getElementById('modalOverlay').classList.contains('open')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && !e.shiftKey && k === 'z') { e.preventDefault(); undoDelete(); return; }
  if (mod && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); redoDelete(); return; }
  if (!mod && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) {
    const ids = multiSel.size ? [...multiSel] : state.selectedId ? [state.selectedId] : [];
    if (!ids.length) return;
    e.preventDefault();
    closeContextMenu();
    deleteElements(ids);
  }
});

function duplicateElement(el) {
  state.counters[el.type] = (state.counters[el.type] || 0) + 1;
  const clone = {
    id: uid(), type: el.type,
    name: `${TYPE_LABEL[el.type]} ${state.counters[el.type]}`,
    x: el.x + 40, y: el.y + 40, placed: true, scale: el.scale,
    config: JSON.parse(JSON.stringify(el.config)), // deep clone -- editing the copy must not affect the original
  };
  state.elements.push(clone);
  render(); renderTray();
  selectElement(clone.id);
}

let activeContextMenu = null;
function closeContextMenu() {
  if (activeContextMenu) { activeContextMenu.remove(); activeContextMenu = null; }
}
document.addEventListener('click', closeContextMenu);
document.addEventListener('contextmenu', (e) => {
  if (activeContextMenu && !activeContextMenu.contains(e.target)) closeContextMenu();
});

function showContextMenu(clientX, clientY, el) {
  closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.style.left = clientX + 'px';
  menu.style.top = clientY + 'px';
  menu.innerHTML = `
    <button data-action="duplicate">Duplicate</button>
    <button data-action="configure">Configure...</button>
    <button data-action="delete">Delete</button>`;
  document.body.appendChild(menu);
  activeContextMenu = menu;
  menu.querySelector('[data-action="duplicate"]').addEventListener('click', (e) => {
    e.stopPropagation(); duplicateElement(el); closeContextMenu();
  });
  menu.querySelector('[data-action="configure"]').addEventListener('click', (e) => {
    e.stopPropagation(); closeContextMenu(); selectElement(el.id);
    if (RATE_CONFIGURABLE_TYPES.includes(el.type)) openConfigModal(el);
  });
  menu.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
    e.stopPropagation(); deleteElementById(el.id); closeContextMenu();
  });
}

function drawNode(el) {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  const color = TYPE_COLOR[el.type];
  const { halfW, halfH } = nodeHalfSize(el);

  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', el.x - halfW); rect.setAttribute('y', el.y - halfH);
  rect.setAttribute('width', halfW * 2); rect.setAttribute('height', halfH * 2);
  rect.setAttribute('rx', 8 * el.scale);
  rect.setAttribute('fill', color.bg);
  const isSelected = el.id === state.selectedId || multiSel.has(el.id);
  rect.setAttribute('stroke', isSelected ? '#185fa5' : 'transparent');
  rect.setAttribute('stroke-width', isSelected && multiSel.size > 1 ? 3 : 2);
  g.appendChild(rect);

  const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  text.setAttribute('x', el.x); text.setAttribute('y', el.y + 4);
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('font-size', Math.max(8, 10 * el.scale));
  text.setAttribute('fill', color.fg);
  text.setAttribute('class', 'node-label');
  const maxChars = Math.max(4, Math.round(14 * el.scale));
  text.textContent = el.name.length > maxChars ? el.name.slice(0, maxChars - 1) + '…' : el.name;
  g.appendChild(text);

  if (el.type !== 'Exit') {
    const handle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    handle.setAttribute('cx', el.x + halfW - 4); handle.setAttribute('cy', el.y + halfH - 4);
    handle.setAttribute('r', 5);
    handle.setAttribute('fill', '#5f5e5a');
    handle.style.cursor = 'crosshair';
    handle.addEventListener('pointerdown', (e) => startConnectDrag(e, el));
    g.appendChild(handle);
  }

  rect.style.cursor = 'grab';
  rect.addEventListener('pointerdown', (e) => startNodeDrag(e, el));
  rect.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); showContextMenu(e.clientX, e.clientY, el); });

  svg.appendChild(g);
}

// ---------------------------------------------------------------------------
// Drag an existing node to reposition it
// ---------------------------------------------------------------------------
// If the node is part of a multi-selection, every selected node moves with it
// by the same offset (the grabbed node snaps to the grid; the rest keep their
// positions relative to it). Shift/Ctrl/Cmd-click toggles a node in or out of
// the selection; a plain click selects just that node.
function startNodeDrag(e, el) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX, startY = e.clientY;
  const additive = e.shiftKey || e.ctrlKey || e.metaKey;
  let moved = false;
  const group = (multiSel.has(el.id) && multiSel.size > 1)
    ? state.elements.filter((x) => multiSel.has(x.id) && x.placed)
    : [el];
  const origin = new Map(group.map((x) => [x.id, { x: x.x, y: x.y }]));
  const elStart = origin.get(el.id);
  // Keep the whole group on the canvas: limit the offset by the outermost members.
  const minDx = -Math.min(...group.map((x) => origin.get(x.id).x));
  const maxDx = state.imgWidth - Math.max(...group.map((x) => origin.get(x.id).x));
  const minDy = -Math.min(...group.map((x) => origin.get(x.id).y));
  const maxDy = state.imgHeight - Math.max(...group.map((x) => origin.get(x.id).y));
  function move(ev) {
    if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 3) moved = true;
    if (!moved) return;
    const p = stagePoint(ev);
    const snapped = snapToGrid(p.x, p.y);
    const dx = Math.max(minDx, Math.min(maxDx, snapped.x - elStart.x));
    const dy = Math.max(minDy, Math.min(maxDy, snapped.y - elStart.y));
    group.forEach((x) => { const o = origin.get(x.id); x.x = o.x + dx; x.y = o.y + dy; });
    render();
  }
  function up() {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    if (moved) return;
    if (additive) {
      if (multiSel.has(el.id)) multiSel.delete(el.id); else multiSel.add(el.id);
      afterSelectionChange();
    } else {
      selectElement(el.id);
    }
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}

function clearSelection() {
  multiSel = new Set();
  state.selectedId = null;
  inspector.innerHTML = '<p class="hint">Click an element on the canvas to edit it.</p>';
  render();
}

// Refresh the inspector after the selection set changed: one element shows its
// editor; several show a summary.
function afterSelectionChange() {
  if (multiSel.size === 0) { clearSelection(); return; }
  if (multiSel.size === 1) { selectElement([...multiSel][0]); return; }
  state.selectedId = null; // the inspector edits one element at a time
  const names = state.elements.filter((x) => multiSel.has(x.id)).map((x) => escapeAttr(x.name));
  inspector.innerHTML = `<p><strong>${multiSel.size} elements selected</strong></p>
    <p class="hint">${names.join(', ')}</p>
    <p class="hint">Drag any of them to move them all together. Shift-click to add or remove one; click empty space or press Esc to clear. Press Delete to remove them (Ctrl+Z undoes it).</p>`;
  render();
}

// ---------------------------------------------------------------------------
// Drag from a connector handle to another node to create a connection
// ---------------------------------------------------------------------------
function startConnectDrag(e, fromEl) {
  e.preventDefault();
  e.stopPropagation();
  const tempLine = svgLine(fromEl.x, fromEl.y, fromEl.x, fromEl.y, '#185fa5', 2);
  tempLine.setAttribute('stroke-dasharray', '4,3');
  svg.appendChild(tempLine);

  function move(ev) {
    const rect = stage.getBoundingClientRect();
    tempLine.setAttribute('x2', (ev.clientX - rect.left) / zoomLevel);
    tempLine.setAttribute('y2', (ev.clientY - rect.top) / zoomLevel);
  }
  function up(ev) {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    tempLine.remove();
    const rect = stage.getBoundingClientRect();
    const x = (ev.clientX - rect.left) / zoomLevel, y = (ev.clientY - rect.top) / zoomLevel;
    const target = state.elements.find((el) => {
      if (!el.placed || el.id === fromEl.id) return false;
      const { halfW, halfH } = nodeHalfSize(el);
      return Math.hypot(el.x - x, el.y - y) <= Math.max(halfW, halfH) + 8;
    });
    if (fromEl.type === 'WorkerResource' && target && target.type !== 'WorkStation' && target.type !== 'Buffer') {
      alert(`A Worker Resource can only be dispatched to a Work Station (to perform a task there) or a Buffer (to carry a batch onward to wherever that buffer's own output points). "${target.name}" is a ${TYPE_LABEL[target.type]}, which isn't a valid destination.`);
      render();
      return;
    }
    if (fromEl.type === 'Conveyor' && state.connections.some((c) => c.from === fromEl.id)) {
      alert(`"${fromEl.name}" already has an output connection. A Conveyor is single-lane transport -- it can only feed into one place. Delete the existing connection first if you want to redirect it.`);
      render();
      return;
    }
    if (target) {
      const exists = state.connections.some((c) => c.from === fromEl.id && c.to === target.id);
      if (!exists) {
        const conn = { from: fromEl.id, to: target.id };
        if (fromEl.type === 'DecisionPoint') conn.pct = 50;
        if (fromEl.type === 'Buffer') conn.groupSize = 1;
        if (fromEl.type === 'WorkStation') conn.numOut = 1;
        state.connections.push(conn);
        if (state.selectedId === fromEl.id) selectElement(fromEl.id); // refresh outputs list live
      }
    }
    render();
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}

// ---------------------------------------------------------------------------
// Inspector (select + rename + delete)
// ---------------------------------------------------------------------------
function selectElement(id) {
  state.selectedId = id;
  multiSel = new Set([id]);
  render();
  const el = state.elements.find((e) => e.id === id);
  const outConns = state.connections.filter((c) => c.from === id);
  const needsRateConfig = RATE_CONFIGURABLE_TYPES.includes(el.type);
  const isWorker = el.type === 'WorkerResource';

  let outputsHtml = '';
  if (el.type !== 'Exit') {
    outputsHtml += `<label>${isWorker ? 'Serves (priority order -- top gets served first)' : 'Outputs'}</label>`;
    if (outConns.length === 0) {
      outputsHtml += isWorker
        ? '<p class="hint">None yet -- drag from this worker\'s handle to a Work Station.</p>'
        : '<p class="hint">None yet -- drag from this element\'s handle to another element.</p>';
    } else {
      outConns.forEach((c, i) => {
        const target = state.elements.find((e) => e.id === c.to);
        let fieldHtml = '';
        if (el.type === 'DecisionPoint') fieldHtml = `<input type="number" data-idx="${i}" class="pctInput" value="${c.pct}" min="0" max="100" />%`;
        else if (el.type === 'Buffer') fieldHtml = `<span class="hint">batch</span><input type="number" data-idx="${i}" class="groupInput" value="${c.groupSize}" min="1" step="1" />`;
        else if (el.type === 'WorkStation') fieldHtml = `<span class="hint">#out</span><input type="number" data-idx="${i}" class="numOutInput" value="${c.numOut}" min="1" step="1" />`;
        else if (isWorker) fieldHtml = `<label class="hint" style="display:flex; align-items:center; gap:3px; margin:0;"><input type="checkbox" data-idx="${i}" class="instantInput" ${c.instant ? 'checked' : ''} style="width:auto;" />instant</label>`;
        const reorderHtml = isWorker
          ? `<button class="secondary small" data-idx="${i}" data-move="up" ${i === 0 ? 'disabled' : ''} style="padding:2px 6px;">↑</button><button class="secondary small" data-idx="${i}" data-move="down" ${i === outConns.length - 1 ? 'disabled' : ''} style="padding:2px 6px;">↓</button>`
          : '';
        outputsHtml += `<div class="output-row">${isWorker ? `<span class="hint">${i + 1}.</span>` : ''}<span class="tgt">${target ? target.name : '?'}</span>${fieldHtml}${reorderHtml}<button class="secondary small" data-idx="${i}" data-remove-conn>x</button></div>`;
      });
      if (el.type === 'DecisionPoint') {
        const sum = outConns.reduce((a, c) => a + Number(c.pct || 0), 0);
        outputsHtml += `<p class="hint" style="color:${sum === 100 ? 'inherit' : '#a32d2d'}">Percentages sum to ${sum}${sum !== 100 ? ' -- should total 100' : ''}</p>`;
      }
    }
  }

  inspector.innerHTML = `
    <label>Name</label>
    <input type="text" id="nameInput" value="${el.name.replace(/"/g, '&quot;')}" />
    <div class="hint">Type: ${TYPE_LABEL[el.type]}</div>
    <label>Size (${el.scale.toFixed(1)}x)</label>
    <input type="range" id="sizeInput" min="0.5" max="3" step="0.1" value="${el.scale}" />
    ${outputsHtml}
    ${needsRateConfig ? `<button class="secondary small" id="configBtn" style="margin-top:8px; width:100%;">${el.type === 'DecisionPoint' ? 'Configure…' : 'Configure rate…'}</button>` : ''}
    <div style="margin-top:10px; display:flex; gap:6px;">
      <button class="secondary small" id="deleteBtn">Delete</button>
      <button class="secondary small" id="disconnectBtn">Remove its connections</button>
    </div>`;

  document.getElementById('nameInput').addEventListener('input', (e) => { el.name = e.target.value; render(); renderTray(); });
  document.getElementById('sizeInput').addEventListener('input', (e) => {
    el.scale = Number(e.target.value);
    const sizeLabel = inspector.querySelectorAll('label')[1];
    if (sizeLabel) sizeLabel.textContent = `Size (${el.scale.toFixed(1)}x)`;
    render();
  });
  inspector.querySelectorAll('.pctInput').forEach((inp) => inp.addEventListener('input', (e) => {
    outConns[Number(e.target.dataset.idx)].pct = Number(e.target.value);
  }));
  inspector.querySelectorAll('.groupInput').forEach((inp) => inp.addEventListener('input', (e) => {
    outConns[Number(e.target.dataset.idx)].groupSize = Math.max(1, Math.round(Number(e.target.value)));
  }));
  inspector.querySelectorAll('.numOutInput').forEach((inp) => inp.addEventListener('input', (e) => {
    outConns[Number(e.target.dataset.idx)].numOut = Math.max(1, Math.round(Number(e.target.value)));
  }));
  inspector.querySelectorAll('.instantInput').forEach((inp) => inp.addEventListener('change', (e) => {
    outConns[Number(e.target.dataset.idx)].instant = e.target.checked;
  }));
  inspector.querySelectorAll('[data-remove-conn]').forEach((btn) => btn.addEventListener('click', (e) => {
    const conn = outConns[Number(e.target.dataset.idx)];
    state.connections = state.connections.filter((c) => c !== conn);
    render(); selectElement(id);
  }));
  inspector.querySelectorAll('[data-move]').forEach((btn) => btn.addEventListener('click', (e) => {
    const idx = Number(e.target.dataset.idx);
    const dir = e.target.dataset.move === 'up' ? -1 : 1;
    const connA = outConns[idx], connB = outConns[idx + dir];
    if (!connA || !connB) return;
    const realIdxA = state.connections.indexOf(connA);
    const realIdxB = state.connections.indexOf(connB);
    [state.connections[realIdxA], state.connections[realIdxB]] = [state.connections[realIdxB], state.connections[realIdxA]];
    render(); selectElement(id);
  }));
  if (needsRateConfig) document.getElementById('configBtn').addEventListener('click', () => openConfigModal(el));
  document.getElementById('deleteBtn').addEventListener('click', () => deleteElementById(id));
  document.getElementById('disconnectBtn').addEventListener('click', () => {
    state.connections = state.connections.filter((c) => c.from !== id && c.to !== id);
    render();
  });
}

// ---------------------------------------------------------------------------
// Build a full engine-schema model from the current canvas state
// ---------------------------------------------------------------------------
function buildModel() {
  const seedVal = document.getElementById('seed').value;
  const control = {
    timeUnits: Number(document.getElementById('timeUnits').value) || 480,
    numSimulations: Number(document.getElementById('numSims').value) || 100,
    seed: seedVal === '' ? null : Number(seedVal),
  };
  const m = modelFromState(state, control);
  if (state.modelName) m.meta.name = state.modelName;
  return m;
}

// Problems themselves are listed live in the Checklist; this only adds a
// one-line note about the run that was just attempted.
function renderModelCheck(errors, warnings) {
  const el = document.getElementById('modelCheck');
  const engineErr = errors.find((e) => e.startsWith('Engine error'));
  if (engineErr) el.innerHTML = `<p class="hint"><b>The run stopped:</b> ${escapeAttr(engineErr)}</p>`;
  else if (errors.length) el.innerHTML = '<p class="hint"><b>The run did not start.</b> Fix the problems marked in red above, then run again.</p>';
  else el.innerHTML = '';
  scheduleStatus();
}

// ---------------------------------------------------------------------------
// Results + sanity checks (same logic as the simulation MVP, ported here)
// ---------------------------------------------------------------------------
function fmt(v) {
  if (v == null) return '—';
  if (typeof v === 'object') return Object.entries(v).map(([k, p]) => `${k}: ${(p * 100).toFixed(0)}%`).join(', ');
  if (typeof v === 'number') return Number.isInteger(v) ? v.toString() : v.toFixed(2);
  return String(v);
}

function renderValueStream(model, result) {
  const vsm = buildVsmData(model, result, state.timeUnitLabel);
  const container = document.getElementById('valueStream');
  if (vsm.nodes.length === 0) { container.innerHTML = '<p class="hint">No elements to summarize.</p>'; return; }

  const svgNS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const el = document.createElementNS(svgNS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; };

  // Left-to-right layout: each box/diamond takes its own width, and every
  // inventory (waiting) step takes a fixed-width gap between two boxes, so
  // the ladder's up/down edges can sit exactly on the box edges below.
  const pad = 16, summaryW = 130, INV_W = 130, NO_LINK_GAP = 40;
  const HALF_W = { process: 45, endpoint: 50, decision: 40, inventory: 17 };
  const centerX = new Map();
  let cursor = pad;
  vsm.nodes.forEach((n, i) => {
    if (n.kind === 'inventory') { centerX.set(n.id, cursor + INV_W / 2); cursor += INV_W; return; }
    if (i > 0 && vsm.nodes[i - 1].kind !== 'inventory') cursor += NO_LINK_GAP; // unconnected neighbours, e.g. parallel stations
    centerX.set(n.id, cursor + HALF_W[n.kind]);
    cursor += 2 * HALF_W[n.kind];
  });
  const kindOf = new Map(vsm.nodes.map((n) => [n.id, n.kind]));
  const width = cursor + pad + summaryW;
  const topY = 14, boxH = 58, boxY = topY + 10;
  const baseline = 175, peakY = 118;
  const height = 230;

  const svg = mk('svg', { width: `${Math.max(width, 500)}px`, height: `${height}px`, viewBox: `0 0 ${Math.max(width, 500)} ${height}`, style: 'display:block;' });
  const defs = mk('defs', {});
  defs.appendChild(mk('marker', { id: 'vsmArrow', viewBox: '0 0 10 10', refX: '8', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' }));
  defs.firstChild.appendChild(mk('path', { d: 'M2 1L8 5L2 9', fill: 'none', stroke: '#5f5e5a', 'stroke-width': '1.5' }));
  svg.appendChild(defs);

  const centerXFor = (nodeId) => centerX.get(nodeId);

  // arrows + batch size labels, drawn first so nodes sit on top -- connect
  // by the actual fromId/toId, not array position, since buffers no longer
  // sit in linear index order
  vsm.arrows.forEach((a) => {
    const x1 = centerXFor(a.fromId) + HALF_W[kindOf.get(a.fromId)] + 2, x2 = centerXFor(a.toId) - HALF_W[kindOf.get(a.toId)] - 2;
    if (x2 <= x1) return;
    const y = boxY + boxH / 2;
    svg.appendChild(mk('line', { x1, y1: y, x2, y2: y, stroke: '#5f5e5a', 'stroke-width': 1.5, 'marker-end': 'url(#vsmArrow)' }));
    if (a.batchSize != null) {
      const label = mk('text', { x: (x1 + x2) / 2, y: y - 5, 'text-anchor': 'middle', 'font-size': 9, fill: '#6b6a64' });
      label.textContent = a.batchSize === 1 ? '1 at a time' : `batch of ${a.batchSize}`;
      svg.appendChild(label);
    }
  });

  // top row: process boxes, inventory triangles, decision diamonds, endpoints.
  // Standardized styling across all four kinds: name at 11px/600 weight in
  // the type's own color, secondary detail (only what ISN'T already shown
  // in the ladder segment below) at 9px. Cycle time and wait-days are
  // deliberately shown only once each (in the ladder), not duplicated here.
  const NAME_STYLE = { 'font-weight': 600, 'font-size': 11 };
  const DETAIL_STYLE = { 'font-size': 9 };
  vsm.nodes.forEach((n) => {
    const cx = centerXFor(n.id);
    if (n.kind === 'process') {
      svg.appendChild(mk('rect', { x: cx - 45, y: boxY, width: 90, height: boxH, rx: 4, fill: '#e1f5ee', stroke: '#085041', 'stroke-width': 1 }));
      svg.appendChild(textEl(mk, cx, boxY + 20, n.name, { ...NAME_STYLE, fill: '#085041' }));
      if (n.operators != null) {
        svg.appendChild(mk('circle', { cx: cx - 30, cy: boxY + 40, r: 7, fill: '#8a5a00' }));
        svg.appendChild(textEl(mk, cx - 30, boxY + 40, String(n.operators), { ...DETAIL_STYLE, fill: 'white', 'font-weight': 600 }));
        svg.appendChild(textEl(mk, cx + 4, boxY + 40, n.operators === 1 ? 'operator' : 'operators', { ...DETAIL_STYLE, fill: '#085041', 'text-anchor': 'start' }));
      }
    } else if (n.kind === 'inventory') {
      const triY = boxY + 6, triSize = 34;
      svg.appendChild(mk('polygon', { points: `${cx},${triY} ${cx - triSize / 2},${triY + 30} ${cx + triSize / 2},${triY + 30}`, fill: '#cfe3f7', stroke: '#0c447c', 'stroke-width': 1 }));
      svg.appendChild(textEl(mk, cx, triY + 20, 'I', { 'font-weight': 700, fill: '#0c447c', 'font-size': 13 }));
      svg.appendChild(textEl(mk, cx, triY + 40, `${fmt(n.units)} units`, { ...DETAIL_STYLE, fill: '#3a3a36' }));
      svg.appendChild(textEl(mk, cx, triY + 51, n.name, { ...NAME_STYLE, 'font-size': 10, fill: '#0c447c' }));
    } else if (n.kind === 'decision') {
      svg.appendChild(mk('polygon', { points: `${cx},${boxY} ${cx + 40},${boxY + boxH / 2} ${cx},${boxY + boxH} ${cx - 40},${boxY + boxH / 2}`, fill: '#faece7', stroke: '#993c1d', 'stroke-width': 1 }));
      svg.appendChild(textEl(mk, cx, boxY + boxH / 2, n.name, { ...NAME_STYLE, fill: '#993c1d' }));
    } else if (n.kind === 'endpoint') {
      svg.appendChild(mk('rect', { x: cx - HALF_W.endpoint, y: boxY + 10, width: 2 * HALF_W.endpoint, height: 38, rx: 4, fill: '#e6f1fb', stroke: '#0c447c', 'stroke-width': 1 }));
      svg.appendChild(textEl(mk, cx, boxY + 33, n.name, { ...NAME_STYLE, fill: '#0c447c' }));
    }
  });

  // lead-time ladder, with a dashed connector line from each top-row element
  // straight down to its own segment -- makes the correspondence between a
  // box/triangle and its timeline contribution unambiguous. Each segment is
  // drawn in the same color as its corresponding box/triangle above.
  if (vsm.ladder.length > 0) {
    // Segment extents: a process/endpoint segment spans exactly its box, so
    // every up/down edge lines up with a box edge; a wait segment fills the
    // whole gap between the boxes either side of it (its down edge is the
    // previous box's right edge, its up edge the next box's left edge).
    const ext = vsm.ladder.map((seg) => {
      const k = kindOf.get(seg.id), cx = centerXFor(seg.id);
      return k === 'inventory' ? null : [cx - HALF_W[k], cx + HALF_W[k]];
    });
    for (let i = 0; i < ext.length; i++) {
      if (ext[i]) continue;
      const cx = centerXFor(vsm.ladder[i].id);
      const left = i > 0 ? ext[i - 1][1] : cx - INV_W / 2;
      const right = i + 1 < ext.length && ext[i + 1] ? ext[i + 1][0] : cx + INV_W / 2;
      ext[i] = [left, right];
    }
    let prevY = baseline;
    let x = ext[0][0];
    for (let idx = 0; idx < vsm.ladder.length; idx++) {
      const seg = vsm.ladder[idx];
      const [xStart, xEnd] = ext[idx];
      const xMid = centerXFor(seg.id);
      const y = seg.high ? peakY : baseline;
      const color = seg.unit === 'wait' ? '#0c447c' : seg.unit === 'C/T' ? '#085041' : '#8a8779'; // interval segments shown muted -- they're pacing, not counted in PLT/VAT

      // carry the previous level across any gap (e.g. under a decision point), then step up/down at this segment's edge
      const segPath = `M ${x} ${prevY} L ${xStart} ${prevY} L ${xStart} ${y} L ${xEnd} ${y}`;
      svg.appendChild(mk('path', { d: segPath, fill: 'none', stroke: color, 'stroke-width': 2 }));

      // connector: dashed vertical line from the element above down to its segment
      const topOfElement = boxY + boxH;
      svg.appendChild(mk('line', { x1: xMid, y1: topOfElement, x2: xMid, y2: y, stroke: '#c9c6ba', 'stroke-width': 1, 'stroke-dasharray': '2,2' }));

      const daysValue = seg.unit === 'wait' ? seg.days : toDays(seg.native, state.timeUnitLabel);
      const labelText = seg.isSink ? 'instant' : seg.unit === 'interval' ? `every ${fmtPlt(daysValue)}` : fmtPlt(daysValue);
      svg.appendChild(textEl(mk, xMid, y - 8, labelText, { 'font-size': 9, fill: color, 'font-weight': 600 }));
      prevY = y;
      x = xEnd;
    }
    svg.appendChild(mk('path', { d: `M ${x} ${prevY} L ${x} ${baseline}`, fill: 'none', stroke: '#5f5e5a', 'stroke-width': 1.5 }));
    svg.appendChild(textEl(mk, pad, baseline + 16, 'Lead time (dark green = value-add, blue = wait, gray = pacing, not counted)', { 'font-size': 8, fill: '#898781', 'text-anchor': 'start' }));

    // PLT / VAT summary box, matching the reference image's layout
    const boxX = width - summaryW - 4, boxTop = peakY - 14;
    svg.appendChild(mk('rect', { x: boxX, y: boxTop, width: summaryW - 8, height: 72, fill: '#efeee8', stroke: '#a8a59a', 'stroke-width': 1 }));
    svg.appendChild(textEl(mk, boxX + (summaryW - 8) / 2, boxTop + 16, 'PLT', { 'font-size': 10, 'font-weight': 700, fill: '#3a3a36' }));
    svg.appendChild(textEl(mk, boxX + (summaryW - 8) / 2, boxTop + 30, fmtPlt(vsm.plt), { 'font-size': 10, fill: '#3a3a36' }));
    svg.appendChild(textEl(mk, boxX + (summaryW - 8) / 2, boxTop + 46, 'VAT', { 'font-size': 10, 'font-weight': 700, fill: '#3a3a36' }));
    svg.appendChild(textEl(mk, boxX + (summaryW - 8) / 2, boxTop + 60, fmtNative(vsm.vat, state.timeUnitLabel), { 'font-size': 10, fill: '#3a3a36' }));
  }

  container.innerHTML = '';
  container.appendChild(svg);
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = 'Raised steps = process time (value-add), each exactly as wide as its process box. Low steps = waiting between steps, shown even when the wait is 0. Batch size is shown on the connecting arrows.';
  container.appendChild(note);
}

function textEl(mk, x, y, str, attrs) {
  const t = mk('text', { x, y, 'text-anchor': attrs['text-anchor'] || 'middle', 'dominant-baseline': 'middle', ...attrs });
  t.textContent = str;
  return t;
}

// "objectsEntering" -> "Objects entering"; hover still shows the full explanation
function statLabel(key) {
  const words = String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Int Buff/g, '(internal buffer)').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function renderResults(model, result) {
  const T = model.control.timeUnits;
  let html = '<table class="results"><thead><tr><th>Element</th><th>Stat</th><th>Value</th></tr></thead><tbody>';
  const orderedElements = orderElementsForDisplay(model);
  for (const el of orderedElements) {
    const stats = result.overallMeans[el.name];
    if (!stats) continue;
    let first = true;
    for (const k of orderedStatKeys(el.type, stats)) {
      const explanation = explainStat(el.type, k, stats, { T });
      const titleAttr = explanation ? ` data-explain="${escapeAttr(explanation)}"` : '';
      html += `<tr>${first ? `<td>${escapeAttr(el.name)}</td>` : '<td></td>'}<td${titleAttr}>${statLabel(k)}</td><td${titleAttr}>${fmt(stats[k])}</td></tr>`;
      first = false;
    }
  }
  if (result.overallResources && Object.keys(result.overallResources).length > 0) {
    for (const [name, stats] of Object.entries(result.overallResources)) {
      const explanation = explainStat('Resource', 'meanNumberInUse', stats, { T });
      const titleAttr = explanation ? ` data-explain="${escapeAttr(explanation)}"` : '';
      html += `<tr><td>${escapeAttr(name)} (resource)</td><td${titleAttr}>${statLabel('meanNumberInUse')}</td><td${titleAttr}>${fmt(stats.meanNumberInUse)}</td></tr>`;
    }
  }
  html += '</tbody></table>';
  document.getElementById('results').innerHTML = html;
}

function renderSanity(model, result) {
  const rows = [];
  const T = model.control.timeUnits;
  const hasInflow = new Set();
  model.elements.forEach((e) => (e.outputs || []).forEach((o) => hasInflow.add(o.to)));
  for (const el of model.elements) {
    if (el.type === 'Entrance') {
      const s = result.overallMeans[el.name];
      const denom = s.objectsEntering + s.objectsUnableToEnter;
      const allOk = result.perRun.every((r) => {
        const rs = r.perElement[el.name];
        const rdenom = rs.objectsEntering + rs.objectsUnableToEnter;
        return rdenom === 0 || Math.abs(rs.serviceLevel - rs.objectsEntering / rdenom) < 1e-9;
      });
      const title = `serviceLevel = objectsEntering \u00f7 (objectsEntering + objectsUnableToEnter)\n= ${fmt(s.objectsEntering)} \u00f7 (${fmt(s.objectsEntering)} + ${fmt(s.objectsUnableToEnter)})\n= ${fmt(s.serviceLevel)}\n\nChecked exactly (not just on average) in every one of the ${result.perRun.length} replications.`;
      rows.push({ label: `${el.name}: service level identity holds`, pass: allOk, title });
    }
  }
  for (const el of model.elements) {
    if (el.type !== 'Buffer') continue;
    const stats = result.overallMeans[el.name];
    if (!hasInflow.has(el.id)) { rows.push({ label: `${el.name}: Little's Law`, info: 'skipped -- no inflow' }); continue; }
    if (!Number.isFinite(stats.meanCycleTime) || stats.objectsLeaving === 0) { rows.push({ label: `${el.name}: Little's Law`, info: 'skipped -- nothing left this buffer' }); continue; }
    const throughputRate = stats.objectsLeaving / T;
    const expected = throughputRate * stats.meanCycleTime;
    const relErr = Math.abs(expected - stats.meanInventory) / Math.max(stats.meanInventory, 0.01);
    const title = `Little's Law: mean inventory \u2248 throughput rate \u00d7 mean cycle time\n\nthroughput rate = objectsLeaving \u00f7 time units = ${fmt(stats.objectsLeaving)} \u00f7 ${fmt(T)} = ${fmt(throughputRate)}\npredicted inventory = ${fmt(throughputRate)} \u00d7 ${fmt(stats.meanCycleTime)} (meanCycleTime) = ${fmt(expected)}\nobserved meanInventory = ${fmt(stats.meanInventory)}\n\nA big gap usually means this buffer hasn't reached steady state (still building up), not that the engine is wrong.`;
    rows.push({ label: `${el.name}: Little's Law`, detail: `${stats.meanInventory.toFixed(2)} vs ${expected.toFixed(2)} predicted`, pass: relErr < 0.35, title });
  }
  const html = rows.map((r) => {
    const titleAttr = r.title ? ` data-explain="${escapeAttr(r.title)}"` : '';
    if (r.info) return `<div class="validation-row"><span>${r.label}</span><span class="hint">${r.info}</span></div>`;
    return `<div class="validation-row"${titleAttr}><span>${r.label}${r.detail ? ': ' + r.detail : ''}</span><span class="badge ${r.pass ? 'pass' : 'fail'}">${r.pass ? 'PASS' : 'FLAG'}</span></div>`;
  }).join('');
  document.getElementById('sanity').innerHTML = html || '<p class="hint">No checks applicable yet.</p>';
}

// ---------------------------------------------------------------------------
// Worker animation: turn a recorded trace into "where is this worker right
// now", render it, and drive playback
// ---------------------------------------------------------------------------
function canvasPosOfElement(elId) {
  const el = state.elements.find((e) => e.id === elId);
  return el ? { x: el.x, y: el.y } : null;
}

function workerPositionAtTime(trace, homeElementId, t) {
  return interpolateWorkerPosition(trace, homeElementId, t, canvasPosOfElement);
}

const WORK_COLOR = '#d97706';   // amber -- matches the Worker Resource palette color
const TRAVEL_COLOR = '#2a78d6'; // blue
const IDLE_COLOR = '#9a988f';   // gray

function drawWorkerFigure(cx, bodyCenterY, workState, nowMs, color) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const el = document.createElementNS(svgNS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; };

  const hipY = bodyCenterY + 3, shoulderY = bodyCenterY - 6, headY = bodyCenterY - 10;
  const armLen = 6.5, legLen = 7;

  // limb angles in degrees, pivoting at the shoulder/hip anchor (0 = hanging straight down)
  let legAngleL = 6, legAngleR = -6, armAngleL = -8, armAngleR = 8;
  if (workState === 'traveling') {
    const phase = nowMs / 100;
    const swing = 30 * Math.sin(phase);
    legAngleL = swing; legAngleR = -swing;
    armAngleL = -swing * 0.7; armAngleR = swing * 0.7;
  } else if (workState === 'working') {
    const phase = nowMs / 140;
    armAngleR = 35 + 25 * Math.sin(phase); // right hand swings a tool
    armAngleL = -6;
    legAngleL = 4; legAngleR = -4;
  }

  const g = mk('g', {});

  // legs (dark trousers), pivoting at the hip
  g.appendChild(mk('rect', { x: cx - 1.2, y: hipY, width: 2.4, height: legLen, rx: 1.2, fill: '#3a382f', transform: `rotate(${legAngleL} ${cx} ${hipY})` }));
  g.appendChild(mk('rect', { x: cx - 1.2, y: hipY, width: 2.4, height: legLen, rx: 1.2, fill: '#3a382f', transform: `rotate(${legAngleR} ${cx} ${hipY})` }));
  // boots
  g.appendChild(mk('circle', { cx, cy: hipY + legLen, r: 1.4, fill: '#1f1e1a', transform: `rotate(${legAngleL} ${cx} ${hipY})` }));
  g.appendChild(mk('circle', { cx, cy: hipY + legLen, r: 1.4, fill: '#1f1e1a', transform: `rotate(${legAngleR} ${cx} ${hipY})` }));

  // arms, pivoting at the shoulder (drawn before the torso so the torso overlaps the shoulder joint)
  // short-sleeve look: vest-colored upper arm (sleeve) + skin-tone forearm, split at the elbow
  const skinTone = '#e3bd93';
  const sleeveLen = armLen * 0.55, forearmLen = armLen - sleeveLen;
  [armAngleL, armAngleR].forEach((angle) => {
    g.appendChild(mk('rect', { x: cx - 1.15, y: shoulderY, width: 2.3, height: sleeveLen + 1, rx: 1.1, fill: color, transform: `rotate(${angle} ${cx} ${shoulderY})` }));
    const rad = (angle * Math.PI) / 180;
    const elbowX = cx + Math.sin(rad) * sleeveLen, elbowY = shoulderY + Math.cos(rad) * sleeveLen;
    g.appendChild(mk('rect', { x: elbowX - 1, y: elbowY, width: 2, height: forearmLen, rx: 1, fill: skinTone, transform: `rotate(${angle} ${elbowX} ${elbowY})` }));
  });

  // torso: hi-vis vest, modern two-thin-stripe reflective pattern
  g.appendChild(mk('rect', { x: cx - 3.6, y: shoulderY, width: 7.2, height: 9.5, rx: 2.2, fill: color, stroke: 'white', 'stroke-width': 0.5 }));
  g.appendChild(mk('rect', { x: cx - 3.6, y: shoulderY + 3.2, width: 7.2, height: 0.9, fill: '#fdfaf0' }));
  g.appendChild(mk('rect', { x: cx - 3.6, y: shoulderY + 5.4, width: 7.2, height: 0.9, fill: '#fdfaf0' }));
  // ID badge on a lanyard (near-universal in Singapore workplaces)
  g.appendChild(mk('line', { x1: cx - 1.3, y1: shoulderY, x2: cx - 1.6, y2: shoulderY + 2.2, stroke: '#c9c6ba', 'stroke-width': 0.4 }));
  g.appendChild(mk('rect', { x: cx - 2.4, y: shoulderY + 2.1, width: 1.8, height: 2.4, rx: 0.3, fill: '#fdfaf0', stroke: '#a8a59a', 'stroke-width': 0.25 }));

  // head (skin tone) + hard hat
  g.appendChild(mk('circle', { cx, cy: headY, r: 3.2, fill: skinTone }));
  g.appendChild(mk('path', { d: `M ${cx - 3.6} ${headY - 0.8} A 3.6 3.6 0 0 1 ${cx + 3.6} ${headY - 0.8} Z`, fill: '#ffcc00', stroke: '#c99b00', 'stroke-width': 0.4 }));
  g.appendChild(mk('rect', { x: cx - 4.1, y: headY - 1.1, width: 8.2, height: 1.4, rx: 0.7, fill: '#ffcc00' }));

  if (workState === 'working') {
    const rad = (armAngleR * Math.PI) / 180;
    const handX = cx + Math.sin(rad) * armLen, handY = shoulderY + Math.cos(rad) * armLen;
    // handheld barcode scanner: dark body with a small lit screen and a scan-beam accent
    g.appendChild(mk('rect', { x: handX - 1.4, y: handY - 2, width: 2.8, height: 4, rx: 0.6, fill: '#2b2a26', transform: `rotate(${armAngleR} ${handX} ${handY})` }));
    g.appendChild(mk('rect', { x: handX - 1, y: handY - 1.5, width: 2, height: 1.2, rx: 0.2, fill: '#5fd3c4', transform: `rotate(${armAngleR} ${handX} ${handY})` }));
    const scanPulse = 0.5 + 0.5 * Math.sin(nowMs / 90);
    g.appendChild(mk('circle', { cx: handX, cy: handY + 2.2, r: 0.6, fill: '#ef4444', opacity: scanPulse, transform: `rotate(${armAngleR} ${handX} ${handY})` }));
  }
  return g;
}

// ---------------------------------------------------------------------------
// Transfer pulses: a brief animated dot along a connector every time an item
// actually moves along it, triggered by crossing a recorded transfer event
// during playback. Tracked in real wall-clock time (fixed pulse duration)
// so it looks the same regardless of playback speed.
// ---------------------------------------------------------------------------
const PULSE_DURATION_MS = 450;
let activePulses = [];
let lastPulseCheckSimTime = 0;

function resetPulseTracking() {
  activePulses = [];
  lastPulseCheckSimTime = 0;
}

function updateActivePulses(nowMs) {
  const events = (lastRunResult && lastRunResult.transferEvents) || [];
  const t = animState.simTime;
  if (t < lastPulseCheckSimTime) lastPulseCheckSimTime = 0; // looped/reset back to the start
  for (const ev of events) {
    if (ev.t > lastPulseCheckSimTime && ev.t <= t) {
      activePulses.push({ fromId: ev.fromId, toId: ev.toId, startWallMs: nowMs });
    }
  }
  lastPulseCheckSimTime = t;
  activePulses = activePulses.filter((p) => nowMs - p.startWallMs < PULSE_DURATION_MS);
}

function renderTransferPulses(nowMs) {
  for (const pulse of activePulses) {
    const fromEl = state.elements.find((e) => e.id === pulse.fromId);
    const toEl = state.elements.find((e) => e.id === pulse.toId);
    if (!fromEl || !toEl) continue;
    const progress = Math.min(1, (nowMs - pulse.startWallMs) / PULSE_DURATION_MS);
    const x = fromEl.x + (toEl.x - fromEl.x) * progress;
    const y = fromEl.y + (toEl.y - fromEl.y) * progress;
    const fade = 1 - progress; // shrinks and fades as it completes the trip
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', x); circle.setAttribute('cy', y);
    circle.setAttribute('r', 4 * fade + 1.5);
    circle.setAttribute('fill', '#d9822b');
    circle.setAttribute('opacity', String(0.4 + 0.6 * fade));
    animSvg.appendChild(circle);
  }
}

// ---------------------------------------------------------------------------
// Buffer level badges: a small live-updating count on every Buffer showing
// how many items are in it right now, at the current point in playback.
// ---------------------------------------------------------------------------
function renderBufferLevelBadges() {
  if (!lastRunResult || !lastRunResult.bufferLevelTraces) return;
  const t = animState.simTime;
  for (const el of state.elements) {
    if (el.type !== 'Buffer' || !el.placed) continue;
    const trace = lastRunResult.bufferLevelTraces[el.name];
    if (!trace) continue;
    const level = bufferLevelAtTime(trace, t);
    const { halfW, halfH } = nodeHalfSize(el);
    const bx = el.x + halfW - 3, by = el.y - halfH + 3;
    const badge = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    badge.setAttribute('cx', bx); badge.setAttribute('cy', by); badge.setAttribute('r', 9);
    badge.setAttribute('fill', '#3c3489'); badge.setAttribute('stroke', 'white'); badge.setAttribute('stroke-width', 1.2);
    animSvg.appendChild(badge);
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('x', bx); label.setAttribute('y', by);
    label.setAttribute('text-anchor', 'middle'); label.setAttribute('dominant-baseline', 'middle');
    label.setAttribute('font-size', level >= 100 ? 7 : 9);
    label.setAttribute('font-weight', '700'); label.setAttribute('fill', 'white');
    label.textContent = String(level);
    animSvg.appendChild(label);
  }
}

function renderWorkerMarkers(nowMs) {
  if (!animSvg) return;
  animSvg.innerHTML = '';
  updateActivePulses(nowMs);
  renderTransferPulses(nowMs);
  renderBufferLevelBadges();
  if (!lastRunResult || !lastRunResult.animationTrace) return;
  const t = animState.simTime;

  for (const [workerName, instanceTraces] of Object.entries(lastRunResult.animationTrace)) {
    const workerEl = state.elements.find((e) => e.name === workerName && e.type === 'WorkerResource');
    if (!workerEl) continue;
    instanceTraces.forEach((trace, idx) => {
      const { pos, workState } = workerPositionAtTime(trace, workerEl.id, t);
      if (!pos) return;
      // small offset so multiple workers from the same pool don't fully overlap
      const offsetX = (idx % 3) * 13 - 13;
      const offsetY = Math.floor(idx / 3) * 20;
      const color = workState === 'working' ? WORK_COLOR : workState === 'traveling' ? TRAVEL_COLOR : IDLE_COLOR;
      animSvg.appendChild(drawWorkerFigure(pos.x + offsetX, pos.y + offsetY, workState, nowMs, color));
    });
  }
}

function animationFrame(nowMs) {
  if (!animState.playing || !lastRunModel) return;
  if (animState.lastWallTime === null) animState.lastWallTime = nowMs;
  const dtSec = (nowMs - animState.lastWallTime) / 1000;
  animState.lastWallTime = nowMs;
  animState.simTime += dtSec * animState.speed;

  const T = lastRunModel.control.timeUnits;
  if (animState.simTime >= T) {
    const loop = document.getElementById('animLoop').checked;
    if (loop) {
      animState.simTime = 0;
    } else {
      animState.simTime = T;
      animState.playing = false;
      document.getElementById('animPlayBtn').textContent = '▶ Play';
    }
  }

  renderWorkerMarkers(nowMs);
  document.getElementById('animTimeLabel').textContent = `t = ${animState.simTime.toFixed(1)} / ${T}`;

  if (animState.playing) animState.rafId = requestAnimationFrame(animationFrame);
}

function setupAnimation(model, result) {
  const animBar = document.getElementById('animBar');
  const logPanel = document.getElementById('itemLogPanel');
  const hasWorkers = result.animationTrace && Object.values(result.animationTrace).some((instanceTraces) => instanceTraces.some((tr) => tr.length > 0));
  const hasItems = result.itemLog && result.itemLog.length > 0;
  lastRunModel = model;
  lastRunResult = result;
  render(); // refresh connector thickness now that volumes are known
  if (animState.rafId) cancelAnimationFrame(animState.rafId);
  animState.playing = false;
  animState.simTime = 0;
  animState.lastWallTime = null;
  resetPulseTracking();

  // item log doesn't depend on whether the model has workers -- every item
  // that completes the process gets logged regardless
  if (hasItems) {
    // fill the log but keep it as the user left it (closed by default), so a
    // run never pushes the canvas out of view
    renderItemActivityLog(result);
    const open = logPanel.style.display === 'block';
    document.getElementById('itemLogToggle').textContent = open ? 'Hide item log' : 'Show item log';
  } else {
    logPanel.style.display = 'none';
  }

  const hasTransfers = result.transferEvents && result.transferEvents.length > 0;
  if (!hasWorkers && !hasTransfers) {
    animBar.style.display = 'none';
    if (animSvg) animSvg.innerHTML = '';
    return;
  }
  // auto-scale speed so a full playthrough takes ~15 real seconds regardless
  // of the model's time units, so watching it never feels "stuck" waiting
  const autoSpeed = Math.min(100, Math.max(1, Math.round(model.control.timeUnits / 15)));
  animState.speed = autoSpeed;
  const speedSlider = document.getElementById('animSpeed');
  speedSlider.value = autoSpeed;
  document.getElementById('animSpeedLabel').textContent = `${autoSpeed}/s`;

  animBar.style.display = 'flex';
  document.getElementById('animPlayBtn').textContent = '⏸ Pause';
  document.getElementById('animTimeLabel').textContent = `t = 0 / ${model.control.timeUnits}`;
  renderWorkerMarkers(performance.now());

  // auto-play immediately -- no extra click needed to see the worker in action
  animState.playing = true;
  animState.lastWallTime = null;
  animState.rafId = requestAnimationFrame(animationFrame);
}

function renderItemActivityLog(result) {
  const panel = document.getElementById('itemLogPanel');
  const log = result.itemLog || [];
  if (log.length === 0) { panel.innerHTML = '<p class="hint">No items have entered the system in this run.</p>'; return; }
  let html = '<table class="results"><thead><tr><th>Item</th><th>Process</th><th>Start</th><th>End</th><th>Duration</th><th>Status</th></tr></thead><tbody>';
  for (const e of log) {
    const visits = e.visits && e.visits.length > 0 ? e.visits : [{ element: e.location || '(unknown)', arrive: e.startTime, leave: e.endTime }];
    for (const v of visits) {
      const finished = v.leave != null;
      const end = finished ? fmtNative(v.leave, state.timeUnitLabel) : '\u2013';
      const duration = finished ? fmtNative(v.leave - v.arrive, state.timeUnitLabel) : '\u2013';
      const status = finished ? 'Completed' : 'Still in progress';
      html += `<tr><td>Item ${e.itemId}</td><td>${v.element}</td><td>${fmtNative(v.arrive, state.timeUnitLabel)}</td><td>${end}</td><td>${duration}</td><td>${status}</td></tr>`;
    }
    const lastVisit = visits[visits.length - 1];
    if (e.endTime != null && e.exitName !== lastVisit.element) {
      html += `<tr><td>Item ${e.itemId}</td><td>${e.exitName}</td><td>${fmtNative(e.endTime, state.timeUnitLabel)}</td><td>${fmtNative(e.endTime, state.timeUnitLabel)}</td><td>${fmtNative(0, state.timeUnitLabel)}</td><td>Exited</td></tr>`;
    }
  }
  html += '</tbody></table>';
  panel.innerHTML = html;
}

document.getElementById('itemLogToggle').addEventListener('click', () => {
  const panel = document.getElementById('itemLogPanel');
  const btn = document.getElementById('itemLogToggle');
  const showing = panel.style.display !== 'none';
  panel.style.display = showing ? 'none' : 'block';
  btn.textContent = showing ? 'Show item log' : 'Hide item log';
});

function addItemLogHelperColumns(ws, rowCount, T) {
  const n = rowCount + 1; // last data row
  ws['G1'] = { t: 's', v: 'Effective End (min)' };
  ws['H1'] = { t: 's', v: 'Occupancy at this arrival' };
  ws['I1'] = { t: 's', v: 'Occupancy at this departure' };
  for (let r = 2; r <= n; r++) {
    ws[`G${r}`] = { t: 'n', f: `IF(D${r}="",${T},D${r})` };
    ws[`H${r}`] = { t: 'n', f: `SUMPRODUCT(($B$2:$B$${n}=B${r})*($C$2:$C$${n}<=C${r})*((($D$2:$D$${n}="")+($G$2:$G$${n}>C${r}))>0))` };
    ws[`I${r}`] = { t: 'n', f: `IF(F${r}="Completed",SUMPRODUCT(($B$2:$B$${n}=B${r})*($C$2:$C$${n}<=D${r})*((($D$2:$D$${n}="")+($G$2:$G$${n}>D${r}))>0)),"")` };
  }
  const ref = ws['!ref'];
  const range = XLSX.utils.decode_range(ref);
  range.e.c = Math.max(range.e.c, 8); // ensure column I (index 8) is included in the sheet's used range
  ws['!ref'] = XLSX.utils.encode_range(range);
}

function buildResultsDetailSheet(model, result, itemRows, rejectionRows, workerRows) {
  const T = model.control.timeUnits;
  const nItem = itemRows.length + 1;
  const nWorker = workerRows.length + 1;
  const IL = "'Item Activity Log'";
  const RA = "'Rejected Arrivals'";
  const WSL = "'Worker State Log'";
  const om = result.overallMeans;
  const nameOf = (id) => { const el = model.elements.find((e) => e.id === id); return el ? el.name : id; };

  const aoa = [];
  const formulas = []; // { row, col, f } -- 0-indexed, filled in after the grid is built
  const bold = new Set(); // 0-indexed rows to bold (section headers)

  const addFormula = (label, value, f) => {
    aoa.push([label, value ?? '']);
    if (f) formulas.push({ row: aoa.length - 1, col: 1, f });
    return aoa.length; // 1-indexed row number, for building references to this row
  };
  const addNote = (label, note) => { aoa.push([label, note]); };
  const section = (title) => { aoa.push([title, '']); bold.add(aoa.length - 1); };
  const blank = () => aoa.push(['', '']);

  aoa.push(['Total Simulation Time (min):', T]);
  blank();

  for (const el of model.elements) {
    const t = el.type, name = el.name;
    const stats = om[name] || {};
    if (t === 'Entrance') {
      section(`${name}  (Entrance)`);
      const targetName = el.outputs && el.outputs[0] ? nameOf(el.outputs[0].to) : null;
      const rEnter = addFormula('objectsEntering', stats.objectsEntering, `COUNTIF(${IL}!B:B,"${targetName}")`);
      const rUnable = addFormula('objectsUnableToEnter', stats.objectsUnableToEnter, `COUNTIF(${RA}!A:A,"${name}")`);
      addFormula('serviceLevel', stats.serviceLevel, `B${rEnter}/(B${rEnter}+B${rUnable})`);
      blank();
    } else if (t === 'Buffer') {
      section(`${name}  (Buffer)`);
      const isDeadEnd = !el.outputs || el.outputs.length === 0;
      if (isDeadEnd) {
        addNote('objectsLeaving', '0 (dead end -- nothing ever leaves)');
        addFormula('meanInventory', stats.meanInventory, `SUMPRODUCT((${IL}!$B$2:$B$${nItem}="${name}")*($B$1-${IL}!$C$2:$C$${nItem}))/$B$1`);
        addNote('minInventory', '0 (starts empty, only ever gains items)');
        addFormula('maxInventory', stats.maxInventory, `COUNTIF(${IL}!B:B,"${name}")`);
        addFormula('finalInventory', stats.finalInventory, `COUNTIF(${IL}!B:B,"${name}")`);
      } else {
        addFormula('objectsLeaving', stats.objectsLeaving, `COUNTIFS(${IL}!B:B,"${name}",${IL}!F:F,"Completed")`);
        addFormula('meanCycleTime', stats.meanCycleTime, `AVERAGEIFS(${IL}!E:E,${IL}!B:B,"${name}",${IL}!F:F,"Completed")`);
        addFormula('meanInventory', stats.meanInventory, `SUMPRODUCT((${IL}!$B$2:$B$${nItem}="${name}")*(${IL}!$G$2:$G$${nItem}-${IL}!$C$2:$C$${nItem}))/$B$1`);
        addFormula('maxInventory', stats.maxInventory, `_xlfn.MAXIFS(${IL}!$H$2:$H$${nItem},${IL}!$B$2:$B$${nItem},"${name}")`);
        addFormula('minInventory', stats.minInventory, `_xlfn.MINIFS(${IL}!$I$2:$I$${nItem},${IL}!$B$2:$B$${nItem},"${name}")`);
        addFormula('finalInventory', stats.finalInventory, `COUNTIFS(${IL}!B:B,"${name}",${IL}!F:F,"Still in progress")`);
      }
      blank();
    } else if (t === 'WorkStation') {
      section(`${name}  (Work Station)`);
      addFormula('workCyclesStarted', stats.workCyclesStarted, `COUNTIF(${IL}!B:B,"${name}")`);
      addFormula('fractionTimeWorking', stats.fractionTimeWorking, `SUMPRODUCT((${IL}!$B$2:$B$${nItem}="${name}")*(${IL}!$G$2:$G$${nItem}-${IL}!$C$2:$C$${nItem}))/$B$1`);
      const blockedName = `${name} (blocked, waiting for space)`;
      addFormula('fractionTimeBlocked', stats.fractionTimeBlocked, `SUMPRODUCT((${IL}!$B$2:$B$${nItem}="${blockedName}")*(${IL}!$G$2:$G$${nItem}-${IL}!$C$2:$C$${nItem}))/$B$1`);
      blank();
    } else if (t === 'WorkerResource') {
      section(name);
      const workingSource = model.elements.find((s) => s.worker === el.id && s.useWorkerRate);
      if (workingSource) {
        addFormula('tasksStarted', stats.tasksStarted, `COUNTIF(${IL}!B:B,"${workingSource.name}")`);
      } else {
        addFormula('tasksStarted', stats.tasksStarted, `COUNTIFS(${WSL}!A:A,"${name}",${WSL}!B:B,"working")`);
      }
      addFormula('fractionTimeWorking', stats.fractionTimeWorking, `SUMPRODUCT((${WSL}!$A$2:$A$${nWorker}="${name}")*(${WSL}!$B$2:$B$${nWorker}="working")*${WSL}!$E$2:$E$${nWorker})/$B$1`);
      addFormula('fractionTimeTraveling', stats.fractionTimeTraveling, `SUMPRODUCT((${WSL}!$A$2:$A$${nWorker}="${name}")*((${WSL}!$B$2:$B$${nWorker}="carrying")+(${WSL}!$B$2:$B$${nWorker}="traveling (empty)"))*${WSL}!$E$2:$E$${nWorker})/$B$1`);
      addFormula('fractionTimeIdle', stats.fractionTimeIdle, `SUMPRODUCT((${WSL}!$A$2:$A$${nWorker}="${name}")*(${WSL}!$B$2:$B$${nWorker}="idle")*${WSL}!$E$2:$E$${nWorker})/$B$1`);
      blank();
    } else if (t === 'Exit') {
      section(`${name}  (Exit)`);
      addFormula('objectsLeaving', stats.objectsLeaving, `COUNTIF(${IL}!B:B,"${name}")`);
      blank();
    } else if (t === 'DecisionPoint') {
      section(`${name}  (Decision Point)`);
      addFormula('objectsLeaving', stats.objectsLeaving, `COUNTIF(${IL}!B:B,"${name}")`);
      blank();
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for (const { row, col, f } of formulas) {
    const addr = XLSX.utils.encode_cell({ r: row, c: col });
    if (ws[addr]) ws[addr].f = f;
  }
  ws['!cols'] = [{ wch: 24 }, { wch: 40 }];
  return ws;
}

document.getElementById('itemLogExportBtn').addEventListener('click', () => {
  if (!lastRunModel || !lastRunResult) { alert('Run a simulation first.'); return; }
  const wb = XLSX.utils.book_new();

  // Inputs first, in exactly the template's layout, so this file can be edited and uploaded again
  const aboutRows = [['About this file'], ['Sheets Control, Processes, Flow, Phases, Schedule and Resources are the model inputs, in the same layout as the Excel template.'],
    ['To run a changed version: edit those sheets, save, and use "Import a filled-in Excel template" in the simulation tool.'],
    ['The other sheets (Model Reference, Item Activity Log, Rejected Arrivals, Worker State Log, Results (Detail)) are results from the run below and are ignored on import.'],
    [`Run: ${lastRunModel.control.numSimulations} simulation(s) of ${lastRunModel.control.timeUnits} ${state.timeUnitLabel}${lastRunModel.control.seed == null ? ', random seed' : ', seed ' + lastRunModel.control.seed}.`]];
  const aboutWs = XLSX.utils.aoa_to_sheet(aboutRows); aboutWs['!cols'] = [{ wch: 130 }];
  XLSX.utils.book_append_sheet(wb, aboutWs, 'About this file');
  const inputSheets = modelToSheets(lastRunModel);
  const inputWidths = { [SHEETS.control]: [26, 22, 90], [SHEETS.processes]: [11, 24, 16, 9, 9, 13, 12, 10, 12, 10, 12, 11, 11, 14, 11, 11, 22, 10, 12, 10, 26, 30], [SHEETS.flow]: [16, 16, 12, 11, 12, 30] };
  for (const nm of Object.values(SHEETS)) {
    const iws = XLSX.utils.aoa_to_sheet(inputSheets[nm]);
    if (inputWidths[nm]) iws['!cols'] = inputWidths[nm].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, iws, nm);
  }

  const referenceRows = buildModelReferenceExportRows(lastRunModel);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(referenceRows), 'Model Reference');

  const itemRows = buildItemActivityLogExportRows(lastRunResult, state.timeUnitLabel);
  const itemWs = XLSX.utils.json_to_sheet(itemRows);
  addItemLogHelperColumns(itemWs, itemRows.length, lastRunModel.control.timeUnits);
  XLSX.utils.book_append_sheet(wb, itemWs, 'Item Activity Log');

  const rejectionRows = buildRejectionLogExportRows(lastRunResult, state.timeUnitLabel);
  const rejectionSheetRows = rejectionRows.length > 0 ? rejectionRows : [{ 'Entrance': '(none)', 'Note': 'No arrivals were rejected in this run -- every entrance had room whenever an item arrived.' }];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rejectionSheetRows), 'Rejected Arrivals');

  const workerStateRows = buildWorkerStateLogExportRows(lastRunModel, lastRunResult, state.timeUnitLabel);
  const workerSheetRows = workerStateRows.length > 0 ? workerStateRows : [{ 'Worker': '(none)', 'Note': 'This model has no Worker Resource, so there is no worker state timeline to show.' }];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(workerSheetRows), 'Worker State Log');

  const resultsWs = buildResultsDetailSheet(lastRunModel, lastRunResult, itemRows, rejectionRows, workerStateRows);
  XLSX.utils.book_append_sheet(wb, resultsWs, 'Results (Detail)');
  if (lastComparison) appendComparisonSheets(wb, lastComparison);

  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`;
  XLSX.writeFile(wb, `warehouse-results_${stamp}.xlsx`);
});

document.getElementById('animPlayBtn').addEventListener('click', () => {
  if (!lastRunModel) return;
  animState.playing = !animState.playing;
  document.getElementById('animPlayBtn').textContent = animState.playing ? '⏸ Pause' : '▶ Play';
  if (animState.playing) {
    if (animState.simTime >= lastRunModel.control.timeUnits) animState.simTime = 0; // replay from the start if it already finished
    animState.lastWallTime = null;
    animState.rafId = requestAnimationFrame(animationFrame);
  } else if (animState.rafId) {
    cancelAnimationFrame(animState.rafId);
  }
});

document.getElementById('animStopBtn').addEventListener('click', () => {
  animState.playing = false;
  if (animState.rafId) cancelAnimationFrame(animState.rafId);
  document.getElementById('animPlayBtn').textContent = '▶ Play';
});

document.getElementById('animResetBtn').addEventListener('click', () => {
  animState.playing = false;
  animState.simTime = 0;
  resetPulseTracking();
  if (animState.rafId) cancelAnimationFrame(animState.rafId);
  document.getElementById('animPlayBtn').textContent = '▶ Play';
  if (lastRunModel) document.getElementById('animTimeLabel').textContent = `t = 0 / ${lastRunModel.control.timeUnits}`;
  renderWorkerMarkers(performance.now());
});

document.getElementById('animSpeed').addEventListener('input', (e) => {
  animState.speed = Number(e.target.value);
  document.getElementById('animSpeedLabel').textContent = `${animState.speed}/s`;
});

document.getElementById('runBtn').addEventListener('click', () => {
  const badSettings = settingsProblems();
  if (badSettings.length) {
    document.getElementById('modelCheck').innerHTML = '<p class="hint"><b>The run did not start.</b> Fix the run settings marked in red above.</p>';
    focusField(badSettings[0].field);
    scheduleStatus();
    return;
  }
  const model = buildModel();
  const runSignature = JSON.stringify(model);
  const { errors, warnings } = validateModel(model);
  renderModelCheck(errors, warnings);
  if (errors.length > 0) {
    document.getElementById('valueStream').innerHTML = '<p class="hint">Fix the Model Check issues above, then re-run.</p>';
    document.getElementById('results').innerHTML = '';
    document.getElementById('sanity').innerHTML = '';
    return;
  }
  // With a baseline, both runs share one seed so differences come from the
  // model changes, not from different random numbers.
  if (baseline && model.control.seed == null) model.control.seed = Math.floor(Math.random() * 2147483647);
  let result;
  try {
    result = runSimulations(model);
  } catch (err) {
    renderModelCheck([...errors, 'Engine error: ' + err.message], warnings);
    return;
  }
  lastSummary = summarizeResult(model, result, state.timeUnitLabel);
  lastRunSignature = runSignature;
  document.getElementById('modelCheck').innerHTML = '';
  runBaselineComparison(model);
  renderValueStream(model, result);
  renderResults(model, result);
  renderSanity(model, result);
  setupAnimation(model, result);
});

// ---------------------------------------------------------------------------
// Configure-rate modal
// ---------------------------------------------------------------------------
const modalOverlay = document.getElementById('modalOverlay');
const modalBox = document.getElementById('modalBox');
const DIST_PARAM_LABELS = { Fixed: ['Value'], Exp: ['Mean'], Nor: ['Mean', 'Std dev'], Uni: ['Min', 'Max'] };
const DEFAULT_PARAMS = { Fixed: [5], Exp: [5], Nor: [5, 1], Uni: [1, 10] };

function distParamsHtml(dist, params) {
  const labels = DIST_PARAM_LABELS[dist] || [];
  return labels.map((label, i) => `<div><label>${label}</label><input type="number" class="distParam" data-i="${i}" value="${params[i] ?? ''}" /></div>`).join('');
}

function openConfigModal(el) {
  let html = `<h3>Configure: ${el.name}</h3>`;
  if (el.type === 'Exit') {
    // Exit is an instant sink: nothing to configure
    modalBox.innerHTML = html + `
      <p class="hint"><b>Exit is an instant sink.</b> Items leave the moment they reach it, taking zero time, so there is no rate or quantity to set. The Exit is optional: a process can also simply end at a Buffer or Work Station.</p>
      <div id="modalActions"><button class="small" id="modalCancel">Close</button></div>`;
    modalOverlay.classList.add('open');
    document.getElementById('modalCancel').addEventListener('click', closeModal);
    return;
  }
  const modeField = el.type === 'Entrance' ? el.config.arrival : null;
  if (modeField && modeField.mode && modeField.mode !== 'distribution') {
    modalBox.innerHTML = html + `
      <p class="hint">This element uses <b>${modeField.mode}</b> mode (not a simple distribution), which isn't editable
      here yet. It was loaded from a model that uses this feature -- its current settings are preserved and will still
      be used when you run the simulation, but changing them currently requires editing the exported JSON directly.</p>
      <div id="modalActions"><button class="small" id="modalCancel">Close</button></div>`;
    modalOverlay.classList.add('open');
    document.getElementById('modalCancel').addEventListener('click', closeModal);
    return;
  }
  if (el.type === 'Entrance') {
    const spec = el.config.arrival.interarrival;
    const qty = el.config.arrival.numPerArrival;
    html += `
      <label>Interarrival distribution</label>
      <select id="distSelect">${['Fixed', 'Exp', 'Nor', 'Uni'].map((d) => `<option value="${d}" ${d === spec.dist ? 'selected' : ''}>${d}</option>`).join('')}</select>
      <div class="row2" id="paramFields">${distParamsHtml(spec.dist, spec.params)}</div>
      <label>Quantity per arrival</label>
      <input type="number" id="qtyInput" value="${qty}" min="1" step="1" />`;
  } else if (el.type === 'WorkStation') {
    const spec = el.config.workingTime;
    const hasWorker = state.connections.some((c) => c.to === el.id && state.elements.find((e) => e.id === c.from)?.type === 'WorkerResource');
    html += `
      <label>Working time distribution ${hasWorker ? '(used unless "follow worker\'s rate" is checked below)' : ''}</label>
      <select id="distSelect">${['Fixed', 'Exp', 'Nor', 'Uni'].map((d) => `<option value="${d}" ${d === spec.dist ? 'selected' : ''}>${d}</option>`).join('')}</select>
      <div class="row2" id="paramFields">${distParamsHtml(spec.dist, spec.params)}</div>`;
    if (hasWorker) {
      html += `<label><input type="checkbox" id="useWorkerRateInput" ${el.config.useWorkerRate ? 'checked' : ''} style="width:auto; margin-right:6px;" />Follow the connected worker's own rate instead</label>`;
      html += `<label><input type="checkbox" id="workerCarriesOutputInput" ${el.config.workerCarriesOutput ? 'checked' : ''} style="width:auto; margin-right:6px;" />Worker carries the finished output onward (same visit, immediately after finishing)</label>`;
    } else {
      html += `<p class="hint">Connect a Worker Resource to this station to unlock the option of following its rate, or having it carry the output onward.</p>`;
    }
    const wsDim = el.config.dimensions || { width: 1.4, depth: 0.9, height: 0.9 };
    html += `
      <label>Physical dimensions (meters -- drawn to scale on the canvas; doesn't affect the simulation)</label>
      <div class="row2">
        <div><label class="hint">Width</label><input type="number" id="dimWidthInput" value="${wsDim.width}" min="0.1" step="0.1" /></div>
        <div><label class="hint">Depth</label><input type="number" id="dimDepthInput" value="${wsDim.depth}" min="0.1" step="0.1" /></div>
      </div>
      <label class="hint">Height</label>
      <input type="number" id="dimHeightInput" value="${wsDim.height}" min="0.1" step="0.1" />`;
  } else if (el.type === 'WorkerResource') {
    const spec = el.config.serviceTime;
    const speedPerSec = perSecondFromNativeSpeed(el.config.speed, state.timeUnitLabel);
    const wrDim = el.config.dimensions || { width: 0.5, depth: 0.5, height: 1.7 };
    html += `
      <label>Number of workers in this pool</label>
      <input type="number" id="countInput" value="${el.config.count}" min="1" step="1" />
      <label>Walking speed (${state.unit}/second -- average human pace is ${defaultWalkingSpeedPerSecond(state.unit).toFixed(2)})</label>
      <input type="number" id="speedInput" value="${speedPerSec.toFixed(3)}" min="0.01" step="0.1" />
      <label>Service time distribution (used by any Work Station set to follow this worker's rate)</label>
      <select id="distSelect">${['Fixed', 'Exp', 'Nor', 'Uni'].map((d) => `<option value="${d}" ${d === spec.dist ? 'selected' : ''}>${d}</option>`).join('')}</select>
      <div class="row2" id="paramFields">${distParamsHtml(spec.dist, spec.params)}</div>
      <label>Carry capacity per trip (leave blank for no cap -- carries whatever the source buffer's batch size allows)</label>
      <input type="number" id="carryCapacityInput" value="${el.config.carryCapacity != null ? el.config.carryCapacity : ''}" min="1" step="1" placeholder="No cap" />
      <p class="hint">Each worker moves independently between the stations in its "Serves" priority list (set from the inspector, not here).</p>
      <label>Physical footprint (meters -- drawn to scale on the canvas; doesn't affect the simulation)</label>
      <div class="row2">
        <div><label class="hint">Width</label><input type="number" id="dimWidthInput" value="${wrDim.width}" min="0.1" step="0.1" /></div>
        <div><label class="hint">Depth</label><input type="number" id="dimDepthInput" value="${wrDim.depth}" min="0.1" step="0.1" /></div>
      </div>
      <label class="hint">Height</label>
      <input type="number" id="dimHeightInput" value="${wrDim.height}" min="0.1" step="0.1" />
      <p class="hint">Default values match a walking worker. Set larger dimensions (e.g. 1.2 x 2.2 x 2.0m) for equipment
        like a forklift or reach truck.</p>`;
  } else if (el.type === 'Buffer') {
    const isUnlimited = el.config.capacity === 'Unlimited';
    const dim = el.config.dimensions || { width: 1.3, depth: 1.1, height: 2.2, tierHeight: 0.7, numTiers: 3 };
    html += `
      <label><input type="checkbox" id="unlimitedInput" ${isUnlimited ? 'checked' : ''} style="width:auto; margin-right:6px;" />Unlimited capacity</label>
      <label>Capacity (if not unlimited)</label>
      <input type="number" id="capacityInput" value="${isUnlimited ? 100 : el.config.capacity}" min="1" step="1" ${isUnlimited ? 'disabled' : ''} />
      <label>Initial inventory</label>
      <input type="number" id="initialInput" value="${el.config.initial}" min="0" step="1" />
      <label><input type="checkbox" id="trackingInput" ${el.config.bufferTracking ? 'checked' : ''} style="width:auto; margin-right:6px;" />Track inventory over time (Buffer Tracking)</label>
      <label>Physical dimensions (meters -- drawn to scale on the canvas; doesn't affect the simulation)</label>
      <div class="row2">
        <div><label class="hint">Width</label><input type="number" id="dimWidthInput" value="${dim.width}" min="0.1" step="0.1" /></div>
        <div><label class="hint">Depth</label><input type="number" id="dimDepthInput" value="${dim.depth}" min="0.1" step="0.1" /></div>
      </div>
      <div class="row2">
        <div><label class="hint">Overall height</label><input type="number" id="dimHeightInput" value="${dim.height}" min="0.1" step="0.1" /></div>
        <div><label class="hint">Number of tiers</label><input type="number" id="dimNumTiersInput" value="${dim.numTiers}" min="1" step="1" /></div>
      </div>
      <label>Tier height (spacing between shelf levels)</label>
      <input type="number" id="dimTierHeightInput" value="${dim.tierHeight}" min="0.1" step="0.1" />`;
  } else if (el.type === 'Conveyor') {
    const isUnlimited = el.config.capacity === 'Unlimited';
    const spec = el.config.processingTime;
    const cvDim = el.config.dimensions || { width: 0.7, length: 1.6, height: 0.46 };
    html += `
      <label><input type="checkbox" id="unlimitedInput" ${isUnlimited ? 'checked' : ''} style="width:auto; margin-right:6px;" />Unlimited capacity (never backs up)</label>
      <label>Capacity (max items on the conveyor at once, if not unlimited)</label>
      <input type="number" id="capacityInput" value="${isUnlimited ? 5 : el.config.capacity}" min="1" step="1" ${isUnlimited ? 'disabled' : ''} />
      <label>Processing time per item (time to travel end-to-end)</label>
      <select id="distSelect">${['Fixed', 'Exp', 'Nor', 'Uni'].map((d) => `<option value="${d}" ${d === spec.dist ? 'selected' : ''}>${d}</option>`).join('')}</select>
      <div class="row2" id="paramFields">${distParamsHtml(spec.dist, spec.params)}</div>
      <p class="hint">Each item moves independently at its own pace, in FIFO order -- multiple items can be on the
        conveyor at once, each part-way through its own transit time.</p>
      <label>Physical dimensions (meters -- drawn to scale on the canvas; doesn't affect the simulation)</label>
      <div class="row2">
        <div><label class="hint">Width</label><input type="number" id="dimWidthInput" value="${cvDim.width}" min="0.1" step="0.1" /></div>
        <div><label class="hint">Visual length</label><input type="number" id="dimLengthInput" value="${cvDim.length}" min="0.1" step="0.1" /></div>
      </div>
      <label class="hint">Height</label>
      <input type="number" id="dimHeightInput" value="${cvDim.height}" min="0.1" step="0.1" />`;
  }
  if (['Buffer', 'WorkerResource', 'WorkStation', 'Conveyor', 'Entrance', 'Exit', 'DecisionPoint'].includes(el.type)) {
    const catalog = loadCatalog();
    const currentType = el.config.equipmentType || '';
    const optgroups = CATEGORIES.map((cat) => {
      const items = catalog.filter((c) => c.category === cat);
      if (items.length === 0) return '';
      const opts = items.map((c) => `<option value="${escapeAttr(c.name)}" ${c.name === currentType ? 'selected' : ''}>${escapeAttr(c.name)}</option>`).join('');
      return `<optgroup label="${cat}">${opts}</optgroup>`;
    }).join('');
    html += `
      <label>Equipment type (optional -- shown in the Model Reference export, doesn't affect the simulation)</label>
      <select id="equipmentTypeInput"><option value="" ${currentType === '' ? 'selected' : ''}>(not assigned)</option>${optgroups}</select>`;
  }
  html += `<div id="modalActions"><button class="secondary small" id="modalCancel">Cancel</button><button class="small" id="modalSave">Save</button></div>`;
  modalBox.innerHTML = html;
  modalOverlay.classList.add('open');

  const distSelect = document.getElementById('distSelect');
  if (distSelect) {
    distSelect.addEventListener('change', () => {
      document.getElementById('paramFields').innerHTML = distParamsHtml(distSelect.value, DEFAULT_PARAMS[distSelect.value] || []);
    });
  }
  const unlimitedInput = document.getElementById('unlimitedInput');
  if (unlimitedInput) {
    unlimitedInput.addEventListener('change', () => { document.getElementById('capacityInput').disabled = unlimitedInput.checked; });
  }

  document.getElementById('modalCancel').addEventListener('click', closeModal);
  document.getElementById('modalSave').addEventListener('click', () => {
    if (el.type === 'Entrance') {
      const dist = distSelect.value;
      const params = Array.from(document.querySelectorAll('.distParam')).map((i) => Number(i.value));
      const qty = Math.max(1, Math.round(Number(document.getElementById('qtyInput').value)));
      el.config.arrival = { mode: 'distribution', interarrival: { dist, params }, numPerArrival: qty };
    } else if (el.type === 'WorkStation') {
      const dist = distSelect.value;
      const params = Array.from(document.querySelectorAll('.distParam')).map((i) => Number(i.value));
      el.config.workingTime = { dist, params };
      const useWorkerRateInput = document.getElementById('useWorkerRateInput');
      if (useWorkerRateInput) el.config.useWorkerRate = useWorkerRateInput.checked;
      const workerCarriesOutputInput = document.getElementById('workerCarriesOutputInput');
      if (workerCarriesOutputInput) el.config.workerCarriesOutput = workerCarriesOutputInput.checked;
      el.config.dimensions = {
        width: Math.max(0.1, Number(document.getElementById('dimWidthInput').value) || 1.4),
        depth: Math.max(0.1, Number(document.getElementById('dimDepthInput').value) || 0.9),
        height: Math.max(0.1, Number(document.getElementById('dimHeightInput').value) || 0.9),
      };
    } else if (el.type === 'WorkerResource') {
      const dist = distSelect.value;
      const params = Array.from(document.querySelectorAll('.distParam')).map((i) => Number(i.value));
      el.config.count = Math.max(1, Math.round(Number(document.getElementById('countInput').value)));
      const enteredPerSecond = Math.max(0.001, Number(document.getElementById('speedInput').value));
      el.config.speed = nativeSpeedFromPerSecond(enteredPerSecond, state.timeUnitLabel);
      el.config.serviceTime = { dist, params };
      const carryCapVal = document.getElementById('carryCapacityInput').value.trim();
      el.config.carryCapacity = carryCapVal === '' ? null : Math.max(1, Math.round(Number(carryCapVal)));
      el.config.dimensions = {
        width: Math.max(0.1, Number(document.getElementById('dimWidthInput').value) || 0.5),
        depth: Math.max(0.1, Number(document.getElementById('dimDepthInput').value) || 0.5),
        height: Math.max(0.1, Number(document.getElementById('dimHeightInput').value) || 1.7),
      };
    } else if (el.type === 'Buffer') {
      const unlimited = document.getElementById('unlimitedInput').checked;
      el.config.capacity = unlimited ? 'Unlimited' : Math.max(1, Math.round(Number(document.getElementById('capacityInput').value)));
      el.config.initial = Math.max(0, Math.round(Number(document.getElementById('initialInput').value)));
      el.config.bufferTracking = document.getElementById('trackingInput').checked;
      el.config.dimensions = {
        width: Math.max(0.1, Number(document.getElementById('dimWidthInput').value) || 1.3),
        depth: Math.max(0.1, Number(document.getElementById('dimDepthInput').value) || 1.1),
        height: Math.max(0.1, Number(document.getElementById('dimHeightInput').value) || 2.2),
        tierHeight: Math.max(0.1, Number(document.getElementById('dimTierHeightInput').value) || 0.7),
        numTiers: Math.max(1, Math.round(Number(document.getElementById('dimNumTiersInput').value) || 3)),
      };
    } else if (el.type === 'Conveyor') {
      const dist = distSelect.value;
      const params = Array.from(document.querySelectorAll('.distParam')).map((i) => Number(i.value));
      const unlimited = document.getElementById('unlimitedInput').checked;
      el.config.capacity = unlimited ? 'Unlimited' : Math.max(1, Math.round(Number(document.getElementById('capacityInput').value)));
      el.config.processingTime = { dist, params };
      el.config.dimensions = {
        width: Math.max(0.1, Number(document.getElementById('dimWidthInput').value) || 0.7),
        length: Math.max(0.1, Number(document.getElementById('dimLengthInput').value) || 1.6),
        height: Math.max(0.1, Number(document.getElementById('dimHeightInput').value) || 0.46),
      };
    }
    const equipmentTypeInput = document.getElementById('equipmentTypeInput');
    if (equipmentTypeInput) el.config.equipmentType = equipmentTypeInput.value || null;
    closeModal();
  });
}
function closeModal() { modalOverlay.classList.remove('open'); modalBox.classList.remove('wide', 'help'); modalBox.innerHTML = ''; }


function renderCatalogListHtml(catalog) {
  return CATEGORIES.map((cat) => {
    const items = catalog.filter((e) => e.category === cat);
    const rows = items.map((e, i) => {
      const idx = catalog.indexOf(e);
      return `<div class="catalog-row">
        <div class="catalog-row-text"><b>${escapeAttr(e.name)}</b>${e.description ? `<span class="hint"> -- ${escapeAttr(e.description)}</span>` : ''}</div>
        <button class="secondary small" data-remove-idx="${idx}" title="Remove">&times;</button>
      </div>`;
    }).join('');
    return `<div class="catalog-category"><h4>${cat} <span class="hint">(${items.length})</span></h4>${rows || '<p class="hint">No entries in this category.</p>'}</div>`;
  }).join('');
}

function openEquipmentCatalogModal() {
  let catalog = loadCatalog();
  modalBox.innerHTML = `
    <h3>Equipment catalog</h3>
    <p class="hint">Add your own equipment, or remove anything you don't need. Each entry is mapped to a process element type.</p>
    <label>Category</label>
    <select id="newCatCategory">${CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}</select>
    <label>Name</label>
    <input type="text" id="newCatName" placeholder="e.g. Vertical carousel module" />
    <label>Description (optional)</label>
    <input type="text" id="newCatDesc" placeholder="What it does / looks like" />
    <label>Process element type (which one this creates when added from the palette)</label>
    <select id="newCatBaseType">
      <option value="Buffer">Buffer (storage)</option>
      <option value="WorkerResource">Worker Resource (moves/carries)</option>
      <option value="WorkStation">Work Station (fixed processing)</option>
      <option value="Conveyor">Conveyor (automatic transport)</option>
      <option value="DecisionPoint">Decision Point (routing)</option>
      <option value="Entrance">Entrance</option>
      <option value="Exit">Exit</option>
    </select>
    <div id="modalActions" style="justify-content:flex-start; margin-top:10px;">
      <button class="small" id="addCatEntryBtn">Add entry</button>
    </div>
    <hr style="margin:14px 0; border:none; border-top:1px solid var(--border);" />
    <div id="catalogList">${renderCatalogListHtml(catalog)}</div>
    <div id="modalActions">
      <button class="small" id="resetCatalogBtn" style="color:#a32d2d;">Reset to defaults</button>
      <button class="small" id="modalCancel">Close</button>
    </div>`;
  modalOverlay.classList.add('open');
  document.getElementById('modalCancel').addEventListener('click', closeModal);

  const refreshList = () => {
    document.getElementById('catalogList').innerHTML = renderCatalogListHtml(catalog);
    wireRemoveButtons();
  };
  const wireRemoveButtons = () => {
    document.querySelectorAll('[data-remove-idx]').forEach((btn) => btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeIdx);
      catalog = catalog.filter((_, i) => i !== idx);
      saveCatalog(catalog);
      refreshList();
      populateEquipmentSelect();
    }));
  };
  wireRemoveButtons();

  document.getElementById('addCatEntryBtn').addEventListener('click', () => {
    const name = document.getElementById('newCatName').value.trim();
    const description = document.getElementById('newCatDesc').value.trim();
    const category = document.getElementById('newCatCategory').value;
    const baseType = document.getElementById('newCatBaseType').value;
    if (!name) { alert('Enter a name for the new entry.'); return; }
    catalog = [...catalog, { category, name, description, baseType }];
    saveCatalog(catalog);
    document.getElementById('newCatName').value = '';
    document.getElementById('newCatDesc').value = '';
    refreshList();
    populateEquipmentSelect();
  });

  document.getElementById('resetCatalogBtn').addEventListener('click', () => {
    if (!confirm('Reset the catalog to its original defaults? Any equipment you\'ve added or removed will be lost.')) return;
    catalog = resetCatalog();
    refreshList();
    populateEquipmentSelect();
  });
}

document.getElementById('manageCatalogBtn').addEventListener('click', openEquipmentCatalogModal);
modalOverlay.addEventListener('click', (e) => { if (e.target === modalOverlay) closeModal(); });

// ---------------------------------------------------------------------------
// Load a test model onto the canvas for inspection/refinement
// ---------------------------------------------------------------------------
modelSelect.addEventListener('change', async () => {
  const path = modelSelect.value;
  if (!path) return;
  loadModelIntoCanvas(await fetchJsonAsset(path), `sample model "${modelSelect.options[modelSelect.selectedIndex].text}"`);
});

// Shared by the sample-model dropdown and the file/paste importers.
function loadModelIntoCanvas(model, sourceLabel) {
  const check = checkImportedModel(model);
  if (!check.ok) {
    document.getElementById('modelCheck').innerHTML = `<p class="hint"><b>Couldn't load ${escapeAttr(sourceLabel)}:</b></p><ul>${check.errors.slice(0, 10).map((m) => `<li class="err">${escapeAttr(m)}</li>`).join('')}</ul>`;
    return false;
  }
  clearUndoHistory();
  const converted = stateFromModel(model);
  setCurrentCloudItem(null);

  state.elements = converted.elements;
  state.connections = converted.connections;
  state.resources = converted.resources;
  state.selectedId = null;
  multiSel = new Set();
  state.modelName = (model.meta && model.meta.name) || null;
  state.timeUnitLabel = converted.timeUnitLabel;
  timeUnitLabelSelect.value = converted.timeUnitLabel;
  if (!state.pixelsPerUnit || state.scaleFromModel) {
    // no real calibration yet -- adopt the loaded model's grid convention so
    // Worker Resource travel distances (which depend on real positions) are
    // still meaningful; if the user already calibrated a real image, that
    // takes precedence and is left untouched
    state.pixelsPerUnit = converted.pixelsPerUnit;
    state.scaleFromModel = true; // a later import may replace it; a real Set-scale calibration never is
    state.cellSizeUnits = converted.cellSizeUnits;
    state.unit = converted.unit;
    unitSelect.value = converted.unit;
    cellSizeInput.value = converted.cellSizeUnits;
    scaleStatus.textContent = `Scale ${converted.pixelsPerUnit.toFixed(1)} px/${converted.unit} (from model)`;
  }

  const maxX = Math.max(200, ...converted.elements.map((e) => e.x + 100));
  const maxY = Math.max(200, ...converted.elements.map((e) => e.y + 100));
  ensureCanvasSize(maxX, maxY);

  if (model.control) {
    document.getElementById('timeUnits').value = model.control.timeUnits;
    document.getElementById('numSims').value = model.control.numSimulations;
    document.getElementById('seed').value = model.control.seed ?? '';
  }

  renderTray();
  render();
  inspector.innerHTML = '<p class="hint">Click an element on the canvas to edit it.</p>';
  document.getElementById('modelCheck').innerHTML = '<p class="hint">Loaded ' + escapeAttr(sourceLabel) + ' -- click Run simulation to test, or click an element to inspect/refine it.</p>';
  document.getElementById('valueStream').innerHTML = '<p class="hint">Run a simulation to see the flow summarized here first.</p>';
  document.getElementById('results').innerHTML = '<p class="hint">Run the simulation to see results here.</p>';
  document.getElementById('sanity').innerHTML = '';
  lastRunSignature = null;
  cleanSignature = JSON.stringify(buildModel());
  scheduleStatus();
  return true;
}


// ---------------------------------------------------------------------------
// Export current canvas state as a full, runnable model JSON
// ---------------------------------------------------------------------------
exportBtn.addEventListener('click', () => {
  jsonOut.style.display = 'block';
  jsonOut.value = JSON.stringify(buildModel(), null, 2);
});

// ---------------------------------------------------------------------------
// Import / download model JSON
// ---------------------------------------------------------------------------
function loadModelFromText(text, label) {
  let model;
  try { model = modelFromAnyJson(JSON.parse(text)); }
  catch (e) {
    document.getElementById('modelCheck').innerHTML = `<p class="hint"><b>Couldn't load ${escapeAttr(label)}:</b> not valid JSON (${escapeAttr(e.message)}).</p>`;
    return false;
  }
  return loadModelIntoCanvas(model, label);
}
document.getElementById('importModelInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  const ok = loadModelFromText(await file.text(), `file "${file.name}"`);
  ev.target.value = ''; // allow re-importing the same file
  modelSelect.value = '';
  if (ok && document.getElementById('xlsxRunAfter').checked) document.getElementById('runBtn').click();
});
const pasteBox = document.getElementById('pasteJson');
function loadPasted(thenRun) {
  if (!pasteBox.value.trim()) {
    document.getElementById('modelCheck').innerHTML = '<p class="hint">Paste a model\'s JSON into the box first.</p>';
    return;
  }
  if (loadModelFromText(pasteBox.value, 'pasted JSON')) {
    modelSelect.value = '';
    if (thenRun) document.getElementById('runBtn').click();
  }
}
document.getElementById('pasteLoadBtn').addEventListener('click', () => loadPasted(false));
document.getElementById('pasteRunBtn').addEventListener('click', () => loadPasted(true));
document.getElementById('downloadJsonBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(buildModel(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'warehouse-model.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------------------------------------------------------------------------
// Excel template import, results workbook button, layout picture
// ---------------------------------------------------------------------------
function workbookToSheets(wb) {
  const out = {};
  for (const n of wb.SheetNames) out[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', blankrows: true });
  return out;
}
document.getElementById('importXlsxInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  const box = document.getElementById('modelCheck');
  try {
    if (typeof XLSX === 'undefined') throw new Error('the Excel reader did not load (it is fetched from the internet when the page opens)');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const res = modelFromSheets(workbookToSheets(wb));
    if (!res.ok) {
      box.innerHTML = `<p class="hint"><b>Couldn't use "${escapeAttr(file.name)}" -- nothing on the canvas was changed.</b> Fix these in the workbook and upload it again:</p><ul>${res.errors.slice(0, 15).map((m) => `<li class="err">${escapeAttr(m)}</li>`).join('')}</ul>${res.errors.length > 15 ? `<p class="hint">...and ${res.errors.length - 15} more.</p>` : ''}`;
    } else if (loadModelIntoCanvas(res.model, `workbook "${file.name}"`)) {
      modelSelect.value = '';
      if (res.warnings.length) box.innerHTML += `<ul>${res.warnings.map((m) => `<li>${escapeAttr(m)}</li>`).join('')}</ul>`;
      if (document.getElementById('xlsxRunAfter').checked) document.getElementById('runBtn').click();
    }
  } catch (err) {
    box.innerHTML = `<p class="hint"><b>Couldn't read "${escapeAttr(file.name)}":</b> ${escapeAttr(err.message)}</p>`;
  }
  ev.target.value = '';
});
document.getElementById('xlsxResultsBtn').addEventListener('click', () => document.getElementById('itemLogExportBtn').click());

function pictureSource() {
  const hasRun = lastRunModel && lastRunResult;
  const model = hasRun ? lastRunModel : buildModel();
  if (!model.elements || model.elements.length === 0) return null;
  return { svg: buildLayoutSvg(model, hasRun ? lastRunResult : null), name: ((model.meta && model.meta.name) || 'warehouse').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase(), hasRun };
}
function saveBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
document.getElementById('pictureSvgBtn').addEventListener('click', () => {
  const p = pictureSource();
  if (!p) { alert('Place at least one element on the canvas first.'); return; }
  saveBlob(new Blob([p.svg], { type: 'image/svg+xml' }), `${p.name}-layout.svg`);
  document.getElementById('pictureNote').textContent = p.hasRun ? 'Saved the layout picture with the last run\'s numbers.' : 'Saved the layout only -- run the simulation first to include numbers.';
});
document.getElementById('picturePngBtn').addEventListener('click', () => {
  const p = pictureSource();
  if (!p) { alert('Place at least one element on the canvas first.'); return; }
  const m = p.svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const w = Number(m[1]); const h = Number(m[2]); const scale = 2;
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas'); cv.width = w * scale; cv.height = h * scale;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height);
    cv.toBlob((b) => saveBlob(b, `${p.name}-layout.png`), 'image/png');
    document.getElementById('pictureNote').textContent = p.hasRun ? 'Saved the layout picture with the last run\'s numbers.' : 'Saved the layout only -- run the simulation first to include numbers.';
  };
  img.onerror = () => alert('The browser could not turn the picture into a PNG. Use the SVG button instead.');
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.svg);
});

// ---------------------------------------------------------------------------
// Custom hover tooltip for [data-explain] elements -- instant, not subject
// to the ~1s delay native browser title tooltips have (a very plausible
// reason they can seem "not working" in normal use)
// ---------------------------------------------------------------------------
const statTooltip = document.getElementById('statTooltip');
document.addEventListener('mouseover', (e) => {
  const target = e.target.closest('[data-explain]');
  if (!target) return;
  statTooltip.textContent = target.dataset.explain;
  statTooltip.style.display = 'block';
});
document.addEventListener('mousemove', (e) => {
  if (statTooltip.style.display !== 'block') return;
  const pad = 14;
  let left = e.clientX + pad, top = e.clientY + pad;
  const maxLeft = window.innerWidth - statTooltip.offsetWidth - 10;
  const maxTop = window.innerHeight - statTooltip.offsetHeight - 10;
  if (left > maxLeft) left = e.clientX - statTooltip.offsetWidth - pad;
  if (top > maxTop) top = e.clientY - statTooltip.offsetHeight - pad;
  statTooltip.style.left = left + 'px';
  statTooltip.style.top = top + 'px';
});
document.addEventListener('mouseout', (e) => {
  const target = e.target.closest('[data-explain]');
  if (!target) return;
  // only hide if we're not moving to another point still inside the same tooltip target
  if (e.relatedTarget && target.contains(e.relatedTarget)) return;
  statTooltip.style.display = 'none';
});

// ---------------------------------------------------------------------------
// Value Stream Map panel: its own zoom, collapse, and Excel export
// ---------------------------------------------------------------------------
let vsmZoomLevel = 1;
function applyVsmZoom() {
  const wrap = document.getElementById('vsmZoomWrap');
  wrap.style.transform = `scale(${vsmZoomLevel})`;
  document.getElementById('vsmZoomLabel').textContent = Math.round(vsmZoomLevel * 100) + '%';
}
document.getElementById('vsmZoomInBtn').addEventListener('click', () => { vsmZoomLevel = Math.min(3, vsmZoomLevel + 0.1); applyVsmZoom(); });
document.getElementById('vsmZoomOutBtn').addEventListener('click', () => { vsmZoomLevel = Math.max(0.3, vsmZoomLevel - 0.1); applyVsmZoom(); });
document.getElementById('vsmZoomResetBtn').addEventListener('click', () => { vsmZoomLevel = 1; applyVsmZoom(); });

document.getElementById('vsmCollapseBtn').addEventListener('click', () => {
  const panel = document.getElementById('vsmPanel');
  const btn = document.getElementById('vsmCollapseBtn');
  const collapsed = panel.classList.toggle('collapsed');
  btn.textContent = collapsed ? 'Show' : 'Hide';
});

document.getElementById('vsmExportBtn').addEventListener('click', () => {
  if (!lastRunModel || !lastRunResult) { alert('Run a simulation first.'); return; }
  const rows = buildVsmExportRows(lastRunModel, lastRunResult, state.timeUnitLabel);
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Value Stream Map');
  XLSX.writeFile(wb, 'value-stream-map.xlsx');
});

// ---------------------------------------------------------------------------
// Start with a blank canvas -- the app is fully usable without any upload
// ---------------------------------------------------------------------------
state.imgWidth = 900;
state.imgHeight = 600;
buildStageDom();
render();

// ===========================================================================
// Sample models: embedded in the standalone file, fetched when hosted
// ===========================================================================
async function fetchJsonAsset(path) {
  const embedded = window.__EMBEDDED_MODELS__;
  if (embedded && embedded[path]) return JSON.parse(JSON.stringify(embedded[path]));
  const res = await fetch(path);
  if (!res.ok) throw new Error(`could not load ${path}`);
  return res.json();
}

function fileStamp() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}-${p(now.getMinutes())}-${p(now.getSeconds())}`;
}
function safeFileName(s) {
  return (s || 'warehouse').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'warehouse';
}
function downloadJson(obj, filename) {
  saveBlob(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), filename);
}

// ===========================================================================
// Baseline vs scenario comparison
// The baseline is any model (from the canvas, a .json/.xlsx file, or the
// cloud). Every run re-runs the baseline under the same settings and seed as
// the scenario, so the differences shown come from the model changes alone.
// ===========================================================================
const BASELINE_KEY = 'wsim.baseline.v1';
let baseline = null; // { model, label, setAt }
try {
  const saved = JSON.parse(localStorage.getItem(BASELINE_KEY) || 'null');
  if (saved && saved.model && checkImportedModel(saved.model).ok) baseline = saved;
} catch { /* no saved baseline */ }

function showCompareMessage(html) {
  document.getElementById('compareOut').innerHTML = `<p class="hint">${html}</p>`;
  document.getElementById('compareExportBtns').style.display = 'none';
}

function renderBaselineStatus() {
  const status = document.getElementById('baselineStatus');
  document.getElementById('baselineClearBtn').style.display = baseline ? '' : 'none';
  if (!baseline) { status.innerHTML = 'No baseline set. Set one to see how each change performs against it.'; return; }
  const when = new Date(baseline.setAt).toLocaleString();
  status.innerHTML = `<b>Baseline:</b> ${escapeAttr(baseline.label)} <span class="hint">(set ${escapeAttr(when)}, ${baseline.model.elements.length} elements)</span>`;
}

function setBaseline(model, label) {
  const check = checkImportedModel(model);
  if (!check.ok) { showCompareMessage(`<b>Couldn't use ${escapeAttr(label)} as the baseline:</b> ${check.errors.slice(0, 3).map(escapeAttr).join('; ')}`); return false; }
  baseline = { model: JSON.parse(JSON.stringify(model)), label, setAt: new Date().toISOString() };
  try { localStorage.setItem(BASELINE_KEY, JSON.stringify(baseline)); } catch { /* too large to remember across visits; kept for this session */ }
  lastComparison = null; lastBaselineRun = null;
  renderBaselineStatus();
  scheduleStatus();
  showCompareMessage('Baseline set. Change the model on the canvas (or load a scenario), then click <b>Run simulation</b> to compare.');
  return true;
}

function clearBaseline() {
  baseline = null; lastComparison = null; lastBaselineRun = null;
  try { localStorage.removeItem(BASELINE_KEY); } catch { /* ignore */ }
  renderBaselineStatus();
  showCompareMessage('');
  scheduleStatus();
}

function runBaselineComparison(model) {
  lastComparison = null; lastBaselineRun = null;
  if (!baseline) return;
  const bm = baselineUnderScenarioSettings(baseline.model, model.control);
  const { errors } = validateModel(bm);
  if (errors.length) { showCompareMessage(`<b>The baseline could not be run:</b> ${errors.slice(0, 3).map(escapeAttr).join('; ')}`); return; }
  try {
    const baseSummary = summarizeResult(bm, runSimulations(bm), state.timeUnitLabel);
    lastComparison = compareSummaries(baseSummary, lastSummary);
    lastBaselineRun = bm;
  } catch (err) {
    showCompareMessage(`<b>The baseline could not be run:</b> ${escapeAttr(err.message)}`);
    return;
  }
  renderComparison();
}

const fmtKpi = (v, pct) => (v == null ? '—' : pct ? `${(v * 100).toFixed(1)}%` : fmt(v));
function fmtChange(r, pct) {
  if (r.delta == null) return '—';
  if (r.verdict === 'same') return 'no change';
  const sign = r.delta > 0 ? '+' : '';
  if (pct) return `${sign}${(r.delta * 100).toFixed(1)} pts`;
  return `${sign}${fmt(r.delta)}${r.pctChange != null ? ` (${sign}${(r.pctChange * 100).toFixed(1)}%)` : ''}`;
}

function renderComparison() {
  const cmp = lastComparison;
  if (!cmp) return;
  const c = cmp.control;
  let html = `<p class="hint">Scenario${cmp.scenarioName ? ` <b>${escapeAttr(cmp.scenarioName)}</b>` : ''} vs baseline: `
    + `<span class="chg better">${cmp.counts.better} better</span>, <span class="chg worse">${cmp.counts.worse} worse</span> on the headline numbers. `
    + `Both ran ${c.numSimulations} simulation(s) of ${c.timeUnits} ${escapeAttr(state.timeUnitLabel)} with seed ${c.seed}.</p>`;
  html += '<table class="compare"><thead><tr><th>Headline</th><th>Baseline</th><th>Scenario</th><th>Change</th></tr></thead><tbody>';
  for (const r of cmp.headline) {
    html += `<tr><td>${escapeAttr(r.label)}</td><td>${fmtKpi(r.baseline, r.pct)}</td><td>${fmtKpi(r.scenario, r.pct)}</td><td class="chg ${r.verdict}">${fmtChange(r, r.pct)}</td></tr>`;
  }
  html += '</tbody></table>';
  html += '<p class="hint">Green = better, red = worse, brown = changed (neither good nor bad by itself, e.g. utilisation).</p>';

  const changed = cmp.elements.filter((r) => r.verdict !== 'same' && r.verdict !== 'n/a');
  const oneSided = [...new Set(cmp.elements.filter((r) => r.presence !== 'both').map((r) => `${r.element} (${r.presence})`))];
  html += `<details><summary class="hint" style="cursor:pointer;">Per-element changes (${changed.length} of ${cmp.elements.length} numbers changed)</summary>`;
  if (oneSided.length) html += `<p class="hint">Not in both models: ${oneSided.map(escapeAttr).join(', ')}</p>`;
  if (changed.length) {
    html += '<table class="compare"><thead><tr><th>Element / stat</th><th>Base</th><th>Scen.</th><th>Change</th></tr></thead><tbody>';
    for (const r of changed) {
      html += `<tr><td>${escapeAttr(r.element)}<br><span class="hint">${escapeAttr(r.stat)}</span></td><td>${fmtKpi(r.baseline)}</td><td>${fmtKpi(r.scenario)}</td><td class="chg ${r.verdict}">${fmtChange(r)}</td></tr>`;
    }
    html += '</tbody></table>';
  }
  html += '</details>';
  document.getElementById('compareOut').innerHTML = html;
  document.getElementById('compareExportBtns').style.display = '';
}

function appendComparisonSheets(wb, cmp) {
  const rows = comparisonToRows(cmp);
  const about = [['Baseline vs scenario comparison'],
    [`Baseline: ${baseline ? baseline.label : cmp.baselineName || '(unnamed)'}`],
    [`Scenario: ${cmp.scenarioName || 'model on the canvas'}`],
    [`Both runs: ${cmp.control.numSimulations} simulation(s) of ${cmp.control.timeUnits} ${cmp.timeUnitLabel}, seed ${cmp.control.seed} (same random numbers, so differences come from the model changes).`],
    ['Verdict: better / worse follow the direction that is good for each number; "changed" means the number moved but is neither good nor bad by itself.']];
  const aboutWs = XLSX.utils.aoa_to_sheet(about); aboutWs['!cols'] = [{ wch: 120 }];
  XLSX.utils.book_append_sheet(wb, aboutWs, 'Comparison - About');
  const kpiWs = XLSX.utils.json_to_sheet(rows.headline); kpiWs['!cols'] = [{ wch: 44 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, kpiWs, 'Comparison - Headline');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.detail.length ? rows.detail : [{ Note: 'No per-element numbers.' }]), 'Comparison - Detail');
  if (rows.resources.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.resources), 'Comparison - Resources');
}

function requireXlsx() {
  if (typeof XLSX !== 'undefined') return true;
  alert('The Excel library did not load. When using the hosted app it is fetched from the internet; check your connection and reload.');
  return false;
}

document.getElementById('baselineFromCanvasBtn').addEventListener('click', () => {
  const model = buildModel();
  if (!model.elements.length) { showCompareMessage('The canvas is empty -- load or build a model first.'); return; }
  const name = state.modelName || (currentCloudItem && currentCloudItem.name) || 'model on the canvas';
  setBaseline(model, `${name} (captured ${new Date().toLocaleTimeString()})`);
});
document.getElementById('baselineClearBtn').addEventListener('click', clearBaseline);
document.getElementById('baselineFileInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    if (/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
      if (!requireXlsx()) return;
      const res = modelFromSheets(workbookToSheets(XLSX.read(await file.arrayBuffer(), { type: 'array' })));
      if (!res.ok) { showCompareMessage(`<b>Couldn't use "${escapeAttr(file.name)}":</b> ${res.errors.slice(0, 5).map(escapeAttr).join('; ')}`); return; }
      setBaseline(res.model, `file "${file.name}"`);
    } else {
      setBaseline(modelFromAnyJson(JSON.parse(await file.text())), `file "${file.name}"`);
    }
  } catch (err) {
    showCompareMessage(`<b>Couldn't read "${escapeAttr(file.name)}":</b> ${escapeAttr(err.message)}`);
  }
});
document.getElementById('compareXlsxBtn').addEventListener('click', () => {
  if (!lastComparison || !requireXlsx()) return;
  const wb = XLSX.utils.book_new();
  appendComparisonSheets(wb, lastComparison);
  XLSX.writeFile(wb, `warehouse-comparison_${fileStamp()}.xlsx`);
});
document.getElementById('compareJsonBtn').addEventListener('click', () => {
  if (!lastComparison) return;
  downloadJson(buildResultsFile(lastRunModel, lastSummary, lastComparison, lastBaselineRun), `warehouse-comparison_${fileStamp()}.json`);
});
document.getElementById('downloadResultsJsonBtn').addEventListener('click', () => {
  if (!lastRunModel || !lastSummary) { alert('Run a simulation first.'); return; }
  downloadJson(buildResultsFile(lastRunModel, lastSummary, lastComparison, lastBaselineRun), `warehouse-results_${fileStamp()}.json`);
});
renderBaselineStatus();

// ===========================================================================
// Cloud: optional account + saved models. Only shown when the page is served
// by server.js; the standalone file and plain static hosting skip it.
// ===========================================================================
let cloud = { available: false, user: null, registration: true, items: [] };
let currentCloudItem = null; // { id, name } of the cloud model now on the canvas

// Hosted on a static site (e.g. GitHub Pages): config.js names a Google OAuth
// client and a Google Apps Script that stores models in the owner's Drive.
const WCFG = window.WSIM_CONFIG || {};
const GOOGLE_MODE = !!(WCFG.googleClientId && WCFG.storageUrl) && !window.__STANDALONE__ && location.protocol !== 'file:';
const GTOKEN_KEY = 'wsim.gtoken.v1';
let gToken = null; // { token, exp (seconds), email }

function jwtPayload(token) {
  const part = String(token).split('.')[1] || '';
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4);
  return JSON.parse(decodeURIComponent(Array.from(atob(b64), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')));
}
const gTokenValid = (t) => !!(t && t.token && t.exp * 1000 > Date.now() + 30000);

function googleSignedOut(message) {
  gToken = null;
  try { sessionStorage.removeItem(GTOKEN_KEY); } catch { /* storage blocked */ }
  if (cloud.user) { cloud.user = null; renderAccount(); }
  if (message) showSignIn(message);
}

async function googleApi(method, path, body) {
  let req;
  const m = path.match(/^\/api\/models\/([^/]+)$/);
  if (path === '/api/models') req = method === 'GET' ? { action: 'list' } : { ...(body || {}), action: 'create' };
  else if (m) req = { ...(body || {}), action: method === 'GET' ? 'get' : method === 'PUT' ? 'update' : 'delete', id: decodeURIComponent(m[1]) };
  else if (path === '/api/auth/me') req = { action: 'me' };
  else throw new Error('That is not available in this version.');
  if (!gTokenValid(gToken)) {
    googleSignedOut('Your sign-in has expired (it lasts about an hour). Please sign in again.');
    throw new Error('Please sign in again, then retry.');
  }
  req.idToken = gToken.token;
  let res;
  // A plain-text body keeps this a "simple" request, which Apps Script accepts from any site.
  try { res = await fetch(WCFG.storageUrl, { method: 'POST', body: JSON.stringify(req), redirect: 'follow' }); } catch { throw new Error("Couldn't reach the cloud storage. Check your internet connection and try again."); }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!data) throw new Error(`The cloud storage answered ${res.status}. Ask the site owner to check the storage script is deployed for "Anyone".`);
  if (!data.ok) {
    if (data.status === 401) googleSignedOut();
    throw new Error(data.error || 'The cloud storage refused that request.');
  }
  return data.data;
}

let gsiLoading = null;
function loadGoogleSignIn() {
  if (!gsiLoading) {
    gsiLoading = new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = 'https://accounts.google.com/gsi/client';
      sc.async = true;
      sc.onload = () => {
        window.google.accounts.id.initialize({ client_id: WCFG.googleClientId, callback: onGoogleCredential, auto_select: false, cancel_on_tap_outside: true });
        resolve();
      };
      sc.onerror = () => { gsiLoading = null; reject(new Error("Couldn't load Google sign-in. Check your internet connection.")); };
      document.head.appendChild(sc);
    });
  }
  return gsiLoading;
}

async function onGoogleCredential(resp) {
  const err = document.getElementById('authErr');
  try {
    const p = jwtPayload(resp.credential);
    gToken = { token: resp.credential, exp: Number(p.exp) || 0, email: String(p.email || '') };
    const me = await googleApi('GET', '/api/auth/me'); // also checks the tester list
    try { sessionStorage.setItem(GTOKEN_KEY, JSON.stringify(gToken)); } catch { /* storage blocked */ }
    cloud.user = me.username || gToken.email;
    closeModal();
    renderAccount();
  } catch (e) {
    gToken = null;
    if (err) err.textContent = e.message;
  }
}

function showGoogleSignIn(message) {
  openSmallModal(`<h3>Sign in with Google <span class="test-tag">TEST</span></h3>
    ${message ? `<p class="err">${escapeAttr(message)}</p>` : ''}
    <p class="hint"><b>Online accounts are being tested and are not live yet.</b> Saved models may be deleted while testing.</p>
    <p class="hint">Sign in to save your models in the cloud and open them from any computer. Any Google account works. You can still use everything without signing in and save files to your computer instead.</p>
    <div id="gsiButton" style="min-height:44px; margin: 10px 0;"><span class="hint">Loading Google sign-in&hellip;</span></div>
    <div id="authErr" class="err"></div>
    <p class="hint"><b>Experimental test version.</b> Saved models are kept in the site owner's Google Drive: only you can open yours in this app, but the site owner can see them. Don't save confidential data, and keep your own copies of important models.</p>
    <div id="modalActions"><button class="secondary" id="modalCancel">Cancel</button></div>`);
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  loadGoogleSignIn().then(() => {
    const el = document.getElementById('gsiButton');
    if (!el) return;
    el.innerHTML = '';
    window.google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular' });
  }).catch((e) => {
    const el = document.getElementById('authErr');
    if (el) el.textContent = e.message;
  });
}

async function api(method, path, body) {
  if (GOOGLE_MODE) {
    const data = await googleApi(method, path, body);
    if ((method === 'POST' || method === 'PUT') && path.startsWith('/api/models')) markSaved();
    return data;
  }
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
    opts.headers['X-Requested-With'] = 'warehouse-sim';
    opts.body = JSON.stringify(body || {});
  }
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    if (res.status === 401 && cloud.user && path.startsWith('/api/models')) { cloud.user = null; renderAccount(); }
    throw new Error((data && data.error) || `The server answered ${res.status}.`);
  }
  if ((method === 'POST' || method === 'PUT') && path.startsWith('/api/models')) markSaved();
  return data;
}

function setCurrentCloudItem(item) {
  currentCloudItem = item;
  const el = document.getElementById('cloudCurrent');
  if (!el) return;
  el.innerHTML = item
    ? `On the canvas: <b>${escapeAttr(item.name)}</b>. <i>Save</i> updates it; <i>Save as new</i> keeps it and makes a copy.`
    : 'The canvas is not saved in the cloud yet.';
  renderCloudList();
}

function openSmallModal(html) {
  modalBox.innerHTML = html;
  modalOverlay.classList.add('open');
  const first = modalBox.querySelector('input');
  if (first) first.focus();
}

function renderAccount() {
  const signedIn = !!cloud.user;
  document.getElementById('accountName').textContent = signedIn ? `Signed in as ${cloud.user}` : '';
  document.getElementById('signInBtn').style.display = signedIn ? 'none' : '';
  document.getElementById('signOutBtn').style.display = signedIn ? '' : 'none';
  document.getElementById('cloudSignedIn').style.display = signedIn ? '' : 'none';
  document.getElementById('cloudSignedOut').style.display = signedIn ? 'none' : '';
  if (signedIn) refreshCloudList(); else { cloud.items = []; setCurrentCloudItem(null); }
}

function showSignIn(message) {
  if (GOOGLE_MODE) { showGoogleSignIn(typeof message === 'string' ? message : ''); return; }
  openSmallModal(`<h3>Sign in</h3>
    <p class="hint">Your models are kept on this server under your account. Without an account you can still use everything and save files to your computer.</p>
    <label>Username <input id="authUser" autocomplete="username" maxlength="64" /></label>
    <label>Password <input id="authPass" type="password" autocomplete="current-password" maxlength="200" /></label>
    <div id="authErr" class="err"></div>
    <div id="modalActions">
      <button class="secondary" id="modalCancel">Cancel</button>
      ${cloud.registration ? '<button class="secondary" id="authRegister">Create account</button>' : ''}
      <button id="authLogin">Sign in</button>
    </div>
    ${cloud.registration ? '<p class="hint">New here? Choose a username and a password of at least 8 characters, then click Create account.</p>' : ''}`);
  const go = async (path) => {
    const username = document.getElementById('authUser').value.trim();
    const password = document.getElementById('authPass').value;
    const err = document.getElementById('authErr');
    err.textContent = '';
    try {
      const r = await api('POST', path, { username, password });
      cloud.user = r.username;
      closeModal();
      renderAccount();
    } catch (e) { err.textContent = e.message; }
  };
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  document.getElementById('authLogin').addEventListener('click', () => go('/api/auth/login'));
  const reg = document.getElementById('authRegister');
  if (reg) reg.addEventListener('click', () => go('/api/auth/register'));
  document.getElementById('authPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') go('/api/auth/login'); });
}

async function refreshCloudList() {
  const list = document.getElementById('cloudList');
  try {
    cloud.items = (await api('GET', '/api/models')).items;
    renderCloudList();
  } catch (e) {
    list.innerHTML = `<p class="hint">Couldn't load your cloud models: ${escapeAttr(e.message)}</p>`;
  }
}

function renderCloudList() {
  const list = document.getElementById('cloudList');
  if (!list || !cloud.user) return;
  if (!cloud.items.length) { list.innerHTML = '<p class="hint">No cloud models yet. Click <b>Save</b> to keep the canvas here.</p>'; return; }
  list.innerHTML = cloud.items.map((it) => `<div class="cloud-item${currentCloudItem && currentCloudItem.id === it.id ? ' current' : ''}">
      <div><b>${escapeAttr(it.name)}</b></div>
      <div class="meta">${it.elementCount} elements &middot; updated ${escapeAttr(new Date(it.updatedAt).toLocaleString())}</div>
      ${it.notes ? `<div class="meta">${escapeAttr(it.notes)}</div>` : ''}
      <div class="acts">
        <button class="secondary" data-cloud-open="${it.id}">Open</button>
        <button class="secondary" data-cloud-baseline="${it.id}">Use as baseline</button>
        <button class="secondary" data-cloud-rename="${it.id}">Rename</button>
        <button class="secondary" data-cloud-delete="${it.id}" style="color:#a32d2d;">Delete</button>
      </div></div>`).join('');
  const find = (id) => cloud.items.find((x) => x.id === id);
  list.querySelectorAll('[data-cloud-open]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const it = await api('GET', `/api/models/${b.dataset.cloudOpen}`);
      if (loadModelIntoCanvas(it.model, `cloud model "${it.name}"`)) { modelSelect.value = ''; setCurrentCloudItem({ id: it.id, name: it.name }); }
    } catch (e) { alert(`Couldn't open it: ${e.message}`); }
  }));
  list.querySelectorAll('[data-cloud-baseline]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const it = await api('GET', `/api/models/${b.dataset.cloudBaseline}`);
      setBaseline(it.model, `cloud model "${it.name}"`);
    } catch (e) { alert(`Couldn't load it: ${e.message}`); }
  }));
  list.querySelectorAll('[data-cloud-rename]').forEach((b) => b.addEventListener('click', () => {
    const it = find(b.dataset.cloudRename);
    if (it) showNameDialog('Rename cloud model', it.name, it.notes, async (name, notes) => {
      await api('PUT', `/api/models/${it.id}`, { name, notes });
      if (currentCloudItem && currentCloudItem.id === it.id) currentCloudItem.name = name;
      await refreshCloudList();
      setCurrentCloudItem(currentCloudItem);
    });
  }));
  list.querySelectorAll('[data-cloud-delete]').forEach((b) => b.addEventListener('click', async () => {
    const it = find(b.dataset.cloudDelete);
    if (!it || !confirm(`Delete "${it.name}" from the cloud? This cannot be undone.`)) return;
    try {
      await api('DELETE', `/api/models/${it.id}`);
      if (currentCloudItem && currentCloudItem.id === it.id) currentCloudItem = null;
      await refreshCloudList();
      setCurrentCloudItem(currentCloudItem);
    } catch (e) { alert(`Couldn't delete it: ${e.message}`); }
  }));
}

function showNameDialog(title, name, notes, onSave) {
  openSmallModal(`<h3>${escapeAttr(title)}</h3>
    <label>Name <input id="cloudName" maxlength="120" value="${escapeAttr(name || '')}" placeholder="e.g. Dock A - baseline" /></label>
    <label>Notes (optional) <input id="cloudNotes" maxlength="2000" value="${escapeAttr(notes || '')}" placeholder="what changed, who it is for" /></label>
    <div id="nameErr" class="err"></div>
    <div id="modalActions"><button class="secondary" id="modalCancel">Cancel</button><button id="nameSave">Save</button></div>`);
  const save = async () => {
    const n = document.getElementById('cloudName').value.trim();
    if (!n) { document.getElementById('nameErr').textContent = 'Please give it a name.'; return; }
    try { await onSave(n, document.getElementById('cloudNotes').value); closeModal(); }
    catch (e) { document.getElementById('nameErr').textContent = e.message; }
  };
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  document.getElementById('nameSave').addEventListener('click', save);
  document.getElementById('cloudName').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
}

function saveAsNewCloud() {
  const model = buildModel();
  if (!model.elements.length) { alert('The canvas is empty -- nothing to save.'); return; }
  showNameDialog('Save to the cloud', state.modelName || (currentCloudItem && `${currentCloudItem.name} (copy)`) || '', '', async (name, notes) => {
    const it = await api('POST', '/api/models', { name, notes, model });
    await refreshCloudList();
    setCurrentCloudItem({ id: it.id, name: it.name });
  });
}

document.getElementById('cloudSaveBtn').addEventListener('click', async () => {
  if (!currentCloudItem) { saveAsNewCloud(); return; }
  const btn = document.getElementById('cloudSaveBtn');
  try {
    btn.disabled = true; btn.textContent = 'Saving…';
    await api('PUT', `/api/models/${currentCloudItem.id}`, { model: buildModel() });
    await refreshCloudList();
    btn.textContent = 'Saved ✓';
  } catch (e) {
    alert(`Couldn't save: ${e.message}`);
    btn.textContent = 'Save';
  } finally {
    btn.disabled = false;
    setTimeout(() => { btn.textContent = 'Save'; }, 1500);
  }
});
document.getElementById('cloudSaveAsBtn').addEventListener('click', saveAsNewCloud);
document.getElementById('cloudRefreshBtn').addEventListener('click', refreshCloudList);
document.getElementById('signInBtn').addEventListener('click', showSignIn);
document.getElementById('signOutBtn').addEventListener('click', async () => {
  if (GOOGLE_MODE) {
    try { if (window.google && window.google.accounts) window.google.accounts.id.disableAutoSelect(); } catch { /* not loaded */ }
    googleSignedOut();
    return;
  }
  try { await api('POST', '/api/auth/logout'); } catch { /* signed out locally anyway */ }
  cloud.user = null;
  renderAccount();
});

// "How this works & your data": the things a user should know, in one place.
function showHelp() {
  const standalone = !!(window.__STANDALONE__ || location.protocol === 'file:');
  const google = typeof GOOGLE_MODE !== 'undefined' && GOOGLE_MODE;
  const serverCloud = !google && cloud.available;
  const accounts = standalone
    ? '<p>This is the standalone file: there are no accounts. Keep your work by downloading it (step 5).</p>'
    : google
      ? '<p><b>Online accounts are being tested and are not live yet.</b> If you sign in, models you save online are kept in the site owner\'s Google Drive: only you can open yours in this app, but the site owner can see them, and they may be deleted while testing. Keep your own copies.</p>'
      : serverCloud
        ? '<p>If you sign in, models you save online are kept on this server under your account.</p>'
        : '<p><b>Online accounts are being tested and are not live yet.</b> Until they are, keep your work by downloading it (step 5), and open it again later with <i>Open a file</i>.</p>';
  openSmallModal(`<div id="helpBox">
    <h3>How this works &amp; your data <span class="test-tag">EXPERIMENTAL</span></h3>
    <h4>Run your own warehouse</h4>
    <ol>
      <li>In <b>1 Start</b>, download the <b>Blank template</b> (or the <b>Filled-in example</b>) and fill it in with your process.</li>
      <li>Click <b>Open a file (Excel or JSON)&hellip;</b> and choose it. It runs straight away.</li>
      <li>Change things on the canvas, run again, and compare with a baseline (right panel).</li>
      <li>Download your model and results in <b>5 Save &amp; share</b>.</li>
    </ol>
    <h4>Your files stay on your computer</h4>
    <p>Files you open are read and simulated in your browser. They are not uploaded anywhere${google ? ' unless you choose to save them online' : ''}.</p>
    <h4>Keeping your work</h4>
    ${accounts}
    <h4>If something is missing or wrong</h4>
    <p>Everything that needs fixing (missing fields, settings, errors) is listed in the <b>Checklist</b> at the top of the right panel. Click <b>Show</b> or <b>Fix</b> next to an item to go to it. The <b>Next step</b> bar under the title always says what to do next.</p>
    <h4>This is a test version</h4>
    <p>Features may change. Don't put confidential data in it, and keep your own copies of important models.</p>
    <div id="modalActions"><button id="modalCancel">Got it</button></div>
  </div>`);
  modalBox.classList.add('help');
  document.getElementById('modalCancel').addEventListener('click', closeModal);
}
document.getElementById('helpBtn').addEventListener('click', showHelp);
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('[data-help]');
  if (a) { e.preventDefault(); showHelp(); }
});

// Hosted without cloud storage (e.g. GitHub Pages before Google is set up):
// say plainly that accounts aren't live yet, and point to file saving.
function showAccountsComingSoon() {
  document.getElementById('accountBar').classList.add('on');
  document.getElementById('signInBtn').style.display = 'none';
  document.getElementById('accountsSoonBtn').style.display = '';
  document.getElementById('cloudComingSoon').style.display = '';
}
document.getElementById('accountsSoonBtn').addEventListener('click', () => {
  openSmallModal(`<h3>Online accounts <span class="test-tag">COMING SOON</span></h3>
    <p class="hint"><b>Online accounts are being tested and are not live yet.</b> When they are, you'll be able to sign in with Google and keep your models online.</p>
    <p class="hint">Everything else works now. To keep your work, use <b>5 Save &amp; share</b> in the left panel to download it as Excel or JSON, and open it again later with <b>Open a file</b>.</p>
    <div id="modalActions"><button id="modalCancel">OK</button></div>`);
  document.getElementById('modalCancel').addEventListener('click', closeModal);
});

(async function initCloud() {
  if (window.__STANDALONE__ || location.protocol === 'file:') {
    document.getElementById('standaloneTag').style.display = 'inline';
    return;
  }
  if (GOOGLE_MODE) {
    cloud.available = true;
    try { const t = JSON.parse(sessionStorage.getItem(GTOKEN_KEY) || 'null'); if (gTokenValid(t)) { gToken = t; cloud.user = t.email; } } catch { /* nothing stored */ }
    document.getElementById('accountBar').classList.add('on');
    document.getElementById('cloudSection').style.display = '';
    document.getElementById('signInBtn').textContent = 'Sign in (test)';
    document.getElementById('signInBtn').title = 'Online accounts are being tested and are not live yet';
    renderAccount();
    return;
  }
  try {
    const h = await api('GET', '/api/health');
    if (!h || !h.cloud) { showAccountsComingSoon(); return; }
    cloud.available = true;
    cloud.registration = h.registration !== false;
    cloud.user = (await api('GET', '/api/auth/me')).username;
  } catch { showAccountsComingSoon(); return; } // served by a plain static host: no cloud, everything else works
  document.getElementById('accountBar').classList.add('on');
  document.getElementById('cloudSection').style.display = '';
  renderAccount();
})();

// ===========================================================================
// Guided experience: one status (computed from the canvas, run settings and
// last run) drives the step bar, the "Next step" hint, the Checklist and the
// empty-canvas welcome, so they always agree with each other.
// ===========================================================================
var statusRaf = 0;
function scheduleStatus() {
  if (statusRaf) return;
  statusRaf = requestAnimationFrame(() => { statusRaf = 0; updateStatus(); });
}
document.addEventListener('input', scheduleStatus, true);
document.addEventListener('change', scheduleStatus, true);

const fieldEl = (id) => document.getElementById(id);
function settingsProblems() {
  const out = [];
  const num = (id) => { const v = fieldEl(id).value.trim(); return v === '' ? NaN : Number(v); };
  if (!(num('timeUnits') > 0)) out.push({ field: 'timeUnits', text: 'Run length is missing or not above 0.' });
  const ns = num('numSims');
  if (!(Number.isInteger(ns) && ns >= 1)) out.push({ field: 'numSims', text: 'Repeats must be a whole number, 1 or more.' });
  const sd = fieldEl('seed').value.trim();
  if (sd !== '' && !Number.isInteger(Number(sd))) out.push({ field: 'seed', text: 'Seed must be a whole number, or empty for random.' });
  if (!(num('cellSize') > 0)) out.push({ field: 'cellSize', text: 'Grid cell size is missing or not above 0.' });
  return out;
}
function settingsWarnings() {
  const ns = Number(fieldEl('numSims').value);
  return ns > 2000 ? [{ field: 'numSims', text: `${ns} repeats may take a while to run. 100 is usually enough.` }] : [];
}
function focusField(id) {
  setTopCollapsed(false);
  const f = fieldEl(id);
  f.focus(); if (f.select) f.select();
}

function elementFromMessage(msg) {
  const m = /"([^"]+)"/.exec(msg);
  return m ? state.elements.find((e) => e.name === m[1]) : null;
}
function revealElement(el) {
  if (!el) return;
  if (el.placed) {
    canvasWrap.scrollTo({ left: Math.max(0, el.x * zoomLevel - canvasWrap.clientWidth / 2), top: Math.max(0, el.y * zoomLevel - canvasWrap.clientHeight / 2), behavior: 'smooth' });
  }
  openSection('secSelected');
  selectElement(el.id);
}
function openSection(id) {
  const sec = document.getElementById(id);
  if (!sec) return;
  const sidebar = document.getElementById('sidebar');
  if (sidebar.classList.contains('collapsed')) document.getElementById('leftPanelToggleBtn').click();
  sec.open = true;
  scrollWithin(sidebar, sec);
  sec.classList.add('flash');
  setTimeout(() => sec.classList.remove('flash'), 900);
}
function showResultsPanel(sectionEl) {
  const panel = document.getElementById('resultsPanel');
  if (panel.classList.contains('collapsed')) document.getElementById('panelToggleBtn').click();
  if (sectionEl) scrollWithin(panel, sectionEl);
}
// Scroll a panel so the target is at its top, without ever moving the page.
function scrollWithin(container, target) {
  const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 4;
  container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

function computeStatus() {
  const model = buildModel();
  const sig = JSON.stringify(model);
  const total = state.elements.length;
  const unplaced = state.elements.filter((e) => !e.placed).length;
  const placed = total - unplaced;
  const settings = settingsProblems();
  const { errors, warnings } = placed ? validateModel(model) : { errors: [], warnings: [] };
  const hasRun = lastRunSignature != null && !!lastRunModel;
  const dirty = hasRun && sig !== lastRunSignature;
  return { sig, total, placed, unplaced, settings, settingWarns: settingsWarnings(), errors, warnings, hasRun, dirty };
}

function nextStepFor(st) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const warnNote = '';
  if (!st.total) return { step: 1, text: 'Open a sample warehouse, or start your own.', btn: 'Open a sample', act: openSampleGallery };
  if (st.settings.length) return { step: 3, text: `Fix the run settings: ${st.settings[0].text}`, btn: 'Fix it', act: () => focusField(st.settings[0].field) };
  if (st.unplaced) return { step: 2, text: `Drag ${plural(st.unplaced, 'element')} from "Unplaced" onto the canvas.`, btn: 'Show me', act: () => openSection('secBuild') };
  if (!st.placed) return { step: 2, text: 'Add an Entrance (where items arrive) to start building.', btn: 'Add Entrance', act: () => addElementOfType('Entrance') };
  if (st.errors.length) return { step: 2, text: `Fix ${plural(st.errors.length, 'problem')} listed in the Checklist (right).`, btn: 'Show first', act: () => goToIssue(st.errors[0]) };
  if (!st.hasRun) return { step: 3, text: `Your model is ready. Run it to see how it performs.${warnNote}`, btn: '\u25B6 Run simulation', act: runNow };
  if (st.dirty) return { step: 3, text: `You changed the model. Run again to update the results${baseline ? ' and the comparison' : ''}.${warnNote}`, btn: '\u25B6 Run again', act: runNow };
  if (!baseline) return { step: 4, text: 'Results are ready (right panel). To test a change, keep this as your baseline first.', btn: 'Use as baseline', act: () => document.getElementById('baselineFromCanvasBtn').click() };
  if (!lastComparison) return { step: 2, text: 'Baseline set. Now change something (e.g. a station\u2019s time), then run again.', btn: 'Edit a station', act: editFirstStation };
  const c = lastComparison.counts;
  return { step: 5, text: `Scenario vs baseline: ${c.better} better, ${c.worse} worse. Keep tweaking, or save this scenario.`, btn: cloud.user ? 'Save to cloud' : 'Save\u2026', act: () => { openSection('secSave'); if (cloud.user) document.getElementById(currentCloudItem ? 'cloudSaveAsBtn' : 'cloudSaveBtn').click(); } };
}

function runNow() { document.getElementById('runBtn').click(); }
function editFirstStation() {
  const ws = state.elements.find((e) => e.placed && e.type === 'WorkStation') || state.elements.find((e) => e.placed);
  if (ws) revealElement(ws); else openSection('secBuild');
}
function goToIssue(msg) {
  const el = elementFromMessage(msg);
  if (el) revealElement(el); else openSection('secBuild');
}

function updateStatus() {
  const st = computeStatus();

  // field highlighting
  for (const id of ['timeUnits', 'numSims', 'seed', 'cellSize']) fieldEl(id).classList.toggle('invalid', st.settings.some((p) => p.field === id));

  scaleStatus.title = scaleStatus.textContent;

  // empty-canvas welcome
  document.getElementById('emptyState').hidden = st.total > 0;

  // checklist
  const items = [];
  st.settings.forEach((p) => items.push({ kind: 'err', text: p.text, go: 'Fix', act: () => focusField(p.field) }));
  if (st.unplaced) items.push({ kind: 'err', text: `${st.unplaced} element(s) are not on the canvas yet, so they are left out of the run.`, go: 'Show', act: () => openSection('secBuild') });
  st.errors.forEach((m) => items.push({ kind: 'err', text: m, go: elementFromMessage(m) ? 'Show' : null, act: () => goToIssue(m) }));
  st.warnings.forEach((m) => items.push({ kind: 'warn', text: m, go: elementFromMessage(m) ? 'Show' : null, act: () => goToIssue(m) }));
  st.settingWarns.forEach((p) => items.push({ kind: 'warn', text: p.text, go: 'Change', act: () => focusField(p.field) }));
  if (st.dirty) items.push({ kind: 'info', text: 'The model changed after the last run, so the results below are out of date.', go: 'Run', act: runNow });
  if (baseline && st.placed) {
    const names = new Set(state.elements.map((e) => e.name));
    if (!baseline.model.elements.some((e) => names.has(e.name))) {
      items.push({ kind: 'warn', text: `The baseline (${baseline.label}) has no steps in common with this model, so the comparison is not meaningful.`, go: 'Clear baseline', act: clearBaseline });
    }
  }

  const nErr = items.filter((i) => i.kind === 'err').length, nWarn = items.filter((i) => i.kind === 'warn').length;
  const head = document.getElementById('checklistHead');
  if (!st.total) { head.className = 'info'; head.textContent = 'Nothing on the canvas yet'; }
  else if (nErr) { head.className = 'err'; head.textContent = `${nErr} problem${nErr === 1 ? '' : 's'} to fix before running`; }
  else if (nWarn) { head.className = 'warn'; head.textContent = `Ready to run \u2014 ${nWarn} warning${nWarn === 1 ? '' : 's'} to review`; }
  else if (st.hasRun && !st.dirty) { head.className = 'ok'; head.textContent = '\u2713 Results are up to date'; }
  else { head.className = 'ok'; head.textContent = '\u2713 Ready to run'; }

  const list = document.getElementById('checklist');
  list.innerHTML = '';
  for (const it of items) {
    const li = document.createElement('li');
    li.className = it.kind;
    li.innerHTML = `<span class="ico">${it.kind === 'err' ? '!' : it.kind === 'warn' ? '!' : 'i'}</span><span class="txt"></span>`;
    li.querySelector('.txt').textContent = it.text;
    if (it.go) {
      const b = document.createElement('button');
      b.className = 'secondary go'; b.textContent = it.go;
      b.addEventListener('click', it.act);
      li.appendChild(b);
    }
    list.appendChild(li);
  }

  // steps + next step
  const next = nextStepFor(st);
  const done = {
    1: st.total > 0,
    2: st.placed > 0 && !st.unplaced && !st.errors.length && !st.settings.length,
    3: st.hasRun && !st.dirty,
    4: st.hasRun && !st.dirty && !!lastComparison,
    5: savedSignature != null && savedSignature === st.sig,
  };
  document.querySelectorAll('#steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('current', n === next.step);
    li.classList.toggle('done', done[n] && n !== next.step);
  });
  document.getElementById('nextStepText').textContent = next.text;
  const btn = document.getElementById('nextStepBtn');
  btn.textContent = next.btn;
  btn.onclick = next.act;
}

document.querySelectorAll('#steps li').forEach((li) => li.querySelector('button').addEventListener('click', () => {
  const n = Number(li.dataset.step);
  if (n === 1) { openSection('secStart'); if (!state.elements.length) openSampleGallery(); }
  else if (n === 2) openSection('secBuild');
  else if (n === 3) runNow();
  else if (n === 4) showResultsPanel(document.getElementById('compareOut').closest('.panel-section'));
  else if (n === 5) openSection('secSave');
}));

// ---------------------------------------------------------------------------
// Buttons that open a hidden file picker; one picker for Excel or JSON
// ---------------------------------------------------------------------------
document.querySelectorAll('[data-file-for]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.fileFor === 'openAnyFileInput' && !confirmReplace()) return;
  document.getElementById(b.dataset.fileFor).click();
}));
document.getElementById('openAnyFileInput').addEventListener('change', (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  const target = document.getElementById(/\.json$/i.test(file.name) ? 'importModelInput' : 'importXlsxInput');
  const dt = new DataTransfer();
  dt.items.add(file);
  target.files = dt.files;
  target.dispatchEvent(new Event('change'));
});

// Opening something new replaces the canvas: ask first if there are edits
// that were never saved, downloaded, or freshly opened.
function confirmReplace() {
  if (!state.elements.length) return true;
  const sig = JSON.stringify(buildModel());
  if (sig === cleanSignature || sig === savedSignature) return true;
  return confirm('This replaces the model on the canvas, and your changes to it have not been saved. Continue?');
}

// ---------------------------------------------------------------------------
// Sample picker
// ---------------------------------------------------------------------------
modelSelect.innerHTML = '<option value="">Choose a model…</option>' + ALL_SAMPLES.map((s) => `<option value="${s.file}">${escapeAttr(s.title)}</option>`).join('');

function openSampleGallery() {
  modalBox.classList.add('wide');
  modalBox.innerHTML = `<h3>Open a sample</h3>
    <p class="hint" style="margin-top:-6px;">Pick one to load onto the canvas. You can then run it, change any step, and save it as your own. Opening a sample replaces what is on the canvas.</p>
    ${SAMPLE_GROUPS.map((g) => `<div class="sample-group"><h4>${escapeAttr(g.title)}</h4><p class="note">${escapeAttr(g.note)}</p><div class="sample-grid">
      ${g.samples.map((s) => `<div class="sample-card">
        <div class="t">${escapeAttr(s.title)}${s.badge ? ` <span class="badge">${escapeAttr(s.badge)}</span>` : ''}</div>
        <div class="d">${escapeAttr(s.description)}</div>
        <div class="row-btns"><button class="secondary small" data-sample="${s.file}">Open</button><button class="small" data-sample="${s.file}" data-run="1">Open &amp; run</button></div>
      </div>`).join('')}
    </div></div>`).join('')}
    <div id="modalActions"><button class="secondary" id="modalCancel">Close</button></div>`;
  modalOverlay.classList.add('open');
  document.getElementById('modalCancel').addEventListener('click', closeModal);
  modalBox.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirmReplace()) return;
    closeModal();
    await openSample(b.dataset.sample, b.dataset.run === '1');
  }));
}
async function openSample(file, run) {
  const s = ALL_SAMPLES.find((x) => x.file === file);
  try {
    const ok = loadModelIntoCanvas(await fetchJsonAsset(file), `sample "${s ? s.title : file}"`);
    if (ok) { modelSelect.value = file; if (run) runNow(); }
  } catch (err) {
    document.getElementById('modelCheck').innerHTML = `<p class="hint"><b>Couldn't open the sample:</b> ${escapeAttr(err.message)}</p>`;
  }
}
document.getElementById('openSamplesBtn').addEventListener('click', openSampleGallery);
document.getElementById('emptySamplesBtn').addEventListener('click', openSampleGallery);
document.getElementById('emptyBuildBtn').addEventListener('click', () => { addElementOfType('Entrance'); openSection('secBuild'); });

// ---------------------------------------------------------------------------
// Start a blank model
// ---------------------------------------------------------------------------
document.getElementById('newBlankBtn').addEventListener('click', () => {
  if (state.elements.length && !confirmReplace()) return;
  state.elements = []; state.connections = []; state.resources = [];
  clearUndoHistory();
  for (const k of Object.keys(state.counters)) state.counters[k] = 0;
  state.selectedId = null; multiSel = new Set(); state.modelName = null;
  setCurrentCloudItem(null);
  modelSelect.value = '';
  lastRunModel = null; lastRunResult = null; lastSummary = null; lastComparison = null; lastBaselineRun = null; lastRunSignature = null;
  cleanSignature = null;
  if (animState.rafId) cancelAnimationFrame(animState.rafId);
  animState.playing = false;
  document.getElementById('animBar').style.display = 'none';
  document.getElementById('itemLogPanel').style.display = 'none';
  inspector.innerHTML = '<p class="hint">Click an element on the canvas to edit it.</p>';
  document.getElementById('results').innerHTML = '<p class="hint">Run the simulation to see results here.</p>';
  document.getElementById('sanity').innerHTML = '';
  document.getElementById('modelCheck').innerHTML = '';
  document.getElementById('compareOut').innerHTML = '';
  document.getElementById('compareExportBtns').style.display = 'none';
  document.getElementById('valueStream').innerHTML = '<p class="hint">Run a simulation to see the flow summarized here.</p>';
  renderTray(); render();
  openSection('secBuild');
});

// ---------------------------------------------------------------------------
// Click-to-add: place the new element on the canvas right away. With an
// element selected, the new one goes after it and is connected to it (a
// worker is assigned to the selected station or buffer instead).
// ---------------------------------------------------------------------------
function connectElements(from, to) {
  if (state.connections.some((c) => c.from === from.id && c.to === to.id)) return;
  const conn = { from: from.id, to: to.id };
  if (from.type === 'Buffer') conn.groupSize = 1;
  if (from.type === 'WorkStation') conn.numOut = 1;
  state.connections.push(conn);
  if (from.type === 'DecisionPoint') {
    const outs = state.connections.filter((c) => c.from === from.id);
    const base = Math.floor(100 / outs.length);
    outs.forEach((c, i) => { c.pct = base + (i < 100 - base * outs.length ? 1 : 0); });
  }
}

function addElementOfType(type, { baseName, config } = {}) {
  state.counters[type] = (state.counters[type] || 0) + 1;
  const el = {
    id: uid(), type, name: `${baseName || TYPE_LABEL[type]} ${state.counters[type]}`,
    x: 0, y: 0, placed: true, scale: 1, config: config || defaultConfig(type),
  };
  if (type === 'WorkerResource') el.config.speed = nativeSpeedFromPerSecond(defaultWalkingSpeedPerSecond(state.unit), state.timeUnitLabel);

  const placed = state.elements.filter((e) => e.placed);
  const sel = state.selectedId ? placed.find((e) => e.id === state.selectedId) : null;
  const STEP_X = 150, STEP_Y = 90;
  let x, y;
  if (sel) { x = type === 'WorkerResource' ? sel.x : sel.x + STEP_X; y = type === 'WorkerResource' ? sel.y + STEP_Y : sel.y; }
  else if (placed.length) { const last = placed[placed.length - 1]; x = last.x + STEP_X; y = last.y; }
  else { x = (canvasWrap.scrollLeft + 110) / zoomLevel; y = (canvasWrap.scrollTop + 160) / zoomLevel; }
  // don't land on top of something else
  for (let guard = 0; guard < 40 && placed.some((e) => Math.hypot(e.x - x, e.y - y) < 60); guard++) y += STEP_Y;
  const snapped = snapToGrid(x, y);
  el.x = Math.max(40, snapped.x); el.y = Math.max(40, snapped.y);
  ensureCanvasSize(el.x + 160, el.y + 120);
  state.elements.push(el);

  if (sel) {
    if (type === 'WorkerResource') {
      const hasWorker = state.connections.some((c) => c.to === sel.id && state.elements.find((e) => e.id === c.from && e.type === 'WorkerResource'));
      if ((sel.type === 'WorkStation' || sel.type === 'Buffer') && !hasWorker) connectElements(el, sel);
    } else if (sel.type !== 'Exit' && sel.type !== 'WorkerResource') {
      const outs = state.connections.filter((c) => c.from === sel.id);
      // buffers and decision points can feed several steps in parallel (e.g. a second teller)
      if (outs.length === 0 || sel.type === 'DecisionPoint' || sel.type === 'Buffer') connectElements(sel, el);
    }
  }
  renderTray();
  render();
  selectElement(el.id);
  openSection('secSelected');
  // keep the new element in view
  const vx = el.x * zoomLevel, vy = el.y * zoomLevel;
  if (vx < canvasWrap.scrollLeft + 40 || vx > canvasWrap.scrollLeft + canvasWrap.clientWidth - 80 || vy < canvasWrap.scrollTop + 40 || vy > canvasWrap.scrollTop + canvasWrap.clientHeight - 60) {
    canvasWrap.scrollTo({ left: Math.max(0, vx - canvasWrap.clientWidth / 2), top: Math.max(0, vy - canvasWrap.clientHeight / 2), behavior: 'smooth' });
  }
  return el;
}

// ---------------------------------------------------------------------------
// Remember what was saved/downloaded (step 5, and no needless "replace?" prompt)
// ---------------------------------------------------------------------------
function markSaved() { savedSignature = JSON.stringify(buildModel()); scheduleStatus(); }
for (const id of ['downloadJsonBtn', 'xlsxResultsBtn', 'itemLogExportBtn', 'downloadResultsJsonBtn']) {
  document.getElementById(id).addEventListener('click', () => { if (id === 'downloadJsonBtn' || lastRunModel) markSaved(); });
}
scheduleStatus();
