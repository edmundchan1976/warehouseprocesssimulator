# Warehouse Process Simulation App: Guide for Testing and Development

## 1. What it is
A local-first, browser-based **discrete-event simulation** tool for warehouse processes, inspired by SimQuick. You draw a process on a canvas (optionally over an uploaded floor plan), run many randomised simulations, and read results, a value stream map (VSM), animations and Excel exports.

- Start: `node server.js`, then open http://localhost:8000. No `npm install` needed.
- No database and no backend logic: the simulation runs in the browser.
- Needs internet only for the CDN scripts (pdf.js for PDF layouts, SheetJS for Excel export).
- 2D only. The earlier 3D view and the photo-identify feature were removed.

## 2. Code map
| File | Role |
|---|---|
| `index.html` | Page layout and CSS |
| `app.js` | All UI behaviour: canvas, palette, inspector, Configure dialogs, results, VSM drawing, animation, exports |
| `engine.mjs` | The simulation engine (event heap, element logic, workers, item tracking). No DOM, so it runs in Node tests |
| `model.mjs` | Canvas state <-> engine model conversion (`modelFromState`, `stateFromModel`), validation, VSM data, export-row builders |
| `equipmentCatalog.js` | Equipment catalog (45 defaults, 6 categories), saved in the browser's localStorage |
| `models/*.json` | 14 sample models (also in the "Load a test model" dropdown) |
| `tests/*-test.mjs` | 54 Node test files; `README.md` is the change history |

Run every test: `for t in tests/*-test.mjs; do node $t >/dev/null 2>&1 || echo FAIL $t; done`. All should pass.

## 3. Screen layout
**Header bar (top)**
- **Upload layout**: image or PDF floor plan used as the canvas background.
- **Set scale**: click two points on the plan and enter the real distance. This sets pixels per unit.
- **Cell size and Unit** (m, ft and so on): the real size of one grid cell.
- **Toggle grid**: show or hide the grid. Elements snap to {row, col} cells.
- **Time units**: simulation length. **1 time unit =** minute, hour or day.
- **# simulations**: number of replications averaged. **Seed**: blank means random; a number makes runs repeatable.
- **Run simulation**.
- **Zoom** (- / % / + / Reset zoom) for the canvas.
- **Manage equipment catalog**: add or remove catalog entries.
- **Hide panel** buttons: collapse the left or right panel.

**Left panel**
- **Add element**: Entrance, Work station, Buffer, Decision point, Exit, Worker resource, Conveyor. A chip appears in the Unplaced tray and you drag it onto the canvas.
- **Add specific equipment from the catalog**: a dropdown. Each catalog item maps to a base element type and starts with that equipment's default dimensions.
- **Unplaced**: elements created but not yet on the canvas.
- **Selected element (inspector)**: name, type, size slider, outputs list, **Configure rate...**, **Delete**, **Remove its connections**.
- **Load a test model**: the 14 sample models.
- **Import your own model (.json)**: opens a model file and replaces the canvas (the layout image and a real Set-scale calibration are kept). Bad files show a plain-language error and leave the canvas untouched.
- **Or paste a model (JSON)**: a visible text box under the import button with **Load** and **Load and run**.
- **Export**: **View model JSON** (read-only copy of the current model) and **Download model JSON** (saves `warehouse-model.json`, including element positions).

**Canvas (centre)**
- Drag elements to move them. Drag from an element's small handle dot to another element to connect them.
- Right-click an element for **Duplicate / Configure... / Delete**. This opens the same Configure dialog as the left panel button.
- Drag empty space to pan.

**Right panel**
- **Model check**: errors and warnings (see section 6).
- **Sanity checks**: PASS or FLAG rows, such as "service level identity holds" and a Little's Law check per buffer. A FLAG means the system has not reached steady state, not necessarily a bug.
- **Results (detail)**: per-element statistics. Hover a stat for its explanation and formula.

**Resizing and hiding.** Drag the thin edge between the panels and the canvas, left or right, to resize. Text scales with the panel width. The VSM panel is **hidden by default**.

**Animation bar** (appears after a run): Play, Stop, Reset, speed, loop, time label. It shows workers moving, buffer level badges and transfer pulses. **Show item log** opens the item table. **Download activity logs (Excel)** exports the logs.

**Value Stream Map panel** (bottom, click **Show**): process boxes with cycle time and operators, inventory triangles with units and wait, a time ladder (peaks are process time, valleys are wait time), PLT and VAT totals, zoom, and **Download Excel**.

## 4. Element types and what they do
| Element | Meaning | Key settings |
|---|---|---|
| **Entrance** | Items arrive in the system | Interarrival distribution (or schedule or phased), quantity per arrival. Rejects an arrival if the target is full |
| **Buffer** | Queue, rack or storage | Capacity or Unlimited, initial inventory, group size per output, optional level tracking, rack dimensions and tier height |
| **Work station** | A process step | Working time distribution, outputs with units produced (numOut), optional worker (see Worker resource), "follow worker's rate" |
| **Decision point** | Routes each item | Percentage split across outputs |
| **Conveyor** | Moves items over time | Capacity (items at once), processing time per item. First in, first out, single output. Items have independent timers |
| **Exit** | Items leave | Interdeparture distribution (or schedule), quantity per departure. It pulls items from upstream |
| **Worker resource** | A pool of mobile workers | Count, walking speed, service time, **Serves** list (priority order), per-destination "instant" transfer, optional carry capacity per trip |

**Distributions:** Fixed, Exp, Nor, Uni, Dis (discrete table).
**Connections.** Entrance, Buffer, Conveyor, Work station and Decision point connect forward. A worker connects to the stations or buffers it serves. A worker's travel time is distance divided by speed, using the calibrated scale or the grid default.
**Equipment type, dimensions and size:** descriptive only. They change drawing and exports, never the simulation math.

## 5. Outputs
- **On-screen results**: the stats above, plus sanity checks.
- **Value stream map** with PLT (lead time) and VAT (value-added time). Conveyors count as wait time. For parallel stations and decision branches, each is weighted by the share of units routed through it.
- **Excel export** (a timestamped filename). Sheets:
  - **Model Reference**
  - **Item Activity Log** (every item's visits and times)
  - **Rejected Arrivals**
  - **Worker State Log**
  - **Results (Detail)**, with live formulas

  The last three sheets are always present, with "no data" if empty.
- **VSM Excel** download.

## 6. Validation rules to know
- A Conveyor may have only one output (an error).
- A **worker-driven buffer deadlock** is warned about when a buffer is in a worker's Serves list while the downstream station is also worker-driven.
- Items entering a dead-end element (no output) count as completed there.

## 7. Suggested manual test plan (browser)
Automated tests cover the engine and data, not the page itself, so these need eyes:
1. Load each of the 14 sample models, run, and confirm no errors, sensible results and the map layout.
2. Build from scratch: Entrance -> Buffer -> Work station -> Exit; run; compare to a hand calculation.
3. Upload a floor plan image and a PDF; set the scale; check worker travel times change with cell size (100 m cells give 10x the walking time of 10 m cells).
4. Test every element's Configure dialog, both from the left button and from right-click. They must show identical fields.
5. Connect and disconnect, delete, duplicate, "Remove its connections", and the Unplaced tray.
6. Add equipment from the catalog; check it becomes the right element type and scales on the canvas; add and remove catalog entries (persists after reload).
7. Run the animation: play, stop, reset, speed, loop; check workers and buffer badges follow the item log.
8. Download every export and open it in Excel; check formulas calculate and the numbers match the on-screen results.
9. Resize and hide both side panels; show the VSM panel; check text stays readable at narrow and wide widths and at different browser window sizes.
10. Try bad input: empty fields, zero or negative values, a capacity of 0, an unconnected element, a loop in the flow.

## 8. Known gaps and ideas
- Pick-to-light (a checkbox on Buffer picking) is not built.
- Equipment types do not change simulation behaviour (descriptive only).
- Panel widths do not persist across reloads.
- The page UI has never been tested across browsers; only headless Chromium was tried.
- VSM branch weights are observed routing shares, so on branching models PLT and VAT are averages across paths.

## 9. Working agreements
- Validate against hand-calculated numbers, not only "it runs".
- After any change, run all tests; add a test for each bug fixed.
- Test through `modelFromState` (the real canvas pipeline), not hand-built engine models.


## Excel template workflow (added)

Operators fill `templates/warehouse-model-template-BLANK.xlsx` (or edit the EXAMPLE), then use the left panel: **Import a filled-in Excel template**. The model appears on the canvas and runs if "Run right after importing" is ticked. **Download results workbook (Excel)** returns the inputs (same sheets as the template) plus results; edit the inputs and upload it again to run a new scenario. **Layout picture (SVG/PNG)** saves the floor picture with the last run's numbers.

Where things live: all cell rules in `spreadsheet.mjs` (`modelToSheets`, `modelFromSheets`), the picture in `layoutPicture.mjs`, the template builder in `tools/`. If you add a field to an element, add a column in `PROCESS_HEADERS`, handle it in both directions in `spreadsheet.mjs`, rebuild the templates (`node tools/make-template.mjs`), and extend `spreadsheet-roundtrip-test.mjs`.

Things to test next: a very wide model (20+ columns) picture; two steps given the same row/column; a Decision point with a percent typed as text; opening the template in Excel and in LibreOffice (the Layout Map formulas were verified in LibreOffice only).
