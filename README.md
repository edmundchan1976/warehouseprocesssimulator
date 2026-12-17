# Warehouse Simulator

Draw your process (with or without an uploaded layout), configure each
element's rates, and run the actual validated simulation engine, all on one
page. You can also load any of the previously-validated test models
straight onto the canvas to inspect or extend them.

The simulator comes in two forms that share the same code and file formats:

| | Hosted web app | Standalone file |
|---|---|---|
| How to open | A web address on your network | Double-click `warehouse-simulator.html` |
| Account | Optional, to save models in the cloud | None |
| Models kept | In the cloud (per account) and/or as files | As Excel / JSON files on your computer |
| Excel + JSON import/export | Yes | Yes |
| Baseline vs scenario comparison | Yes | Yes |

For operators, see [docs/OPERATOR-QUICKSTART.md](docs/OPERATOR-QUICKSTART.md).

> **Experimental.** This is a test version: features may change and saved
> models may be lost. The page shows a banner saying so.

### Hosting on GitHub Pages with Google sign-in

The web app can also run as a plain static site on GitHub Pages, with no
server. Users click **Sign in with Google** (any Google account), and their
models are saved by a small Google Apps Script ([apps-script/Code.gs](apps-script/Code.gs))
into a folder in the site owner's Google Drive. Each user only sees their own
models. Set-up steps: [docs/GITHUB-GOOGLE-SETUP.md](docs/GITHUB-GOOGLE-SETUP.md).
Every push to `main` runs the tests and republishes the site
([.github/workflows/pages.yml](.github/workflows/pages.yml)).

Which cloud is used is decided by [config.js](config.js): with a Google client
ID and storage URL filled in, Google sign-in; with both empty and the page
served by `server.js`, that server's own accounts; otherwise no cloud saving
(everything else still works).

## Run it

Needs [Node.js](https://nodejs.org) 20 or newer, nothing else (no `npm install`).

```
node server.js          (or: npm start)
```

Then open **http://localhost:8000**. On start the server also rebuilds the
standalone file, which the page offers as a download (left panel, under Export).

| Command | What it does |
|---|---|
| `npm start` | Runs the web app with cloud accounts |
| `npm run build` | Rebuilds `dist/warehouse-simulator.html` (the standalone file) |
| `npm test` | Runs every test in `tests/` |

### Server settings (environment variables, all optional)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8000` | Port to listen on |
| `HOST` | all interfaces | e.g. `127.0.0.1` to allow this computer only |
| `DATA_DIR` | `./data` | Where accounts and cloud models are stored |
| `ALLOW_REGISTRATION` | `1` | `0` = nobody can create new accounts |
| `COOKIE_SECURE` | off | Set to `1` when the site is served over HTTPS |

### Cloud storage and accounts

- Accounts are username + password. Passwords are stored only as salted
  scrypt hashes; sign-in uses an HttpOnly, SameSite=Strict cookie; repeated
  wrong passwords lock that username/address out for 15 minutes.
- Each account sees only its own models (at most 500, each up to 5 MB).
- Everything lives as JSON files in `DATA_DIR`: `users.json`, `sessions.json`
  and `models/<user-id>.json`. **Back up that folder to back up all cloud
  data.** It is never served to browsers.
- For use beyond one computer: run it behind your organisation's HTTPS
  reverse proxy, set `COOKIE_SECURE=1`, and consider `ALLOW_REGISTRATION=0`
  once accounts are created. Swapping the file store for a database or the
  username/password for company sign-in (SSO) only touches `server.js`.

### Baseline vs scenario comparison

Set a baseline (from the canvas, a `.json`/`.xlsx` file, or a cloud model),
change the model, and click Run simulation. The baseline is re-run with the
**same time horizon, number of simulations and random seed** as the scenario,
so the differences come from the model changes alone. Results appear at the
top of the right panel and can be downloaded as Excel or JSON; the results
workbook also gets the comparison sheets. Logic: [scenario.mjs](scenario.mjs).

### File formats

- **Model JSON**: "Download model JSON". Loads back anywhere.
- **Results JSON**: "Download results JSON" = the model + headline and
  per-element results (+ the comparison and baseline model, if set). Loading
  it as a model or a baseline uses the model inside it.
- **Excel**: the template (inputs) and the results workbook (inputs + results,
  re-uploadable as a template).

### Standalone file

`npm run build` writes `dist/warehouse-simulator.html`: one file with all code,
sample models and templates inside. It runs from disk with no server. The
Excel library is loaded from the internet when the file opens; to make it
fully offline, save `xlsx.full.min.js` (SheetJS 0.18.5) as
`vendor/xlsx.full.min.js` and rebuild. Uploading PDF floor plans always needs
the internet.

## What changed in this update

1. **Works with no layout uploaded.** The canvas now starts blank and usable
   immediately -- add elements, connect them, configure rates, and run,
   without ever clicking "Upload layout". Uploading an image/PDF and
   calibrating a scale is still there whenever you want it.
2. **Load a test model** -- a new dropdown in the sidebar loads any of the
   10 previously-validated models (Bank example, Box manufacturing,
   Cross-trained worker, Warehouse starter, the graduated Levels 1-3,
   Custom schedule, Phased arrivals, etc.) straight onto the canvas. Since
   these files don't carry layout positions, they're auto-arranged
   left-to-right by process order -- you can then drag things around,
   rename, resize, or rewire from there.
3. **Round-trip tested against every one of those 10 models.** For each
   one: load it onto the canvas (`stateFromModel`), convert it back to a
   runnable model (`modelFromState`), and run both the original and the
   round-tripped version through the engine with the same seed. All 10
   produce byte-identical results. Run it yourself:
   ```
   node tests/roundtrip-test.mjs
   ```

## A real bug this caught

The round-trip test failed on `phased-arrivals-example.json` on the first
run -- not because of new code, but because `engine.mjs` in this app's
folder turned out to be a **stale copy** that predated the phased-arrivals
feature (it existed in `mvp-local`'s copy but had never been propagated back
to the shared `sim-engine` source). Fixed by copying the correct, current
`engine.mjs` everywhere it should live. Worth knowing: this is exactly the
kind of drift that becomes likely once the same engine file is copied into
several project folders by hand -- once there's a real backend, this file
should have one single source of truth instead.

Also worth knowing: loading `cross-trained-worker-example10.json` (or any
model using shared Resources) previously would have silently lost the
Resource entirely on export, since the original `modelFromState` never
carried `resources` through at all. Fixed alongside the above, and now
specifically checked by the round-trip test.

## Known scope limits (deliberately deferred, unchanged from before)

- Discrete distribution isn't in the Configure modal
- Resources aren't *editable* from the canvas (though they now correctly
  round-trip if a loaded model already has them)
- Custom Schedule and phased-rate elements loaded from a model preserve
  their settings but show a "not editable here yet" message if you open
  Configure on them, rather than crashing
- No accounts, no save/load, no mobile

## Worker Resource (new, engine-only so far)

A new element type, `WorkerResource`, models a mobile worker (or pool of
workers) that physically travels between Work Stations at a set speed,
rather than SimQuick's abstract, instantaneous Resource pool. Built and
validated at the engine level this round; canvas UI (palette button,
Configure panel, destination-priority editor) is the next checkpoint, not
included yet -- building it into the UI without confirming the mechanics
were right first seemed like the wrong order of operations.

### Shape
```json
{
  "id": "picker1", "type": "WorkerResource", "name": "Picker 1",
  "position": { "row": 5, "col": 5 },
  "count": 2,
  "speed": 60,
  "serviceTime": { "dist": "Exp", "params": [3] },
  "destinations": [ { "to": "picking1" }, { "to": "packing1" } ]
}
```
- `count`: number of independent workers in this pool -- each is tracked
  moving and working separately, not as one abstract shared count.
- `speed`: grid units (per `meta.gridCellSizeUnits`) per time unit. Travel
  time between any two positions = straight-line distance ÷ speed.
- `serviceTime`: this worker's own task-duration distribution, used by any
  Work Station that sets `useWorkerRate: true`.
- `destinations`: **mandatory, user-ordered** list -- this is the priority
  order the worker checks, in order, whenever it's idle. Per your
  requirement, there's no automatic nearest/FCFS policy; the order here is
  the whole policy.

A Work Station opts in with two new fields:
```json
{ "worker": "picker1", "useWorkerRate": true }
```
`useWorkerRate: false` (or omitted) keeps the station's own `workingTime`,
using the worker only as a gate (must be present to start), same idea as
today's Resources but with real travel time before it can arrive.

### Validated (all exact, hand-derived, or clearly-defined qualitative checks)
- **Equivalence**: a worker-driven station with zero travel distance
  produces byte-identical results to an ordinary self-rate station -- proves
  the new mechanism doesn't change existing behavior in the degenerate case
- **Travel-time formula**: an isolated single trip (known distance, known
  speed) matches the predicted travel time exactly (10 units ÷ 5 = 2, to the
  floating-point digit)
- **Priority ordering**: with a finite batch at the priority-1 station and a
  continuous supply at priority-2, the worker drains all of priority-1
  first, every single time, before ever touching priority-2
- **Independent multi-worker instances**: `count=1` against two
  equally-demanding, far-apart stations produces a lopsided split (one
  station starved); `count=2` produces a balanced split and ~48% higher
  total throughput -- confirms each worker is a genuinely independent agent,
  not just a number with no effect

Run them: `node tests/worker-equivalence-test.mjs`,
`worker-traveltime-test.mjs`, `worker-priority-test.mjs`,
`worker-count-test.mjs`

### A real bug caught during validation
The first draft of the equivalence test showed a worker "traveling" 69% of
the time despite standing at zero distance from its station -- the dispatch
code set a worker to `'traveling'` state without recording *when* that
transition happened, so the engine was accidentally counting idle time as
travel time. Fixed by setting the state-transition timestamp at the same
moment the state itself changes; re-confirmed at exactly 0% travel time
afterward.

### Known gap
Loading a model that contains a `WorkerResource` onto the canvas (via "Load
a test model") isn't supported yet -- `model.mjs`'s conversion functions
don't have a case for this type yet, so it would currently either be
dropped or malformed rather than displayed. That's part of the UI
checkpoint, not done in this pass.

## Worker Resource — now in the canvas UI

Building on the engine mechanics validated last round, Worker Resource is
now a real, clickable part of the app:

1. **"Worker resource" button** in the palette (6th option) — drag it onto
   the canvas like any other element.
2. **"Serves" list** in its inspector — this is the mandatory, user-ordered
   priority list from before, now editable with **↑/↓** buttons per row
   (drag from the worker's handle to a Work Station to add one).
3. **Configure rate…** on a Worker Resource sets count, speed, and its own
   service-time distribution.
4. **Work Station Configure panel** shows a **"Follow the connected
   worker's own rate instead"** checkbox, but only once a Worker Resource is
   actually connected to it — otherwise it explains what to do first.
5. **Model Check** now catches Worker-Resource-specific problems: a station
   set to follow a worker's rate with no worker connected, or two workers
   both connected to the same station (only one is supported).

### A real bug caught while wiring this up
`stateFromModel` (used both for "Load a test model" and internally by the
new tests) never returned the grid-scale info it used internally to place
elements. That meant loading any model back onto the canvas and running it
again would silently lose real position data for distance calculations --
harmless for every existing element type (none of them use position for
anything), but it broke Worker Resource specifically, since travel distance
depends on real positions. A dedicated round-trip test for a Worker
Resource model caught this immediately (result mismatch between the
original and reloaded version) before it could reach you. Fixed by having
`stateFromModel` report its grid convention, and having the app adopt it
only when you haven't already calibrated a real uploaded image -- your real
calibration always takes precedence when one exists.

### Validated
All 4 engine-level Worker Resource tests from before still pass, plus a new
13-check test exercising the actual UI-facing conversion path (canvas state
→ model → engine → back onto canvas → model → engine again, confirming
identical results). Run: `node tests/worker-ui-integration-test.mjs`

### Still not done
- Multi-input assembly-style Work Stations combined with a worker
  (untested combination)
- A worker whose "Serves" list includes a station that's already served by
  a *different* mechanism (e.g. also has an abstract Resource requirement)
  -- not specifically tested
- Visual indication on the canvas of which station a worker is currently
  connected to, beyond the connector line itself

## Results sequencing + worker animation

### Results now read as a narrative, not a data dump
- **Elements listed in actual flow order** (traced from Entrances forward
  through the graph), not insertion/click order
- **Stats within each element follow a curated sequence**: how much
  happened -> how busy/blocked was it -> what that caused downstream ->
  final snapshot. For a Work Station specifically: `workCyclesStarted ->
  fractionTimeWorking -> fractionTimeBlocked -> meanCycleTimeIntBuff ->
  finalInventoryIntBuff -> finalStatus` -- the same explanatory order used
  when walking through your own results earlier in this conversation
- Fixed a pre-existing gap along the way: abstract Resources (shared
  equipment pools, like the forklifts or the cross-trained-worker example)
  were computed by the engine but never actually shown in the results table
  -- now they are

### Worker animation
1. Run a simulation on a model with at least one Worker Resource -- a
   **Play / Reset / Speed** bar appears above the canvas (hidden otherwise)
2. **Play** animates each worker: a colored dot that moves smoothly between
   elements while traveling, sits still and gently pulses while working, and
   goes gray and holds position while idle
3. **Speed** (1-100 simulated time units per second) controls playback rate
   live, mid-animation
4. **Reset** returns to t=0

This required a real engine addition, not just frontend work: `engine.mjs`
now records a full movement trace -- exact timestamped travel/work segments
-- for the first simulation replication (the same "representative run"
convention already used for Buffer Tracking charts). Validated with a
dedicated test reusing the known-exact travel-time-formula scenario:
segment count, timing, and positions all match the hand-derived numbers to
the exact value, not just approximately.

### A real bug caught while testing the interpolation math
At the exact instant a worker finishes traveling and starts working, the
first version of the position lookup matched the *ending* travel segment
rather than the *starting* work segment (both technically contain that
boundary instant). Position was still correct either way, but the color
would show "traveling" for one frame right as the worker starts -- fixed by
making segment ranges half-open (`[start, end)`), caught by a dedicated
10-case test of the interpolation math covering every timing edge case
(before/after the trace, mid-segment, exact boundaries, gaps between
segments, empty trace).

Run the new tests: `node tests/results-ordering-test.mjs`,
`node tests/worker-trace-test.mjs`, `node tests/animation-interpolation-test.mjs`

## Teaching example: "Simple example: receiving dock"

Added as the first, recommended option in "Load a test model" -- a small,
fully deterministic (Fixed rates, no randomness) Incoming -> Queue ->
Putaway -> Storage -> Outgoing chain, designed specifically to show how the
different result stats relate to each other and tell a coherent story:

- Incoming gets everything in (service level 1.0)
- Putaway is busy 72% of the time and never blocked -- it's keeping up fine
- Queue sits empty the whole time (nothing waiting there)
- Storage steadily builds up (mean inventory 4.38, ends the run holding 9)
- Outgoing only gets through 15 of the 25 items that came in, missing 1 of
  its 16 scheduled checks

Read together, these numbers point at exactly one thing: Outgoing (checked
every 6 minutes) can't keep pace with Incoming (every 4 minutes), and
Storage is where that mismatch physically shows up. This is the same
example used to walk through the results panel step by step -- it now lives
in the app itself rather than only in conversation.

Locked in with a dedicated regression test (`node
tests/receiving-dock-example-test.mjs`, 13 checks, all exact values) and
confirmed to round-trip correctly through the canvas load/save path.

## Four more additions this round

### 1. Worker figure, not a pulsing dot
Replaced the plain colored dot with a small animated stick-figure worker:
legs and arms swing in a walk cycle while traveling, one hand does a
repetitive tool-swinging motion while working (with a small tool glyph),
and it stands static while idle. Limb motion runs on real wall-clock time
(not simulated time), so it looks natural regardless of the Speed slider.

### 2. "Batch size" instead of "group size"
UI label only -- the underlying JSON field is still `groupSize`, since
that's the validated schema name used throughout the engine and every
existing test/model file. Renaming the actual field would mean touching the
engine, every model file, and every test that references it, for a change
that's really about wording, not behavior.

### 3. Connector thickness by real volume
This needed a genuine engine addition -- the engine never tracked
per-connection throughput before, only per-element aggregates. Added
`recordEdge` instrumentation at every actual hand-off point (Entrance
delivery, Work Station output reaching a Buffer, and the single shared
`takeInput` function that already covers every pull-based transfer), then
averaged across all replications (not just one representative run, since
these are simple totals worth smoothing the same way every other stat is).
Validated with a strong cross-check: for the receiving-dock example (whose
numbers were already independently verified), every edge volume matches
computable values from the existing result stats exactly -- e.g.
Putaway->Storage came out to 24, not 25, which checks out precisely against
the one work cycle that started but hadn't finished when the run ended.
Hover over any connector to see the exact number.

### 4. Hover explanations everywhere
- **Results table**: hover any stat to see how it's derived. Where a stat is
  genuinely calculated from other stats you can also see (like
  `serviceLevel` or `fractionTimeWorking`), the tooltip shows the actual
  formula with this result's real numbers plugged in. Where it's a raw
  measurement (like `meanCycleTime`), it explains what's being measured
  instead of inventing a fake formula for it.
- **Sanity Checks panel**: the Little's Law and service-level identity rows
  now show their full worked derivation on hover, not just the summary
  numbers already visible.
- Backed by a coverage test that runs every model in `models/` and confirms
  every stat key the engine actually produces has a matching explanation --
  catches the case where a new stat gets added to the engine and someone
  forgets to write its tooltip.

Run the new tests: `node tests/edge-volume-test.mjs`, `node
tests/stat-explanation-coverage-test.mjs`

## Four fixes/additions from your latest feedback

### 1. More sophisticated worker figure
Replaced the thin-line stick figure with a filled warehouse-worker character:
a hi-vis vest (colored by state, with a reflective stripe), a hard hat,
skin-tone head, and solid rounded limbs that pivot from the shoulder/hip
like real joints (via SVG rotation) instead of thin lines swinging from a
point. Same state-driven motion as before -- walking while traveling, a
tool-swinging motion while working -- just built with shapes that actually
read as a person rather than a stickman.

### 2. Worker not moving between elements -- two real causes found and fixed
- **Bug**: a worker-driven Work Station's own `fractionTimeWorking` was
  always 0, even while `workCyclesStarted` correctly showed real activity.
  The station correctly entered a "busy" state when a worker started a
  task, but the completion handler never accumulated that time into the
  station's own stats -- only the worker's own time was tracked. Fixed, and
  the equivalence test from two rounds ago was strengthened to check this
  exact number, since the original version had a coverage gap that let this
  slip through undetected.
- **Likely UX cause**: Worker Resources can only be dispatched to Work
  Stations (not Buffers) -- documented as a deliberate scope decision
  early on, but nothing stopped you from connecting one to a Buffer (like
  "Storage") anyway, which the engine would then silently ignore with zero
  explanation. Now prevented at drag-time with a clear message, and caught
  by Model Check as a fallback for models loaded another way.
- **New example**: `receiving-dock-with-worker.json`, one worker serving
  *two* Work Stations, so movement is genuinely visible as real back-and-forth,
  not just a single trip. Validated with 10 checks including confirming the
  trace shows real alternating travel between both stations.

### 3. Value stream shown first
A new "Value stream" section appears right after Model Check, before the
Sanity Checks and detailed Results table -- a compact left-to-right strip
of cards (one per element, in real flow order) showing each one's single
most important number. This is the same flow-order data and the same
headline numbers used in the walkthroughs earlier in this conversation, now
built into the app as the first thing you see after running, with the
detailed table available below for anyone who wants to dig further.

### 4. Hover explanations: switched off native tooltips entirely
Investigated rather than assumed -- generated the actual HTML your browser
would receive and checked it for corruption; found none. The far more
likely explanation is that native browser `title` tooltips have a built-in
~1 second hover delay before they appear, which is very easy to miss in
normal use. Rather than leave that uncertain, replaced native tooltips with
a custom one that appears instantly on hover, positioned near the cursor,
implemented via one delegated listener so it works regardless of how the
table content was rendered. Backed by a new test that builds real HTML
attribute strings from every explanation the app actually generates and
confirms none of them could break attribute parsing.

Run the new/updated tests: `node tests/receiving-dock-with-worker-test.mjs`,
`node tests/value-stream-test.mjs`, `node tests/tooltip-html-safety-test.mjs`,
`node tests/worker-equivalence-test.mjs`

## VSM, worker-to-buffer carrying, and icon polish

### 1. Standard Value Stream Map diagram
The "Value stream" section is now a real VSM-style diagram, replacing the
text-card summary entirely:
- **Process boxes** (Work Stations): name, C/T (actual average cycle time,
  computed from real simulated results, not the configured input), and
  operator count if a Worker Resource is connected -- deliberately NOT
  busy%/tasks, per your instruction.
- **Inventory triangles** (Buffers): units and days-of-supply.
- **Batch size labels** on the connecting arrows.
- **The lead-time ladder**: alternating peaks (buffer wait time, always in
  days, the standard VSM convention) and valleys (process time, in
  whatever unit you've set).

**The mandatory input**: converting simulated time into real days needed a
setting the app never had -- what does "1 time unit" actually mean in real
life? Added a new "1 time unit = minute/hour/day" dropdown in the header,
defaulting to minutes, editable per model and saved with it.

Validated with 11 checks cross-referencing numbers already independently
verified earlier in this conversation (e.g. Storage's wait time comes out
to exactly 19 minutes ÷ 1440 = 0.0132 days).

### 2. Worker Resources can now carry batches between Buffers
Matches your example directly: a worker can be dispatched to a Buffer (like
an inspection output), pick up a batch, and carry it onward to wherever
that buffer's own configured output points (e.g. Storage) -- using real
distance ÷ speed for the carry, same convention as all other worker travel.

**Two real bugs found and fixed while validating this:**
- A **double-counting bug**: my new delivery code called `recordEdge`
  explicitly right after calling `tryDeliver`, not realizing `tryDeliver`
  already records the edge internally (from earlier work). Every delivery
  was being counted twice. Caught immediately by a conservation check
  (objects leaving the source buffer vs. the edge-volume counter) that
  didn't match -- 24 vs 48, exactly double.
- An **end-of-run flush gap**: a worker still mid-carry when the simulation
  ends wasn't being credited with that final leg's time at all (only
  'traveling' and 'working' states were flushed, not the new 'carrying'
  state). Fixed and specifically tested by forcing a worker to be exactly
  half-carried when time runs out.

New example: **"Worker carries cartons: inspection to storage"** -- load it
to see this in action, including in the animation.

### 3. Icon polish: short sleeves + ID badge
Two targeted, low-risk changes to make the figure read as a real
Singapore-context warehouse worker rather than a generic one: short
sleeves (a two-tone arm -- vest-colored sleeve, skin-tone forearm -- typical
of tropical-climate PPE, as opposed to long sleeves) and a small ID badge
on a lanyard (near-universal in Singapore workplaces due to access-control
norms). Kept the figure ethnically neutral/generic throughout, since
Singapore's actual warehouse workforce is diverse and depicting one
specific ethnicity would be inaccurate and reductive.

Run the new tests: `node tests/vsm-data-test.mjs`, `node
tests/time-unit-test.mjs`, `node tests/worker-carry-buffer-test.mjs`

## Quick worker validation, icon polish, and canvas UI controls

### 1. Worker activity log -- the actual answer to "quickly validate"
A new scrollable table appears right below the animation bar whenever a
model has workers: a plain chronological list ("t=5.0-6.0 Picker: Traveling
to Putaway", "t=6.0-9.0 Picker: Working at Putaway", ...) built directly
from the same trace data driving the animation. Reading this is far faster
than watching motion to confirm a worker is doing what you configured --
shown automatically after every run, with a toggle to hide it if you don't
need it. Explicitly distinguishes "Traveling" (empty-handed) from "Carrying
a batch from X to Y" for the buffer-carry feature. Validated with 7 checks
against two different models (station-based and buffer-carrying).

### 2. Fixed likely cause of "not seeing it repeat"
Two real UX gaps, not a logic bug in the simulation itself:
- **Speed didn't scale to the model.** A fixed default speed meant a large
  model (e.g. 480 time units) could take a very long time to show a second
  cycle. Now auto-scales so any model's first playthrough takes ~15 real
  seconds, whatever its length.
- **It stopped instead of repeating.** Added a **Loop** checkbox (on by
  default) so the animation automatically restarts from the beginning
  instead of just stopping -- you can now literally just watch continuously.
- Also now **auto-plays immediately** after Run simulation, no extra click.

### 3. Icon: handheld scanner + modern vest pattern
Replaced the generic gray "tool block" with a handheld barcode scanner
(dark body, lit screen, pulsing scan-beam dot) -- a specific, recognizably
tech-forward detail for a modern warehouse, more evocative of a
"progressive company" than a generic tool. Updated the vest to a two-thin-
stripe pattern (contemporary hi-vis design) instead of one thick block
stripe.

### 4. Collapsible results panel + canvas zoom
- **"Hide panel" button** in the header collapses the right-hand results
  panel to give the canvas more room; toggles back with one click.
- **Zoom controls** (−, 100%, +, Reset zoom) for the design canvas itself.

**A real correctness issue caught while building zoom, before it could ever
reach you**: applying a CSS scale to the canvas would have silently broken
every click/drag coordinate calculation (placing elements, dragging,
connecting) at any zoom level other than 100% -- screen-pixel mouse
offsets need to be divided by the zoom factor to map back to the canvas's
internal coordinates, and none of the five places that do this conversion
were accounting for zoom yet. Found by reasoning through the interaction
between a CSS transform and `getBoundingClientRect()`-based coordinate math
already in the codebase, not by trial and error -- fixed all five call
sites before considering this feature complete.

Run the new test: `node tests/worker-activity-log-test.mjs`

## Value Stream Map moved to its own bottom panel

The likely reason it was hard to see: it was rendering correctly, just
squeezed with `width:100%` into the narrow 340px sidebar, shrinking
everything to fit.

- **Moved to a full-width panel at the bottom of the page**, below the main
  design area (page layout rebuilt as a proper flex-column instead of a
  hardcoded height calculation, so it correctly accommodates the animation
  bar, activity log, and this new panel all showing/hiding independently).
- **Renders at natural size now**, not squeezed to fit a container -- the
  panel scrolls horizontally (and vertically if needed) so you can pan
  across a wide diagram instead of everything shrinking to fit.
- **Its own zoom controls** (−, 100%, +, Reset), independent of the design
  canvas's zoom.
- **Collapsible** (Hide/Show), same idea as the results panel.
- **Download Excel**: a real `.xlsx` file (via SheetJS, loaded the same way
  as the existing PDF library -- no backend needed), one row per element in
  actual flow order, with cycle time, operators, inventory units, wait
  days, and batch size to the next element. Validated with 8 tests
  confirming the exported rows match already-verified numbers exactly and
  that every row has a consistent, ragged-free column set (safe for
  `XLSX.utils.json_to_sheet`).

Run the new test: `node tests/vsm-export-test.mjs`

## VSM: correct calculations, complete ladder, PLT/VAT

### 1 & 3. Fixed the root cause together: "why is Putaway 2.9 not 3?"
The VSM was computing process cycle time *empirically* -- `(fraction of
time busy x total run time) / cycles started` -- rather than reading your
configured value. It came out just under 3 because the last work cycle in
a run often hasn't finished when the simulation ends, so it only
contributes partial time to that average (the same boundary effect
explained earlier in this conversation). Classic VSM shows the *designed*
cycle time (clean numbers, like the reference image's "25 mins"), not a
noisy simulated average -- so cycle time now reads the **configured
distribution's mean directly** (`distributionMean()`, handling Fixed, Exp,
Nor, Uni, and Dis). Putaway now shows exactly 3, always, regardless of
simulation noise.

This same fix closes the "process time for Outgoing is missing" gap:
Entrance and Exit now get their own ladder segment too, showing their
configured interval (e.g. Outgoing's Fixed(6) departure check) -- labeled
"interval" and shown in a muted gray, since it represents pacing (how often
something arrives/departs), not a duration any individual unit experiences
as wait or work.

### 2. Correct PLT / VAT calculation, with clear correspondence
- **VAT (value-added time)**: sum of only true process segments (in your
  chosen native unit) -- Incoming/Outgoing intervals are deliberately
  excluded, since pacing isn't value-adding work.
- **PLT (process lead time)**: sum of every wait segment + every value-add
  process segment, converted to days -- also excluding the endpoint
  intervals, since a specific unit's lead time is what it experiences
  passing through the system, not how often other shipments happen.
- **Dashed connector lines** now run from every box/triangle straight down
  to its own ladder segment, so which segment belongs to which element is
  unambiguous (matching how the reference image's diagonal arrows do this).
- **PLT/VAT summary box** at the right edge, matching the reference image's
  layout.

All hand-derived and validated: for the receiving-dock example, VAT = 3
(Putaway alone) and PLT = (0 + 19/1440 + 3/1440) days, both confirmed to
the exact floating-point value, not just approximately.

Run the updated tests: `node tests/vsm-data-test.mjs` (now 22 checks,
including new `distributionMean` unit tests), `node tests/vsm-export-test.mjs`
(now 11 checks, including the new PLT/VAT summary rows in the Excel export)

## VSM convention flip, decluttering, walking speed, and worker-carries-process-output

### 1. Ladder convention flipped, per explicit instruction
Peaks now show cycle time (process), valleys show waiting time (buffer) --
the reverse of the previous convention. Caught a real bug this introduced
before it reached you: the PLT/VAT calculation used the visual `high` flag
as a proxy for "which field to read," which broke once high/low no longer
lined up with wait/process the same way. Fixed by keying the calculation
off each segment's actual `unit` label instead of its visual position --
decoupling "what a segment IS" from "where it's drawn."

### 2. Decluttered and standardized
Removed the redundant C/T label from process boxes (already shown once, in
the connected ladder segment below, joined by the dashed line) and the
duplicate name label that used to appear under every box. Standardized
font sizing/weight (11px/600 for names, 9px for secondary detail)
consistently across process boxes, inventory triangles, decision diamonds,
and endpoints -- previously each kind had its own slightly different
convention.

### 3. Walking speed in meters (or feet) per second
The Worker Resource Configure panel's Speed field now shows and accepts a
real walking pace -- defaulting to 1.4 m/s (average human walking speed),
shown in whichever spatial unit the model uses (m or ft, correctly
converted so the *default* always represents the same real-world pace
either way). Internally still stored and used by the engine as "grid units
per time unit" (unchanged, zero engine risk) -- only the Configure panel's
display/edit layer converts to/from something a person can actually reason
about. Known limitation: changing the model's time unit *after* already
configuring worker speeds will shift the displayed real-world pace, since
existing values aren't automatically rescaled.

### 4. Worker can now carry a Work Station's finished output onward
Two independent settings on a Work Station's Configure panel: "follow the
worker's own rate" (existing) and the new "worker carries the finished
output onward" -- checked together, or either alone. When both apply, the
worker does the task and then immediately carries the result to the
station's own configured destination, as one continuous visit (arrive,
work, carry, deliver) -- reusing the exact same delivery/retry/edge-
tracking machinery already built for buffer-to-buffer carrying.

Validated directly against the scenario that prompted this: with the
worker's "Serves" list containing only Putaway (not Queue, per the earlier
diagnosis), the worker now does exactly the intended real-world sequence,
repeatedly. Also specifically proven:
- **Exclusivity**: no two trace segments ever overlap in time -- the
  literal, checkable proof a single worker can't do two things at once.
- **Backpressure**: a full destination buffer genuinely halts the whole
  chain (throughput drops sharply) until space frees up, and conservation
  still holds once it does -- nothing lost, just delayed.

New example: **"Worker carries its own work to storage"**.

Run the new/updated tests: `node tests/worker-carry-from-station-test.mjs`,
`node tests/walking-speed-test.mjs`

## Model Check severity fix: harmless configs no longer block simulation

Four checks were incorrectly blocking (`errors`, which prevent Run
entirely) when they should have been informational (`warnings`, which
don't). All four describe a setting that's simply *inert* -- silently
ignored -- not a broken model:

- A Worker Resource's "Serves" entry pointing at a Buffer with no
  configured output (the worker just never visits it; everything else
  still runs).
- A Worker Resource's "Serves" entry pointing at something that isn't a
  Work Station or Buffer (same -- that entry is just skipped).
- `useWorkerRate` set with no worker actually connected (the station just
  uses its own configured rate instead).
- `workerCarriesOutput` set with no worker actually connected (output just
  flows automatically instead).

Left untouched, correctly still a blocking error: two different Worker
Resources connected to the same station, since that's genuinely ambiguous
(the engine has no way to know which one should actually serve it), not
just inert.

## Full worker activity log, exportable

Two changes to make it practical to check the *entire* log, not just what
fits in the small in-app panel:

- **Panel is taller** (280px, up from 170px) for more comfortable
  in-app scrolling -- it was always scrollable, just cramped.
- **"Download activity log (Excel)" button** next to it -- exports the
  complete log (every logged action, not a preview) as a real `.xlsx` file:
  Worker, Start, End, Duration, and Action, with column headers that adapt
  to whatever time unit the model is using. This is the practical way to
  systematically check every single thing a worker did against what you
  configured -- sort, filter, scan the whole thing in a spreadsheet instead
  of scrolling a small panel.

Run the new test: `node tests/worker-activity-log-export-test.mjs`

## PLT switches to minutes below 0.5 days

The PLT summary box now shows minutes instead of days whenever the actual
lead time is under half a day -- "0.02 days" was an awkward way to read a
genuinely short lead time. Boundary is exclusive (exactly 0.5 days still
shows in days). This only affects the visual PLT display; the Excel export
still reports it consistently in days for comparability across exports.

Run the new test: `node tests/fmt-plt-test.mjs`

## Canvas panning + right-click context menu

Two pure interaction/UI additions -- no engine or data changes, so no
headless tests apply here (this needs your own hands-on check in a real
browser, same limitation as the worker icon and zoom controls before).

### Pan with left-click-drag
Click and hold on empty canvas background (not on a node, handle, or
connection line) and drag to pan the view, cursor changes to a grab/grabbing
hand. Only starts when the click genuinely lands on empty space -- checked
against the current background elements at the moment of each click, so it
correctly keeps working across canvas rebuilds (new upload, model load,
resize) without ever hijacking a node drag, connection draw, or calibration
click.

### Right-click context menu
Right-click any element on the canvas for **Duplicate / Configure /
Delete**:
- **Duplicate**: clones the element (deep-copies its configuration, so
  editing the copy never affects the original) at a small offset, named
  using the same numbering convention as newly-placed elements. Does NOT
  copy connections -- a duplicate starts unconnected, since blindly copying
  wiring could create confusing topology (e.g. two elements both claiming
  to feed the same single-slot input).
- **Configure**: opens the same sidebar inspector a normal click would --
  deliberately not jumping straight to the rate-configuration modal, since
  the inspector is the one place that correctly handles every element type
  (including Decision Points, which have no rate modal but do have their
  own outputs/percentages to edit there).
- **Delete**: removes the element and any connections touching it -- same
  underlying logic as the existing sidebar Delete button (now shared
  between both, rather than duplicated).

## Item activity log (replaces the worker activity log)

Per your request: instead of tracking what a worker did, this tracks what
each individual *item* experienced across its whole journey through the
process -- item 1, item 2, item 3... with start time, end time, and
duration, in order.

### A genuinely substantial engine change
Nothing in the engine previously tracked item identity across multiple
hops -- every Buffer/Work Station/Decision Point tracked only *local* wait
time at that one stop, using anonymous tokens that got regenerated fresh at
every hand-off. Built real per-item identity tracking threaded through
every transfer point: Entrance creation, Buffer push/pull (including
batches -- each item in a batch keeps its own separate identity, not merged
into one), Work Station consumption and output (a simple 1-in/1-out cycle
is a pure pass-through -- literally the same item, relocated; anything more
complex, like assembly or splitting, creates new identities inheriting the
earliest consumed item's start time), Decision Point routing, and both
worker-carry mechanisms (buffer-to-buffer and station-output carry).

**A real bug found and fixed during validation, worth knowing about**: the
first version logged nothing at all for the receiving-dock example, despite
`objectsLeaving` correctly showing 15. Traced it down (not guessed) by
testing progressively more complex topologies until the exact break point
was isolated: a Work Station's automatic push into a downstream Buffer used
a separate code path I'd missed in the refactor, which was still creating a
brand-new blank token and silently discarding whatever identity the item
actually carried. One-line fix, then reverified against the exact same
example -- now 15 items logged, exactly matching, with durations that
independently reproduce the growing-backlog story already explained to you
earlier in this conversation (8, 10, 12, 14... minutes, steadily
increasing) and an average duration (22) that matches Storage's
`meanCycleTime` (19) + Putaway's cycle time (3) exactly.

### In the app
The panel (renamed from the worker log) now shows Item / Start / End /
Duration, independent of whether the model has any workers at all --
every model gets an item log, since every model has items flowing through
it. **Download item log (Excel)** exports the complete list.

**Known limitation, worth being upfront about**: items that existed as
*initial* inventory in a Buffer (present before the simulation starts,
rather than arriving through an Entrance) have no true "start time" to
report -- there's no principled origin point for them. If such an item
later passes through a Work Station, it gets treated as newly created at
that point rather than skipped entirely or given a fabricated pre-run start
time. Items that go straight from initial inventory to an Exit with no
intermediate Work Station are correctly excluded from the log rather than
given a misleading duration.

Run the new tests: `node tests/item-activity-log-test.mjs`, `node
tests/item-activity-log-export-test.mjs`

## Watching items move and buffers fill, alongside the worker

Three new engine data streams, all recorded for the representative run
alongside the existing worker trace and item log:

1. **Buffer level over time** -- every buffer's inventory level, recorded at
   every moment it actually changes (kept separate from the existing
   opt-in "Buffer Tracking" chart feature, which is unaffected). Verified
   against numbers already independently validated: final and max trace
   levels matched the already-confirmed `finalInventory`/`maxInventory`
   exactly.
2. **Timestamped transfer events** -- the exact moment every single item
   moves along every connector, not just an aggregate count. Verified:
   summed transfer events matched every edge's already-validated volume
   exactly (25, 25, 24, 15).
3. **`bufferLevelAtTime`** -- a pure lookup answering "what was this
   buffer's level at time T", tested against 11 timing edge cases
   (simultaneous changes, before/after the trace, empty traces).

### In the animation
- **A live count badge** on every Buffer, updating in real time as playback
  moves through the run -- watch it grow and shrink exactly as the process
  actually behaved.
- **A brief animated pulse** along a connector every time an item actually
  crosses it -- timed in real wall-clock milliseconds (not simulated time),
  so it looks the same regardless of the Speed slider.
- **The animation bar now shows for every model**, not just ones with a
  worker -- items and buffers exist in every process, so there's something
  worth watching even without a worker in the picture.

Run the new tests: `node tests/buffer-level-trace-test.mjs`, `node
tests/transfer-events-test.mjs`, `node tests/buffer-level-at-time-test.mjs`

## Item log completeness, Stop button, and VSM refinements

### 1. Item log: no longer blocks download, and now tracks unfinished items too
Removed the blocking "no items completed" alert entirely -- download works
regardless of run state, always. More substantially: the item log now
tracks items still *in progress* when the run ends (sitting in a buffer,
actively being worked on, or mid-carry by a worker), not just ones that
made it all the way to an Exit. Shown as "Still in progress -- [location]"
with blank End/Duration, both on screen and in the Excel export.

**A real gap found while validating this**: the first version's sweep
missed items that were *actively being processed* (consumed as input, not
yet turned into output) -- a location distinct from sitting in a buffer
queue or a station's mailbox. Caught by a strict conservation check
(finished + unfinished should equal every item that ever entered) that
came up one short; traced to the exact missing location and fixed. Now
every single item that ever entered is accounted for somewhere, always.

Also added a dedicated **Stop** button (between Play and Reset) for an
unambiguous halt regardless of current play/pause state.

### 2. Equal spacing between actual process boxes
Buffers now sit at the exact midpoint between the two processes that
surround them (matching standard VSM convention) rather than occupying
their own full-width slot -- so the visual distance between actual process
boxes is now consistent, with the connecting arrow and inventory triangle
sharing that space naturally instead of buffers artificially stretching
the diagram out. Validated with 8 layout tests covering the general case,
leading/trailing buffers with no neighbor on one side, and consecutive
processes with no buffer between them at all.

### 3. Peaks and valleys: one consistent minutes/days rule
Both wait segments (peaks) and process segments (valleys) now use the same
threshold (minutes below 0.5 days, days at or above), reusing the exact
formatter already validated for the PLT summary box -- previously only
peaks used this rule.

### 4. Ladder segments colored to match their boxes above
The ladder line itself (not just its text label) is now drawn in the same
color as its corresponding box/triangle -- green for process time, blue
for wait time, muted gray for pacing -- instead of one uniform gray line
throughout.

Run the new tests: `node tests/item-log-unfinished-test.mjs`, `node
tests/vsm-layout-test.mjs`

## Per-destination instant transfer, and distance tracking

### Instant transfer, settable per destination
Each row in a Worker Resource's "Serves" list now has an "instant"
checkbox. When checked, both legs involving that destination (the trip
there, and any carry away from it) become truly zero-time -- items go
immediately from one process to another for that specific stop, while
other destinations in the *same worker's* list keep using real
distance-based travel, completely independently.

Validated directly: every trip to an instant-flagged destination takes
exactly 0 time, while a normal destination in the same worker's list still
shows real, correctly-computed travel time -- 4 checks proving the two
settings never leak into each other.

### Distance traveled, tracked and logged
Per your request to skip the distance-override feature but still "log how
far the item moved" -- every item's actual physical distance traveled
(accumulated only during real worker-carry legs, not empty-handed
travel) now shows up in the item log, both on screen and in the Excel
export, with a spatial-unit-aware column header (m or ft, matching your
model's configured unit).

This required threading a new field through every single hand-off point in
the engine (the same places already touched for item identity tracking):
Entrance creation, Buffer push/pull, Work Station consumption/output,
Decision Point routing, and both worker-carry mechanisms. A simple
pass-through correctly inherits the accumulated distance; a genuinely new
item identity (assembly/disassembly) starts fresh at zero, matching the
same convention already used for item start time.

Validated with a real multi-leg scenario: a two-carry journey correctly
sums to the exact total distance across both legs (20 + 0 = 20, not just
the first or last leg), and marking one of those legs instant correctly
drops it out of the total (20 -> 0). Also caught and fixed a real mistake
in my own first test -- a worker was configured to carry directly into an
Exit, which isn't a supported delivery target, silently stalling every
item forever and making the test pass vacuously against an empty result
set. Rebuilt the test model correctly and reverified.

Run the new tests: `node tests/worker-instant-transfer-test.mjs`, `node
tests/distance-traveled-test.mjs`

## VSM peaks/valleys: reverted to match the reference image exactly

Caught a real conflict between two of your own instructions: two rounds
ago you asked for "peaks = cycle time, valleys = waiting time," which I
implemented literally -- but your reference image (sent both then and now)
clearly shows the opposite: peaks in days (wait time), valleys in minutes
(process time). Since you've now resent the same image specifically to say
the diagram should "correspond exactly like attached," I trusted the image
over the earlier wording and reverted: peaks = wait (inventory), valleys =
process time (C/T), matching the reference exactly.

Because the PLT/VAT calculation was already keyed off each segment's
semantic type (`unit`), not its visual `high`/`low` position -- a fix from
two rounds ago -- this revert required changing exactly one thing and nothing
else broke. All 33 test files still passed without a single update needed,
which is exactly what that earlier decoupling was for.

Also improved segment **widths** to better match the reference image's own
visual convention: peaks now get a narrower share of the available space
and valleys a wider one (30/70 split at each boundary, biased toward
whichever neighbor is a peak), rather than a plain 50/50 split -- while
still tiling perfectly with no gaps, since both segments sharing a boundary
compute the identical value.

## VSM peaks/valleys: swapped back, per explicit confirmation

Confirmed and swapped: peaks = process time (C/T), valleys = wait time
(inventory) -- reversing the previous round's revert. Unit display is
unchanged (the automatic minutes/days switch already applies uniformly to
both peaks and valleys, since it's keyed off each segment's semantic type,
not its visual position). The narrow-peak/wide-valley width bias from the
previous round also required no changes -- it's driven by the same
abstract "is this a peak" flag, so it automatically tracks whichever
measurement currently occupies that role.

All 33 tests still passed with only two lines changed, again thanks to the
PLT/VAT calculation being decoupled from the visual high/low flag.

## Item log rebuilt: full per-process timeline, not just overall start/end

Per your request: the item log now shows, for every item, a separate row
for *each process it visited* -- start, end, duration, and status at each
one -- instead of a single row summarizing its whole journey. Both the
on-screen table and the Excel export now read like a continuous story:
Item 1 | Queue | 4 | 4 | 0 min | Completed, then Putaway, then Storage,
ending with an explicit "Exited via Outgoing" row for completed items (or
just stopping, correctly marked "Still in progress", for ones that haven't
finished).

### A substantial engine addition, with two real bugs caught along the way
Nothing previously tracked *where* an item was at any given moment, only
its overall start/end -- this required hooking every single hand-off point
in the engine (arrivals, buffer pulls, station consumption, worker
carries) to open and close a "visit" record. Rigorously validated with 12
checks: every visit chains perfectly (each departure time exactly matches
the next arrival), per-visit durations sum exactly to the item's overall
duration, and worker-carried items show an explicit "carried by [worker]"
leg during travel rather than a silent gap.

Two real bugs found and fixed during that validation, not guessed at:
- Items delivered through the automatic Work Station -> Buffer push (a
  separate code path from the main delivery function) were silently
  skipping that location in their timeline -- caught by watching "Storage"
  simply vanish from an item's history despite the model requiring it.
- Items that arrive through a Work Station's mailbox and are then consumed
  there were getting a second, duplicate, never-closed visit at the same
  station -- caught by seeing a broken, non-continuous timeline on a
  worker-carried item.

Run the new tests: `node tests/item-visit-timeline-test.mjs`, `node
tests/item-activity-log-export-test.mjs`

## Completion no longer requires a formal Exit

Per your clarification: an item now counts as **Completed** once it
finishes its last configured process step -- whether that's a Buffer
(like Storage), a Queue, or a Work Station -- with no requirement to feed
into a formal Exit element at all.

### A more serious bug than expected, found while building this
Investigating this turned up something worse than a mislabeling issue: a
Work Station with no configured output wasn't just showing items as
"still in progress" forever -- it was **silently losing them from the log
entirely**. Confirmed directly: 6 items entered, all 6 work cycles
completed, but only 1 showed up in the log at all. The other 5 simply
vanished, counted nowhere.

Root cause: nothing in the engine explicitly marked an item as finished
when it reached a genuine dead end (no further destination configured) --
completion was only ever recorded at a formal Exit. Fixed at the exact
moment work finishes at a dead-end Work Station, and at the moment an item
arrives at a dead-end Buffer: closes its visit and logs it as Completed
right there, naming the dead-end element itself as where it finished.

Also fixed a related display issue this surfaced: for a dead-end
completion, the exit name and the last visited process are the same
element, which was producing a redundant duplicate row -- now only added
for a genuinely distinct formal Exit.

Carefully checked this doesn't paper over genuine backlogs: a buffer that
*does* have a real Exit downstream, but can't keep up with the arrival
rate, still correctly shows those items as "still in progress" -- verified
against the receiving-dock example's already-known numbers (15 finished,
10 genuinely still backed up), completely unchanged by this fix.

Run the new test: `node tests/dead-end-completion-test.mjs`

## Three new logs, closing the gaps in the Results (Detail) reconstruction

Per your request, all three genuinely-missing-data gaps from the earlier
"Results (Detail)" reconstruction exercise are now addressed:

### 1. Rejected arrivals -- makes objectsUnableToEnter / serviceLevel derivable
Every rejected arrival is now logged (Entrance, time, which target(s) it
tried and failed to enter) -- previously it left zero trace anywhere.
Verified: rejection count exactly matches the already-tracked
`objectsUnableToEnter` counter (18 rejections for 18 tracked, 0 for 0 in a
clean run).

### 2. Working vs. blocked split -- makes fractionTimeBlocked derivable
A Work Station's visit now splits into "processing" and, only when
genuinely needed, a separate "(blocked, waiting for space)" visit the
moment work finishes but the output can't move on immediately. Verified
two ways: a model with a genuinely tiny downstream buffer produces a
blocked visit whose duration exactly matches the engine's own
`fractionTimeBlocked` (0.9 = 0.9); a model with unlimited downstream
capacity produces zero blocked visits. Caught and fixed a real bug in the
first version: a zero-duration blocked visit was appearing even when
nothing actually blocked (delivery just happened to succeed instantly) --
now any such zero-duration placeholder is discarded rather than left as
clutter.

### 3. Worker State Log -- makes fractionTimeTraveling / fractionTimeIdle derivable
A new export sheet reconstructing every worker's complete timeline
(working / carrying / traveling empty-handed / idle), filling in the gaps
the item log structurally can't show -- a worker's return trip or idle
wait isn't tied to any item. Caught a real bug while validating this: the
animation trace optimistically predicts a segment's *full* future duration
at dispatch time, so the very last in-progress segment can run past the
simulation's actual end (confirmed directly: a "working" segment extending
to 100.73 in a 100-minute run) -- fixed by clamping every segment to the
true time horizon. After the fix, full-precision totals match the engine's
own `fractionTimeWorking`, `fractionTimeTraveling`, and `fractionTimeIdle`
exactly.

### In the app
"Download activity logs (Excel)" (renamed from "Download item log") now
produces a single workbook with up to three sheets: **Item Activity Log**
(always), **Rejected Arrivals** (only if any occurred), **Worker State
Log** (only if the model has a worker) -- so a simple model without
rejections or workers doesn't get empty, confusing sheets.

Run the new tests: `node tests/rejection-log-test.mjs`, `node
tests/blocked-visit-split-test.mjs`, `node tests/worker-state-log-test.mjs`

## Model Reference sheet: closing the VSM reconstruction gap

You asked whether the log alone has everything needed to rebuild the VSM's
time ladder and flow diagram. Honest answer: not quite -- several pieces
live in the model's own configuration, not in any runtime log, and no
amount of clever formula work against the item log can recover them:

- **Element type** (Buffer vs. Work Station vs. Decision Point) -- needed
  to know whether to draw a box, a triangle, or a diamond. The log only
  has process *names*.
- **Designed cycle time** -- the VSM's peaks use the model's *configured*
  distribution mean, not the log's empirical average. These happen to
  match exactly for a Fixed distribution, but the log alone can't tell you
  it *is* Fixed rather than something variable that happened to look
  consistent.
- **Operator count** shown in the process box -- a model detail (how many
  workers are assigned), not a timing detail.
- **Batch size** on the connecting arrows -- the buffer's configured
  groupSize / numOut, not something derivable from timing data.

**Flow order and topology genuinely is derivable** from the log (the
sequence of Process values in each item's rows) -- that piece was already
covered.

Added a new **"Model Reference"** sheet to the export, always included:
one row per element with its type, what feeds it and what it feeds,
designed cycle time (correctly using the worker's own rate when
`useWorkerRate` is set, not the station's own workingTime -- verified
directly against your model, where it correctly shows 5, not 3), operator
count, batch size, and capacity. Between this and the other three sheets,
you now have everything needed for both the "Results (Detail)"
reconstruction and an accurate VSM rebuild.

Run the new test: `node tests/model-reference-test.mjs`

## Results (Detail) sheet, built into every export -- and always-present sheets

### Rejected Arrivals and Worker State Log always appear now
Per your request, these two sheets are no longer conditional -- they always
appear in the export, showing a clear "no data" note when there's genuinely
nothing to report (e.g. "No arrivals were rejected in this run") rather than
being silently omitted.

### A fully generic Results (Detail) sheet, generated for any model
The standalone reconstruction built earlier for one specific uploaded file
is now generated automatically, for any model, every time you export --
one section per element, mirroring the app's own Results panel, with a
live Excel formula for every stat (referencing the other sheets in the
same workbook) alongside a correct cached value read directly from the
simulation itself.

**How this was validated, since it's the most complex addition in this
project so far:** built and validated the exact formula logic in Python
first (recalculated via LibreOffice, compared against the engine's own
`overallMeans` stat-by-stat) -- and caught a real, subtle boundary bug
doing this: an item arriving at the *exact* instant the simulation ends
was being excluded from its own occupancy count, because "still in
progress" items share the same effective end time (Total Simulation Time)
and the comparison used strict `>`, which fails when a value exactly
equals itself. Confirmed directly (`maxInventory` showing 5 instead of the
correct 6) and fixed by treating any "still in progress" item as always
present, regardless of the exact boundary time.

Beyond that, went a step further than usual: rather than just porting the
validated Python logic to JavaScript and trusting the translation,
installed the real SheetJS library in this sandbox and ran the *actual*
extracted app.js code verbatim -- the same code that runs in your browser
-- then recalculated that output through LibreOffice too. Identical
results, zero formula errors, confirming the real browser code path (not
just an equivalent prototype) produces correct output.

One honest caveat: unlike the engine logic (which has an automated test
for every behavior), this export-wiring code lives in app.js and depends
on browser-only APIs (`document`, the `XLSX` global), so it isn't part of
the `node tests/*.mjs` suite the way everything else in this project is --
it was verified through this direct end-to-end run instead, which is the
most rigorous check available without an actual browser.

## Deadlock trap diagnosed and now caught by validation

Diagnosed a real problem in a specific model, not a calculation bug:
adding "Queue" to the Worker Resource's own Serves list, when Putaway is
*already* worker-driven (its own `worker` + `useWorkerRate`), creates a
genuine deadlock -- confirmed directly by running the exact model both
ways: with "Queue" in the worker's destinations, Putaway's
`workCyclesStarted` was 0 for the entire 100-minute run (it never started
processing a single item, even though the worker carried items there);
without it, the same model correctly processed 19.

**Why**: Putaway already automatically pulls from Queue on its own,
because it's worker-driven. Adding Queue *again*, separately, to the same
worker's own Serves list creates two competing claims on the same worker's
attention. Since Queue keeps refilling from continuous arrivals, "carry
from Queue" always has fresh work waiting and permanently outranks "go
work at Putaway" in priority order -- so the worker never gets around to
actually doing the work, even though it keeps busily carrying items there.

Added a new validation warning that catches exactly this configuration:
a worker carrying from a buffer that feeds directly into a station the
*same* worker is also assigned to. Verified it fires precisely for the
trap, stays silent for the correct (working) configuration, and stays
silent when a genuinely different worker is involved (no real conflict
there).

Run the new test: `node tests/worker-buffer-deadlock-warning-test.mjs`

## Export filename now includes a timestamp

Traced through the actual refresh logic carefully -- both the on-screen
item log and the Excel export correctly rebuild from the current run's
data every single time "Run Simulation" is clicked (`setupAnimation`
unconditionally updates the shared model/result and re-renders after
every run). No staleness bug found there.

The most likely real-world explanation: every download previously used
the exact same filename ("item-activity-log.xlsx"), so downloading it
more than once could leave multiple similarly-named copies in your
downloads folder, making it easy to accidentally reopen an older one.
Fixed by including a date/time stamp in the filename (e.g.
`item-activity-log_2026-08-31_14-32-05.xlsx`), so every download is
distinct and it's obvious which one is the latest.

## Left panel (Add element / Inspector) can now be hidden

Added a "Hide panel" button in the header, next to the existing right
panel toggle -- collapses the left sidebar (the element palette and
inspector) to give the canvas more room, with the same smooth transition
and collapsed styling already used for the results panel on the right.

## Right-click Configure now matches the left panel exactly

Fixed: right-click an element and choose "Configure" now opens the same
rate configuration modal that the sidebar's "Configure rate..." button
does -- previously it only opened the sidebar inspector, requiring an
extra click to reach the actual settings. Still correctly falls back to
just opening the sidebar for element types with no rate modal (Decision
Points, whose real configuration is their output percentages, shown in
the sidebar itself).

Extracted the list of rate-configurable element types into one shared
constant, used by both the sidebar and the context menu, so the two paths
can't drift out of sync again.

## Equipment catalog is now editable, with a management UI

The catalog is no longer a fixed string -- it's structured data (42
default entries across 5 categories) persisted in your browser's local
storage, editable through a new "Manage equipment catalog" button:

- **Add a new entry**: pick a category, name it, optionally describe it
- **Remove any entry** with a single click
- **Reset to defaults** if you want to undo your changes (with a
  confirmation, since it's destructive)

Also added back the **Conveyor & sortation** category (belt conveyor,
roller conveyor, automated sortation system) that was flagged as missing
from the previous version.

Your additions/removals persist across sessions (stored under
`warehouseApp_equipmentCatalog` in local storage) and are automatically
used by "Identify equipment from photo" -- so if you add your own
equipment type, photo identification will check against it too, not just
the original 39.

Run the new test: `node tests/equipment-catalog-test.mjs`

## Point 4: carryCapacity on WorkerResource

A new "Carry capacity per trip" field on any Worker Resource, capping how
much it can carry regardless of what a source Buffer's batch size or a
Work Station's output quantity says -- makes carry capacity a genuine
property of the equipment itself, as requested, rather than something
reconfigured separately wherever the worker happens to serve.

Leaving it blank means no cap (uses whatever the source allows), which is
also the default for every existing model -- **confirmed zero
backward-compatibility impact**: every one of the 41 pre-existing test
files passed unchanged, since the new field defaults to `null` rather than
`1`.

Validated directly: a buffer configured with a batch size of 5, worked by
a worker capped at 2, never carries more than 2 in a single trip (49
trips, every one confirmed at exactly the cap). For a Work Station's
output, any units beyond the worker's own capacity now correctly flow
through the normal automatic push/pull mechanism instead of vanishing or
overflowing -- confirmed with a station producing 4 units at once, a
worker capped at 1, and a downstream buffer with room for only 1: the
downstream buffer never exceeds its own capacity, and the station
correctly shows as blocked most of the time waiting for the excess to
clear.

Run the new test: `node tests/worker-carry-capacity-test.mjs`

---

Points 1, 2, 3, 5, and 6 from the equipment-mapping discussion are still
pending -- 5 has no action needed (confirmed), and 1/2/3/6 are waiting on
your answer to the Conveyor element's capacity-semantics question
(parallel-independent items vs. single-file batch) before being built, so
that foundational piece isn't built on a guess.

## New element type: Conveyor

A genuinely new engine mechanic, not just a schema addition -- items move
independently through it, each with its own timer (true "Option A" as
confirmed with you: multiple items in transit simultaneously, each
released in FIFO order the moment its own transit time elapses, not as a
batch).

### Configuration
- **Capacity**: max items on the conveyor at once (or unlimited)
- **Processing time**: a full distribution spec (Fixed/Exp/Nor/Uni), the
  time each item independently takes to travel end-to-end
- Single output only (single-lane transport) -- both the canvas (blocks
  creating a second connection) and validateModel (errors if one somehow
  gets in via an uploaded JSON) enforce this, since the engine would
  otherwise silently use only the first and drop the rest

### Validated rigorously, with two real bugs caught and fixed
Built and tested against a fully hand-worked example (capacity 3,
10-second processing, arrivals every 2 units) before touching schema or
UI. Two genuine bugs were found and fixed during this process, not just
assumed away:

1. **Missing final-segment flush**: mean inventory was undercounting,
   because the engine never "closed out" the time segment between the
   last event and the end of the simulation. Caught because a hand
   calculation (2.6) didn't match the engine's reported value (2.2) --
   traced to the exact missing line rather than dismissed as rounding.
2. **Missing Conveyor support in the input-pulling functions**: a Work
   Station configured to pull directly from a Conveyor would have
   crashed, since `inputAvailable`/`takeInput` didn't know Conveyor was a
   push-only source (like Entrance), not a pull-based one (like Buffer).

Also confirmed: items correctly get rejected (not silently queued) when
arriving at a full conveyor with no buffer in between (consistent with
how Entrance->Buffer already behaves); dead-end conveyors correctly
complete items that reach their own ready time while correctly leaving
still-in-transit items as "in progress", not prematurely finished; and a
full canvas-state round trip (build -> save -> reload -> rebuild)
produces byte-identical simulation results.

Run the new tests: `node tests/conveyor-engine-test.mjs` and `node
tests/conveyor-schema-test.mjs`

---

Still pending from the equipment-mapping discussion: point 3 (the
composite Buffer+WorkStation+WorkerResource mapping for multi-stage robot
systems like HaiPick/AirRob, now simplified to just Conveyor+WorkerResource
given the new element type) and point 6 (a pick-to-light checkbox on
Buffer).

## Assigning a specific equipment type to a process element

Answers "how do I add a specific piece of equipment from the catalog to
my process" -- this connection didn't exist before; the catalog and the
canvas were completely separate.

Every Buffer, Work Station, Worker Resource, and Conveyor's Configure
modal now has an **"Equipment type"** dropdown, grouped by category,
listing every entry currently in your equipment catalog (including any
you've added yourself). Pick one -- e.g., a Buffer as "Double-deep
racking", a Worker Resource as "Reach truck" -- or leave it as "(not
assigned)".

This is descriptive metadata only -- it doesn't affect simulation math at
all, matching the same principle used for element names. What it does do:
- Shows up as a new "Equipment type" column in the Model Reference export
  sheet
- Survives a full save/reload round trip
- Lays the groundwork for the 3D view to eventually show the *specific*
  equipment icon (e.g., double-deep racking's distinct shape) rather than
  just a generic Buffer shape, once that mapping is built

Validated end-to-end: assignment flows correctly from the Configure modal
through to the built engine model, into the Model Reference export, and
survives a full round-trip through canvas state and back.

Run the new test: `node tests/equipment-type-assignment-test.mjs`

## Four real, pre-existing engine bugs found and fixed by systematic permutation testing

You asked what to check before building 40+ distinct 3D shapes, and to
help verify all process permutations already work correctly in both 2D
and 3D. Building one comprehensive test model that combined branching, a
conveyor, multiple workers, and a dead-end all together -- run through
the *actual* canvas-state pathway rather than a hand-built engine model
-- surfaced four genuine, pre-existing bugs. None of these were caused by
recent work; they were sitting in the core engine, undetected because
every prior test constructed engine models directly rather than going
through the full canvas-to-engine pipeline.

### 1. Conveyor couldn't pull from a plain upstream Buffer
A Buffer never pushes on its own -- it only gives up items when something
actively pulls or carries from it. Conveyor could only *receive* pushes
(from an Entrance, a worker delivery, a Work Station's flush), never
*pull*. Fixed: Conveyor now actively pulls from any Buffer input, the
same way a Work Station does.

### 2. workerCarriesOutput to a Work Station or Decision Point silently deadlocked
The worker correctly delivers the item into the destination's mailbox,
but the destination's own "is my input ready" check (`canPullFor`) only
ever looked at the non-worker-carried delivery path, never the mailbox.
The item would sit there forever, invisible to the logic meant to notice
it. Fixed in both `canPullFor` and `pullFor`.

### 3. A Decision Point routing to a plain Buffer didn't work at all
A Decision Point never actively pushes its held item -- it waits to be
pulled, which works fine when downstream is an Exit (pulls on its own
departure schedule) or another Work Station/Decision Point (auto-pulls).
A Buffer never pulls, so the item sat "held" forever. Fixed by adding the
same active-push logic Work Station already had for this exact situation.

### 4. The most significant: uncalibrated models silently gave every worker zero travel time
`pixelsPerUnit: null` is the app's default for any model built from
scratch without uploading and calibrating a floor plan image -- likely
the single most common way to use this app. In that case, `modelFromState`
fell back to raw `{x, y}` pixel positions instead of `{row, col}`. The
engine's `elementDistance` function only understands `{row, col}` and has
a defensive guard that silently returns **zero distance** for anything
else. The practical effect: every worker in every from-scratch,
uncalibrated model would teleport instantly between any two points,
regardless of actual distance, with no error or warning anywhere.

**Fixed at the root**: `modelFromState` now always resolves a valid
pixel-spacing value (falling back to the same default the 2D canvas
itself uses when uncalibrated), so position is always `{row, col}`,
matching what the engine's distance calculations require. Verified
directly: a worker carrying between two points 5 grid cells apart (25m at
this model's scale) now correctly shows a distance of exactly 25 and a
travel time of exactly 25÷84 minutes -- previously this would have been 0
and 0.

All four fixes were validated against the full 49-file test suite with
zero regressions, plus dedicated new tests for each:
`comprehensive-permutation-test.mjs` (covers all three engine-flow fixes
together, end-to-end) and `uncalibrated-distance-test.mjs` (the
zero-travel-time fix specifically, including confirmation that calibrated
models remain unaffected).

## Point 2 done: configurable dimensions for all equipment-bearing element types

Extended the pattern already built for Buffer/racking to Work Station,
Worker Resource, and Conveyor -- every one now has a "Physical
dimensions" section in its Configure modal:

- **Work Station**: width, depth, height
- **Worker Resource**: width, depth, height (footprint) -- default values
  match a walking human; set larger dimensions (e.g. 1.2 x 2.2 x 2.0m) for
  equipment like a forklift or reach truck
- **Conveyor**: width, visual length, height

All descriptive/visual only, matching the same principle as equipment
type -- none of this affects the simulation.

**Validated with the real Three.js library, not just by inspection**:
confirmed the default dimensions reproduce the exact original hardcoded
shapes (bench top at y=0.9, leg height 0.86; conveyor bed at y=0.4, rails
at z=±0.32 -- byte-for-byte identical to before this change), and that
custom dimensions scale correctly (a 2.8m-wide bench, a 3m-long conveyor,
a forklift-sized worker footprint all produce exactly the expected
geometry).

**Honest limitation carried forward from before**: the worker figure is
scaled as a whole (uniform width/depth scale, independent height scale)
rather than rebuilt with different geometry -- a humanoid shape stretched
to forklift size will look like a stretched human, not an actual
forklift. Giving different equipment types genuinely distinct shapes is
what point 3 (next) is for.

## Add specific equipment directly from the palette, and 2D scales with it

Two changes addressing this directly.

### 1. New "Or add specific equipment from the catalog" dropdown
Right below the existing 7 generic palette buttons, a new dropdown lists
every entry in your equipment catalog (grouped by category, including
anything you've added yourself). Pick one -- e.g. "Double-deep racking"
-- and it creates the correct underlying process element (Buffer, in
this case) with that equipment type and its default dimensions already
set, landing in your Unplaced tray exactly like the generic buttons do.

Every catalog entry now carries a `baseType` -- the process element it
maps to. Mapped by how each actually behaves in the simulation, not just
by category:
- Racking & storage -> Buffer
- Material handling equipment -> Worker Resource
- Workstations -> Work Station (except "Manual sorting point" -> Decision Point)
- Conveyor & sortation -> Conveyor (except "Automated sortation system" ->
  Decision Point, matching the sortation-diverter 3D shape from before)
- Warehouse automation -> mixed: rack-climbing/retrieval systems (HaiPick,
  QuickBin Ultra, AirRob, AS/RS, cube storage, 4-way shuttle) -> Conveyor;
  mobile goods-to-person systems (P800, T-Sort, generic AMR) -> Worker
  Resource; fixed robotic arms/humanoid -> Work Station
- Entrance & exit structures -> Entrance (use the generic Exit button +
  Configure if you want an Exit version of a dock door or roller shutter)

Also added a "Process element type" dropdown to the "add new catalog
entry" form in Manage Equipment Catalog, since custom entries need this
mapping too, or they wouldn't work with the new picker.

### 2. 2D canvas boxes now scale to match configured physical dimensions
Previously every element was the same fixed size on the 2D canvas
regardless of type. Now, any element with configured dimensions (Buffer,
Work Station, Worker Resource, Conveyor) sizes its 2D box from those real
-world measurements, converted using the exact same scale the 3D view and
simulation engine already use -- a 3m-wide rack now visibly looks bigger
on the 2D canvas than a 1.3m-wide one, at the correct relative
proportions. Entrance/Exit/Decision Point (which have no dimensions
field) keep their original fixed size. Clamped to a sensible minimum so
elements stay visible and clickable even at a very large scale (e.g. a
100m/cell warehouse).

**Validated**: confirmed every one of the 45 catalog entries has a valid
baseType (no gaps, no invalid mappings), spot-checked the key/nuanced
mappings directly (racking, sortation, AS/RS-style automation, goods-to-
person), and ran the full pipeline end-to-end -- selecting "Double-deep
racking" from the picker, building the engine model, and running the
simulation, confirming the equipment type survives all the way through.
Also validated the 2D sizing math directly: a bigger rack produces a
visibly bigger box, and a small rack in a very large-scale (100m/cell)
layout correctly clamps to the minimum rather than becoming invisible.

Run the new test: `node tests/add-equipment-from-catalog-test.mjs`

## 3D view removed

All 3D features (Three.js view, 3D toggle, per-shape 3D icons) have been
removed. The app is 2D-only. Equipment type and physical dimensions remain:
they scale the 2D boxes and appear in the Model Reference export, and never
affect simulation math.

## 2D robustness pass: three real bugs fixed

Found by `tests/random-combination-test.mjs` (400 random graphs through the
real canvas-to-engine pipeline, checking invariants and item conservation):

1. **Exit fed directly by a Conveyor crashed the run.** Exits now pull from a
   Conveyor's front item once it is ready.
2. **Decision Point after a Conveyor gave NaN cycle time** (items left the
   conveyor without an enter time).
3. **Items in a worker's carry at the end of the run vanished from the item
   log** (the pending event was discarded before the end-of-run sweep).

Also: half-configured connections (missing group size / output count / split
percentage) now fall back to 1 / 1 / even split instead of producing NaN.

## Photo identification removed; VSM fixes

- The "Identify equipment from photo" button (and its external API call) was
  removed. The equipment catalog, add-from-catalog and dimensions remain.
- Value stream map: Conveyors now appear (transit time counts toward PLT);
  PLT/VAT weight parallel stations and Decision Point branches by the share
  of units routed through each, so three parallel stations count as one
  cycle time, not three; arrows are drawn only between truly connected
  neighbours; a buffer that never releases an item no longer makes PLT
  infinite. Tests: `tests/vsm-scenarios-test.mjs`.

## Exit is now a zero-time sink

Items reaching an Exit are removed at the same simulated instant: no timer,
no interdeparture/quantity logic, no `departure` events. Inputs are drained
inside `propagate()` (`sinkItems` in engine.mjs); pushes from Entrances,
Work Stations, Conveyors and Decision Points are accepted immediately via
`tryDeliver`. `objectsLeaving` counts ITEMS (a group-size-3 pull counts 3).
`departuresMissed` is always 0 and `serviceLevel` 1 (fields kept for export
and UI compatibility). The Exit's interdeparture/quantity settings remain in
the model JSON but are ignored. Tests: `tests/exit-sink-test.mjs`.

## Exit sink follow-ups

Older README sections above that describe the Exit's departure pacing (for
example the receiving-dock backlog story and the "every N" VSM label) are
superseded by the zero-time sink. Follow-up changes:
- The Exit's Configure dialog now only explains that it is an instant,
  optional sink (no rate or quantity fields).
- Exit stats are just `objectsLeaving` (no `departuresMissed`/`serviceLevel`),
  and the matching sanity-check row and Excel note are gone.
- The VSM shows the Exit as "instant" (Excel: "0 (instant sink)").
- Validation warns about an Exit with nothing feeding it or with outgoing links.
- Processes may end at a Buffer, Work Station or Conveyor with no Exit.
- Tests: `tests/exit-optional-test.mjs` (all 14 sample models, with/without Exit).

## Import your own model

Left panel, under "Load a test model": **Import your own model (.json)**. Paired
with **Download model JSON** and a paste box under "View model JSON". All three
go through one validator (`checkImportedModel`, model.mjs) and one loader
(`loadModelIntoCanvas`, app.js). Saved layouts are re-anchored uniformly, so
export -> import -> export never drifts. Positions keep real distances: the
imported grid scale replaces an earlier model-derived scale, but never a real
Set-scale calibration. Tests: `tests/import-model-test.mjs`.

## Excel template workflow (operators fill in, tool imports, results come back)

- `templates/warehouse-model-template-BLANK.xlsx` and `...-EXAMPLE.xlsx` (the example is the fixed 5-minute receiving-to-staging warehouse in a U layout). Sheets: Start Here, Control, Processes, Flow, Layout Map (live, formula-driven floor view), Phases, Schedule, Resources. Yellow cells are inputs; dropdowns on Type, distribution, arrival pattern and Yes/No columns.
- Left panel > "Import a filled-in Excel template" reads the workbook (SheetJS, from the CDN like the Excel export), validates every cell with sheet and row numbers in the messages, and only then replaces the canvas. A refused file changes nothing. Optional "Run right after importing".
- "Download results workbook (Excel)" now begins with the same input sheets (About this file, Control, Processes, Flow, Phases, Schedule, Resources) followed by the existing result sheets, so a results file can be edited and uploaded again. Result sheets are ignored on import.
- "Layout picture (SVG / PNG)" draws each step at its Layout row/column with arrows (flow counts, routing %), per-step numbers after a run, utilisation bars, and a "likely bottleneck" outline (busy >= 85% and a queue/belt feeding it averages >= 1 item; a heuristic, not a proof). Before any run it draws the layout only.
- Code: `spreadsheet.mjs` (all cell rules, pure), `layoutPicture.mjs` (pure SVG), `tools/make-template.mjs` + `tools/build_template.py` (regenerate templates; needs python3 + openpyxl).
- Distribution cells: Fixed=Param 1; Exp=mean; Nor=mean, sd; Uni=min, max; Dis="value:pct; value:pct" in Param 1.
- Not carried by the sheets: element dimensions (descriptive only) and a random (non-Fixed) Buffer starting quantity (kept as one number, with a warning on export). Exit has no settings (zero-time sink).
- Tests: `spreadsheet-roundtrip-test.mjs` (all 16 samples, identical results), `excel-template-test.mjs` (real .xlsx via SheetJS; reports SKIPPED if the xlsx npm package is not installed), `layout-picture-test.mjs`.

## Movement time from receiving to the racking (two ways)

- `models/simple-warehouse-move-option1-fixed-step.json`: a "Move to rack" WorkStation (Fixed 1 min) between Receiving and Putaway. Adds latency only; one pallet moves at a time, so it can queue only if its time exceeds the arrival gap.
- `models/simple-warehouse-move-option3-forklift.json`: Receiving -> Receiving bay (Buffer) -> carried by a Forklift (WorkerResource, 60 m/min, destination = bay) -> Rack-side staging (Buffer) -> Putaway. Layout cell 15 m; bay to rack-side = 2 cells = 30 m = 0.5 min loaded, 0.5 min empty return. Travel is straight-line (Euclidean) between element positions, not aisle (Manhattan) distance.
- The carry must be Buffer -> Buffer. A carried Buffer that feeds a WorkStation directly is pulled by that station itself and the worker is bypassed; `validateModel` now warns about this case.
- Both hand-calculated in `tests/movement-options-test.mjs` (Option 1: 91 orders, move step busy 94/480; Option 3: forklift 94 pickups, travel 93.75 min = 19.5%, plus a slow-forklift case).
- Not modelled: separate load/unload time (fold it into the station times; the engine's Buffer `handlingTime` exists but is not exposed in the UI or Excel template), aisle geometry, forklift battery/charging.
