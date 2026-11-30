# Weldments for PhysCAD

A plugin for the PhysCAD 3D CAD program, made by a metal fabricator for metal fabricators. It
turns a few sketch lines into a welded frame that can actually be sawn and welded, with the cut
list and drawings to build it from.

![A gate frame with its braces kept inside the frame](docs/gate.png)

**User manual:** [Weldments-Manual-v1.0.pdf](docs/Weldments-Manual-v1.0.pdf) (PDF, 10 pages).

The panel follows the job in three steps:

## 1 Lines

Draws the lines the frame is built on, as ordinary sketches: a table, shelf, gate, trestle
or stair straight from its sizes, a frame raised from an outline, lines between two picks, corner
braces, repeats and mirrors, and a reference plane through three points. (This was the separate
Wireframe plugin up to version 0.4.)

## 2 Members

Builds frame members along those lines, or along any sketch lines or straight body edges.

- **Profiles**: square, rectangular and round tube, angle, flat, round and square bar, IPE, HEA,
  HEB, IPN, UPN, aluminium T-slot. An option adds **US stock**: inch tube, NPS pipe, angle, flat
  and bar, W and S beams, C channels, inch T-slot.
- **Joints a saw can cut**: one mitre per corner at most, everything else butted; a saw angle
  limit; braces stay inside the frame with a two-cut point; straight runs stay one bar; round
  tubes can be notched to fit; an optional weld gap.
- **Turn one member**: a picked member turns about its own line in 90° steps (a beam leg with
  its web the other way); the weldment is built again with the joints to suit, and the turn
  survives Rebuild.
- **Plates and parts**: end caps (flush or extended, with holes), gussets, stair brackets, rows
  of holes, castors and levelling feet with matching mounting plates, a DXF of every plate.

## 3 Output

- **Paperwork**: cut list with weights, bars to buy, weld length and cost (PDF), a printable cut
  sheet, PhysCAD drawings with an assembly view and part numbers, and sheets for the plates.
- **Frame analysis**: a static beam check (deflection, stress, safety factor, buckling). Loads
  spread along members, at their middles or at a picked point; a report sheet (views, how it
  bends, loads, results, a table per member) as a drawing or PDF.
- **Units**: everything is written in mm and kg, or in inches and pounds with one switch.

![A sheet of plates and parts](docs/plates-sheet.png)

## Settings

A fourth tab for what stays the same from job to job: inches and pounds, US profiles, the saw's
steepest mitre and blade width, the bar length, prices, the page size of the cut list PDF, of the
cut sheet drawings and of the analysis report (A4, A3, A2, Letter, Tabloid), and a folder that
saved files go straight into.

## Install

1. Download `weldments.physcadplugin` from the [dist](dist) folder (`./package.sh` makes it again
   from the source folder).
2. In PhysCAD, open the plugin manager and install the file.

**Coming from the separate Wireframe plugin?** Weldments 0.16 has it built in. Wireframes made
with the old plugin keep their lines, but only the old plugin can rebuild them from their
outline: its last version (0.5.0, in the [deprecated](deprecated) folder) still works for that
and gets no further changes. Scripts: its commands are now Weldments commands named `wire…`
(`wireRaise`, `wireShape`, `wireList`, …).

## Working on the code

The plugin is the `weldments` folder: `plugin.json`, `main.js` (the plugin, one file, no
imports), `panel.html` and `panel.js` (its side panel) and `icon.svg`. PhysCAD can load a folder
directly as a development plugin, so a change shows after a reload, with no packing step.
(`deprecated/wireframe` is the frozen last version of the old separate plugin: fix things in
`weldments`.)

`main.js` has two parts that keep to themselves: LINES (in a scope of its own, commands named
`wire…`, storage keys `lines.…`) and MEMBERS (everything else). The panel has the same split:
the Lines step's code is in its own scope at the end of `panel.js`.

Inside `main.js` all lengths are mm, angles degrees and weights kg; the inches switch only
changes how things are written out. The joint logic is the pure function `planFrame`, which can
be run and tested without PhysCAD.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the fabrication rules any change to the joints has
to keep.

## A word of caution

The section tables (metric and US), castor and foot sizes are nominal catalogue values typed in
by hand: check them against your supplier's data before ordering. The T-slot shapes are generic.
The frame analysis is plain beam theory and no substitute for an engineer where safety matters.

## Licence

MIT, see [LICENSE](LICENSE). Made by FERRUM D Gentile, <https://ferrum-d.com>.
