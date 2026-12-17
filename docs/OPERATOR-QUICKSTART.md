# Warehouse Simulator: quick start for operators

You don't need to install anything. Use whichever of these suits you:

- **Web version**: open the address your team gives you. Click **Sign in**
  (top right) to keep your models in the cloud and open them from any computer.
- **Standalone file**: open `warehouse-simulator.html` by double-clicking it.
  There's no account; you save your work as Excel or JSON files. (Get the file
  from the web version: left panel, **5 Save & share**, *Download the
  standalone simulator*.)

**Your files stay on your computer.** Files you open are read and simulated
in your browser, never uploaded. Online accounts are still being tested; until
they are live, keep your work by downloading it (step 5). Click **How this works
& your data** in the yellow bar at the top of the page for a summary.

## Find your way around

- **The step bar** (under the title) shows where you are:
  *1 Start, 2 Build & tweak, 3 Run, 4 Review & compare, 5 Save & share*.
  On its right, **Next step** tells you what to do now, with a button that
  does it.
- **The Checklist** (top of the right panel) lists everything that needs your
  attention in one place: missing connections, settings that aren't valid,
  and results that are out of date. Click **Show** or **Fix** next to an item
  to jump straight to it.

## 1. Start

In the left panel, under **1 Start**:

- **Open a sample warehouse…** picks a ready-made model. *Open & run* loads it
  and shows results straight away. "Receiving dock" is the best first one.
- **Open a file (Excel or JSON)…** opens a filled-in Excel template or a saved
  model. The blank template and a filled-in example are just below.
- **Start a blank model** gives you an empty canvas.

## 2. Build and tweak

- Click a step type under **2 Build & tweak** (Entrance, Buffer, Work station,
  Exit…) and it appears on the canvas.
- **Tip:** select an element first, and the next one you add is placed after
  it and connected. Click Entrance → Buffer → Work station → Exit and you have
  a working process.
- To add a parallel step (e.g. a second teller), select the buffer in front
  of it and add a Work station. Then drag the new station's dot onto the next
  step to connect its output.
- Click any element to change its name, times and settings under
  **Selected element**.

## 3. Run

Click **▶ Run simulation** (top bar, or the Next step button). Run settings
are in the top bar: *Run length*, *Time unit*, *Repeats* (how many times the
run is repeated and averaged) and *Seed* (leave empty for random). A setting
that isn't valid turns red and appears in the Checklist.

## 4. Review and compare

Results appear in the right panel, and the Value Stream Map opens from the bar
at the bottom.

To test a change:

1. Click **Use current model as baseline**. This is how your warehouse works
   today.
2. Change something: add a worker, speed up a station, change arrivals.
3. Run again. **Compare with baseline** shows:

| Colour | Meaning |
|---|---|
| Green | Better than the baseline |
| Red | Worse than the baseline |
| Brown | Changed, neither good nor bad by itself (e.g. utilisation) |

Both runs use the same random numbers, so differences come from your change,
not from luck. You can also set a baseline from a file (*Baseline from
file…*) or from a cloud model (*Use as baseline*).

## 5. Save and share

Under **5 Save & share**:

- Web version, signed in: **Save** keeps the model in the cloud; *Save as
  new…* keeps a copy, e.g. "Dock A – 2 extra pickers".
- Anywhere: download the model (JSON), the model plus results (Excel; this
  workbook also works as a template you can edit and open again), or the
  results (JSON). The comparison can be downloaded from the right panel.

## Tips

- Keep one baseline per site and give each scenario a clear name.
- Select an element (or several) and press **Delete** to remove it. **Ctrl+Z**
  undoes a deletion and **Ctrl+Y** redoes it.
- Right-click an element to duplicate or delete it. Drag a box on empty
  canvas to select several elements and move them together.
- **▲ Hide** (top right) hides the top bar for more room. Run stays available
  in the slim bar that remains.
