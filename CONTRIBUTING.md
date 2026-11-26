# Contributing

Fixes, new profiles, better joints and new ideas are welcome: fork, change, open a pull request.

## The rules the joints follow

Weldments should always pick the easiest option for the person at the saw. A change to
`planFrame` has to keep these:

- At most one mitred pair of members per corner; everything else butts. On a table or box the
  top and bottom rings are mitred, legs and connecting pieces butted.
- A mitre steeper than the saw limit (default 45 degrees) becomes a butt joint.
- A mitre only where both members get a plain single-angle cut.
- Two cuts on one end are acceptable only when they are made by flipping the piece over
  (180 degrees), never a quarter turn apart, and only when they can't be avoided nicely.
- A diagonal brace stays inside the frame, pointed, cut against both members it meets.
- Lines that carry on in a straight row are one member. A straight bar is never cut into pieces.
- Sloped free ends (stringer feet, leaning legs) are cut level by default.
- Leaning legs sit under the level frame with one level cut, flush with its outer faces.

## Practical points

- One `main.js` per plugin, no imports, no build step.
- Lengths in mm, angles in degrees, weights in kg inside the code. Text for the user goes
  through the unit helpers (`dS`, `lenS`, `wS`) so the inches switch keeps working.
- New profile sizes: add them to `CATALOG` (metric) or `usCatalog()` (inch) and check the
  weight per length the plugin reports against the catalogue value.
- Panels: one section open at a time by default, and the info line at the bottom stays.
- Test a change in a scratch document before sending it.
