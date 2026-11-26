# Weldments and Wireframe for PhysCAD

Two plugins for the PhysCAD 3D CAD program, made by a metal fabricator for metal fabricators.
They turn a few sketch lines into a welded frame that can actually be sawn and welded, with the
cut list and drawings to build it from.

![A gate frame with its braces kept inside the frame](docs/gate.png)

## Weldments

Builds frame members along sketch lines or straight body edges.

- **Profiles**: square, rectangular and round tube, angle, flat, round and square bar, IPE, HEA,
  HEB, IPN, UPN, aluminium T-slot. An option adds **US stock**: inch tube, NPS pipe, angle, flat
  and bar, W and S beams, C channels, inch T-slot.
- **Joints a saw can cut**: one mitre per corner at most, everything else butted; a saw angle
  limit; braces stay inside the frame with a two-cut point; straight runs stay one bar; round
  tubes can be notched to fit; an optional weld gap.
- **Plates and parts**: end caps (flush or extended, with holes), gussets, stair brackets, rows
  of holes, castors and levelling feet with matching mounting plates, a DXF of every plate.
- **Paperwork**: cut list with weights, bars to buy, weld length and cost (CSV), a printable cut
  sheet, PhysCAD drawings with an assembly view and part numbers, and sheets for the plates.
- **Frame analysis**: a static beam check (deflection, stress, safety factor, buckling).
- **Units**: everything is written in mm and kg, or in inches and pounds with one switch.

![A sheet of plates and parts](docs/plates-sheet.png)

## Wireframe

Draws the lines Weldments builds on, as ordinary sketches: a table, shelf, gate, trestle, truss
or stair straight from its sizes, uprights raised from an outline, lines between two picks,
corner braces, repeats and mirrors, and a reference plane through three points.

## Install

1. Download `weldments.physcadplugin` and `wireframe.physcadplugin` from the [dist](dist) folder
   (`./package.sh` makes them again from the source folders).
2. In PhysCAD, open the plugin manager and install each file.

## Working on the code

Each plugin is one folder: `plugin.json`, `main.js` (the plugin, one file, no imports),
`panel.html` and `panel.js` (its side panel) and `icon.svg`. PhysCAD can load a folder directly
as a development plugin, so a change shows after a reload, with no packing step.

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
