// Weldments for PhysCAD. Two parts in one file (PhysCAD plugin rule: one file, no imports):
// 1. LINES: makes the wireframe a frame is built on, as ordinary sketches (was the Wireframe plugin).
// 2. MEMBERS: builds frame members along sketch lines / body edges from a standard profile, trims
//    the ends (mitre or butt), and makes a cut list, a cut sheet, drawings and an analysis.
// All lengths mm, all angles degrees.
"use strict";

// ================================================================ PART 1: LINES
// What used to be the Wireframe plugin: 3D wireframes out of ordinary sketches. PhysCAD sketches
// are flat, so a frame in space is several sketches on several planes; this part works out the
// planes and makes the sketches (on origin planes at an offset: no construction planes needed).
// The result is plain sketch lines: editable, and what the members are built on.
// It keeps to itself: its commands are named wire… (wireRaise, wireList, …) and what it stores is
// kept under lines.… so neither gets in the way of the members part below.
// A message at the bottom of the window. PhysCAD lets a plugin show five in ten seconds and
// refuses the sixth with an error: a message that isn't shown must never make a command fail.
const toast = async (text, kind) => { try { await toast(text, kind); } catch (x) { /* not shown */ } };
const WIRE = ((HOST) => {
const wireId = (id) => `wire${id[0].toUpperCase()}${id.slice(1)}`;
const physcad = HOST ? {
  commands: { run: (id, args) => HOST.commands.run(id, args), register: (c) => HOST.commands.register({ ...c, id: wireId(c.id) }) },
  storage: { get: (k) => HOST.storage.get(`lines.${k}`), set: (k, v) => HOST.storage.set(`lines.${k}`, v) },
  ui: HOST.ui,
} : undefined;
// ---------------------------------------------------------------- small vector maths
const TOL = 0.01; // mm: closer than this is the same place / the same plane
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l < 1e-12 ? [0, 0, 0] : mul(a, 1 / l); };
const rnd = (v, d = 4) => { const f = 10 ** d; return Math.round(v * f) / f || 0; };
const num = (v) => String(rnd(v, 2));
const same = (p, q) => len(sub(p, q)) < TOL;
const P3 = (v, what) => { if (!Array.isArray(v) || v.length !== 3 || v.some((q) => typeof q !== "number" || !isFinite(q))) throw new Error(`${what} must be [x, y, z] in mm`); return v; };

// ---------------------------------------------------------------- which sketch each line goes in (pure maths)
// An origin plane's frame at an offset, as PhysCAD lays it out.
const FRAMES = {
  XY: (o) => ({ origin: [0, 0, o], x: [1, 0, 0], y: [0, 1, 0] }),
  XZ: (o) => ({ origin: [0, -o, 0], x: [1, 0, 0], y: [0, 0, 1] }),
  YZ: (o) => ({ origin: [o, 0, 0], x: [0, 1, 0], y: [0, 0, 1] }),
};
// the planes a line lies in: [plane name, its offset]
function planesOf(l) {
  const d = sub(l.B, l.A), out = [];
  if (Math.abs(d[2]) < TOL) out.push(["XY", l.A[2]]);
  if (Math.abs(d[1]) < TOL) out.push(["XZ", -l.A[1]]);
  if (Math.abs(d[0]) < TOL) out.push(["YZ", l.A[0]]);
  return out;
}
// lines -> {flat: [{plane, offset, lines}], skew: [line]}: as few sketches as will hold them all.
function assignPlanes(lines) {
  const key = (p, o) => `${p}|${rnd(o, 2)}`, left = lines.map((l) => ({ l, c: planesOf(l) })), flat = [];
  const skew = left.filter((q) => !q.c.length).map((q) => q.l);
  let rest = left.filter((q) => q.c.length);
  while (rest.length) {
    const count = new Map();
    for (const q of rest) for (const [p, o] of q.c) { const k = key(p, o); count.set(k, (count.get(k) || { p, o, n: 0 })); count.get(k).n++; }
    const best = [...count.values()].sort((a, b) => b.n - a.n || "XYXZYZ".indexOf(a.p) - "XYXZYZ".indexOf(b.p) || a.o - b.o)[0];
    const k = key(best.p, best.o), mine = rest.filter((q) => q.c.some(([p, o]) => key(p, o) === k));
    flat.push({ plane: best.p, offset: rnd(best.o, 4), lines: mine.map((q) => q.l) });
    rest = rest.filter((q) => !mine.includes(q));
  }
  return { flat, skew };
}
function cleanLines(lines) {
  const out = [];
  for (const l of lines) {
    if (len(sub(l.B, l.A)) < 0.5) continue;
    if (out.some((o) => (same(o.A, l.A) && same(o.B, l.B)) || (same(o.A, l.B) && same(o.B, l.A)))) continue;
    out.push({ A: l.A, B: l.B });
  }
  return out;
}
// The distinct end points of some lines.
function nodesOf(lines) { const out = []; for (const l of lines) for (const P of [l.A, l.B]) if (!out.some((q) => same(q, P))) out.push(P); return out; }

// A line's ends in a fixed order (however it was drawn): the start is the end nearer minus on its main axis.
function ordered(l) {
  const d = sub(l.B, l.A), k = [0, 1, 2].reduce((m, i) => (Math.abs(d[i]) > Math.abs(d[m]) + 1e-9 ? i : m), 0);
  return d[k] < 0 ? { A: l.B, B: l.A } : { A: l.A, B: l.B };
}
// A place on a pick: start | mid | end | fromStart | fromEnd (with dist, mm).
function placeOn(pick, pos, dist) {
  if (pick.P) return pick.P;
  const { A, B } = ordered(pick), L = len(sub(B, A)), u = unit(sub(B, A));
  if (pos === "start") return A;
  if (pos === "end") return B;
  if (pos === "fromStart" || pos === "fromEnd") {
    const d = Number(dist);
    if (!isFinite(d) || d < -TOL || d > L + TOL) throw new Error(`The distance (${dist}) must be between 0 and the line's length (${num(L)})`);
    return pos === "fromStart" ? add(A, mul(u, d)) : sub(B, mul(u, d));
  }
  return mul(add(A, B), 0.5);
}

// The lines of a table: w (X) by d (Y), h high, standing on Z = 0 with a corner at `at`.
// legs: straight | splayed (A-frame: they lean out along the short sides by `lean` degrees) |
// tripod (two on one short side, the third in the middle of the far one; they lean out from the
// middle). stretcher: 0 (none) or the lower rails' height; sides: short | long | all | h (short
// sides and a rail joining them) | hl (long sides and a rail joining them). diag: none | back |
// xback | sides (diagonal braces from a foot to the next leg's top).
function tableLines(p) {
  const w = Number(p.w), d = Number(p.d), h = Number(p.h), at = p.at || [0, 0, 0];
  if (!(w > 0) || !(d > 0) || !(h > 0)) throw new Error("Give the table's width, depth and height (more than 0)");
  const lean = (Math.max(-45, Math.min(60, Number(p.lean) || 0)) * Math.PI) / 180, kind = ["splayed", "tripod"].includes(p.legs) ? p.legs : "straight", out = h * Math.tan(lean);
  const alongX = w >= d, C = [[0, 0], [w, 0], [w, d], [0, d]], P = (x, y, z) => [at[0] + x, at[1] + y, at[2] + z];
  const lines = C.map((c, i) => ({ A: P(c[0], c[1], h), B: P(C[(i + 1) % 4][0], C[(i + 1) % 4][1], h) }));
  // the legs: where each meets the top, and where its foot is
  let tops;
  if (kind === "tripod") tops = alongX ? [[0, 0], [0, d], [w, d / 2]] : [[0, 0], [w, 0], [w / 2, d]];
  else tops = C;
  const feet = tops.map(([x, y]) => {
    if (kind === "straight" || Math.abs(out) < 1e-9) return [x, y];
    if (kind === "tripod") { const vx = x - w / 2, vy = y - d / 2, l = Math.hypot(vx, vy) || 1; return [x + (vx / l) * out, y + (vy / l) * out]; }
    return alongX ? [x, y + (y < d / 2 ? -out : out)] : [x + (x < w / 2 ? -out : out), y];
  });
  const legAt = (i, z) => { const f = z / h; return P(feet[i][0] + (tops[i][0] - feet[i][0]) * f, feet[i][1] + (tops[i][1] - feet[i][1]) * f, z); };
  tops.forEach((t, i) => lines.push({ A: legAt(i, 0), B: legAt(i, h) }));
  if (p.bottom && kind !== "tripod") for (let i = 0; i < 4; i++) lines.push({ A: legAt(i, 0), B: legAt((i + 1) % 4, 0) });
  const s = Number(p.stretcher) || 0, sides = p.sides || "short";
  if (s > 0) {
    if (s >= h) throw new Error("The lower rails must be below the table top");
    const rail = (i, j) => ({ A: legAt(i, s), B: legAt(j, s) }), mid = (l) => mul(add(l.A, l.B), 0.5);
    if (kind === "tripod") { // the two legs of the one side are 0 and 1, the third is 2
      if (sides === "all") lines.push(rail(0, 1), rail(1, 2), rail(2, 0));
      else if (sides === "long") lines.push(rail(0, 2), rail(1, 2));
      else { const r = rail(0, 1); lines.push(r); if (sides === "h" || sides === "hl") lines.push({ A: mid(r), B: legAt(2, s) }); } // a T
    } else {
      const shortPairs = alongX ? [[1, 2], [3, 0]] : [[0, 1], [2, 3]], longPairs = alongX ? [[0, 1], [2, 3]] : [[1, 2], [3, 0]];
      const pairs = sides === "all" ? [...longPairs, ...shortPairs] : sides === "long" || sides === "hl" ? longPairs : shortPairs, rs = pairs.map(([i, j]) => rail(i, j));
      lines.push(...rs);
      if (sides === "h" || sides === "hl") lines.push({ A: mid(rs[0]), B: mid(rs[1]) });
    }
  }
  if (kind !== "tripod" && p.diag && p.diag !== "none") {
    const low = s > 0 && s < h ? s : Math.min(100, h / 4); // from the lower rails' height (or just above the floor) up to the next leg's top
    const brace = (i, j) => ({ A: legAt(i, low), B: legAt(j, h) });
    if (p.diag === "sides") for (const [i, j] of alongX ? [[1, 2], [0, 3]] : [[0, 1], [3, 2]]) lines.push(brace(i, j));
    else { const [i, j] = alongX ? [3, 2] : [1, 2]; lines.push(brace(i, j)); if (p.diag === "xback") lines.push(brace(j, i)); }
  }
  return lines;
}

// More ready-made frames. Each: its fields for the panel, and its lines from them.
const ring4 = (C, z) => C.map((c, i) => ({ A: [c[0], c[1], z], B: [C[(i + 1) % 4][0], C[(i + 1) % 4][1], z] }));
const need = (p, ...ks) => { for (const k of ks) if (!(Number(p[k]) > 0)) throw new Error(`Give "${k}" (more than 0)`); };
const SHAPES = {
  table: { name: "Table", fields: [["w", "Width (X)", 1200], ["d", "Depth (Y)", 800], ["h", "Height", 750], ["lean", "Leg angle", 10, "How far A-frame and tripod legs lean from upright, in degrees"], ["stretcher", "Rails at height", 0, "The lower rails' height above the floor; 0: no lower rails"]],
    selects: [["legs", "Legs", [["straight", "Straight"], ["splayed", "A-frame"], ["tripod", "Tripod"]], "A-frame: the legs lean out along the short sides. Tripod: two legs on one short side, the third in the middle of the far one"],
      ["sides", "Lower rails", [["short", "Short sides"], ["long", "Long sides"], ["all", "All round"], ["h", "T / H, short sides"], ["hl", "T / H, long sides"]], "T / H: rails on those sides and one joining them along the middle (on a tripod: a T to the third leg). Needs a height above"],
      ["diag", "Diagonal brace", [["none", "None"], ["back", "One, back"], ["xback", "Cross, back"], ["sides", "Short sides"]], "From low on one leg (at the lower rails' height, or 100 above the floor) to the next leg's top"]],
    checks: [["bottom", "Outline on the floor too (a box)", false]], lines: tableLines },
  shelf: { name: "Shelf unit", fields: [["w", "Width (X)", 1000], ["d", "Depth (Y)", 400], ["h", "Height", 1800], ["n", "Levels", 5], ["gap", "First level at", 100, "The lowest level's height above the floor"]],
    selects: [["diag", "Diagonal brace", [["none", "None"], ["back", "One, back"], ["xback", "Cross, back"], ["sides", "Each side"]], "Between the lowest and the highest level"], ["cross", "Under levels", [["none", "Nothing"], ["short", "Across depth"], ["long", "Along width"], ["t", "Both (a T)"]], "A support in the middle of every level"]], lines(p) {
    need(p, "w", "d", "h"); const n = Math.round(Number(p.n) || 0), g = Math.max(0, Number(p.gap) || 0);
    if (n < 2) throw new Error("A shelf unit needs 2 levels at least");
    if (g >= p.h) throw new Error("The lowest level must be below the top");
    const C = [[0, 0], [p.w, 0], [p.w, p.d], [0, p.d]], out = C.map((c) => ({ A: [c[0], c[1], 0], B: [c[0], c[1], p.h] }));
    for (let i = 0; i < n; i++) {
      const z = g + ((p.h - g) * i) / (n - 1);
      out.push(...ring4(C, z));
      if (p.cross === "short" || p.cross === "t") out.push({ A: [p.w / 2, 0, z], B: [p.w / 2, p.d, z] });
      if (p.cross === "long") out.push({ A: [0, p.d / 2, z], B: [p.w, p.d / 2, z] });
      if (p.cross === "t") out.push({ A: [0, p.d / 2, z], B: [p.w / 2, p.d / 2, z] });
    }
    // braces run between the lowest and the highest level
    const top = p.h, D = (a, b) => out.push({ A: [a[0], a[1], g], B: [b[0], b[1], top] });
    if (p.diag === "back" || p.diag === "xback") { D(C[3], C[2]); if (p.diag === "xback") D(C[2], C[3]); }
    if (p.diag === "sides") { D(C[0], C[3]); D(C[1], C[2]); }
    return out;
  } },
  grid: { name: "Flat frame with cross members", fields: [["w", "Length (X)", 1200], ["d", "Width (Y)", 600], ["n", "Cross members", 2], ["z", "At height", 0, "The frame's height above the floor"]], lines(p) {
    need(p, "w", "d"); const n = Math.max(0, Math.round(Number(p.n) || 0)), z = Number(p.z) || 0, out = ring4([[0, 0], [p.w, 0], [p.w, p.d], [0, p.d]], z);
    for (let i = 1; i <= n; i++) out.push({ A: [(p.w * i) / (n + 1), 0, z], B: [(p.w * i) / (n + 1), p.d, z] });
    return out;
  } },
  gate: { name: "Gate or door frame", fields: [["w", "Width (X)", 1000], ["h", "Height", 1800], ["n", "Rails in between", 1]], checks: [["brace", "Diagonal brace", true]], lines(p) {
    need(p, "w", "h"); const n = Math.max(0, Math.round(Number(p.n) || 0)), P = (x, z) => [x, 0, z];
    const out = [[P(0, 0), P(p.w, 0)], [P(p.w, 0), P(p.w, p.h)], [P(p.w, p.h), P(0, p.h)], [P(0, p.h), P(0, 0)]].map(([A, B]) => ({ A, B }));
    for (let i = 1; i <= n; i++) out.push({ A: P(0, (p.h * i) / (n + 1)), B: P(p.w, (p.h * i) / (n + 1)) });
    if (p.brace !== false) { // from the hinge side's foot up to the next rail on the latch side, panel by panel
      for (let i = 0; i <= n; i++) out.push({ A: P(0, (p.h * i) / (n + 1)), B: P(p.w, (p.h * (i + 1)) / (n + 1)) });
    }
    return out;
  } },
  trestle: { name: "Trestle (A-frame)", fields: [["w", "Length (X)", 1000], ["h", "Height", 750], ["s", "Foot spread (Y)", 500], ["tie", "Tie at height", 250, "A cross tie on each A; 0: none"]], lines(p) {
    need(p, "w", "h", "s"); const out = [{ A: [0, 0, p.h], B: [p.w, 0, p.h] }], t = Number(p.tie) || 0;
    if (t >= p.h) throw new Error("The cross tie must be below the top");
    for (const x of [0, p.w]) {
      for (const sg of [-1, 1]) out.push({ A: [x, (sg * p.s) / 2, 0], B: [x, 0, p.h] });
      if (t > 0) { const y = (p.s / 2) * (1 - t / p.h); out.push({ A: [x, -y, t], B: [x, y, t] }); }
    }
    return out;
  } },
  // Set by the step height: every step is that high but the first one, at the bottom, which takes
  // what is left (it is never higher than the others). The stringers run at the steps' slope from the
  // top down to the floor, so with a shorter first step their foot stands a little way in.
  stairs: { name: "Stair stringers", fields: [["h", "Total rise", 1000], ["l", "Total going (X)", 1400], ["w", "Width (Y)", 800], ["riser", "Step height", 175, "Every step is this high except the first, at the bottom, which takes what is left over. 0: use the number of steps"], ["n", "Steps", 5, "Only used when the step height is 0: that many equal steps"]],
    selects: [["common", "Common heights", [["", "(own value)"], ["150", "150: easy, public"], ["160", "160"], ["170", "170: comfortable"], ["175", "175: usual at home"], ["180", "180"], ["190", "190: steep"], ["200", "200: steep, limit"]], "Sets the step height; it can still be typed freely", "riser"],
      ["cross", "Cross pieces", [["every", "Every step"], ["ends", "Bottom and top"], ["none", "None"]], "Steel cross pieces. None: for wooden treads on brackets, added in Weldments"]], lines(p) { return stairPlan(p).lines; } },
  truss: { name: "Roof truss", hidden: true, fields: [["w", "Span (X)", 3000], ["h", "Height", 800], ["n", "Panels (even)", 4]], lines(p) {
    need(p, "w", "h"); let n = Math.max(2, Math.round(Number(p.n) || 0)); if (n % 2) n++;
    const top = (x) => (x <= p.w / 2 ? (p.h * x) / (p.w / 2) : (p.h * (p.w - x)) / (p.w / 2)), P = (x, z) => [x, 0, z], xs = Array.from({ length: n + 1 }, (_, i) => (p.w * i) / n);
    const out = [];
    for (let i = 0; i < n; i++) { out.push({ A: P(xs[i], 0), B: P(xs[i + 1], 0) }); out.push({ A: P(xs[i], top(xs[i])), B: P(xs[i + 1], top(xs[i + 1])) }); }
    for (let i = 1; i < n; i++) out.push({ A: P(xs[i], 0), B: P(xs[i], top(xs[i])) });
    for (let i = 1; i < n / 2; i++) { out.push({ A: P(xs[i], top(xs[i])), B: P(xs[i + 1], 0) }); out.push({ A: P(xs[n - i], top(xs[n - i])), B: P(xs[n - i - 1], 0) }); }
    return out;
  } },
};
// A stair: its lines, and what its steps came out as.
function stairPlan(p) {
  need(p, "h", "l", "w");
  const r = Number(p.riser) > 0 ? Number(p.riser) : 0, out = [];
  if (r > p.h + 1e-6) throw new Error("The step height is more than the total rise");
  const N = r ? Math.max(1, Math.ceil(p.h / r - 1e-6)) : Math.max(1, Math.round(Number(p.n) || 0)), R = r || p.h / N, first = p.h - (N - 1) * R, g = p.l / N;
  const x0 = g * (1 - first / R); // where the stringer, at the steps' slope, meets the floor
  for (const y of [0, p.w]) out.push({ A: [x0, y, 0], B: [p.l, y, p.h] });
  if (p.cross !== "ends" && p.cross !== "none") for (let k = 1; k < N; k++) out.push({ A: [p.l - k * g, 0, p.h - k * R], B: [p.l - k * g, p.w, p.h - k * R] });
  if (p.cross !== "none") out.push({ A: [x0, 0, 0], B: [x0, p.w, 0] }, { A: [p.l, 0, p.h], B: [p.l, p.w, p.h] });
  const rnd1 = (v) => String(Math.round(v * 10) / 10);
  return { lines: out, steps: N, riser: R, first, going: g, note: `stairs: ${N} step${N === 1 ? "" : "s"} of ${rnd1(R)}${Math.abs(first - R) > 0.05 ? `, the first ${rnd1(first)}` : ""}, going ${rnd1(g)} each (2 x rise + going = ${rnd1(2 * R + g)}; 600 to 650 walks well)${first < 0.6 * R ? `. The first step is very low: ${Math.round(p.h / R)} equal steps would be ${rnd1(p.h / Math.round(p.h / R))} each` : ""}` };
}

function shapeLines(p) {
  const sh = SHAPES[p.type || "table"];
  if (!sh) throw new Error(`Unknown shape "${p.type}"`);
  const q = { ...p }; for (const [k] of sh.fields) if (q[k] != null) q[k] = Number(q[k]);
  const at = p.at || [0, 0, 0];
  const lines = sh.lines === tableLines ? tableLines({ ...q, at }) : sh.lines(q).map((l) => ({ A: add(l.A, at), B: add(l.B, at) }));
  return { lines, name: sh.name, note: p.type === "stairs" ? stairPlan(q).note : "" };
}

// The diagonal across the corner two lines make: `leg` along each from where they meet.
function braceOf(a, b, leg, leg2) {
  const on = (P, l) => { const u = unit(sub(l.B, l.A)), t = dot(sub(P, l.A), u); return t > -TOL && t < len(sub(l.B, l.A)) + TOL && len(sub(add(l.A, mul(u, t)), P)) < TOL; };
  const N = [a.A, a.B].find((P) => on(P, b)) || [b.A, b.B].find((P) => on(P, a));
  if (!N) throw new Error("The two lines don't meet: a brace goes across a corner");
  const away = (l) => { const dA = len(sub(l.A, N)), dB = len(sub(l.B, N)); return dA > dB ? { u: unit(sub(l.A, N)), room: dA } : { u: unit(sub(l.B, N)), room: dB }; };
  const p = away(a), q = away(b), l1 = Number(leg), l2 = Number(leg2) || l1;
  if (!(l1 > 0.5)) throw new Error("Give the brace's leg length");
  if (l1 > p.room + TOL || l2 > q.room + TOL) throw new Error(`The leg (${num(Math.max(l1, l2))}) is longer than the line it runs along`);
  if (Math.abs(dot(p.u, q.u)) > 0.999) throw new Error("The two lines are in line: there is no corner to brace");
  return { A: add(N, mul(p.u, l1)), B: add(N, mul(q.u, l2)) };
}
// A brace in every corner between an upright and a rail among some lines.
function braceAllOf(lines, leg) {
  const l = Number(leg), out = [];
  if (!(l > 0.5)) throw new Error("Give the brace's leg length");
  const ups = lines.filter((q) => Math.abs(unit(sub(q.B, q.A))[2]) > 0.999), rails = lines.filter((q) => Math.abs(unit(sub(q.B, q.A))[2]) < 0.5);
  for (const v of ups) for (const N of [v.A, v.B]) for (const r of rails) {
    const u = unit(sub(r.B, r.A)), L = len(sub(r.B, r.A)), t = dot(sub(N, r.A), u);
    if (t < -TOL || t > L + TOL || len(sub(add(r.A, mul(u, t)), N)) > TOL) continue;
    const vd = unit(sub(same(N, v.A) ? v.B : v.A, N));
    if (len(sub(v.B, v.A)) < l - TOL) continue;
    for (const [dir, room] of [[u, L - t], [mul(u, -1), t]]) if (room >= l - TOL && room > TOL) out.push({ A: add(N, mul(vd, l)), B: add(N, mul(dir, l)) });
  }
  return out;
}
// `count` rungs evenly between two lines.
function divideOf(a, b, count) {
  const n = Math.round(Number(count) || 0);
  if (n < 1) throw new Error("Give how many lines to put in between (1 or more)");
  const p = ordered(a); let q = ordered(b);
  if (dot(sub(p.B, p.A), sub(q.B, q.A)) < 0) q = { A: q.B, B: q.A };
  return Array.from({ length: n }, (_, i) => { const f = (i + 1) / (n + 1); return { A: add(p.A, mul(sub(p.B, p.A), f)), B: add(q.A, mul(sub(q.B, q.A), f)) }; });
}
const mirrorOf = (lines, plane, at) => { const k = { XY: 2, XZ: 1, YZ: 0 }[plane]; if (k == null) throw new Error("Mirror across XY, XZ or YZ"); const m = (P) => P.map((v, i) => (i === k ? 2 * (Number(at) || 0) - v : v)); return lines.map((l) => ({ A: m(l.A), B: m(l.B) })); };
function repeatOf(lines, step, count) {
  const n = Math.round(Number(count) || 0);
  if (n < 1 || len(step) < 0.5) throw new Error("Give a step (X, Y, Z) and how many copies");
  const out = []; for (let k = 1; k <= n; k++) for (const l of lines) out.push({ A: add(l.A, mul(step, k)), B: add(l.B, mul(step, k)) });
  return out;
}
// What is wrong with some lines as a frame.
function checkLines(lines) {
  const out = [], ends = lines.flatMap((l, i) => [{ P: l.A, i }, { P: l.B, i }]);
  const onLine = (P, l) => { const u = unit(sub(l.B, l.A)), L = len(sub(l.B, l.A)), t = Math.max(0, Math.min(L, dot(sub(P, l.A), u))); return len(sub(add(l.A, mul(u, t)), P)); };
  const bad = new Set(); let free = 0;
  lines.forEach((l, i) => {
    const L = len(sub(l.B, l.A));
    if (L < 10) { out.push(`Line ${i + 1} is only ${num(L)} mm long`); bad.add(i); }
    lines.forEach((o, j) => { if (j > i && ((same(o.A, l.A) && same(o.B, l.B)) || (same(o.A, l.B) && same(o.B, l.A)))) { out.push(`Lines ${i + 1} and ${j + 1} lie on top of each other`); bad.add(j); } });
  });
  for (const e of ends) {
    let touch = false, near = Infinity;
    lines.forEach((l, j) => { if (j === e.i) return; const d = onLine(e.P, l); if (d < TOL) touch = true; else near = Math.min(near, d); });
    if (!touch && near < 5) { out.push(`An end of line ${e.i + 1} at ${e.P.map(num).join(", ")} misses another line by ${num(near)} mm`); bad.add(e.i); }
    else if (!touch) free++;
  }
  return { problems: out, bad: [...bad], free };
}

// ---------------------------------------------------------------- talking to PhysCAD
async function cmd(id, args) {
  let r = await physcad.commands.run(id, args || {});
  if (typeof r === "string") { try { r = JSON.parse(r); } catch (e) { /* plain text */ } }
  return r;
}
let uidN = 0;
const uid = () => `wf${Date.now().toString(36)}${(uidN++).toString(36)}`;
const sameDoc = (f, doc) => f.doc === doc.name && (!f.file || !doc.file || f.file === doc.file);
const recordsOf = async () => ((await physcad.storage.get("wireframes")) || []).filter((w) => w && w.sketches);

// What is picked, as lines and points in space. Lines: sketch lines (one, or a whole sketch picked
// in the browser or by its region), straight body edges. Points: body corners, sketch points.
async function readPicks() {
  const s = await cmd("selection.get"), items = (s && s.selection) || [];
  const sketches = new Map(), bodies = new Map(), out = [];
  const sketch = async (id) => { if (!sketches.has(id)) sketches.set(id, await cmd("sketch.get", { sketch: id, kinds: ["line", "point"] })); return sketches.get(id); };
  for (let it of items) {
    if (!it) continue;
    if (Array.isArray(it.at) && it.at.length === 3) { out.push({ P: it.at, label: "corner", ref: { k: "p", point: it.at } }); continue; }
    if (it.type === "feature" && it.id && !it.sketch) it = { sketch: it.id };
    if (it.sketch) {
      let sk;
      try { sk = await sketch(it.sketch); } catch (x) { continue; }
      if (!sk || !sk.frame) continue;
      const f = sk.frame, yd = cross(f.normal, f.xDir), w = (q) => [0, 1, 2].map((i) => f.origin[i] + f.xDir[i] * q[0] + yd[i] * q[1]);
      const one = it.entity || (it.type === "entity" ? it.id : null);
      for (const e of sk.entities || []) {
        if (one ? e.id !== one : e.construction) continue;
        if (e.kind === "line") out.push({ A: w(e.a), B: w(e.b), sketch: it.sketch, id: e.id, normal: f.normal, whole: !one, label: "line", ref: { k: "e", sketch: it.sketch, id: e.id, n: (sk.entities || []).filter((q) => q.kind === "line").indexOf(e) } });
        else if (e.kind === "point" && one) { const q = e.p || e.at || e.c || e.a; if (q) out.push({ P: w(q), label: "point", ref: { k: "p", point: w(q) } }); }
      }
    } else if (it.body && it.edge) {
      try { if (!bodies.has(it.body)) bodies.set(it.body, await cmd("inspect.body", { body: it.body })); } catch (x) { continue; }
      const e = (bodies.get(it.body).edges || []).find((q) => q.key === it.edge);
      if (e && e.curve === "line" && e.endpoints) out.push({ A: e.endpoints[0], B: e.endpoints[1], label: "edge", ref: { k: "b", body: it.body, edge: it.edge } });
    }
  }
  return out;
}
// A remembered pick, read again as it is now (null: it is gone).
async function resolve(ref) {
  if (!ref) return null;
  if (ref.k === "p") return { P: ref.point };
  try {
    if (ref.k === "b") { const b = await cmd("inspect.body", { body: ref.body }), e = (b.edges || []).find((q) => q.key === ref.edge); return e && e.endpoints ? { A: e.endpoints[0], B: e.endpoints[1] } : null; }
    const sk = await cmd("sketch.get", { sketch: ref.sketch, kinds: ["line"] }), f = sk.frame, yd = cross(f.normal, f.xDir), w = (q) => [0, 1, 2].map((i) => f.origin[i] + f.xDir[i] * q[0] + yd[i] * q[1]);
    const ls = (sk.entities || []).filter((q) => q.kind === "line"), e = ls.find((q) => q.id === ref.id) || ls[ref.n];
    return e ? { A: w(e.a), B: w(e.b), normal: f.normal } : null;
  } catch (x) { return null; }
}
const resolveAll = async (refs, what) => { const out = []; for (const r of refs || []) { const q = await resolve(r); if (!q) throw new Error(`${what || "A line this was made from"} is gone`); out.push(q); } return out; };

// Make the sketches for some lines in space; or, given a wireframe's record, redraw it in place (its
// sketches keep their ids, so what was made from its lines can be redone too).
async function addLines(lines, what, extraSel, recipe, old) {
  lines = cleanLines(lines);
  if (!lines.length) throw new Error("Nothing to draw: the lines have no length, or are there twice");
  const doc = await cmd("document.get"), there = new Set((doc.timeline || []).map((f) => f.id));
  const n = old ? 0 : ((await physcad.storage.get("count")) || 0) + 1, name = old ? old.name : `Wireframe ${n}`;
  const { flat, skew } = assignPlanes(lines), ops = [], made = [], planes = [], fresh = [];
  const to2 = (fr, P) => { const d = sub(P, fr.origin); return [rnd(dot(d, fr.x), 5), rnd(dot(d, fr.y), 5)]; };
  const reuse = old ? (old.flat || []).filter((id) => there.has(id)) : [];
  for (const g of flat) {
    const fr = FRAMES[g.plane](g.offset), axis = { XY: "Z", XZ: "Y", YZ: "X" }[g.plane], at = g.plane === "XZ" ? -g.offset : g.offset;
    const plane = { type: "origin", plane: g.plane, offset: g.offset }, title = `${name} (${axis} ${num(at)})`;
    let id = reuse.shift();
    if (id) {
      let ids = [];
      try { ids = ((await cmd("sketch.get", { sketch: id })).entities || []).map((e) => e.id); } catch (x) { /* empty */ }
      ops.push({ op: "updateFeature", id, patch: { plane, name: title } });
      if (ids.length) ops.push({ op: "deleteSketchEntities", sketch: id, ids });
    } else { id = uid(); fresh.push(id); ops.push({ op: "addFeature", feature: { id, type: "sketch", name: title, plane, entities: [] } }); }
    ops.push({ op: "addSketchEntities", sketch: id, entities: g.lines.map((l) => ({ kind: "line", a: to2(fr, l.A), b: to2(fr, l.B) })) });
    made.push({ id, flat: true });
  }
  if (ops.length) await cmd("edit.applyOps", { ops });
  // what the old one had and the new one doesn't need
  if (old) for (const id of [...reuse, ...(old.skew || []), ...(old.planes || [])].filter((q) => there.has(q))) { try { await cmd("timeline.delete", { id }); } catch (x) { /* gone with another */ } }
  // a line on no flat plane of the axes gets a plane of its own: through it, and upright where it can be
  for (const l of skew) {
    const d = unit(sub(l.B, l.A)), up = Math.abs(d[2]) < 0.999 ? [0, 0, 1] : [1, 0, 0];
    const pl = await cmd("model.constructPlane", { method: "threePoints", points: [l.A, l.B, add(l.A, mul(up, Math.max(50, len(sub(l.B, l.A)) / 2)))].map((point) => ({ type: "point", point })), name: `${name} plane` });
    if (!pl || !pl.id || pl.state === "error") throw new Error("A plane for a slanted line couldn't be made");
    planes.push(pl.id);
    const f = pl.plane && pl.plane.frame, id = uid();
    await cmd("edit.applyOps", { ops: [{ op: "addFeature", feature: { id, type: "sketch", name: `${name} (slanted)`, plane: { type: "plane", plane: pl.id }, entities: [] } }] });
    let fr = f ? { origin: f.origin, x: f.xDir, y: cross(f.normal, f.xDir) } : null;
    try { const g = await cmd("sketch.get", { sketch: id, compact: true }); if (g && g.frame) fr = { origin: g.frame.origin, x: g.frame.xDir, y: cross(g.frame.normal, g.frame.xDir) }; } catch (x) { /* the plane's own frame */ }
    if (!fr) throw new Error("The slanted line's sketch couldn't be read");
    await cmd("edit.applyOps", { ops: [{ op: "addSketchEntities", sketch: id, entities: [{ kind: "line", a: to2(fr, l.A), b: to2(fr, l.B) }] }] });
    made.push({ id, flat: false }); fresh.push(id);
  }
  if (planes.length) { try { await cmd("edit.applyOps", { ops: planes.map((id) => ({ op: "setBodyProps", body: id, props: { visible: false } })) }); } catch (x) { /* stay shown */ } }
  const feats = [...planes, ...made.map((m) => m.id)];
  let group = old ? old.group : null;
  if (!old) { try { if (feats.length > 1) { const g = await cmd("timeline.group", { ids: feats, name: `${name}: ${what}` }); group = (g && (g.group || g.id)) || null; } } catch (x) { /* only a label */ } }
  const all = await recordsOf();
  const rec = { id: old ? old.id : uid(), doc: doc.name, file: doc.file || null, name, what, sketches: made.map((m) => m.id), flat: made.filter((m) => m.flat).map((m) => m.id), skew: made.filter((m) => !m.flat).map((m) => m.id), planes, group, lines: lines.length, src: extraSel || [], recipe: recipe || null };
  const at = all.findIndex((q) => q.id === rec.id);
  if (at >= 0) all[at] = rec; else all.push(rec);
  while (all.length > 200) all.shift();
  await physcad.storage.set("wireframes", all);
  if (!old) await physcad.storage.set("count", n);
  let selected = 0;
  try { selected = await selectRecords([rec], extraSel); } catch (x) { /* nothing picked */ }
  await toast(`${name}: ${lines.length} line${lines.length === 1 ? "" : "s"} in ${made.length} sketch${made.length === 1 ? "" : "es"}${old ? " (redrawn)" : ""}`, "success");
  return { id: rec.id, name, lines: lines.length, sketches: made.map((m) => m.id), planes, selected };
}

// Pick the lines of some wireframes (and what they were raised from), ready for Weldments.
async function selectRecords(recs, extra) {
  const items = [], seen = new Set();
  const push = (sketch, id) => { const k = `${sketch}|${id}`; if (!seen.has(k)) { seen.add(k); items.push({ type: "entity", sketch, id }); } };
  for (const r of recs) {
    for (const sid of r.sketches) {
      let g;
      try { g = await cmd("sketch.get", { sketch: sid, kinds: ["line"] }); } catch (x) { continue; }
      for (const e of (g && g.entities) || []) if (e.kind === "line" && !e.construction) push(sid, e.id);
    }
    for (const s of r.src || []) push(s.sketch, s.id);
  }
  for (const s of extra || []) push(s.sketch, s.id);
  if (items.length) await cmd("selection.set", { items });
  return items.length;
}

// The wireframes still in the open document.
async function liveRecords(doc) {
  const there = new Map((doc.timeline || []).map((f) => [f.id, f]));
  return (await recordsOf()).filter((w) => sameDoc(w, doc) && w.sketches.some((id) => there.has(id) && String(there.get(id).name || "").startsWith(w.name)));
}

// ---------------------------------------------------------------- the tools
// Every tool leaves a recipe with its wireframe: what it was made from and how. A wireframe made
// from other lines (raised, joined, braced, divided, repeated, mirrored) can so be made again
// after those lines change.
const DEPENDS = ["raise", "connect", "brace", "braceAll", "divide", "repeat", "mirror"];
async function linesFor(rc) {
  if (rc.op === "fixed") return rc.lines.map(([A, B]) => ({ A, B }));
  if (rc.op === "raise") {
    const picks = await resolveAll(rc.refs, "The outline");
    let dir = [0, 0, 1];
    const ns = picks.map((q) => q.normal).filter(Boolean);
    // square to the sketch they are in (to the plus side of its main axis); lines from several places: up
    if (ns.length === picks.length && ns.every((q) => Math.abs(dot(q, ns[0])) > 0.9999)) { const k = [0, 1, 2].reduce((m, i) => (Math.abs(ns[0][i]) > Math.abs(ns[0][m]) + 1e-9 ? i : m), 0); dir = ns[0][k] < 0 ? mul(ns[0], -1) : ns[0]; }
    // which corners get a line across: all of them, only the ends of level lines (a frame's rails: a
    // leg's kinks and feet get none, so each leg stays a flat shape of its own), or none
    const level = picks.filter((q) => Math.abs(q.B[2] - q.A[2]) < 0.02 * len(sub(q.B, q.A)));
    const across = (P) => rc.cross === "none" ? false : rc.cross === "level" ? level.some((q) => len(sub(q.A, P)) < 0.01 || len(sub(q.B, P)) < 0.01) : true;
    const off = mul(dir, rc.height), lines = nodesOf(picks).filter(across).map((P) => ({ A: P, B: add(P, off) }));
    if (rc.outline !== false) for (const q of picks) lines.push({ A: add(q.A, off), B: add(q.B, off) });
    return lines;
  }
  if (rc.op === "connect") {
    const [a, b] = await resolveAll([rc.a, rc.b], "A line this joins"), A = placeOn(a, rc.from || "mid", rc.fromDist), B = placeOn(b, rc.to || "mid", rc.toDist);
    if (same(A, B)) throw new Error("Both ends are at the same place");
    return [{ A, B }];
  }
  if (rc.op === "brace") { const [a, b] = await resolveAll([rc.a, rc.b], "A line this braces"); return [braceOf(a, b, rc.leg, rc.leg2)]; }
  if (rc.op === "braceAll") { const out = braceAllOf(await resolveAll(rc.refs, "A line this braces"), rc.leg); if (!out.length) throw new Error("No corner between an upright and a rail with room for that brace"); return out; }
  if (rc.op === "divide") { const [a, b] = await resolveAll([rc.a, rc.b], "A line this divides between"); return divideOf(a, b, rc.count); }
  if (rc.op === "repeat") return repeatOf(await resolveAll(rc.refs, "A line this repeats"), rc.step, rc.count);
  if (rc.op === "mirror") return mirrorOf(await resolveAll(rc.refs, "A line this mirrors"), rc.plane, rc.at);
  throw new Error("This wireframe doesn't say how it was made");
}
const lineRefs = (picks) => picks.filter((q) => q.A && q.ref).map((q) => q.ref);
const srcOf = (picks) => picks.filter((q) => q.sketch).map((q) => ({ sketch: q.sketch, id: q.id }));
async function make(rc, what, src) { return addLines(await linesFor(rc), what, src || [], rc, null); }
const linePicks = async (min, what) => { const picks = (await readPicks()).filter((q) => q.A); if (picks.length < min) throw new Error(what); return picks; };
const two = async (what) => { const picks = await readPicks(); if (picks.length !== 2) throw new Error(`Pick exactly two ${what} (${picks.length} picked)`); return picks; };

async function raise(p) {
  const h = Number(p.height);
  if (!isFinite(h) || Math.abs(h) < 0.5) throw new Error("Give a height (minus goes the other way)");
  const picks = await linePicks(1, "Pick the outline first: a sketch, or some of its lines");
  return make({ op: "raise", refs: lineRefs(picks), height: h, outline: p.outline !== false, cross: ["level", "none"].includes(p.cross) ? p.cross : "all" }, `raised ${num(h)}`, srcOf(picks));
}
async function connect(p) {
  const picks = await two("things to join: lines, straight edges or corners");
  return make({ op: "connect", a: picks[0].ref, b: picks[1].ref, from: p.from || "mid", fromDist: p.fromDist, to: p.to || "mid", toDist: p.toDist }, "connection");
}
async function describePicks(p) {
  const picks = await readPicks();
  const out = { count: picks.length, lines: picks.filter((q) => q.A).length, points: picks.filter((q) => q.P).length };
  if (picks.length === 2) {
    out.picks = picks.map((q) => (q.P ? { point: q.P.map((v) => rnd(v, 2)) } : { start: ordered(q).A.map((v) => rnd(v, 2)), end: ordered(q).B.map((v) => rnd(v, 2)), length: rnd(len(sub(q.B, q.A)), 2) }));
    try { out.from = placeOn(picks[0], p.from || "mid", p.fromDist).map((v) => rnd(v, 2)); out.to = placeOn(picks[1], p.to || "mid", p.toDist).map((v) => rnd(v, 2)); } catch (x) { out.error = x.message; }
  }
  return out;
}
async function brace(p) {
  if (p.all) { const picks = await linePicks(2, "Pick the frame's lines first (uprights and rails)"); return make({ op: "braceAll", refs: lineRefs(picks), leg: Number(p.leg) }, `braces ${num(Number(p.leg))}`); }
  const picks = (await two("lines that meet at a corner")).filter((q) => q.A);
  if (picks.length !== 2) throw new Error("A brace needs two lines, not points");
  return make({ op: "brace", a: picks[0].ref, b: picks[1].ref, leg: Number(p.leg), leg2: Number(p.leg2) || 0 }, `brace ${num(Number(p.leg))}`);
}
async function divide(p) {
  const picks = (await two("lines to put lines between")).filter((q) => q.A);
  if (picks.length !== 2) throw new Error("Pick two lines, not points");
  return make({ op: "divide", a: picks[0].ref, b: picks[1].ref, count: Number(p.count) }, `${Math.round(Number(p.count))} between`);
}
async function repeat(p) {
  const picks = await linePicks(1, "Pick the lines to repeat first"), step = P3(p.step || [0, 0, 0], "The step");
  return make({ op: "repeat", refs: lineRefs(picks), step, count: Number(p.count) || 1 }, `${Math.round(Number(p.count) || 1)} x step ${step.map(num).join(", ")}`);
}
async function mirror(p) {
  const picks = await linePicks(1, "Pick the lines to mirror first");
  return make({ op: "mirror", refs: lineRefs(picks), plane: p.plane || "YZ", at: Number(p.at) || 0 }, `mirrored across ${p.plane || "YZ"} at ${num(Number(p.at) || 0)}`);
}
const fixed = (lines, what) => addLines(lines, what, [], { op: "fixed", lines: cleanLines(lines).map((l) => [l.A, l.B]) }, null);
async function line(p) {
  const A = P3(p.a, "The start"), B = p.b ? P3(p.b, "The end") : null;
  if (B) return fixed([{ A, B }], "line");
  const d = P3(p.dir || [0, 0, 1], "The direction"), l = Number(p.length);
  if (len(d) < 1e-9 || !(Math.abs(l) > 0.5)) throw new Error("Give the end point, or a direction and a length");
  return fixed([{ A, B: add(A, mul(unit(d), l)) }], "line");
}
async function shape(p) { const r = shapeLines(p), out = await fixed(r.lines, r.note || r.name.toLowerCase()); if (r.note) out.note = r.note; return out; }
async function table(p) { return fixed(tableLines(p), `table ${num(Number(p.w))} x ${num(Number(p.d))} x ${num(Number(p.h))}`); }
// Any lines at once: [[a, b], …] with a and b [x, y, z].
async function linesCmd(p) { return fixed((p.lines || []).map((l, i) => ({ A: P3(l[0], `Line ${i + 1}'s start`), B: P3(l[1], `Line ${i + 1}'s end`) })), p.name || "lines"); }

// A new, empty sketch on an origin plane at a distance, opened for drawing: no offset plane needed.
async function sketchAt(p) {
  const plane = ["XY", "XZ", "YZ"].includes(p.plane) ? p.plane : "XY", at = Number(p.at) || 0;
  const r = await cmd("sketch.create", { plane, offset: plane === "XZ" ? -at : at }); // XZ looks along -Y: its offset runs the other way
  return { sketch: r && r.id, plane, at };
}
// A reference plane through three picked points: body corners, or the ends of picked lines.
async function plane3(p) {
  let pts = p.points ? p.points.map((q, i) => P3(q, `Point ${i + 1}`)) : null;
  if (!pts) {
    const picks = await readPicks(), cand = [...picks.filter((q) => q.P).map((q) => q.P), ...picks.filter((q) => q.A).flatMap((q) => [q.A, q.B])];
    pts = []; for (const P of cand) if (!pts.some((q) => same(q, P))) pts.push(P);
  }
  // the first three that aren't in one line
  let tri = null;
  for (let i = 0; i < pts.length && !tri; i++) for (let j = i + 1; j < pts.length && !tri; j++) for (let k = j + 1; k < pts.length && !tri; k++) if (len(cross(sub(pts[j], pts[i]), sub(pts[k], pts[i]))) > 1) tri = [pts[i], pts[j], pts[k]];
  if (!tri) throw new Error(`Pick three points that aren't in one line: body corners, or lines (their ends count). ${pts.length} point${pts.length === 1 ? "" : "s"} found`);
  const n = ((await physcad.storage.get("planeCount")) || 0) + 1;
  const pl = await cmd("model.constructPlane", { method: "threePoints", points: tri.map((point) => ({ type: "point", point })), name: p.name || `Plane through 3 points ${n}` });
  if (!pl || !pl.id || pl.state === "error") throw new Error(`The plane couldn't be made${pl && pl.message ? `: ${pl.message}` : ""}`);
  await physcad.storage.set("planeCount", n);
  let sketch = null;
  if (p.sketch) { const r = await cmd("sketch.create", { plane: pl.id }); sketch = r && r.id; }
  return { plane: pl.id, points: tri.map((q) => q.map((v) => rnd(v, 2))), sketch };
}

// The lines to look over: the picked ones, or else every wireframe's (with what they were raised from).
async function scope() {
  const picks = (await readPicks()).filter((q) => q.A && q.sketch);
  if (picks.length) return picks;
  const doc = await cmd("document.get"), out = [], seen = new Set();
  for (const w of await liveRecords(doc)) for (const ref of [...w.sketches.map((sid) => ({ sketch: sid })), ...(w.src || [])]) {
    let sk; try { sk = await cmd("sketch.get", { sketch: ref.sketch, kinds: ["line"] }); } catch (x) { continue; }
    const f = sk.frame, yd = cross(f.normal, f.xDir), wd = (q) => [0, 1, 2].map((i) => f.origin[i] + f.xDir[i] * q[0] + yd[i] * q[1]);
    for (const e of sk.entities || []) { if (e.kind !== "line" || e.construction || (ref.id && e.id !== ref.id) || seen.has(`${ref.sketch}|${e.id}`)) continue; seen.add(`${ref.sketch}|${e.id}`); out.push({ A: wd(e.a), B: wd(e.b), sketch: ref.sketch, id: e.id }); }
  }
  return out;
}
async function check() {
  const ls = await scope();
  if (!ls.length) throw new Error("No lines to check: pick some, or make a wireframe first");
  const r = checkLines(ls);
  if (r.bad.length) { try { await cmd("selection.set", { items: r.bad.map((i) => ({ type: "entity", sketch: ls[i].sketch, id: ls[i].id })) }); } catch (x) { /* not shown */ } }
  return { lines: ls.length, problems: r.problems, freeEnds: r.free };
}
// Where a line's end lands in the middle of another line, cut that line there: two pieces, a joint.
async function split() {
  let cuts = 0;
  for (let round = 0; round < 300; round++) {
    const ls = await scope();
    let did = false;
    for (const l of ls) {
      const u = unit(sub(l.B, l.A)), L = len(sub(l.B, l.A));
      const P = ls.flatMap((o) => (o === l ? [] : [o.A, o.B])).find((Q) => { const t = dot(sub(Q, l.A), u); return t > 1 && t < L - 1 && len(sub(add(l.A, mul(u, t)), Q)) < TOL; });
      if (!P) continue;
      const sk = await cmd("sketch.get", { sketch: l.sketch, compact: true }), f = sk.frame, yd = cross(f.normal, f.xDir), d = sub(P, f.origin);
      await cmd("sketch.splitCurve", { sketch: l.sketch, entity: l.id, at: [rnd(dot(d, f.xDir), 5), rnd(dot(d, yd), 5)] });
      cuts++; did = true; break; // the sketch changed: read again
    }
    if (!did) break;
  }
  return { cuts };
}

async function list() {
  const doc = await cmd("document.get");
  return { doc: doc.name, wireframes: (await liveRecords(doc)).map((w) => ({ id: w.id, name: w.name, what: w.what, lines: w.lines, sketches: w.sketches.length, canRebuild: !!(w.recipe && DEPENDS.includes(w.recipe.op)) })) };
}
// Make a wireframe again from what it was made from (after that changed); none given: all, oldest first.
async function rebuild(p) {
  const doc = await cmd("document.get"), live = (await liveRecords(doc)).filter((w) => w.recipe && DEPENDS.includes(w.recipe.op) && (!p.id || w.id === p.id));
  if (!live.length) throw new Error(p.id ? "That wireframe can't be made again (it wasn't made from other lines)" : "No wireframe here was made from other lines");
  const done = [], failed = [];
  for (const w of live) { try { await addLines(await linesFor(w.recipe), w.what, w.src, w.recipe, w); done.push(w.name); } catch (x) { failed.push(`${w.name}: ${x && x.message ? x.message : x}`); } }
  return { rebuilt: done, failed };
}
async function selectCmd(p) {
  const doc = await cmd("document.get"), live = await liveRecords(doc);
  const recs = p.id ? live.filter((w) => w.id === p.id) : live;
  if (!recs.length) throw new Error("No wireframe to pick in this document");
  return { selected: await selectRecords(recs, []), wireframes: recs.length };
}
async function remove(p) {
  const doc = await cmd("document.get"), all = await recordsOf();
  const w = all.find((q) => sameDoc(q, doc) && q.id === p.id);
  if (!w) throw new Error("That wireframe isn't in this document");
  if (w.group) { try { await cmd("timeline.delete", { id: w.group }); } catch (x) { /* ungrouped since: one by one below */ } }
  const d2 = await cmd("document.get"), there = new Map((d2.timeline || []).map((f) => [f.id, f]));
  for (const id of [...w.sketches, ...w.planes].filter((q) => there.has(q) && String(there.get(q).name || "").startsWith(w.name))) { try { await cmd("timeline.delete", { id }); } catch (x) { /* gone with another */ } }
  await physcad.storage.set("wireframes", all.filter((q) => q !== w));
  await toast(`${w.name} deleted`, "success");
  return { deleted: w.name };
}

// ---------------------------------------------------------------- commands
if (typeof physcad !== "undefined") {
  const obj = (properties) => ({ type: "object", properties });
  const N = { type: "number" }, S = { type: "string" }, B = { type: "boolean" }, A = { type: "array" };
  const reg = (id, title, description, params, run) => physcad.commands.register({ id, title, description, params: obj(params), run: (p) => run(p || {}) });
  reg("raise", "Raise a frame from an outline", "From the picked sketch outline (a sketch, or lines of it): an upright at every corner, height mm long (square to the sketch; minus goes the other way), and the outline again at their far end unless outline: false. cross: all (default) | level (a line across only at the ends of the outline's level lines: not at the kinks and feet of legs drawn in it) | none. The lines come as sketches on offset origin planes.", { height: N, outline: B, cross: S }, raise);
  reg("connect", "Join two picks with a line", "A line between the two picked things (sketch lines, straight body edges, body corners). from / to: where on each line: start | mid | end | fromStart | fromEnd (with fromDist / toDist, mm). A line's start is its end nearer minus on its main axis.", { from: S, fromDist: N, to: S, toDist: N }, connect);
  reg("picks", "What is picked", "The picked lines and points, and where a connection with these settings would run.", { from: S, fromDist: N, to: S, toDist: N }, describePicks);
  reg("line", "Line in space", "A line from a: [x, y, z] to b: [x, y, z], or from a along dir: [x, y, z] for length mm.", { a: A, b: A, dir: A, length: N }, line);
  reg("lines", "Lines in space", "Several lines at once: lines: [[a, b], …], each end [x, y, z] mm. They are sorted onto as few sketches as will hold them.", { lines: A, name: S }, linesCmd);
  reg("shape", "Frame from sizes", "A ready-made wireframe from its sizes. type: table | shelf | grid (flat frame with cross members) | gate | trestle | stairs; its sizes as the shapes command lists them (stairs: riser is the step height, every step but the lowest; 0: n equal steps); at: [x, y, z] where its corner goes (default the origin).", { type: S, at: A, w: N, d: N, h: N, n: N, s: N, l: N, z: N, riser: N, gap: N, tie: N, stretcher: N, lean: N, legs: S, sides: S, diag: S, cross: S, bottom: B, brace: B }, shape);
  physcad.commands.register({ id: "shapes", title: "Ready-made frames", description: "The ready-made frames and the sizes each takes.", run: async () => ({ shapes: Object.entries(SHAPES).filter(([, s]) => !s.hidden).map(([type, s]) => ({ type, name: s.name, fields: s.fields.map(([id, label, def, tip]) => ({ id, label, def, tip: tip || "" })), selects: (s.selects || []).map(([id, label, options, tip, sets]) => ({ id, label, options, tip: tip || "", sets: sets || "" })), checks: (s.checks || []).map(([id, label, def]) => ({ id, label, def })) })) }) });
  reg("brace", "Brace a corner", "The diagonal across the corner where the two picked lines meet: leg mm along each (leg2: a different length along the second). all: true braces every corner between an upright and a rail among the picked lines.", { leg: N, leg2: N, all: B }, brace);
  reg("divide", "Lines in between", "count lines evenly spaced between the two picked lines (rungs, shelf supports).", { count: N }, divide);
  reg("repeat", "Repeat lines", "Copies of the picked lines: count of them, each step: [x, y, z] mm further.", { step: A, count: N }, repeat);
  reg("mirror", "Mirror lines", "The picked lines mirrored across a plane: plane XY | XZ | YZ, at the Z, Y or X it sits at.", { plane: S, at: N }, mirror);
  reg("plane3", "Plane through three points", "A reference plane through three picked points (body corners; the ends of picked lines count), or points: [[x, y, z] x 3]. sketch: true opens a new sketch on it.", { points: A, sketch: B, name: S }, plane3);
  reg("check", "Check the lines", "Look over the picked lines (none picked: every wireframe's): lines on top of each other, very short ones, ends that just miss another line. The bad ones are picked.", {}, check);
  reg("split", "Cut lines at joints", "Where a line's end lands in the middle of another of the picked lines (none picked: every wireframe's), cut that line there.", {}, split);
  reg("rebuild", "Make wireframe again", "Make a wireframe again from the lines it was made from, after they changed (id from list; none: all of them, oldest first).", { id: S }, rebuild);
  reg("table", "Table frame from sizes", "The wireframe of a table: w (along X) by d (along Y), h high, standing on Z = 0 with a corner at `at` (default the origin). bottom: true adds the outline on the floor (a box). legs: straight | splayed (A-frame: leaning out along the short sides by lean degrees) | tripod (two on one short side, the third in the middle of the far one). stretcher: the height of lower rails (0: none); sides: short | long | all | h (short sides and a rail joining them) | hl (long sides and a rail joining them); diag: none | back | xback | sides.", { w: N, d: N, h: N, at: A, bottom: B, stretcher: N, sides: S, legs: S, lean: N, diag: S }, table);
  reg("sketchAt", "New sketch at a distance", "Open a new, empty sketch on an origin plane (plane: XY | XZ | YZ) at a distance along its axis (at: the Z, Y or X it sits at, mm): no offset plane needed.", { plane: S, at: N }, sketchAt);
  reg("list", "Wireframes in this document", "The wireframes made in the open document.", {}, list);
  reg("select", "Pick a wireframe's lines", "Pick all the lines of a wireframe (id from list; none: of every wireframe), ready to build on.", { id: S }, selectCmd);
  reg("remove", "Delete wireframe", "Delete a wireframe's sketches (id from list).", { id: S }, remove);
}
return { assignPlanes, cleanLines, nodesOf, placeOn, ordered, tableLines, FRAMES, SHAPES, shapeLines, braceOf, braceAllOf, divideOf, mirrorOf, repeatOf, checkLines };
})(typeof physcad !== "undefined" ? physcad : undefined);

// ================================================================ PART 2: MEMBERS
// ---------------------------------------------------------------- small vector maths
const EPS = 1e-9;
const NODE_TOL = 0.05; // mm: line ends closer than this are one node
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l < EPS ? [0, 0, 0] : mul(a, 1 / l); };
const lin = (o, x, px, y, py) => [o[0] + x[0] * px + y[0] * py, o[1] + x[1] * px + y[1] * py, o[2] + x[2] * px + y[2] * py];
const deg = (r) => (r * 180) / Math.PI;
const rnd = (v, d = 2) => { const f = 10 ** d; return Math.round(v * f) / f || 0; };
const num = (v) => String(rnd(v, 1));

// ---------------------------------------------------------------- units of what is written out
// The geometry and everything stored stay in mm and kg. INCH (the panel's switch, kept in storage
// as "units") only changes how names, lists, sheets and drawings are written.
let INCH = false;
const IN = 25.4, LB = 2.20462;
// inches as a shop fraction when the value is one (to 1/den; always, with force), else three decimals: 1-1/2, 3/16, 0.083
function frac(v, den = 16, force = false) {
  const n = Math.round(v * den);
  if (!force && Math.abs(n / den - v) > 0.0002) return v.toFixed(3);
  let w = Math.floor(n / den), a = n - w * den, b = den;
  while (a && a % 2 === 0) { a /= 2; b /= 2; }
  return a ? (w ? `${w}-${a}/${b}` : `${a}/${b}`) : String(w);
}
const dS = (mm) => (INCH ? frac(mm / IN) : num(mm)); // a plate's or a drawing's size
const lenS = (mm) => (INCH ? `${(mm / IN).toFixed(3)} (${frac(mm / IN, 32, true)})` : mm.toFixed(1)); // a cut length; inches also to the nearest 1/32
const lenShort = (mm) => (INCH ? (mm / IN).toFixed(3) : mm.toFixed(1));
const wS = (kg) => (kg == null ? null : INCH ? rnd(kg * LB, 2) : kg);
const runS = (mm, d) => (INCH ? mm / 304.8 : mm / 1000).toFixed(d); // a total length: feet or metres
const unitNames = () => (INCH ? { inch: true, len: "in", wt: "lb", run: "ft" } : { inch: false, len: "mm", wt: "kg", run: "m" });
async function loadUnits() { try { const u = await physcad.storage.get("units"); INCH = !!(u && u.inch); } catch (e) { INCH = false; } }

// ---------------------------------------------------------------- profile catalogue
// Sizes are common stock sizes: EN 10219 (hollow sections), EN 10056 (angles), EN 10058/59/60 (bars).
const CATALOG = [
  { type: "shs", name: "Square tube (SHS)", fields: ["w", "t"],
    sizes: [[20, 2], [25, 2], [30, 2], [30, 3], [40, 2], [40, 3], [40, 4], [50, 2], [50, 3], [50, 4], [50, 5], [60, 3], [60, 4], [60, 5], [70, 3], [70, 4], [80, 3], [80, 4], [80, 5], [100, 4], [100, 5], [100, 6], [120, 5], [150, 5]] },
  { type: "rhs", name: "Rectangular tube (RHS)", fields: ["h", "w", "t"],
    sizes: [[40, 20, 2], [50, 30, 2], [50, 30, 3], [60, 30, 3], [60, 40, 3], [60, 40, 4], [80, 40, 3], [80, 40, 4], [80, 60, 4], [100, 50, 3], [100, 50, 4], [100, 50, 5], [100, 60, 4], [120, 60, 4], [120, 80, 5], [140, 80, 5], [150, 100, 5], [200, 100, 6]] },
  { type: "chs", name: "Round tube (CHS)", fields: ["d", "t"],
    sizes: [[21.3, 2.3], [26.9, 2.3], [33.7, 2.6], [42.4, 2.6], [48.3, 2.6], [48.3, 3.2], [60.3, 2.9], [60.3, 3.6], [76.1, 2.9], [76.1, 3.6], [88.9, 3.2], [114.3, 3.6], [139.7, 4]] },
  { type: "angle", name: "Angle (L)", fields: ["h", "w", "t"],
    sizes: [[20, 20, 3], [25, 25, 3], [30, 30, 3], [30, 30, 4], [40, 40, 4], [40, 40, 5], [50, 50, 5], [50, 50, 6], [60, 60, 6], [70, 70, 7], [80, 80, 8], [100, 100, 10], [40, 20, 4], [60, 40, 5], [80, 40, 6], [100, 50, 6], [100, 50, 8]] },
  { type: "flat", name: "Flat bar", fields: ["w", "t"],
    sizes: [[20, 3], [20, 5], [30, 5], [40, 5], [40, 8], [50, 5], [50, 8], [60, 8], [80, 8], [80, 10], [100, 10]] },
  { type: "round", name: "Round bar", fields: ["d"], sizes: [[8], [10], [12], [16], [20], [25], [30]] },
  { type: "square", name: "Square bar", fields: ["w"], sizes: [[10], [12], [16], [20], [25]] },
  // beams: height, flange width, web, flange, (root radius). EN 10365 (IPE, HEA, HEB), DIN 1025-1 (IPN), DIN 1026-1 (UPN)
  { type: "ipe", name: "IPE beam", fields: ["h", "w", "t", "f"], names: [80, 100, 120, 140, 160, 180, 200, 220, 240, 270, 300, 330, 360, 400],
    sizes: [[80, 46, 3.8, 5.2, 5], [100, 55, 4.1, 5.7, 7], [120, 64, 4.4, 6.3, 7], [140, 73, 4.7, 6.9, 7], [160, 82, 5, 7.4, 9], [180, 91, 5.3, 8, 9], [200, 100, 5.6, 8.5, 12], [220, 110, 5.9, 9.2, 12], [240, 120, 6.2, 9.8, 15], [270, 135, 6.6, 10.2, 15], [300, 150, 7.1, 10.7, 15], [330, 160, 7.5, 11.5, 18], [360, 170, 8, 12.7, 18], [400, 180, 8.6, 13.5, 21]] },
  { type: "hea", name: "HEA beam", fields: ["h", "w", "t", "f"], names: [100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300],
    sizes: [[96, 100, 5, 8, 12], [114, 120, 5, 8, 12], [133, 140, 5.5, 8.5, 12], [152, 160, 6, 9, 15], [171, 180, 6, 9.5, 15], [190, 200, 6.5, 10, 18], [210, 220, 7, 11, 18], [230, 240, 7.5, 12, 21], [250, 260, 7.5, 12.5, 24], [270, 280, 8, 13, 24], [290, 300, 8.5, 14, 27]] },
  { type: "heb", name: "HEB beam", fields: ["h", "w", "t", "f"], names: [100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300],
    sizes: [[100, 100, 6, 10, 12], [120, 120, 6.5, 11, 12], [140, 140, 7, 12, 12], [160, 160, 8, 13, 15], [180, 180, 8.5, 14, 15], [200, 200, 9, 15, 18], [220, 220, 9.5, 16, 18], [240, 240, 10, 17, 21], [260, 260, 10, 17.5, 24], [280, 280, 10.5, 18, 24], [300, 300, 11, 19, 27]] },
  { type: "ipn", name: "IPN beam (tapered flanges)", fields: ["h", "w", "t", "f"], names: [80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300],
    sizes: [[80, 42, 3.9, 5.9], [100, 50, 4.5, 6.8], [120, 58, 5.1, 7.7], [140, 66, 5.7, 8.6], [160, 74, 6.3, 9.5], [180, 82, 6.9, 10.4], [200, 90, 7.5, 11.3], [220, 98, 8.1, 12.2], [240, 106, 8.7, 13.1], [260, 113, 9.4, 14.1], [280, 119, 10.1, 15.2], [300, 125, 10.8, 16.2]] },
  { type: "upn", name: "UPN channel", fields: ["h", "w", "t", "f"], names: [50, 65, 80, 100, 120, 140, 160, 180, 200, 220, 240],
    sizes: [[50, 38, 5, 7], [65, 42, 5.5, 7.5], [80, 45, 6, 8], [100, 50, 6, 8.5], [120, 55, 7, 9], [140, 60, 7, 10], [160, 65, 7.5, 10.5], [180, 70, 8, 11], [200, 75, 8.5, 11.5], [220, 80, 9, 12.5], [240, 85, 9.5, 13]] },
  // aluminium construction (T-slot) profiles: the usual 20, 30, 40 and 45 mm series, drawn in a generic form
  { type: "tslot", name: "Aluminium T-slot profile", fields: ["w", "h"], material: "aluminium",
    sizes: [[20, 20], [20, 40], [30, 30], [30, 60], [40, 40], [40, 80], [45, 45], [45, 90], [80, 80], [90, 90]] },
  ...usCatalog(),
];
// US (inch) stock, kept in mm like everything else. Sizes are the usual ones a steel yard carries:
// ASTM A500 / A513 tube, A53 pipe, A36 angle, bar and flat, AISC W, S and C shapes (nominal sizes).
function usCatalog() {
  const mm = (rows) => rows.map((r) => r.map((v) => rnd(v * IN, 4))), f = (v) => frac(v);
  const mk = (type, base, name, fields, rows, nm, more) => ({ type, base, us: true, name, fields, names: rows.map(nm), sizes: mm(rows.map((r) => r.slice(0, more && more.keep ? more.keep : r.length))), ...(more && more.material ? { material: more.material } : {}) });
  const W = [["W4x13", 4.16, 4.06, 0.28, 0.345, 0.25], ["W5x16", 5.01, 5, 0.24, 0.36, 0.3], ["W6x9", 5.9, 3.94, 0.17, 0.215, 0.25], ["W6x12", 6.03, 4, 0.23, 0.28, 0.25], ["W6x15", 5.99, 5.99, 0.23, 0.26, 0.25], ["W6x20", 6.2, 6.02, 0.26, 0.365, 0.25], ["W6x25", 6.38, 6.08, 0.32, 0.455, 0.25], ["W8x10", 7.89, 3.94, 0.17, 0.205, 0.3], ["W8x13", 7.99, 4, 0.23, 0.255, 0.3], ["W8x15", 8.11, 4.015, 0.245, 0.315, 0.3], ["W8x18", 8.14, 5.25, 0.23, 0.33, 0.3], ["W8x24", 7.93, 6.495, 0.245, 0.4, 0.4], ["W8x31", 8, 7.995, 0.285, 0.435, 0.4], ["W10x12", 9.87, 3.96, 0.19, 0.21, 0.3], ["W10x22", 10.17, 5.75, 0.24, 0.36, 0.3], ["W10x33", 9.73, 7.96, 0.29, 0.435, 0.5], ["W12x14", 11.91, 3.97, 0.2, 0.225, 0.3], ["W12x26", 12.22, 6.49, 0.23, 0.38, 0.3]];
  const Sb = [["S3x5.7", 3, 2.33, 0.17, 0.26], ["S4x7.7", 4, 2.66, 0.193, 0.293], ["S5x10", 5, 3, 0.214, 0.326], ["S6x12.5", 6, 3.33, 0.232, 0.359], ["S8x18.4", 8, 4, 0.271, 0.425]];
  const C = [["C3x4.1", 3, 1.41, 0.17, 0.273], ["C3x5", 3, 1.5, 0.258, 0.273], ["C4x5.4", 4, 1.58, 0.184, 0.296], ["C4x7.25", 4, 1.72, 0.321, 0.296], ["C5x6.7", 5, 1.75, 0.19, 0.32], ["C5x9", 5, 1.89, 0.325, 0.32], ["C6x8.2", 6, 1.92, 0.2, 0.343], ["C6x10.5", 6, 2.03, 0.314, 0.343], ["C8x11.5", 8, 2.26, 0.22, 0.39], ["C8x13.75", 8, 2.34, 0.303, 0.39], ["C10x15.3", 10, 2.6, 0.24, 0.436]];
  const P40 = [["1/2", 0.84, 0.109], ["3/4", 1.05, 0.113], ["1", 1.315, 0.133], ["1-1/4", 1.66, 0.14], ["1-1/2", 1.9, 0.145], ["2", 2.375, 0.154], ["2-1/2", 2.875, 0.203], ["3", 3.5, 0.216], ["4", 4.5, 0.237], ["6", 6.625, 0.28]];
  const P80 = [["1/2", 0.84, 0.147], ["3/4", 1.05, 0.154], ["1", 1.315, 0.179], ["1-1/4", 1.66, 0.191], ["1-1/2", 1.9, 0.2], ["2", 2.375, 0.218], ["3", 3.5, 0.3], ["4", 4.5, 0.337]];
  const shape = (type, base, name, rows) => ({ type, base, us: true, name, fields: ["h", "w", "t", "f"], names: rows.map((r) => r[0]), sizes: mm(rows.map((r) => r.slice(1))) });
  const pipe = [...P40.map((r) => [...r, "Sch 40"]), ...P80.map((r) => [...r, "Sch 80"])];
  return [
    mk("us-shs", "shs", "US square tube", ["w", "t"], [[0.75, 0.065], [1, 0.065], [1, 0.083], [1, 0.12], [1.25, 0.083], [1.25, 0.12], [1.5, 0.083], [1.5, 0.12], [1.5, 0.1875], [2, 0.083], [2, 0.12], [2, 0.1875], [2, 0.25], [2.5, 0.12], [2.5, 0.1875], [2.5, 0.25], [3, 0.12], [3, 0.1875], [3, 0.25], [4, 0.12], [4, 0.1875], [4, 0.25], [4, 0.375], [5, 0.1875], [5, 0.25], [6, 0.1875], [6, 0.25], [6, 0.375]], (r) => `Tube ${f(r[0])}x${f(r[0])}x${f(r[1])}`),
    mk("us-rhs", "rhs", "US rectangular tube", ["h", "w", "t"], [[1.5, 1, 0.083], [2, 1, 0.083], [2, 1, 0.12], [3, 1, 0.12], [3, 1.5, 0.12], [3, 2, 0.12], [3, 2, 0.1875], [3, 2, 0.25], [4, 2, 0.12], [4, 2, 0.1875], [4, 2, 0.25], [4, 3, 0.1875], [4, 3, 0.25], [5, 3, 0.1875], [5, 3, 0.25], [6, 2, 0.1875], [6, 3, 0.1875], [6, 3, 0.25], [6, 4, 0.1875], [6, 4, 0.25], [8, 4, 0.25]], (r) => `Tube ${f(r[0])}x${f(r[1])}x${f(r[2])}`),
    mk("us-tube", "chs", "US round tube (OD)", ["d", "t"], [[0.75, 0.065], [1, 0.065], [1, 0.083], [1, 0.12], [1.25, 0.083], [1.25, 0.12], [1.5, 0.083], [1.5, 0.12], [1.75, 0.12], [2, 0.083], [2, 0.12], [2, 0.1875], [2.5, 0.12], [3, 0.12]], (r) => `Round tube ${f(r[0])}x${f(r[1])}`),
    { type: "us-pipe", base: "chs", us: true, name: "US pipe (NPS)", fields: ["d", "t"], names: pipe.map((r) => `Pipe ${r[0]} ${r[3]}`), sizes: mm(pipe.map((r) => [r[1], r[2]])) },
    mk("us-angle", "angle", "US angle (L)", ["h", "w", "t"], [[1, 1, 0.125], [1.25, 1.25, 0.125], [1.5, 1.5, 0.125], [1.5, 1.5, 0.1875], [2, 2, 0.125], [2, 2, 0.1875], [2, 2, 0.25], [2.5, 2.5, 0.1875], [2.5, 2.5, 0.25], [3, 3, 0.1875], [3, 3, 0.25], [3, 3, 0.375], [4, 4, 0.25], [4, 4, 0.375], [4, 4, 0.5], [3, 2, 0.1875], [3, 2, 0.25], [4, 3, 0.25]], (r) => `L ${f(r[0])}x${f(r[1])}x${f(r[2])}`),
    mk("us-flat", "flat", "US flat bar", ["w", "t"], [[1, 0.125], [1, 0.1875], [1, 0.25], [1.5, 0.125], [1.5, 0.1875], [1.5, 0.25], [2, 0.125], [2, 0.1875], [2, 0.25], [2, 0.375], [2, 0.5], [3, 0.25], [3, 0.375], [3, 0.5], [4, 0.25], [4, 0.375], [4, 0.5]], (r) => `Flat ${f(r[0])}x${f(r[1])}`),
    mk("us-round", "round", "US round bar", ["d"], [[0.25], [0.375], [0.5], [0.625], [0.75], [1], [1.25], [1.5]], (r) => `Round ${f(r[0])}`),
    mk("us-square", "square", "US square bar", ["w"], [[0.25], [0.375], [0.5], [0.625], [0.75], [1]], (r) => `Square ${f(r[0])}`),
    shape("us-w", "hea", "US W beam (wide flange)", W),
    shape("us-s", "ipn", "US S beam (tapered flanges)", Sb),
    shape("us-c", "upn", "US C channel", C),
    mk("us-tslot", "tslot", "US aluminium T-slot (inch series)", ["w", "h"], [[1, 1, "1010"], [1, 2, "1020"], [2, 2, "2020"], [1.5, 1.5, "1515"], [1.5, 3, "1530"], [3, 3, "3030"]], (r) => `T-slot ${r[2]}`, { keep: 2, material: "aluminium" }),
  ];
}
// T-slot series: module -> slot opening, lip, groove width under the lip, at its bottom, depth, centre bore
// (typical weights, kg/m: real profiles are hollow inside where this generic shape is solid, and differ by maker)
const TSLOT_KG = { "20x20": 0.48, "20x40": 0.85, "30x30": 0.9, "30x60": 1.6, "40x40": 1.6, "40x80": 2.9, "45x45": 1.9, "45x90": 3.4, "80x80": 5.3, "90x90": 6.3, "25.4x25.4": 0.76, "25.4x50.8": 1.37, "50.8x50.8": 2.2, "38.1x38.1": 2.01, "38.1x76.2": 3.77, "76.2x76.2": 6.3 };
const TSLOT = { 20: [6, 1.8, 11, 6, 6.1, 4.3], 30: [8, 2.2, 16.5, 8, 9.2, 6.8], 40: [8, 4.5, 20, 8, 12.25, 6.8], 45: [10, 4.5, 20, 10, 15.3, 10], 25.4: [6.5, 2.2, 14.8, 6.5, 7.2, 5.2], 38.1: [8.1, 3.6, 20.6, 8.1, 11.4, 6.6] };
const MATERIALS = {
  steel: { name: "Steel", density: 7.85, id: "steel-1018" },
  stainless: { name: "Stainless steel", density: 7.9, id: "stainless-304" },
  aluminium: { name: "Aluminium", density: 2.7, id: "aluminum-6061" },
};

function rect(W, H, r) {
  const x = W / 2, y = H / 2;
  if (!(r > 0.01)) {
    const p = [[-x, -y], [x, -y], [x, y], [-x, y]];
    return p.map((a, i) => ({ kind: "line", a, b: p[(i + 1) % 4] }));
  }
  r = Math.min(r, x - 0.01, y - 0.01);
  const k = r * (1 - Math.SQRT1_2);
  // eight tangent points, walked counter-clockwise from the bottom edge; shared so ends meet exactly
  const p = [[-x + r, -y], [x - r, -y], [x, -y + r], [x, y - r], [x - r, y], [-x + r, y], [-x, y - r], [-x, -y + r]];
  const mids = [[x - k, -y + k], [x - k, y - k], [-x + k, y - k], [-x + k, -y + k]];
  const out = [];
  for (let i = 0; i < 4; i++) {
    out.push({ kind: "line", a: p[2 * i], b: p[2 * i + 1] });
    out.push({ kind: "arc", a: p[2 * i + 1], m: mids[i], b: p[(2 * i + 2) % 8] });
  }
  return out;
}
// A closed outline through pts (anticlockwise), its corners rounded by radii[i] (0: sharp): lines and arcs.
function filletPoly(pts, radii) {
  const n = pts.length, cs = pts.map((P, i) => {
    const r = (radii && radii[i]) || 0, A = pts[(i + n - 1) % n], B = pts[(i + 1) % n];
    if (!(r > 0.01)) return { a: P, b: P };
    const u1 = [A[0] - P[0], A[1] - P[1]], u2 = [B[0] - P[0], B[1] - P[1]], l1 = Math.hypot(u1[0], u1[1]), l2 = Math.hypot(u2[0], u2[1]);
    const e1 = [u1[0] / l1, u1[1] / l1], e2 = [u2[0] / l2, u2[1] / l2];
    const half = Math.acos(Math.max(-1, Math.min(1, e1[0] * e2[0] + e1[1] * e2[1]))) / 2, d = Math.min(r / Math.tan(half), l1 * 0.49, l2 * 0.49), rr = d * Math.tan(half);
    const bis = [e1[0] + e2[0], e1[1] + e2[1]], bl = Math.hypot(bis[0], bis[1]), k = rr / Math.sin(half) - rr;
    return { a: [P[0] + e1[0] * d, P[1] + e1[1] * d], b: [P[0] + e2[0] * d, P[1] + e2[1] * d], m: [P[0] + (bis[0] / bl) * k, P[1] + (bis[1] / bl) * k] };
  });
  const out = [];
  cs.forEach((c, i) => { if (c.m) out.push({ kind: "arc", a: c.a, m: c.m, b: c.b }); out.push({ kind: "line", a: c.b, b: cs[(i + 1) % n].a }); });
  return out;
}
// The area inside a closed outline of lines and arcs.
function loopArea(loop) {
  const pts = [];
  for (const e of loop) {
    if (e.kind === "circle") return Math.PI * e.r * e.r;
    pts.push(e.a);
    if (e.kind !== "arc") continue;
    for (const [p, q] of [[e.a, e.m], [e.m, e.b]]) { // each half of the arc as its chord plus a parabola's worth: fine for these small fillets
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, cx = (e.a[0] + e.b[0]) / 2, cy = (e.a[1] + e.b[1]) / 2;
      const bx = e.m[0] - cx, by = e.m[1] - cy, bl = Math.hypot(bx, by) || 1, ch = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const full = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]), sag = bl, rr = (full * full / 4 + sag * sag) / (2 * sag), s2 = rr - Math.sqrt(Math.max(0, rr * rr - ch * ch / 4));
      if (p !== e.a) pts.push(p);
      pts.push([mx + (bx / bl) * s2, my + (by / bl) * s2]);
    }
  }
  let a = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; });
  return Math.abs(a) / 2;
}
const rectArea = (W, H, r) => W * H - (4 - Math.PI) * r * r;
const circlePts = (r, n = 48) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);

// spec {type, w, h, d, t, radii} -> the section: its sketch loops (profile coordinates, centred on
// its bounding box), outline points (for trimming maths), size, area and label.
function makeProfile(spec) {
  // (a US catalogue entry is drawn as its metric counterpart: type is that shape, spec.type stays the entry)
  const cat = CATALOG.find((c) => c.type === spec.type) || {}, type = cat.base || spec.type, t = Number(spec.t), radii = spec.radii !== false;
  const D = (v) => (INCH || cat.us ? frac(v / IN) : String(rnd(v, 2))); // a size in the name: never a long run of decimals
  const pos = (v, n) => { v = Number(v); if (!(v > 0)) throw new Error(`The profile's ${n} must be more than 0`); return v; };
  let W, H, area, loops, outline, label, sym = "rect";
  const box = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  if (type === "shs" || type === "rhs") {
    W = pos(spec.w, "width"); H = type === "shs" ? W : pos(spec.h, "height"); pos(t, "wall thickness");
    if (t * 2 >= Math.min(W, H)) throw new Error("The wall is too thick for this tube");
    const ro = radii ? Math.min(t <= 6 ? 2 * t : 2.5 * t, Math.min(W, H) / 2 - 0.01) : 0;
    const ri = radii ? Math.max(ro - t, 0) : 0;
    loops = [rect(W, H, ro), rect(W - 2 * t, H - 2 * t, ri)];
    area = rectArea(W, H, ro) - rectArea(W - 2 * t, H - 2 * t, ri);
    outline = ro > 0.01 ? loops[0].flatMap((e) => (e.kind === "arc" ? [e.a, e.m, e.b] : [])) : box(W, H); sym = W === H ? "square" : "rect";
    label = type === "shs" ? `SHS ${D(W)}x${D(W)}x${D(t)}` : `RHS ${D(H)}x${D(W)}x${D(t)}`;
  } else if (type === "chs") {
    W = H = pos(spec.d, "diameter"); pos(t, "wall thickness");
    if (t * 2 >= W) throw new Error("The wall is too thick for this tube");
    loops = [[{ kind: "circle", c: [0, 0], r: W / 2 }], [{ kind: "circle", c: [0, 0], r: W / 2 - t }]];
    area = Math.PI * (W * W - (W - 2 * t) ** 2) / 4; outline = circlePts(W / 2); sym = "square";
    label = `CHS ${D(W)}x${D(t)}`;
  } else if (type === "angle") {
    W = pos(spec.w, "width"); H = pos(spec.h, "height"); pos(t, "thickness");
    if (t >= Math.min(W, H)) throw new Error("The legs are too thin for this thickness");
    const p = [[0, 0], [W, 0], [W, t], [t, t], [t, H], [0, H]].map(([x, y]) => [x - W / 2, y - H / 2]);
    loops = [p.map((a, i) => ({ kind: "line", a, b: p[(i + 1) % p.length] }))];
    area = t * (W + H - t); outline = p; sym = "none"; label = `L ${D(H)}x${D(W)}x${D(t)}`;
  } else if (type === "flat") {
    W = pos(spec.w, "width"); H = pos(t, "thickness");
    loops = [rect(W, H, 0)]; area = W * H; outline = box(W, H); label = `FL ${D(W)}x${D(H)}`;
  } else if (type === "square") {
    W = H = pos(spec.w, "width"); loops = [rect(W, H, 0)]; area = W * H; outline = box(W, H); sym = "square"; label = `SQ ${D(W)}`;
  } else if (type === "round") {
    W = H = pos(spec.d, "diameter"); loops = [[{ kind: "circle", c: [0, 0], r: W / 2 }]];
    area = Math.PI * W * W / 4; outline = circlePts(W / 2); sym = "square"; label = `RD ${D(W)}`;
  } else if (["ipe", "hea", "heb", "ipn", "upn"].includes(type)) {
    H = pos(spec.h, "height"); W = pos(spec.w, "flange width"); pos(t, "web thickness");
    const tf = pos(spec.f, "flange thickness"), x = W / 2, y = H / 2;
    if (2 * tf >= H || t >= W) throw new Error("The web or flanges are too thick for this section");
    const at = (cat.sizes || []).findIndex((z) => [H, W, t, tf].every((v, k) => Math.abs(v - z[k]) < 1e-4));
    const U = cat.us ? cat.names[0][0] : type.toUpperCase();
    label = at >= 0 ? (cat.us ? cat.names[at] : `${U} ${cat.names[at]}`) : `${U} ${D(H)}x${D(W)}x${D(t)}x${D(tf)}`;
    let pts, rad;
    if (type === "upn") { // flanges taper 8 %, their thickness is measured half way out; the web is on the left
      const tip = tf - 0.08 * (W / 2), root = tf + 0.08 * (W / 2 - t), r1 = radii ? tf : 0, r2 = radii ? tf / 2 : 0;
      pts = [[-x, -y], [x, -y], [x, -y + tip], [-x + t, -y + root], [-x + t, y - root], [x, y - tip], [x, y], [-x, y]];
      rad = [0, 0, r2, r1, r1, r2, 0, 0]; sym = "none";
    } else {
      const ipn = type === "ipn", sl = ipn ? 0.14 : 0; // IPN flanges taper 14 %, their thickness is measured a quarter of the width in
      const tip = tf - sl * (W / 4), root = tf + sl * (W / 4 - t / 2);
      const r1 = !radii ? 0 : ipn ? t : at >= 0 ? cat.sizes[at][4] : t, r2 = radii && ipn ? 0.6 * t : 0;
      pts = [[-x, -y], [x, -y], [x, -y + tip], [t / 2, -y + root], [t / 2, y - root], [x, y - tip], [x, y], [-x, y], [-x, y - tip], [-t / 2, y - root], [-t / 2, -y + root], [-x, -y + tip]];
      rad = [0, 0, r2, r1, r1, r2, 0, 0, r2, r1, r1, r2];
    }
    loops = [filletPoly(pts, rad)]; area = loopArea(loops[0]); outline = box(W, H);
  } else if (type === "tslot") {
    W = pos(spec.w, "width"); H = pos(spec.h, "height");
    const M = [45, 40, 30, 20, 38.1, 25.4].find((q) => Math.abs(W / q - Math.round(W / q)) < 1e-4 && Math.abs(H / q - Math.round(H / q)) < 1e-4);
    if (!M) throw new Error("T-slot profiles come in 20, 30, 40 and 45 mm series (and 1 and 1.5 inch): the width and height must be multiples of one of them");
    const [so, lip, gw, gb, gd, bore] = TSLOT[M], nx = Math.round(W / M), ny = Math.round(H / M), pts = [];
    // round the outside, anticlockwise: on each side a T-slot at the middle of every module
    const side = (O, tx, ty, count) => {
      const P = (along, inw) => [O[0] + tx * along - ty * inw, O[1] + ty * along + tx * inw];
      pts.push(P(0, 0));
      for (let i = 0; i < count; i++) { const c = M * (i + 0.5); for (const [da, inw] of [[-so / 2, 0], [-so / 2, lip], [-gw / 2, lip], [-gb / 2, gd], [gb / 2, gd], [gw / 2, lip], [so / 2, lip], [so / 2, 0]]) pts.push(P(c + da, inw)); }
    };
    side([-W / 2, -H / 2], 1, 0, nx); side([W / 2, -H / 2], 0, 1, ny); side([W / 2, H / 2], -1, 0, nx); side([-W / 2, H / 2], 0, -1, ny);
    loops = [pts.map((a, i) => ({ kind: "line", a, b: pts[(i + 1) % pts.length] }))];
    area = loopArea(loops[0]);
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { loops.push([{ kind: "circle", c: [-W / 2 + M * (i + 0.5), -H / 2 + M * (j + 0.5)], r: bore / 2 }]); area -= Math.PI * bore * bore / 4; }
    area = ((TSLOT_KG[`${rnd(Math.min(W, H), 1)}x${rnd(Math.max(W, H), 1)}`] || TSLOT_KG[`${M}x${M}`] * nx * ny * 0.85) / 2.7) * 1000; // so the cut list weighs it as sold
    outline = box(W, H); sym = W === H ? "square" : "rect"; label = `T-slot ${D(W)}x${D(H)}`;
  } else throw new Error(`Unknown profile type "${type}"`);
  const perim = loops[0].reduce((a, e) => a + (e.kind === "circle" ? 2 * Math.PI * e.r : e.kind === "arc" ? Math.hypot(e.m[0] - e.a[0], e.m[1] - e.a[1]) + Math.hypot(e.b[0] - e.m[0], e.b[1] - e.m[1]) : Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1])), 0);
  if (cat.us && cat.base !== "tslot" && !cat.fields.includes("f")) { // a stock size goes by its trade name
    const at = cat.sizes.findIndex((z) => cat.fields.every((k, i) => Math.abs(Number(spec[k]) - z[i]) < 1e-4));
    if (at >= 0) label = cat.names[at]; else label = label.replace(/^(SHS|RHS)/, "Tube").replace(/^CHS/, "Round tube").replace(/^FL/, "Flat").replace(/^SQ/, "Square").replace(/^RD/, "Round");
  } else if (cat.us && cat.base === "tslot") { const at = cat.sizes.findIndex((z) => Math.abs(W - z[0]) < 1e-4 && Math.abs(H - z[1]) < 1e-4); if (at >= 0) label = cat.names[at]; }
  return { type, W, H, area, perim, loops, outline, label, sym, material: cat.material || null, spec: { type: spec.type, w: spec.w, h: spec.h, d: spec.d, t: spec.t, f: spec.f, radii } };
}

// How far past its two nodes the bar that notches are cut with runs: past the tube's own end by its
// radius, so a tube under a mitred corner gets one clean saddle and no thin slivers.
const toolEx = (T) => (T.ex || T.ends.map((e) => (e.sMax == null ? T.R : e.sMax))).map((v) => Math.max(v, 0) + T.R + 2);

// ---------------------------------------------------------------- frame planning (pure maths)
// Which way each line runs. Lines that follow on from each other (a frame's outline) are made to
// run the same way round, anticlockwise seen from above, so a section that isn't symmetric (an
// angle) or sits to one side of its line faces the same way all round: "left" is the outside.
// Uprights and single lines run towards + on their main axis, however they were drawn.
function orientLines(lines) {
  const out = lines.map((l) => {
    let A = l.A, B = l.B;
    if (len(sub(B, A)) < 1) return null;
    const a = unit(sub(B, A)), k = [0, 1, 2].reduce((m, i) => (Math.abs(a[i]) > Math.abs(a[m]) + 1e-9 ? i : m), 0);
    if (a[k] < 0) [A, B] = [B, A];
    return { A, B, vertical: Math.abs(a[2]) > 0.7 }; // legs, upright or leaning, aren't part of an outline
  });
  const same = (p, q) => len(sub(p, q)) < NODE_TOL;
  const free = out.map((l) => !!l && !l.vertical);
  for (let s = 0; s < out.length; s++) {
    if (!free[s]) continue;
    free[s] = false;
    const chain = [s];
    for (const fwd of [true, false]) for (;;) { // on from its end, then back from its start: the straightest way on each time
      const c = out[fwd ? chain[chain.length - 1] : chain[0]], P = fwd ? c.B : c.A, dir = unit(sub(c.B, c.A));
      let best = -1, bs = -2, flip = false;
      for (let j = 0; j < out.length; j++) {
        if (!free[j]) continue;
        const o = out[j], fits = same(fwd ? o.A : o.B, P), rev = !fits && same(fwd ? o.B : o.A, P);
        if (!fits && !rev) continue;
        const sc = dot(dir, unit(rev ? sub(o.A, o.B) : sub(o.B, o.A)));
        if (sc > bs + 1e-9) { bs = sc; best = j; flip = rev; }
      }
      if (best < 0) break;
      if (flip) [out[best].A, out[best].B] = [out[best].B, out[best].A];
      free[best] = false;
      if (fwd) chain.push(best); else chain.unshift(best);
    }
    const pts = [out[chain[0]].A, ...chain.map((i) => out[i].B)];
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
    if (area < -1) for (const i of chain) [out[i].A, out[i].B] = [out[i].B, out[i].A];
  }
  return out.filter(Boolean);
}

// Lines that carry on from each other in a straight line are one bar: nobody cuts a straight bar
// into pieces to weld it back together. What else meets at such a point butts against the bar.
function joinInLine(lines) {
  const ls = lines.filter((l) => len(sub(l.B, l.A)) >= 1).map((l) => ({ A: l.A, B: l.B }));
  for (let again = true; again;) {
    again = false;
    scan: for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) for (const [P, Pi] of [[ls[i].A, ls[i].B], [ls[i].B, ls[i].A]]) for (const [Q, Qj] of [[ls[j].A, ls[j].B], [ls[j].B, ls[j].A]]) {
      if (len(sub(P, Q)) > NODE_TOL || dot(unit(sub(Pi, P)), unit(sub(Qj, Q))) > -0.999999) continue;
      ls.splice(j, 1); ls[i] = { A: Pi, B: Qj }; again = true; break scan;
    }
  }
  return ls;
}

// Lines that cross part way along both (the two diagonals of a cross brace) can't both be whole
// bars. One stays whole, the other is cut in two at the crossing and butts against it from both
// sides. Kept whole: a level or upright bar before a diagonal, then the longer one, then the one
// drawn first. A bar that is already built (fixed) always stays whole.
function splitCrossings(lines, fixed) {
  const ls = lines.map((l) => ({ A: l.A, B: l.B })), M = 2 * NODE_TOL;
  const rank = (l) => { const a = unit(sub(l.B, l.A)); return [Math.abs(a[2]) < 0.02 || Math.abs(a[2]) > 0.999 ? 1 : 0, len(sub(l.B, l.A))]; };
  const hit = (p, q) => { // where p and q cross, part way along both: [the point on p, the point on q]
    const d1 = sub(p.B, p.A), d2 = sub(q.B, q.A), r = sub(p.A, q.A), a = dot(d1, d1), e = dot(d2, d2), b = dot(d1, d2), c = dot(d1, r), f = dot(d2, r), den = a * e - b * b;
    if (a < 1 || e < 1 || den < 1e-9 * a * e) return null; // (in line or side by side: not a crossing)
    const s = (b * f - c * e) / den, t = (a * f - b * c) / den, L1 = Math.sqrt(a), L2 = Math.sqrt(e);
    if (s * L1 < M || (1 - s) * L1 < M || t * L2 < M || (1 - t) * L2 < M) return null;
    const P = add(p.A, mul(d1, s)), Q = add(q.A, mul(d2, t));
    return len(sub(P, Q)) < NODE_TOL ? [P, Q] : null;
  };
  for (let guard = 0; guard < 2000; guard++) {
    let found = false;
    scan: for (let i = 0; i < ls.length; i++) {
      for (const f of fixed || []) { const X = hit(ls[i], f); if (X) { ls.splice(i, 1, { A: ls[i].A, B: X[1] }, { A: X[1], B: ls[i].B }); found = true; break scan; } }
      for (let j = i + 1; j < ls.length; j++) {
        const X = hit(ls[i], ls[j]); if (!X) continue;
        const ri = rank(ls[i]), rj = rank(ls[j]), cut = ri[0] !== rj[0] ? (ri[0] < rj[0] ? i : j) : ri[1] < rj[1] - 1e-6 ? i : j, at = cut === i ? X[1] : X[0];
        ls.splice(cut, 1, { A: ls[cut].A, B: at }, { A: at, B: ls[cut].B }); found = true; break scan;
      }
    }
    if (!found) break;
  }
  return ls;
}

// lines: [{A, B}] world points. opts: {joint: mitre|butt, priority: frame|legs|equal, rotation,
// alignX, alignY (-1|0|1)}. Returns members with their end cuts worked out.
function planFrame(lines, prof, opts) {
  const warnings = [];
  // members that are already built: new ones are trimmed to them, they stay as they are
  const fixed = (opts.existing || []).map((f) => ({ ...f, fixed: true, no: "existing", L: len(sub(f.B, f.A)), a: unit(sub(f.B, f.A)) }));
  let already = 0;
  const rot0 = ((Number(opts.rotation) || 0) * Math.PI) / 180;
  const off = [-(Number(opts.alignX) || 0) * prof.W / 2, -(Number(opts.alignY) || 0) * prof.H / 2];
  const members = [];
  for (const l of orientLines(splitCrossings(opts.joinLines === false ? lines : joinInLine(lines), fixed))) {
    const A = l.A, B = l.B, L = len(sub(B, A)), a = unit(sub(B, A));
    if (members.some((s) => (len(sub(s.A, A)) < NODE_TOL && len(sub(s.B, B)) < NODE_TOL) || (len(sub(s.A, B)) < NODE_TOL && len(sub(s.B, A)) < NODE_TOL))) continue;
    if (fixed.some((s) => (len(sub(s.A, A)) < NODE_TOL && len(sub(s.B, B)) < NODE_TOL) || (len(sub(s.A, B)) < NODE_TOL && len(sub(s.B, A)) < NODE_TOL))) { already++; continue; }
    const vertical = Math.abs(a[2]) > 0.999;
    const ref = vertical ? [0, 1, 0] : [0, 0, 1];
    const y0 = unit(sub(ref, mul(a, dot(ref, a)))), x0 = cross(y0, a);
    // a member turned on its own (in quarter turns, kept with the weldment by its line)
    const turn = (((Number((opts.turns || {})[lineKey(A, B)]) || 0) % 4) + 4) % 4, rot = rot0 + (turn * Math.PI) / 2;
    const x = add(mul(x0, Math.cos(rot)), mul(y0, Math.sin(rot)));
    const y = add(mul(x0, -Math.sin(rot)), mul(y0, Math.cos(rot)));
    const m = { i: members.length, no: members.length + 1, A, B, L, a, x, y, off, vertical, turn, rot, round: prof.type === "chs" || prof.type === "round", R: prof.W / 2 };
    m.offW = lin([0, 0, 0], x, off[0], y, off[1]);
    m.sec = prof.outline.map(([px, py]) => lin([0, 0, 0], x, px + off[0], y, py + off[1]));
    m.ends = [{ u: a, P: A }, { u: mul(a, -1), P: B }].map((e) => ({ ...e, cuts: [], ext: 0 }));
    members.push(m);
  }
  // An upright of a section that isn't symmetric (an angle) is turned to its corner: its two legs
  // along the two rails that meet at its top (or bottom), so it sits inside the frame's corner.
  if (prof.type === "angle") for (const m of members) {
    if (!m.vertical) continue;
    for (const P of [m.B, m.A]) {
      const us = [];
      for (const o of [...members, ...fixed]) {
        if (o === m || Math.abs(o.a[2]) > 0.999) continue;
        const u = len(sub(o.A, P)) < NODE_TOL ? o.a : len(sub(o.B, P)) < NODE_TOL ? mul(o.a, -1) : null;
        if (u) us.push(unit([u[0], u[1], 0]));
      }
      const pair = us.length >= 2 ? us.slice(1).map((v) => [us[0], v]).find(([p, q]) => Math.abs(dot(p, q)) < 0.5) : null;
      if (!pair) continue;
      const [p, q] = dot(cross(pair[0], pair[1]), m.a) > 0 ? pair : [pair[1], pair[0]];
      const y0 = unit(cross(m.a, p)), x0 = p;
      void q;
      // its corner on the frame's outer corner: on the line when the rails sit to one side of it
      const ax = Math.sign(Number(opts.alignX) || 0);
      m.off = [-ax * prof.W / 2, -ax * prof.H / 2];
      m.x = add(mul(x0, Math.cos(m.rot)), mul(y0, Math.sin(m.rot)));
      m.y = add(mul(x0, -Math.sin(m.rot)), mul(y0, Math.cos(m.rot)));
      m.offW = lin([0, 0, 0], m.x, m.off[0], m.y, m.off[1]);
      m.sec = prof.outline.map(([px, py]) => lin([0, 0, 0], m.x, px + m.off[0], m.y, py + m.off[1]));
      break;
    }
  }
  // A frame set to one side of its lines takes its uprights along: an upright moves the way the
  // rails at its top (or bottom) were moved, so it stays under them, in the corner. Rails that only
  // hang between uprights (a lower stretcher) are then put on the same side as those uprights.
  const horiz = (v) => [v[0], v[1], 0];
  const touches = (o, P) => { const t = dot(sub(P, o.A), o.a); return t > -NODE_TOL && t < o.L + NODE_TOL && len(sub(add(o.A, mul(o.a, t)), P)) < NODE_TOL; };
  const setOff = (m, o) => { m.off = o; m.offW = lin([0, 0, 0], m.x, o[0], m.y, o[1]); m.sec = prof.outline.map(([px, py]) => lin([0, 0, 0], m.x, px + o[0], m.y, py + o[1])); };
  // a leg: upright; or leaning up to 45 degrees with one end free (an A-frame's, a tripod's: a brace is joined at both ends)
  const everything = [...members, ...fixed], legs = new Map();
  const upright = (o) => { if (!legs.has(o)) legs.set(o, Math.abs(o.a[2]) > 0.999 || (Math.abs(o.a[2]) > 0.7 && [o.A, o.B].some((P) => !everything.some((q) => q !== o && touches(q, P))))); return legs.get(o); };
  // a leaning leg's section is squared up with the frame (like an upright's), not with the way it leans:
  // its cut face then lines up with the rails it sits under, whichever way it leans
  for (const m of members) {
    if (m.vertical || !upright(m)) continue;
    const y0 = unit(sub([0, 1, 0], mul(m.a, m.a[1]))), x0 = cross(y0, m.a);
    m.x = add(mul(x0, Math.cos(m.rot)), mul(y0, Math.sin(m.rot)));
    m.y = add(mul(x0, -Math.sin(m.rot)), mul(y0, Math.cos(m.rot)));
    setOff(m, m.off);
  }
  if (prof.type !== "angle") for (const m of members) {
    if (!upright(m)) continue;
    const railsAt = (P) => [...members, ...fixed].filter((o) => o !== m && !upright(o) && touches(o, P));
    // (the end with level rails first: a leg that carries on into a sloped piece is seated under the frame, not on that piece)
    for (const P of [m.B, m.A].sort((p, q) => (railsAt(q).some((o) => Math.abs(o.a[2]) < 0.02) ? 1 : 0) - (railsAt(p).some((o) => Math.abs(o.a[2]) < 0.02) ? 1 : 0))) {
      const rails = railsAt(P);
      if (!rails.length) continue;
      // a leaning leg is only seated under rails it will butt against: a frame's corner (two rails) or a rail running on past it; with a single rail's end it is mitred, and stays on its line
      if (Math.abs(m.a[2]) < 0.999 && !(rails.some((o) => len(sub(o.A, P)) > NODE_TOL && len(sub(o.B, P)) > NODE_TOL) || rails.some((o) => Math.abs(dot(o.a, rails[0].a)) < 0.99))) continue;
      // the level the leg meets them at: their underside when they are at its top, their top side when at its foot
      const seat = P === m.B ? -Math.max(...rails.map((o) => Math.max(...o.sec.map((q) => -q[2])))) : Math.max(...rails.map((o) => Math.max(...o.sec.map((q) => q[2]))));
      const dirs = [];
      for (const o of rails) { const h = horiz(o.offW); if (len(h) < 0.01) continue; const e = unit(h); if (!dirs.some((d) => dot(d, e) > 0.99)) dirs.push(e); }
      // a leaning leg first: its cut face centred where it meets the rails (not where its line crosses theirs)
      let sh = Math.abs(m.a[2]) < 0.9998 ? mul(horiz(m.a), -seat / m.a[2]) : [0, 0, 0], side = [0, 0, 0];
      for (const e of dirs) {
        if (dirs.some((d) => dot(d, e) < -0.99)) continue; // rails moved both ways: stays between them
        sh = sub(sh, mul(e, dot(sh, e))); side = add(side, e); // along this way it is set flush instead:
        // so that the leg's cut face, where it sits against the rails, is flush with their outer side
        // (a leaning leg's face is longer than its section and has moved along by the time it gets there)
        sh = add(sh, mul(e, Math.max(...prof.outline.map(([px, py]) => { const c = lin([0, 0, 0], m.x, px, m.y, py); return -dot(sub(c, mul(m.a, (c[2] - seat) / m.a[2])), e); }))));
      }
      // An upright wider than the rail above it (a rectangular tube under a frame of the same tube on
      // edge) would stick out past the frame's corner: it is set flush with the frame's outer side
      // there instead, and what is over goes inwards, under the frame.
      if (m.vertical) for (const o of rails) {
        const far = (q) => (len(sub(q.A, P)) < NODE_TOL ? q.a : len(sub(q.B, P)) < NODE_TOL ? mul(q.a, -1) : null); // the way a rail that ends here runs off
        if (!far(o)) continue;
        const q = rails.find((r) => r !== o && far(r) && Math.abs(dot(r.a, o.a)) < 0.99);
        if (!q) continue;
        const out = horiz(mul(far(q), -1)), e0 = sub(out, mul(o.a, dot(out, o.a)));
        if (len(e0) < 0.3) continue;
        const e = unit(e0), legOut = Math.max(...prof.outline.map(([px, py]) => dot(add(lin([0, 0, 0], m.x, px, m.y, py), sh), e))), railOut = Math.max(...o.sec.map((c) => dot(c, e)));
        if (legOut > railOut + 0.01) { sh = sub(sh, mul(e, legOut - railOut)); side = sub(side, e); }
      }
      setOff(m, [dot(sh, m.x), dot(sh, m.y)]);
      m.led = { by: rails, side: mul(side, 1) }; // which rails placed it, and to which side(s) of its line it was set
      m.shiftW = lin([0, 0, 0], m.x, m.off[0], m.y, m.off[1]);
      break;
    }
  }
  // A leg made of several pieces (a stub under the frame, a kink outwards, a splayed foot) is one leg:
  // the pieces that carry on from a leg that was set under the frame are moved the same way, so
  // they still meet, and legs that mirror each other come out as mirror images.
  if (prof.type !== "angle") for (let again = true; again;) {
    again = false;
    for (const v of members) {
      if (!v.shiftW) continue;
      for (const P of [v.A, v.B]) for (const o of members) {
        if (o === v || o.shiftW || Math.abs(o.a[2]) < 0.02 || (v.led && v.led.by.includes(o))) continue;
        if (len(sub(o.A, P)) > NODE_TOL && len(sub(o.B, P)) > NODE_TOL) continue;
        if (everything.some((q) => q !== o && q !== v && touches(q, P))) continue; // more than the two meet there: a joint, not a kink in a leg
        // its section carries on round the kink the way the leg's is turned (a rectangular tube
        // stays on the same side all the way down), not the way a rail's would be
        const yk = sub(v.y, mul(o.a, dot(v.y, o.a)));
        if (len(yk) > 0.3) { o.y = unit(yk); o.x = cross(o.y, o.a); }
        else { o.x = unit(sub(v.x, mul(o.a, dot(v.x, o.a)))); o.y = cross(o.a, o.x); }
        const dq = (((o.turn - v.turn) % 4) + 4) % 4; // (turned on its own against the leg it carries on from)
        if (dq) { const c = Math.cos((dq * Math.PI) / 2), sn = Math.sin((dq * Math.PI) / 2), ox = o.x, oy = o.y; o.x = add(mul(ox, c), mul(oy, sn)); o.y = add(mul(ox, -sn), mul(oy, c)); }
        setOff(o, [dot(v.shiftW, o.x), dot(v.shiftW, o.y)]);
        o.shiftW = v.shiftW; o.led = { by: v.led ? v.led.by : [], side: v.led ? v.led.side : horiz(v.shiftW) }; o.chain = true; again = true;
      }
    }
  }
  for (const m of members) {
    if (upright(m) || m.chain) continue;
    for (const P of [m.A, m.B]) {
      const v = [...members, ...fixed].find((o) => (upright(o) || o.chain) && touches(o, P));
      if (!v) continue;
      if (v.led && v.led.by.includes(m)) break; // this rail placed the leg: it doesn't follow it back
      const vs = v.led ? v.led.side : horiz(v.offW); // (a leaning leg's own small shift to sit centred isn't a side to follow)
      const lw = sub(horiz(m.offW), mul(m.a, dot(horiz(m.offW), m.a))), vw = sub(vs, mul(m.a, dot(vs, m.a)));
      if (len(vw) < 0.01) break; // the upright sits on its line sideways: nothing to follow
      const e = unit(vw), nw = mul(e, Math.max(...prof.outline.map(([px, py]) => dot(lin([0, 0, 0], m.x, px, m.y, py), e))));
      if (len(sub(nw, lw)) > 0.01) setOff(m, [m.off[0] + dot(sub(nw, lw), m.x), m.off[1] + dot(sub(nw, lw), m.y)]);
      break;
    }
  }
  if (!members.length) return { members, warnings, already };

  const nodes = [];
  for (const m of members) m.ends.forEach((e, k) => {
    let n = nodes.find((q) => len(sub(q.P, e.P)) < NODE_TOL);
    if (!n) nodes.push((n = { P: e.P, ends: [], through: [] }));
    n.ends.push({ m, k }); e.node = n;
  });
  for (const n of nodes) for (const m of members) {
    if (n.ends.some((e) => e.m === m)) continue;
    const t = dot(sub(n.P, m.A), m.a);
    if (t > NODE_TOL && t < m.L - NODE_TOL && len(sub(add(m.A, mul(m.a, t)), n.P)) < NODE_TOL) n.through.push(m);
  }
  for (const n of nodes) for (const f of fixed) {
    const t = dot(sub(n.P, f.A), f.a);
    if (t > -NODE_TOL && t < f.L + NODE_TOL && len(sub(add(f.A, mul(f.a, t)), n.P)) < NODE_TOL) n.through.push(f);
  }

  const support = (m, w) => Math.max(...m.sec.map((c) => dot(c, w)));
  // A brace: a member whose end comes into a corner BETWEEN two others that make that corner (a gate's
  // diagonal into the corner of its frame, a truss's diagonal between chord and post). It stays inside:
  // cut against both of them, a point made by two cuts across the same side (cut, flip the piece over,
  // cut again). The two it sits between are joined as if it wasn't there.
  const between = (u, a, b) => {
    const k = dot(a, b);
    // (the two must make a real corner, about square: a rail isn't "between" an upright and a brace on its far side)
    if (k > 0.98 || k < -0.2 || Math.abs(dot(u, unit(cross(a, b)))) > 0.02) return false;
    const ua = dot(u, a), ub = dot(u, b), det = 1 - k * k;
    return (ua - k * ub) / det > 0.15 && (ub - k * ua) / det > 0.15;
  };
  for (const n of nodes) {
    const dirs = [...n.ends.map((e) => ({ d: e.m.ends[e.k].u, e })), ...n.through.flatMap((m) => [{ d: m.a }, { d: mul(m.a, -1) }])];
    for (const x of dirs) if (x.e) x.e.m.ends[x.e.k].brace = dirs.some((p, i) => p !== x && dirs.some((q, j) => j > i && q !== x && between(x.d, p.d, q.d)));
  }
  // (a diagonal joined at both ends is a brace: it gives way to everything, uprights included)
  const tied = new Map(), isBrace = (m) => { if (!tied.has(m)) tied.set(m, !m.fixed && Math.abs(m.a[2]) > 0.02 && Math.abs(m.a[2]) < 0.999 && [m.A, m.B].every((P) => { const at = everything.filter((q) => q !== m && touches(q, P)); return at.length > 1 || at.some((q) => len(sub(q.A, P)) > NODE_TOL && len(sub(q.B, P)) > NODE_TOL); })); return tied.get(m); }; // each end on a member that carries on, or in a corner of two (a stair's stringer, meeting one cross piece at its end, is not)
  const cls = (m) => (opts.priority === "equal" ? 0 : isBrace(m) ? -1 : (m.vertical ? 1 : 0) ^ (opts.priority === "legs" ? 0 : 1));
  const gap = Math.min(10, Math.max(0, Number(opts.gap) || 0));
  const notes = [], note = (t) => { if (!notes.includes(t)) notes.push(t); };
  const maxM = Number(opts.maxMitre) > 0 ? Math.min(80, Number(opts.maxMitre)) : 45;
  // the saw angle (from a square cut) a mitre between two members needs
  const mitreAngle = (ua, ub) => 90 - deg(Math.acos(Math.max(-1, Math.min(1, dot(ua, ub))))) / 2;
  // What a fabricator can saw: at every node at most ONE pair of members is mitred together, and
  // only when the saw can reach the angle. Everything else there is butted against that pair.
  // The pair: members in line first (square cuts), then the two that aren't uprights, then the longest.
  for (const n of nodes) {
    n.pair = null;
    if (opts.joint === "butt" || n.through.length || n.ends.length < 2) continue;
    const frameEnds = n.ends.filter((e) => !e.m.ends[e.k].brace);
    if (frameEnds.length < 2) continue;
    const top = Math.max(...frameEnds.map((e) => cls(e.m)));
    // a kink in a leg (two pieces, neither level, nothing else there): mitred like any bend, whatever their rank
    const kink = n.ends.length === 2 && n.ends.every((e) => Math.abs(e.m.a[2]) > 0.02 && !e.m.ends[e.k].brace);
    let best = null;
    for (let i = 0; i < n.ends.length; i++) for (let j = i + 1; j < n.ends.length; j++) {
      const p = n.ends[i], q = n.ends[j], up = p.m.ends[p.k].u, uq = q.m.ends[q.k].u;
      if ((!kink && (cls(p.m) !== top || cls(q.m) !== top)) || p.m === q.m || p.m.ends[p.k].brace || q.m.ends[q.k].brace) continue;
      if (dot(up, uq) > 0.9987 || mitreAngle(up, uq) > maxM + 0.05) continue;
      // one of the two was turned on its own: their sections no longer match across a mitre, so they butt
      if (p.m.turn !== q.m.turn && dot(up, uq) > -0.9999 && !(p.m.round || (prof.type === "shs" || prof.type === "square"))) { note(`Members ${p.m.no} and ${q.m.no}: one is turned, so they are butted, not mitred`); continue; }
      // a mitre is only worth it when it is one plain saw cut on both: the two sections must line
      // up (a level cross piece on a sloped bar doesn't: its faces are turned against the bar's)
      const nm = unit(sub(up, uq)), plain = (mm) => mm.round || Math.abs(dot(nm, mm.x)) < 1e-4 || Math.abs(dot(nm, mm.y)) < 1e-4;
      if (dot(up, uq) > -0.9999 && (!plain(p.m) || !plain(q.m))) continue;
      const tilt = (mm) => (Math.abs(mm.a[2]) > 0.02 ? 1 : 0); // an upright or a leaning leg: the level frame is mitred, legs butt under it
      const sc = [dot(up, uq) < -0.9999 ? 1 : 0, -tilt(p.m) - tilt(q.m), p.m.L + q.m.L];
      if (!best || sc.some((v, z) => v > best.sc[z] + 1e-6 && sc.slice(0, z).every((w, y) => Math.abs(w - best.sc[y]) < 1e-6))) best = { sc, pair: [p.m, q.m] };
    }
    n.pair = best && best.pair;
  }
  // > 0: a outranks b (a runs through, b is trimmed to it); 0: the mitred pair
  const cmp = (n, a, b) => {
    const pa = !!n.pair && n.pair.includes(a), pb = !!n.pair && n.pair.includes(b);
    if (pa && pb) return 0;
    const c = cls(a) - cls(b);
    if (c) return c;
    if (pa !== pb) return pa ? 1 : -1;
    return a.L - b.L || b.i - a.i;
  };

  // (with notches a second time round: a notch ends where the other tube does, known after the first)
  const trimAt = (m, P) => Number((opts.trims || {})[endKey(m.A, m.B, P)]) || 0;
  for (const pass of opts.fit ? [0, 1] : [0]) for (const n of nodes) for (const { m, k } of n.ends) {
    if (pass && n === nodes[0] && m === n.ends[0].m && k === n.ends[0].k) warnings.length = 0;
    const end = m.ends[k], u = end.u, exts = [];
    end.cuts = [];
    // (a brace is cut against everything else there; nothing else there is cut to a brace)
    // Two braces that leave the node to the same side (a wall's rail and the diagonal that starts
    // beside it) would lie in each other: the lesser one is cut against the other as well. The
    // other: a level bar before a sloped one, then the longer, then the one drawn first.
    const braceOver = (e) => { const o = e.m, lv = (q) => (Math.abs(q.a[2]) < 0.02 ? 1 : 0); return end.brace && dot(u, o.ends[e.k].u) > 0.3 && (lv(o) - lv(m) || o.L - m.L || m.i - o.i) > 0; };
    const others = [...n.ends.filter((e) => e.m !== m && (!e.m.ends[e.k].brace || braceOver(e))).map((e) => ({ mj: e.m, uj: e.m.ends[e.k].u })), ...n.through.map((mj) => ({ mj, uj: null }))];
    // Two that both stop against a third there, one on each side of it (the two rafters at a ridge
    // beam or a king post), don't reach each other: neither is cut to the other.
    const hosts = [...n.through, ...n.ends.filter((e) => !e.m.ends[e.k].brace).map((e) => e.m)];
    const under = (q, uq, isB, h) => q !== h && (n.through.includes(h) || isB || cmp(n, q, h) < 0) && len(sub(uq, mul(h.a, dot(uq, h.a)))) > 0.05;
    const apart = (mj, uj) => { const e2 = n.ends.find((e) => e.m === mj && e.m.ends[e.k].u === uj); return hosts.some((h) => under(m, u, end.brace, h) && under(mj, uj, !!(e2 && mj.ends[e2.k].brace), h) && dot(unit(sub(u, mul(h.a, dot(u, h.a)))), unit(sub(uj, mul(h.a, dot(uj, h.a))))) < -0.1); };
    for (const { mj, uj } of others) {
      const c = end.brace ? -1 : uj ? cmp(n, m, mj) : -1;
      if (c < 0 && uj && apart(mj, uj)) continue;
      if (c < 0) { // butt against mj's side
        let w = sub(u, mul(mj.a, dot(u, mj.a)));
        const s = len(w);
        if (s < 0.05) { if (uj && dot(u, uj) > 0) warnings.push(`Members ${m.no} and ${mj.no} lie on top of each other`); continue; }
        w = mul(w, 1 / s);
        // a leaning member coming up under (or down onto) a level one is seated on it with one level cut
        // (one that slopes less than 45 degrees and comes at the level one from the side, a rafter
        // at a ridge beam, gets the plumb cut against its side instead: the cut the saw can make)
        if (Math.abs(mj.a[2]) < 0.02 && Math.abs(u[2]) > 0.3 && Math.abs(u[2]) < 0.9998 && !(opts.fit && mj.round)) { const hz = [w[0], w[1], 0]; w = Math.abs(u[2]) < 0.7 && len(hz) > 0.5 ? unit(hz) : [0, 0, u[2] > 0 ? 1 : -1]; }
        if (opts.fit && mj.round) { // notched to fit round the other tube
          const Pi = add(n.P, m.offW), Pj = add(n.P, mj.offW), w0 = sub(Pi, Pj), bb = dot(u, mj.a);
          end.cuts.push({ kind: "cope", other: mj.no, tool: mj, R: mj.R + gap, Pj, aj: mj.a, ext: (dot(u, w0) - bb * dot(mj.a, w0)) / (1 - bb * bb), ang: deg(Math.asin(Math.min(1, s))) });
        } else {
          end.cuts.push({ P: add(n.P, mul(w, support(mj, w) + gap)), n: w, kind: "butt", other: mj.no });
          if (mj.turn % 2 && ["ipe", "hea", "heb", "ipn", "upn"].includes(prof.type) && Math.abs(dot(w, mj.x)) > 0.7) note(`Member ${m.no} meets the open side of member ${mj.no} (turned): it is cut to the flange tips, not fitted in to the web`);
        }
      } else if (c === 0) { // mitre: the plane halfway between the two
        const d = sub(u, uj), s = len(d);
        if (s < 0.05) { warnings.push(`Members ${m.no} and ${mj.no} lie on top of each other`); continue; }
        if (s > 1.9999) { if (gap > 0) end.cuts.push({ P: add(n.P, mul(u, gap / 2)), n: u, kind: "butt", other: mj.no }); continue; } // in line: a square end at the node
        // through the point where the two (possibly offset) centre lines meet, so both get the same plane
        const Pi = add(n.P, m.offW), Pj = add(n.P, mj.offW), w0 = sub(Pi, Pj), bb = dot(u, uj), den = 1 - bb * bb;
        let Q = mul(add(Pi, Pj), 0.5);
        if (den > 1e-6) { const dd = dot(u, w0), ee = dot(uj, w0); Q = mul(add(add(Pi, mul(u, (bb * ee - dd) / den)), add(Pj, mul(uj, (ee - bb * dd) / den))), 0.5); }
        end.cuts.push({ P: add(Q, mul(d, gap / 2 / s)), n: mul(d, 1 / s), kind: "mitre", other: mj.no });
      } else { // m runs through: lengthen it so its end is flush with mj's far side
        const o = mul(u, -1);
        let w = sub(o, mul(mj.a, dot(o, mj.a)));
        const s = len(w);
        if (s > 0.05) { w = mul(w, 1 / s); const h = support(mj, w); exts.push(s < 0.5 ? h : h / s); }
      }
    }
    // a free end of a sloped member is cut flat to the floor (or plumb), not square to the bar: it stands on a face, not an edge
    const foot = opts.footCut === "plumb" || opts.footCut === "none" ? opts.footCut : "level";
    if (!end.cuts.length && foot !== "none" && Math.abs(u[2]) > 0.02 && Math.abs(u[2]) < 0.9998) {
      const nn = foot === "level" ? [0, 0, u[2] > 0 ? 1 : -1] : unit([u[0], u[1], 0]);
      // flush with the far side of what butts against this end (a first step's cross piece), else through the line's end
      const far = Math.max(0, ...others.map((o) => support(o.mj, mul(nn, -1))));
      // (level: at the height of the line's end, wherever the bar was moved sideways; less what a cap or a castor under it takes)
      const base = foot === "level" ? [n.P[0] + m.offW[0], n.P[1] + m.offW[1], n.P[2]] : add(n.P, m.offW);
      end.cuts.push({ P: sub(base, mul(nn, far - trimAt(m, end.P))), n: nn, kind: "level", other: foot });
    }
    // planes too flat to the member can't be end cuts
    end.cuts = end.cuts.filter((cut) => {
      if (cut.kind === "cope" || dot(u, cut.n) > 0.05) return true;
      warnings.push(`Member ${m.no}: the joint with member ${cut.other} is too shallow to trim`); return false;
    });
    // a leaning member that butts under (or on) level ones gets the one level cut that seats it, not a pointed end
    if (!end.brace && Math.abs(u[2]) > 0.02 && Math.abs(u[2]) < 0.9998 && end.cuts.filter((c) => c.kind === "butt").length > 1) { const seat = end.cuts.find((c) => c.kind === "butt" && Math.abs(c.n[2]) > 0.999); if (seat) end.cuts = end.cuts.filter((c) => c.kind !== "butt" || c === seat); }
    // same plane twice -> once
    end.cuts = end.cuts.filter((cut, i) => !end.cuts.some((o, j) => j < i && (cut.kind === "cope" || o.kind === "cope" ? o.tool === cut.tool && o.kind === cut.kind : len(sub(o.n, cut.n)) < 1e-6 && Math.abs(dot(sub(o.P, cut.P), cut.n)) < 1e-6)));
    // s: how far past the node (outwards) the material at section point c reaches under a cut
    const sOf = (cut, c) => {
      if (cut.kind !== "cope") return dot(sub(add(n.P, c), cut.P), cut.n) / dot(u, cut.n);
      const d0 = sub(add(n.P, c), cut.Pj), q = sub(d0, mul(cut.aj, dot(d0, cut.aj))), v = sub(u, mul(cut.aj, dot(u, cut.aj)));
      const qa = dot(v, v), qb = dot(q, v), D = qb * qb - qa * (dot(q, q) - cut.R * cut.R);
      if (D <= 0) return cut.ext; // past the tube's side: runs to the bar's end
      const T = cut.tool, s2 = (qb - Math.sqrt(D)) / qa, ex = toolEx(T);
      const along = dot(sub(sub(add(n.P, c), mul(u, s2)), T.A), cut.aj);
      return along < -ex[0] || along > T.L + ex[1] ? cut.ext : Math.min(cut.ext, s2); // past the tube's end: not cut by it
    };
    end.cuts = end.cuts.filter((cut, i) => m.sec.some((c) => end.cuts.every((o, j) => j === i || sOf(cut, c) < sOf(o, c) - 1e-6)) || end.cuts.length === 1);
    if (!end.cuts.length) end.ext = Math.max(0, ...exts) - (others.length ? 0 : trimAt(m, end.P)); // a free end: shorter by what a cap or castor on it takes
    const lim = (c) => (end.cuts.length ? Math.min(...end.cuts.map((cut) => sOf(cut, c))) : end.ext);
    const lims = m.sec.map(lim);
    end.sMax = Math.max(...lims); end.sMin = Math.min(...lims);
    const flat = end.cuts.filter((cut) => cut.kind !== "cope"), copes = end.cuts.filter((cut) => cut.kind === "cope");
    end.over = end.cuts.length ? Math.max(flat.length ? Math.max(...m.sec.map((c) => Math.max(...flat.map((cut) => sOf(cut, c))))) + 5 : -Infinity, ...copes.map((cut) => cut.ext)) : end.ext;
    end.grid = [];
    for (const ix of [-1, 0, 1]) for (const iy of [-1, 0, 1]) end.grid.push(rnd(lim(lin([0, 0, 0], m.x, ix * prof.W / 2 + m.off[0], m.y, iy * prof.H / 2 + m.off[1]))));
    end.tau = flat.map((cut) => { const q = dot(cut.n, u); return [dot(cut.n, m.x) / q, dot(cut.n, m.y) / q]; });
    end.desc = describeEnd(end.tau, prof);
    if (copes.length) {
      end.cope = copes.map((cut) => `notch Ø${dS(2 * cut.tool.R)}${Math.abs(cut.ang - 90) > 0.5 ? ` at ${num(cut.ang)}°` : ""}`).sort();
      end.desc = [end.desc === "square" ? null : end.desc, ...end.cope].filter(Boolean).join(" + ");
    }
    const grow = (t) => (1 + Math.hypot(1, t[0], t[1])) / 2; // a slanted cut's seam is longer than the section's outline
    end.weld = flat.length || copes.length ? prof.perim * Math.max(0, ...flat.map((cut, i) => (cut.kind === "level" ? 0 : cut.kind === "mitre" ? 0.5 : 1) * grow(end.tau[i])), ...copes.map(() => 1.15)) : 0;
    if (end.tau.length > 1 && !m.round) { const side = end.tau.filter((t) => Math.hypot(t[0], t[1]) > 1e-4).map((t) => (Math.abs(t[0]) >= Math.abs(t[1]) ? 0 : 1)); if (new Set(side).size > 1) warnings.push(`Member ${m.no}: an end needs two cuts a quarter turn apart (not just flipped over): awkward on a saw`); }
    const steep = Math.max(0, ...end.tau.map((t) => deg(Math.atan(Math.hypot(t[0], t[1])))));
    if (steep > maxM + 0.05) warnings.push(`Member ${m.no}: needs a ${num(steep)}° cut, more than the saw's ${num(maxM)}°`);
  }
  for (const m of members) {
    m.len = m.L + m.ends[0].sMax + m.ends[1].sMax;
    m.short = m.L + m.ends[0].sMin + m.ends[1].sMin;
    if (m.len < 1 || m.L / 2 + m.ends[0].sMin < 0.5 || m.L / 2 + m.ends[1].sMin < 0.5) { m.skip = true; warnings.push(`Member ${m.no} is too short for its joints: left out`); }
    m.key = partKey(prof, m.len, m.ends.map((e) => e.tau));
    if (m.ends.some((e) => e.cope)) m.key += `|${m.ends.map((e) => (e.cope || []).join(",")).sort().join("/")}`;
  }
  warnings.push(...notes);
  return { members, warnings, already };
}

// "45° (W)": the saw angle from a square cut, and across which side of the section it runs.
function describeEnd(taus, prof) {
  const real = taus.filter((t) => Math.hypot(t[0], t[1]) > 1e-4);
  if (!real.length) return "square";
  return real.map(([tx, ty]) => {
    const a = `${num(deg(Math.atan(Math.hypot(tx, ty))))}°`;
    if (prof.type === "chs" || prof.type === "round") return a;
    if (Math.abs(ty) < 1e-3) return `${a} (W)`;
    if (Math.abs(tx) < 1e-3) return `${a} (H)`;
    return `${a} (W ${num(deg(Math.atan(Math.abs(tx))))}° / H ${num(deg(Math.atan(Math.abs(ty))))}°)`;
  }).sort().join(" + ");
}

// Two members are the same part if one turns into the other by flipping it end for end or turning
// it about its length (as far as the section's symmetry allows).
function partKey(prof, length, taus) {
  let T = [[0, [1, 0, 0, 1]]];
  if (prof.sym !== "none") T = [[0, [1, 0, 0, 1]], [0, [-1, 0, 0, -1]], [1, [1, 0, 0, -1]], [1, [-1, 0, 0, 1]]];
  if (prof.sym === "square") T = T.concat(T.map(([s, m]) => [s, [-m[1], m[0], -m[3], m[2]]]));
  const f = (v) => (Math.round(v * 1000) / 1000 || 0).toFixed(3);
  const variants = T.map(([swap, m]) => (swap ? [taus[1], taus[0]] : taus)
    .map((list) => list.filter((t) => Math.hypot(t[0], t[1]) > 1e-4).map((t) => `${f(m[0] * t[0] + m[1] * t[1])},${f(m[2] * t[0] + m[3] * t[1])}`).sort().join(";")).join("|"));
  return `${prof.label}|${length.toFixed(1)}|${variants.sort()[0]}`;
}

// ---------------------------------------------------------------- talking to PhysCAD
async function cmd(id, args) {
  let r = await physcad.commands.run(id, args || {});
  if (typeof r === "string") { try { r = JSON.parse(r); } catch (e) { /* plain text */ } }
  return r;
}
const pt = (p) => ({ type: "point", point: p });

async function planeThrough(C, n, name, R) {
  const t1 = unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), t2 = cross(n, t1);
  const p = [[R, 0], [-R / 2, R * 0.866], [-R / 2, -R * 0.866]].map(([a, b]) => pt(lin(C, t1, a, t2, b)));
  return cmd("model.constructPlane", { method: "threePoints", points: p, name });
}

// The lines to build on, and where they came from (so a weldment can be rebuilt after its sketch
// changes): sketch lines, whole sketches, straight body edges, or lines given outright.
async function readLines(p) {
  const lines = [], src = [];
  let ignored = 0;
  let items = p.src;
  if (!items) {
    items = [...(p.lines || []).map((l) => ({ line: l })), ...(p.sketches || []).map((s) => ({ sketch: s }))];
    if (!p.lines && !p.sketches) { const s = await cmd("selection.get"); items.push(...((s && s.selection) || [])); }
  }
  const sketches = new Map(), bodies = new Map();
  const sketch = async (id) => { if (!sketches.has(id)) sketches.set(id, await cmd("sketch.get", { sketch: id, kinds: ["line"] })); return sketches.get(id); };
  for (let it of items) {
    if (it && it.line) { lines.push({ A: it.line[0], B: it.line[1] }); src.push({ line: it.line }); continue; }
    if (it && it.type === "feature" && it.id && !it.sketch) it = { sketch: it.id }; // a sketch picked in the browser or timeline
    if (it && it.sketch) {
      let sk;
      try { sk = await sketch(it.sketch); } catch (x) { ignored++; continue; }
      const f = sk.frame, yd = cross(f.normal, f.xDir);
      const w = (q) => lin(f.origin, f.xDir, q[0], yd, q[1]);
      const one = it.entity || (it.type === "entity" ? it.id : null); // one line, or (a sketch or its region picked) all of them
      const ents = (sk.entities || []).filter((e) => e.kind === "line" && (one ? e.id === one : !e.construction));
      if (!ents.length) { ignored++; continue; }
      for (const e of ents) lines.push({ A: w(e.a), B: w(e.b) });
      if (one) src.push({ sketch: it.sketch, entity: one });
      else if (!src.some((s) => s.sketch === it.sketch && !s.entity)) src.push({ sketch: it.sketch });
    } else if (it && it.body && it.edge) {
      try { if (!bodies.has(it.body)) bodies.set(it.body, await cmd("inspect.body", { body: it.body })); } catch (x) { ignored++; continue; }
      const e = (bodies.get(it.body).edges || []).find((q) => q.key === it.edge);
      if (e && e.curve === "line" && e.endpoints) { lines.push({ A: e.endpoints[0], B: e.endpoints[1] }); src.push({ body: it.body, edge: it.edge }); } else ignored++;
    } else ignored++;
  }
  return { lines, ignored, src };
}

// Pick every sketch of the open document that has lines to build members on: all but the sketches
// the plugin made itself (profiles, plates) and suppressed ones. Answers how many were picked.
async function pickAllSketches() {
  const doc = await cmd("document.get"), own = new Set();
  for (const f of [...(await framesOf()), ...(await capsOf())]) if (sameDoc(f, doc)) for (const id of f.feats || []) own.add(id);
  const items = [];
  for (const t of doc.timeline || []) {
    if (t.type !== "sketch" || own.has(t.id) || t.suppressed) continue;
    try { const sk = await cmd("sketch.get", { sketch: t.id, kinds: ["line"] }); if ((sk.entities || []).some((e) => e.kind === "line" && !e.construction)) items.push({ type: "feature", id: t.id }); } catch (x) { /* left out */ }
  }
  if (!items.length) throw new Error("No sketch with lines in this document");
  await cmd("selection.set", { items });
  return items.length;
}

// ---------------------------------------------------------------- building the solids
// Every member is made lying along Z at the origin, from ONE profile sketch per weldment, its ends
// trimmed there, and then moved into place: so a weldment leaves one or a few (hidden) sketches in
// the browser, not a sketch and planes per member.
let job = null; // a build in progress (long frames are built over several command runs)
let uidN = 0;
const uid = () => `wm${Date.now().toString(36)}${(uidN++).toString(36)}`;

// The turn (axis, angle in degrees) that takes X, Y, Z onto x, y, a; null: none.
function axisAngle(x, y, a) {
  const c = Math.max(-1, Math.min(1, (x[0] + y[1] + a[2] - 1) / 2)), ang = Math.acos(c);
  if (ang < 1e-9) return null;
  if (Math.PI - ang < 1e-5) { // a half turn: the axis is any column of R + I
    const cols = [[x[0] + 1, x[1], x[2]], [y[0], y[1] + 1, y[2]], [a[0], a[1], a[2] + 1]].sort((p, q) => len(q) - len(p));
    return { axis: unit(cols[0]), angle: 180 };
  }
  return { axis: unit([y[2] - a[1], a[0] - x[2], x[1] - y[0]]), angle: deg(ang) };
}

const sketchFrame = (g) => { const f = g.frame, yd = cross(f.normal, f.xDir); return (P) => { const d = sub(P, f.origin); return [rnd(dot(d, f.xDir), 5), rnd(dot(d, yd), 5)]; }; };
const check = (st, r, what) => { if (!r || r.state === "error") { if (r && r.id) st.feats.push(r.id); throw new Error(`${what} failed${r && r.message ? `: ${r.message}` : ""}`); } if (r.id) st.feats.push(r.id); return r; };

async function newSketch(st, name, plane, entsOf) {
  const sid = uid();
  await cmd("edit.applyOps", { ops: [{ op: "addFeature", feature: { id: sid, type: "sketch", name, plane: { type: "origin", plane }, entities: [] } }] });
  st.feats.push(sid); st.hide.push(sid);
  let g = await cmd("sketch.get", { sketch: sid, compact: true });
  await cmd("edit.applyOps", { ops: [{ op: "addSketchEntities", sketch: sid, entities: entsOf(sketchFrame(g)) }] });
  g = await cmd("sketch.get", { sketch: sid, compact: true });
  const reg = (g.profiles || []).filter((q) => q.inside == null).sort((a, b) => b.area - a.area)[0];
  if (!reg) throw new Error(`${name}: the outline didn't close`);
  return { id: sid, region: reg.region, normal: g.frame.normal };
}

async function profileSketch(st) {
  if (st.profSketch) return st.profSketch;
  const off = st.plan.members[0].off, seen = new Map();
  const s = await newSketch(st, `${st.name} profile`, "XY", (to) => {
    const tf = (q) => { let v = seen.get(q); if (!v) seen.set(q, (v = to([q[0] + off[0], q[1] + off[1], 0]))); return v; };
    const ents = [];
    for (const loop of st.prof.loops) for (const e of loop) ents.push(e.kind === "line" ? { kind: "line", a: tf(e.a), b: tf(e.b) } : e.kind === "arc" ? { kind: "arc", a: tf(e.a), m: tf(e.m), b: tf(e.b) } : { kind: "circle", c: tf(e.c), r: e.r });
    return ents;
  });
  if (Math.abs(s.normal[2]) < 0.999) throw new Error("The profile sketch came out on the wrong plane");
  return (st.profSketch = s);
}

// The lowest of some lines s = sc + t*c over c in [-R, R], as its corner points [c, s].
function envelope(cuts, R) {
  if (!cuts.length) return null;
  const f = (c) => Math.min(...cuts.map((q) => q.sc + q.t * c));
  const cs = [-R, R];
  for (let i = 0; i < cuts.length; i++) for (let j = i + 1; j < cuts.length; j++) {
    const dt = cuts[i].t - cuts[j].t;
    if (Math.abs(dt) < 1e-9) continue;
    const c = (cuts[j].sc - cuts[i].sc) / dt;
    if (c > -R + 1e-6 && c < R - 1e-6 && Math.abs(cuts[i].sc + cuts[i].t * c - f(c)) < 1e-6) cs.push(c);
  }
  return cs.sort((a, b) => a - b).filter((c, i, arr) => !i || c - arr[i - 1] > 1e-6).map((c) => [c, f(c)]);
}

async function buildMember(st, m) {
  const prof = st.prof, [e0, e1] = m.ends;
  const ps = await profileSketch(st);
  // each end's cuts, as how far the material runs past the node: s = sc + tx*X + ty*Y (X, Y across the section)
  // (the bar is made where the one profile sketch has the section; a member that sits elsewhere on its line is shifted when placed)
  const off0 = st.plan.members[0].off, dx = m.off[0] - off0[0], dy = m.off[1] - off0[1];
  const cutsOf = (e) => e.cuts.filter((cut) => cut.kind !== "cope").map((cut) => { const q = dot(e.u, cut.n), tx = dot(cut.n, m.x) / q, ty = dot(cut.n, m.y) / q; return { tx, ty, sc: dot(sub(e.P, cut.P), cut.n) / q + tx * dx + ty * dy, cut }; });
  const C = [cutsOf(e0), cutsOf(e1)];
  const coped = [e0, e1].map((e) => e.cuts.some((cut) => cut.kind === "cope"));
  const over = [e0, e1].map((e, k) => (C[k].length ? Math.max(e.over, 1) : e.cuts.length ? e.over : e.ext));
  // an end whose cuts are all square to the member needs no trimming: the bar is simply made that long
  for (const k of [0, 1]) if (!coped[k] && C[k].length && C[k].every((q) => Math.abs(q.tx) < 1e-6 && Math.abs(q.ty) < 1e-6)) { over[k] = Math.min(...C[k].map((q) => q.sc)); C[k] = []; }
  const z0 = over[0], Ltot = over[0] + m.L + over[1];
  if (Ltot < 0.5) throw new Error("Too short for its joints");
  let body = (check(st, await cmd("model.extrude", { sketch: ps.id, regions: [ps.region], distance: (ps.normal[2] < 0 ? -1 : 1) * Ltot, operation: "new" }), "Extrude").createdBodies || [])[0];
  if (!body) throw new Error("No body was made");
  const R = Math.max(...prof.outline.map((q) => Math.max(Math.abs(q[0] + off0[0]), Math.abs(q[1] + off0[1])))) + 10;
  // cuts that tilt across one side only (nearly all of them): the side view's outline, cut through the bar
  for (const ax of [0, 1]) {
    const pick = (k) => C[k].filter((q) => (ax === 0 ? Math.abs(q.ty) < 1e-6 : Math.abs(q.tx) < 1e-6 && Math.abs(q.ty) >= 1e-6)).map((q) => ({ sc: q.sc, t: ax === 0 ? q.tx : q.ty }));
    const env = [envelope(pick(0), R), envelope(pick(1), R)];
    if (!env[0] && !env[1]) continue;
    const lo = (env[0] || [[-R, 0], [R, 0]].map(([c]) => [c, z0 + 10])).map(([c, s]) => [rnd(c, 4), rnd(z0 - s, 4)]);
    const hi = (env[1] || [[-R, 0], [R, 0]].map(([c]) => [c, over[1] + 10])).map(([c, s]) => [rnd(c, 4), rnd(z0 + m.L + s, 4)]);
    const poly = [...lo, ...hi.reverse()];
    const key = `${ax}|${poly.map((q) => q.join(",")).join(";")}`;
    let side = st.sides.get(key);
    if (!side) {
      side = await newSketch(st, `${st.name} cut ${st.sides.size + 1}`, ax === 0 ? "XZ" : "YZ", (to) => poly.map((q, i) => { const n = poly[(i + 1) % poly.length]; return { kind: "line", a: to(ax === 0 ? [q[0], 0, q[1]] : [0, q[0], q[1]]), b: to(ax === 0 ? [n[0], 0, n[1]] : [0, n[0], n[1]]) }; }));
      st.sides.set(key, side);
    }
    check(st, await cmd("model.extrude", { sketch: side.id, regions: [side.region], distance: 2 * R + 20, symmetric: true, operation: "intersect", targets: [body] }), "Trimming an end");
  }
  // cuts tilted both ways at once (rare): sawn off with a plane
  for (const k of [0, 1]) for (const q of C[k]) {
    if (Math.abs(q.tx) < 1e-6 || Math.abs(q.ty) < 1e-6) continue;
    const nl = unit([q.tx, q.ty, k === 0 ? 1 : -1]), P = [0, 0, k === 0 ? z0 - q.sc : z0 + m.L + q.sc];
    const pl = await planeThrough(P, nl, `${st.name} cut plane`, 4 * R);
    st.feats.push(pl.id); st.hide.push(pl.id);
    let r;
    try { r = await cmd("model.split", { body, plane: pl.id }); } catch (x) { continue; }
    if (!r || !(r.createdBodies || []).length) continue;
    if (r.id) st.feats.push(r.id);
    const pieces = [body, ...r.createdBodies];
    let best = null, bv = -Infinity;
    for (const b of pieces) {
      const ib = await cmd("inspect.body", { body: b, summary: true });
      const v = dot(sub(ib.massProps.centerOfMass, P), nl);
      if (v > bv) { bv = v; best = b; }
    }
    const rm = await cmd("model.remove", { bodies: pieces.filter((b) => b !== best) });
    if (rm && rm.id) st.feats.push(rm.id);
    body = best;
  }
  const props = { name: `${prof.label} L${INCH ? lenShort(m.len) : num(m.len)}` };
  if (st.materialId) props.material = st.materialId;
  try { await cmd("body.update", { body, props }); } catch (x) { try { await cmd("body.update", { body, props: { name: props.name } }); } catch (y) { /* keep its default name */ } }
  // into place: the bar's Z onto the line, its X and Y onto the section's. Done for all members
  // at the end: a Move carries the sketches the body came from along, and they are shared.
  const aa = axisAngle(m.x, m.y, m.a), T = lin(sub(m.A, mul(m.a, z0)), m.x, dx, m.y, dy);
  if (aa || len(T) > 1e-9) {
    const a = { bodies: [body], translate: T.map((v) => rnd(v, 6)) };
    if (aa) a.rotate = { center: [0, 0, 0], axis: aa.axis, angle: aa.angle };
    st.moves.push({ no: m.no, a });
  }
  for (const e of m.ends) for (const cut of e.cuts) if (cut.kind === "cope") { const c = st.copes.find((q) => q.body === body) || st.copes[st.copes.push({ body, no: m.no, tools: [] }) - 1]; if (!c.tools.includes(cut)) c.tools.push(cut); }
  return body;
}

// A solid bar where a round member is (a little fatter by the weld gap): what a notch is cut with.
async function copeTool(st, cut) {
  const T = cut.tool;
  let t = st.tools.find((q) => q.T === T && Math.abs(q.R - cut.R) < 1e-6);
  if (t) return t;
  const key = `${rnd(cut.R, 4)}|${T.off.map((v) => rnd(v, 4)).join(",")}`;
  let sk = st.toolSketches.get(key);
  if (!sk) {
    sk = await newSketch(st, `${st.name} notch ${st.toolSketches.size + 1}`, "XY", (to) => [{ kind: "circle", c: to([T.off[0], T.off[1], 0]), r: rnd(cut.R, 4) }]);
    st.toolSketches.set(key, sk);
  }
  const ex = toolEx(T), L = len(sub(T.B, T.A)), a = unit(sub(T.B, T.A));
  const z0 = ex[0], Ltot = z0 + L + ex[1];
  if (Ltot < 0.5) throw new Error("the other tube is too short");
  const body = (check(st, await cmd("model.extrude", { sketch: sk.id, regions: [sk.region], distance: (sk.normal[2] < 0 ? -1 : 1) * Ltot, operation: "new" }), "Notching").createdBodies || [])[0];
  if (!body) throw new Error("no notching tool was made");
  const aa = axisAngle(T.x, T.y, a), mv = { bodies: [body], translate: sub(T.A, mul(a, z0)).map((v) => rnd(v, 6)) };
  if (aa) mv.rotate = { center: [0, 0, 0], axis: aa.axis, angle: aa.angle };
  st.moves.push({ no: 0, a: mv });
  st.tools.push((t = { T, R: cut.R, body }));
  return t;
}

// ---- where the records are kept
// A weldment (and a set of plates, castors or feet) is one timeline group that belongs to the
// plugin, with its record as the group's data: it is kept in the file, stays right through undo
// and redo, and can never be another document's. Records made by earlier versions (in the
// plugin's own storage, tied to a document by its name) are still read, so those weldments keep
// working, but nothing is taken out of a document on their word alone.
const HAS_GROUPS = typeof physcad !== "undefined" && !!(physcad.timeline && physcad.timeline.group && physcad.timeline.groups && physcad.timeline.updateGroup);
const PANEL = "panel", DATA_MAX = 56000, COMMON = ["lab", "typ", "W", "H", "kgm", "mat"];
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const docGroups = async () => { if (!HAS_GROUPS) return []; try { return (await physcad.timeline.groups()) || []; } catch (x) { return []; } };
// (what all members of a weldment share is written once, to keep the record small)
function packFrame(f) {
  const d = { kind: "frame", v: 1 };
  for (const k of ["id", "seq", "name", "label", "opts", "src", "comp", "trims", "turns", "holes"]) if (f[k] !== undefined) d[k] = f[k];
  const ms = f.members || [], r0 = ms[0];
  d.mc = {};
  if (r0) { for (const k of COMMON) d.mc[k] = r0[k]; d.mc.p = r0.s ? r0.s.p : null; }
  d.members = ms.map((r) => { const o = { ...r }; for (const k of COMMON) if (sameJson(o[k], d.mc[k])) delete o[k]; if (o.s && sameJson(o.s.p, d.mc.p)) o.s = { v: o.s.v, x: o.s.x }; return o; });
  return d;
}
function unpackFrame(d, g, members) {
  const mc = d.mc || {}, base = {};
  for (const k of COMMON) if (mc[k] !== undefined) base[k] = mc[k];
  const f = { ...d, members: (members || d.members || []).map((o) => ({ ...base, ...o, s: o.s ? { p: mc.p, ...o.s } : o.s })), group: g.id, feats: g.features || [], inDoc: true };
  delete f.mc; delete f.kind; delete f.v;
  return f;
}
// A group's data holds 64 KB. A very big weldment's cut data doesn't fit: then the file keeps what
// is needed to list it and build it again, and the cut data stays on this computer until then.
async function frameData(f) {
  const d = packFrame(f);
  if (JSON.stringify(d).length <= DATA_MAX) return d;
  try { await physcad.storage.set(`m.${f.id}`, d.members); } catch (x) { /* the cut data comes back with the next rebuild */ }
  return { ...d, members: d.members.map((r) => ({ b: r.b })), ext: true };
}
const legacyFrames = async () => ((await physcad.storage.get("frames")) || []).filter((f) => f && f.members);
const legacyCaps = async () => ((await physcad.storage.get("caps")) || []).filter((c) => c && c.bodies);
async function framesOf() {
  const mine = [];
  for (const g of await docGroups()) {
    const d = g.data;
    if (!d || d.kind !== "frame" || !d.id) continue;
    let ms = null;
    if (d.ext) { try { ms = await physcad.storage.get(`m.${d.id}`); } catch (x) { ms = null; } }
    mine.push(unpackFrame(d, g, d.ext && Array.isArray(ms) && ms.length === (d.members || []).length ? ms : null));
  }
  // (the order they were first built in: a weldment built again keeps its place)
  const old = (await legacyFrames()).filter((f) => !mine.some((q) => q.id === f.id)).map((f, i) => (f.seq === undefined ? { ...f, seq: i - 100000 } : f));
  return [...old, ...mine].sort((a, b) => (a.seq || 0) - (b.seq || 0));
}
async function capsOf() {
  const mine = [];
  for (const g of await docGroups()) { const d = g.data; if (d && d.kind === "caps" && d.id && d.bodies) { const c = { ...d, group: g.id, feats: g.features || [], inDoc: true }; delete c.kind; delete c.v; mine.push(c); } }
  return [...(await legacyCaps()).filter((c) => !mine.some((q) => q.id === c.id)), ...mine];
}
// A changed record back where it came from.
async function saveFrame(f) {
  if (f.inDoc) { await physcad.timeline.updateGroup(f.group, { data: await frameData(f) }); return; }
  const all = await legacyFrames(), at = all.findIndex((q) => q.id && q.id === f.id), rec = { ...f };
  if (rec.seq < 0) delete rec.seq;
  if (at >= 0) all[at] = rec; else all.push(rec);
  await physcad.storage.set("frames", all);
}
const dropLegacy = async (key, id) => { try { const all = (await physcad.storage.get(key)) || [], left = all.filter((q) => q && q.id !== id); if (left.length !== all.length) await physcad.storage.set(key, left); } catch (x) { /* stays, unused */ } };
// Which records are really in the open document. A record in the document's own group is: its
// bodies are the ones its group's steps made. An earlier version's record is tied to the document
// by name only, and body numbers come back after an undo or a deletion by hand, so there a body
// counts only while it still is what the record says: there, not taken by a newer record, in the
// record's group (while that group still has its name) or still carrying the name it was given,
// and still in the weldment's component.
const sameDoc = (f, doc) => !!f.inDoc || (f.doc === doc.name && (!f.file || !doc.file || f.file === doc.file));
const groupFeats = (f, doc) => { const g = f.group && (doc.featureGroups || []).find((q) => (q.id || q.group) === f.group && String(q.name || "").startsWith(`${f.name}:`)); return g ? new Set(g.features || g.items || []) : null; };
async function liveFrames(doc, all) {
  const bodies = new Map((doc.bodies || []).map((b) => [b.id, b])), taken = new Set(), out = [];
  for (const f of (all || (await framesOf())).filter((q) => sameDoc(q, doc)).reverse()) {
    const own = f.inDoc ? new Set(f.feats) : groupFeats(f, doc);
    const live = f.members.filter((r) => {
      const b = r.b && bodies.get(r.b);
      if (!b || taken.has(r.b)) return false;
      if (f.inDoc) return own.has(r.b);
      const nm = String(b.name || "");
      if (/^(Plate|Gusset|Castor|Foot|Bracket) /.test(nm)) return false;
      if (f.comp && b.component && b.component !== f.comp) return false;
      return own ? own.has(r.b) : nm.startsWith(r.lab);
    });
    for (const r of live) taken.add(r.b);
    if (live.length) out.unshift({ ...f, members: live });
  }
  return out;
}
async function liveCaps(doc, all) {
  const bodies = new Map((doc.bodies || []).map((b) => [b.id, b])), taken = new Set(), out = [];
  for (const c of (all || (await capsOf())).filter((q) => sameDoc(q, doc)).reverse()) {
    const own = c.inDoc ? new Set(c.feats) : groupFeats(c, doc), first = String(c.label || "Plate").split(" ")[0];
    const keep = c.bodies.map((b) => bodies.has(b) && !taken.has(b) && (c.inDoc ? own.has(b) : own ? own.has(b) : String(bodies.get(b).name || "").startsWith(first)));
    c.bodies.forEach((b, i) => { if (keep[i]) taken.add(b); });
    if (keep.some(Boolean)) out.unshift({ ...c, bodies: c.bodies.filter((b, i) => keep[i]), at: (c.at || []).filter((w, i) => keep[i]) });
  }
  return out;
}
const OPT_KEYS = ["type", "w", "h", "d", "t", "f", "radii", "joint", "priority", "maxMitre", "gap", "fit", "joinLines", "footCut", "rotation", "alignX", "alignY", "material", "component"];

// Takes what the plugin made for a weldment (or a set of plates) out of the document, and nothing
// else. Its own group goes as a whole: exactly the steps that group made. A record from an earlier
// version has no group of its own: its old group goes while it still carries the weldment's name,
// otherwise only the bodies that could still be told to be its work (live: checked by the caller)
// are removed, with a Remove step. No step or body is deleted on a stored number alone.
// The weldment's component is taken away only when nothing is left in it: what the person put
// there stays, and so does the component.
async function removeGeometry(f, live) {
  let doc = await cmd("document.get");
  if (f.inDoc) await cmd("timeline.delete", { id: f.group });
  else if (groupFeats(f, doc)) { try { await cmd("timeline.delete", { id: f.group }); } catch (x) { /* its bodies go below */ } }
  doc = await cmd("document.get");
  const alive = new Set((doc.bodies || []).map((b) => b.id)), left = (live || []).filter((b) => alive.has(b));
  if (left.length) { try { await cmd("model.remove", { bodies: left }); } catch (x) { /* they stay */ } doc = await cmd("document.get"); }
  let kept = false;
  if (f.comp && (doc.components || []).some((c) => c.id === f.comp)) {
    const empty = !(doc.bodies || []).some((b) => b.component === f.comp) && !(doc.timeline || []).some((t) => t.component === f.comp && t.created !== f.comp) && !(doc.components || []).some((c) => c.parent === f.comp);
    if (empty) { try { await cmd("component.delete", { id: f.comp, contents: "keep" }); } catch (x) { kept = true; } } else kept = true;
  }
  return { kept };
}
// The next free number for a name ("Weldment 3", "End caps 2") in this document.
const nextNumber = (names) => Math.max(0, ...names.map((n) => Number((/(\d+)\s*$/.exec(String(n || "")) || [])[1]) || 0)) + 1;

async function build(p) {
  if (!p.resume || !job) {
    const prof = makeProfile(p);
    const { lines, ignored, src } = await readLines(p);
    if (!lines.length) throw new Error(p.src ? "The lines this weldment was built on are gone" : "Pick sketch lines, a sketch or straight body edges first");
    const opts = { joint: p.joint === "butt" ? "butt" : "mitre", priority: ["frame", "legs", "equal"].includes(p.priority) ? p.priority : "frame", joinLines: p.joinLines !== false, footCut: p.footCut, rotation: p.rotation, alignX: p.alignX, alignY: p.alignY, gap: p.gap, maxMitre: p.maxMitre, fit: !!p.fit };
    let doc = await cmd("document.get");
    const everyFrame = (await framesOf()).filter((f) => sameDoc(f, doc));
    const old = p.replace ? everyFrame.find((f) => f.id === p.replace) : null;
    opts.existing = await existingMembers(doc, old && old.id);
    opts.trims = (old && old.trims) || {};
    opts.turns = (old && old.turns) || {};
    const plan = planFrame(lines, prof, opts);
    if (plan.already && !plan.members.length) throw new Error("Those lines already have members on them");
    if (ignored) plan.warnings.push(`${ignored} picked item(s) aren't straight lines: left out`);
    const todo = plan.members.filter((m) => !m.skip);
    if (!todo.length) throw new Error(plan.warnings[0] || "Nothing to build");
    if (p.dryRun) return { members: plan.members.map((m) => memberRecord(prof, "", null, m, null)), warnings: plan.warnings };
    const mat = MATERIALS[p.material] || ((CATALOG.find((c) => c.type === p.type) || {}).material ? MATERIALS.aluminium : MATERIALS.steel);
    // (which plates, castors and feet sit on the old members is looked at while they are still there)
    const seats = old ? await capsToReseat(old, doc) : [];
    let keptComp = null;
    if (old) {
      const was = (await liveFrames(doc, [old]))[0];
      const gone = await removeGeometry(old, was ? was.members.map((r) => r.b) : []);
      doc = await cmd("document.get");
      if (gone.kept && (doc.components || []).some((c) => c.id === old.comp)) keptComp = old.comp; // it holds more than the members: they go back into it
    }
    const saved = {}; for (const k of OPT_KEYS) if (p[k] !== undefined) saved[k] = p[k];
    job = { trims: opts.trims, turns: opts.turns, replaced: !!old, holes: (old && old.holes) || [], prof, plan, todo, next: 0, feats: [], hide: [], moves: [], moveNext: 0, sides: new Map(), copes: [], copeNext: 0, tools: [], toolSketches: new Map(), toolsMade: false, bodies: [], mat, materialId: mat.id, doc: doc.name, file: doc.file || null, prevComponent: null, name: "", failed: [], src, saved, id: old ? old.id : uid(), seats, seq: old ? old.seq : Math.max(0, ...everyFrame.map((f) => Number(f.seq) || 0)) + 1 };
    if (old) job.name = old.name;
    else job.name = `Weldment ${nextNumber([...everyFrame.map((f) => f.name), ...[...(doc.components || []), ...(doc.featureGroups || [])].map((q) => (/^(Weldment \d+)\b/.exec(String(q.name || "")) || [])[1])])}`; // (a number no weldment in this document has, also one whose record is on another computer)
    if (keptComp) { job.prevComponent = doc.activeComponent || null; job.comp = keptComp; try { await cmd("component.activate", { id: keptComp }); } catch (x) { job.prevComponent = null; } }
    else if (p.component !== false) {
      job.prevComponent = doc.activeComponent || null;
      try {
        const c = await cmd("component.create", { name: `${job.name} (${prof.label})`, activate: true }); job.comp = c && c.id;
        const d2 = await cmd("document.get"), cf = (d2.timeline || []).find((t) => t.type === "component" && t.component === job.comp);
        if (cf) job.feats.push(cf.id);
        // the component carries the material too (its bodies get it one by one as well)
        try { const ms = await cmd("material.set", { component: job.comp, material: mat.id }); if (ms && ms.id && ms.state) job.feats.push(ms.id); } catch (x) { /* the bodies still have it */ }
      } catch (x) { job.prevComponent = null; }
    }
  }
  // (one run, so one Undo step, where PhysCAD lets a command take its time; in several runs on older versions)
  const st = job, deadline = HAS_GROUPS ? Infinity : Date.now() + 30000;
  const say = async (done) => { try { if (physcad.ui.progress) await physcad.ui.progress(done / Math.max(1, st.todo.length), `${st.name}: member ${Math.min(done + 1, st.todo.length)} of ${st.todo.length}`); } catch (x) { /* no progress shown */ } };
  while (st.next < st.todo.length && Date.now() < deadline) {
    await say(st.next);
    const m = st.todo[st.next++];
    try { st.bodies.push({ m, body: await buildMember(st, m) }); }
    catch (x) { st.failed.push(m.no); st.plan.warnings.push(`Member ${m.no}: ${x && x.message ? x.message : x}`); }
  }
  if (st.next < st.todo.length) return { more: true, done: st.next, total: st.todo.length };
  if (!st.toolsMade) { // the bars the notches are cut with: made before anything is moved (a move takes the sketches along)
    st.toolsMade = true;
    for (const c of st.copes) {
      const made = [];
      for (const cut of c.tools) { try { made.push(await copeTool(st, cut)); } catch (x) { st.plan.warnings.push(`Member ${c.no}: not notched (${x && x.message ? x.message : x})`); } }
      c.tools = made;
    }
  }
  while (st.moveNext < st.moves.length && Date.now() < deadline) {
    const mv = st.moves[st.moveNext++];
    try { check(st, await cmd("model.move", mv.a), "Placing the member"); }
    catch (x) { if (mv.no) st.failed.push(mv.no); st.plan.warnings.push(`${mv.no ? `Member ${mv.no}` : "A notch"}: ${x && x.message ? x.message : x}`); }
  }
  if (st.moveNext < st.moves.length) return { more: true, done: st.todo.length, total: st.todo.length };
  while (st.copeNext < st.copes.length && Date.now() < deadline) {
    const c = st.copes[st.copeNext++];
    if (!c.tools.length) continue;
    try { check(st, await cmd("model.boolean", { operation: "subtract", target: c.body, tools: c.tools.map((t) => t.body), keepTools: true }), "Notching"); }
    catch (x) { st.plan.warnings.push(`Member ${c.no}: ${x && x.message ? x.message : x}`); }
  }
  if (st.copeNext < st.copes.length) return { more: true, done: st.todo.length, total: st.todo.length };
  if (st.tools.length) { try { const rm = await cmd("model.remove", { bodies: st.tools.map((t) => t.body) }); if (rm && rm.id) st.feats.push(rm.id); } catch (x) { st.plan.warnings.push("The notching bars couldn't be removed: delete the solid round bars by hand"); } }
  job = null;
  if (st.hide.length) { try { await cmd("edit.applyOps", { ops: st.hide.map((id) => ({ op: "setBodyProps", body: id, props: { visible: false } })) }); } catch (x) { /* they stay shown */ } }
  if (st.prevComponent) { try { await cmd("component.activate", { id: st.prevComponent }); } catch (x) { /* stays in the new one */ } }
  const recs = st.bodies.map(({ m, body }) => memberRecord(st.prof, st.mat.name, st.mat.density, m, body));
  // (its holes are drilled before its steps are grouped: they are steps of the weldment too)
  if (st.holes.length) { try { await drill(recs, st.holes, st.feats, st.plan.warnings); } catch (x) { st.plan.warnings.push(`Holes: ${x && x.message ? x.message : x}`); } }
  const rec = { trims: st.trims, turns: st.turns, holes: st.holes, id: st.id, seq: st.seq, name: st.name, label: st.prof.label, opts: st.saved, src: st.src, comp: st.comp || null, members: recs };
  let group = null;
  if (HAS_GROUPS && st.feats.length) { try { group = (await physcad.timeline.group(st.feats, { name: `${st.name}: ${st.prof.label}`, panel: PANEL, data: await frameData(rec) })) || null; } catch (x) { group = null; } }
  if (group) await dropLegacy("frames", st.id); // (an earlier version's record of it is done with)
  else { // an older PhysCAD (or steps that couldn't be grouped): the record is kept the old way, by the document's name
    try { if (st.feats.length > 1) { const g = await cmd("timeline.group", { ids: st.feats, name: `${st.name}: ${st.prof.label}` }); group = (g && (g.group || g.id)) || null; } } catch (x) { /* only a label */ }
    const frames = await legacyFrames(), full = { ...rec, doc: st.doc, file: st.file, group, feats: st.feats };
    if (full.seq < 0) delete full.seq;
    const at = frames.findIndex((f) => f.id === st.id);
    if (at >= 0) frames[at] = full; else frames.push(full);
    // records of weldments that are no longer in this document (undone, deleted by hand) are dropped
    try { const dn = await cmd("document.get"), liveIds = new Set((await liveFrames(dn, frames)).map((f) => f.id)); for (let k = frames.length - 1; k >= 0; k--) if (sameDoc(frames[k], dn) && !liveIds.has(frames[k].id)) frames.splice(k, 1); } catch (x) { /* kept */ }
    while (frames.length > 1 && JSON.stringify(frames).length > 180000) frames.shift();
    await physcad.storage.set("frames", frames);
  }
  // what sits on its members' ends (caps, castors, feet) is put back on the new members
  if (st.replaced) { try { st.plan.warnings.push(...(await reseat(st.seats || []))); } catch (x) { st.plan.warnings.push(`End caps and castors: ${x && x.message ? x.message : x}`); } }
  const out = { id: st.id, name: st.name, built: recs.length, failed: st.failed, total: st.todo.length, bodies: recs.map((r) => r.b), warnings: st.plan.warnings, cutList: rowsOf(recs).rows };
  await toast(`${st.name}: ${recs.length} member${recs.length === 1 ? "" : "s"} of ${st.prof.label}${st.failed.length ? `, ${st.failed.length} failed` : ""}`, st.failed.length ? "error" : "success");
  return out;
}

// The weldments of the open document that are still there.
async function listFrames() {
  const doc = await cmd("document.get");
  const alive = new Set((doc.bodies || []).map((b) => b.id));
  const frames = await liveFrames(doc), caps = await liveCaps(doc);
  void alive;
  return { doc: doc.name, frames: frames.map((f) => ({ id: f.id || null, name: f.name, label: f.label || (f.members[0] && f.members[0].lab) || "", members: f.members.length, canUpdate: !!(f.id && f.src && f.opts), turned: Object.keys(f.turns || {}).length, opts: f.opts || null, holes: (f.holes || []).length, onEnds: caps.filter((c) => c.cmd && capOn(c, f)).reduce((a, c) => a + c.bodies.length, 0) })) };
}
const frameBy = async (p) => {
  const doc = await cmd("document.get"), frames = await framesOf();
  const f = frames.find((q) => sameDoc(q, doc) && ((p.id && q.id === p.id) || (!p.id && p.name && q.name === p.name)));
  if (!f) throw new Error("That weldment isn't in this document");
  return { f, frames };
};
// (does a set of plates, castors or feet sit on this weldment's members: on any of them; only: on no other's)
const frameKeys = (f) => new Set(f.members.filter((r) => r.s).map((r) => lineKey(r.s.v[0], r.s.v[1])));
const capOn = (c, f, only) => { const ws = (c.at || []).filter((w) => w.f); if (ws.length) return only ? ws.length === (c.at || []).length && ws.every((w) => w.f === f.id) : ws.some((w) => w.f === f.id); const ks = frameKeys(f), mk = c.mk || []; return mk.length > 0 && (only ? mk.every((k) => ks.has(k)) : mk.some((k) => ks.has(k))); };
async function dropCaps(c, live) {
  const out = await removeGeometry({ ...c, comp: null }, live ? live.bodies : []);
  if (!c.inDoc) await dropLegacy("caps", c.id);
  return out;
}
async function removeFrame(p) {
  const { f } = await frameBy(p);
  const doc = await cmd("document.get"), was = (await liveFrames(doc, [f]))[0], caps = await liveCaps(doc);
  // the plates, castors and feet that sit on its members only go with it
  let plates = 0;
  for (const c of caps) if (c.cmd && capOn(c, f, true)) { try { await dropCaps(c, c); plates += c.bodies.length; } catch (x) { /* they stay */ } }
  const gone = await removeGeometry(f, was ? was.members.map((r) => r.b) : []);
  if (!f.inDoc) await dropLegacy("frames", f.id);
  await toast(`${f.name} deleted`, "success");
  return { deleted: f.name, plates, componentKept: gone.kept };
}
// Build a weldment again from the lines it was built on (after the sketch changed), with its own
// settings or new ones.
async function updateFrame(p) {
  const { f } = await frameBy(p);
  if (!f.id || !f.src || !f.opts) throw new Error(`${f.name} was built with an older version of the plugin: delete it and build it again`);
  const o = { ...f.opts };
  for (const k of OPT_KEYS) if (k !== "component" && p[k] !== undefined) o[k] = p[k];
  return build({ ...o, src: f.src, replace: f.id });
}

// The members already built in this document (still there), as the planner wants them: all of
// them, or only those of the weldments made before one (when that one is being rebuilt).
async function existingMembers(doc, beforeId) {
  const alive = new Set((doc.bodies || []).map((b) => b.id));
  let frames = await liveFrames(doc);
  if (beforeId) { const at = frames.findIndex((f) => f.id === beforeId); if (at >= 0) frames = frames.slice(0, at); }
  const out = [];
  for (const f of frames) for (const r of f.members) {
    if (!r.s || !r.b || !alive.has(r.b)) continue;
    try {
      const pr = makeProfile(r.s.p), [A, B, x, y, off] = r.s.v;
      out.push({ A, B, x, y, off, sec: pr.outline.map(([px, py]) => lin([0, 0, 0], x, px + off[0], y, py + off[1])), offW: lin([0, 0, 0], x, off[0], y, off[1]), round: pr.type === "chs" || pr.type === "round", R: pr.W / 2, ex: r.s.x || [pr.W / 2, pr.W / 2] });
    } catch (e) { /* an old record */ }
  }
  return out;
}

function memberRecord(prof, matName, density, m, body) {
  const r5 = (v) => v.map((q) => rnd(q, 5));
  return {
    s: body ? { p: prof.spec, v: [r5(m.A), r5(m.B), r5(m.x), r5(m.y), r5(m.off)], x: m.ends.map((e) => rnd(e.sMax, 3)) } : undefined,
    b: body || null, lab: prof.label, typ: prof.type, W: prof.W, H: prof.H, len: rnd(m.len, 1), sh: rnd(m.short, 1), L: rnd(m.L, 2),
    kgm: density ? rnd((prof.area * density) / 1000, 3) : null, mat: matName, key: m.key, e: m.ends.map((e) => e.desc), g: m.ends.map((e) => e.grid),
    j: m.ends.map((e) => (e.cuts.some((c) => c.kind !== "level") ? 1 : 0)), // which ends are joined to something (a foot cut to the floor is still a free end)
    lv: m.ends.map((e) => (e.cuts.length === 1 && e.cuts[0].kind === "level" ? [r5(e.cuts[0].P), r5(e.cuts[0].n)] : null)), // a free end cut level or plumb: its plane
    wl: rnd(m.ends.reduce((a, e) => a + (e.weld || 0), 0), 0), // weld length its joints take, mm (an estimate)
  };
}

// ---------------------------------------------------------------- end caps
// A plate on the end of a member: flush with the section or bigger (a foot or castor plate), with
// a centre hole and / or four holes. Each set of equal plates keeps what it is, for the DXF.

function capSpec(prof, p) {
  const t = Number(p.thickness) || 5, ext = p.mode === "extended";
  if (!(t > 0)) throw new Error("The plate's thickness must be more than 0");
  const round = !ext && (prof.type === "chs" || prof.type === "round");
  const W = ext ? Number(p.plateW) || prof.W + 40 : prof.W, H = ext ? Number(p.plateH) || prof.H + 40 : prof.H;
  if (ext && (W < prof.W - 1e-6 || H < prof.H - 1e-6)) throw new Error(`The plate (${num(W)} x ${num(H)}) is smaller than the section (${num(prof.W)} x ${num(prof.H)})`);
  let cr = 0;
  if (ext) cr = Math.max(0, Number(p.corner) || 0);
  else if ((prof.type === "shs" || prof.type === "rhs") && prof.spec.radii !== false) { const tt = Number(prof.spec.t); cr = tt <= 6 ? 2 * tt : 2.5 * tt; }
  cr = Math.min(cr, Math.min(W, H) / 2 - 0.01);
  const holes = [];
  const cd = Number(p.centreHole) || 0, fd = Number(p.fourHoles) || 0;
  if (cd > 0) holes.push([0, 0, cd]);
  if (fd > 0) {
    const sx = Number(p.spacingX) || 0, sy = Number(p.spacingY) || sx;
    if (!(sx > 0) || !(sy > 0)) throw new Error("Give the four holes' spacing");
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) holes.push([(a * sx) / 2, (b * sy) / 2, fd]);
  }
  for (const [hx, hy, d] of holes) {
    const inside = round ? Math.hypot(hx, hy) + d / 2 < W / 2 - 0.5 : Math.abs(hx) + d / 2 < W / 2 - 0.5 && Math.abs(hy) + d / 2 < H / 2 - 0.5;
    if (!inside) throw new Error(`A Ø${num(d)} hole at ${num(hx)}, ${num(hy)} doesn't fit in the plate (${num(W)} x ${num(H)})`);
  }
  for (let i = 0; i < holes.length; i++) for (let k = i + 1; k < holes.length; k++) if (Math.hypot(holes[i][0] - holes[k][0], holes[i][1] - holes[k][1]) < (holes[i][2] + holes[k][2]) / 2 + 0.5) throw new Error("The holes run into each other");
  const area = (round ? (Math.PI * W * W) / 4 : W * H - (4 - Math.PI) * cr * cr) - holes.reduce((a, h) => a + (Math.PI * h[2] * h[2]) / 4, 0);
  const hd = [cd > 0 ? `1 x Ø${dS(cd)}` : null, fd > 0 ? `4 x Ø${dS(fd)} at ${dS(Number(p.spacingX))} x ${dS(Number(p.spacingY) || Number(p.spacingX))}` : null].filter(Boolean).join(", ");
  return { W: rnd(W, 3), H: rnd(H, 3), t, cr: rnd(cr, 3), round, holes, area, holesText: hd, label: round ? `Plate Ø${dS(W)} x ${dS(t)}` : `Plate ${dS(W)} x ${dS(H)} x ${dS(t)}` };
}
const capOutline = (sp) => (sp.poly ? sp.poly.map((a, i) => ({ kind: "line", a, b: sp.poly[(i + 1) % sp.poly.length] })) : sp.round ? [{ kind: "circle", c: [0, 0], r: sp.W / 2 }] : rect(sp.W, sp.H, sp.cr));

// The picked members (their bodies, or a face or edge of them) with their records.
async function pickedMembers(p) {
  const doc = await cmd("document.get");
  let ids = p.bodies;
  if (!ids) { const s = await cmd("selection.get"); ids = ((s && s.selection) || []).map((it) => (it && (it.body || (it.type === "body" ? it.id : null)))).filter(Boolean); }
  ids = [...new Set(ids)];
  const frames = await liveFrames(doc);
  const out = [];
  if (p.legs && !p.bodies) { // every leg in the document: an upright or leaning member with a free end that points down
    for (const f of frames) for (const r of f.members) {
      if (!r.s || !r.j) continue;
      const [A, B] = r.s.v, a = unit(sub(B, A));
      if (Math.abs(a[2]) > 0.7 && [0, 1].some((k) => !r.j[k] && (k === 0 ? -a[2] : a[2]) < -0.5)) out.push({ r, f });
    }
    if (!out.length) throw new Error("No legs found (members standing up with a free lower end): pick the members by hand");
    return { doc, picked: out.length, members: out };
  }
  for (const b of ids) for (const f of frames) { const r = f.members.find((q) => q.b === b && q.s); if (r) { out.push({ r, f }); break; } }
  return { doc, picked: ids.length, members: out };
}

// ---- keeping the overall height: what goes on a free end (a cap, a castor) can shorten the member
// by its own height, so the whole stays as high as it was drawn. The amounts are kept with the
// weldment (per end) and it is rebuilt; caps and castors that were made with this version are then
// put back on the new members.
async function rebuildNow(f) {
  if (!f.id || !f.src || !f.opts) throw new Error(`${f.name} was built with an older version of the plugin and can't be shortened: use Extend, or build it again first`);
  let r = await build({ ...f.opts, src: f.src, replace: f.id });
  while (r && r.more) r = await build({ resume: true });
  return r;
}
// Turn members on their own line, in quarter turns: the picked members (their bodies), or the
// members on the picked sketch lines. The turns are kept with the weldment (by the member's line)
// and it is built again, so the joints are worked out for the new position. reset: true takes
// them all off again (the picked members' weldments, or the one given by id / name).
async function turnMembers(p) {
  const by = p.by === undefined ? 1 : Math.round(Number(p.by) || 0);
  const frames = await framesOf(), touched = [];
  const raw = (id) => { const f = frames.find((q) => q.id === id); if (f && (!f.id || !f.src || !f.opts)) throw new Error(`${f.name} was built with an older version of the plugin: delete it and build it again first`); return f; };
  let ms = [];
  if (!(p.reset && (p.id || p.name))) {
    ms = (await pickedMembers({ bodies: p.bodies })).members;
    if (!ms.length && !p.bodies) { // sketch lines picked: the members built on them
      let lines = [];
      try { lines = (await readLines({})).lines; } catch (x) { /* nothing usable picked */ }
      const doc = await cmd("document.get"), on = (P, A, B) => { const d = sub(B, A), L = len(d), t = dot(sub(P, A), d) / (L * L); return t > -0.001 && t < 1.001 && len(sub(add(A, mul(d, t)), P)) < NODE_TOL; };
      for (const f of await liveFrames(doc)) for (const r of f.members) if (r.s && lines.some((l) => on(l.A, r.s.v[0], r.s.v[1]) && on(l.B, r.s.v[0], r.s.v[1]))) ms.push({ r, f });
    }
  }
  if (p.reset) {
    const ids = p.id || p.name ? [(await frameBy(p)).f.id] : [...new Set(ms.map((m) => m.f.id))];
    if (!ids.length) throw new Error("Pick a member of the weldment first");
    for (const id of ids) { const f = raw(id); if (f && Object.keys(f.turns || {}).length) { f.turns = {}; touched.push(f); } }
  } else {
    if (!ms.length) throw new Error("Pick the member to turn first: its body, or the sketch line it was built on");
    if (!(by % 4)) return { turned: 0, warnings: [] };
    for (const { r, f } of ms) {
      const fr = raw(f.id);
      if (!fr) continue;
      fr.turns = fr.turns || {};
      const k = lineKey(r.s.v[0], r.s.v[1]), q = ((((Number(fr.turns[k]) || 0) + by) % 4) + 4) % 4;
      if (q) fr.turns[k] = q; else delete fr.turns[k];
      if (!touched.includes(fr)) touched.push(fr);
    }
  }
  if (!touched.length) return { turned: 0, warnings: [] };
  for (const f of touched) await saveFrame(f);
  const warnings = [];
  for (const f of touched) { const r = await rebuildNow(f); warnings.push(...((r && r.warnings) || [])); }
  return { turned: p.reset ? 0 : ms.length, reset: !!p.reset, weldments: touched.map((f) => f.name), warnings };
}
async function membersByKeys(keys) {
  const doc = await cmd("document.get"), want = new Set(keys), out = [];
  for (const f of await liveFrames(doc)) for (const r of f.members) if (r.s && want.has(lineKey(r.s.v[0], r.s.v[1]))) out.push({ r, f });
  return { doc, members: out };
}
// ends: [{f, ek}] with the weldment and the end's key; by: mm (minus gives it back). Rebuilds the weldments concerned.
async function trimEnds(ends, by) {
  const frames = await framesOf(), touched = [];
  for (const e of ends) {
    const raw = frames.find((q) => q.id === e.f);
    if (!raw) continue;
    if (!raw.id || !raw.src || !raw.opts) throw new Error(`${raw.name} was built with an older version of the plugin and can't be shortened: use Extend, or build it again first`);
    raw.trims = raw.trims || {};
    const v = rnd((Number(raw.trims[e.ek]) || 0) + by, 3);
    if (v > 0.001) raw.trims[e.ek] = v; else delete raw.trims[e.ek];
    if (!touched.includes(raw)) touched.push(raw);
  }
  if (!touched.length) return;
  for (const raw of touched) await saveFrame(raw);
  for (const raw of touched) await rebuildNow(raw);
}
// The sets of plates, castors and feet that sit on a weldment's members and were made by a
// command (so they can be made again), with the members each is to go back on after a rebuild.
// A plate the person took away by hand stays away: only members whose plate is still there get
// it back. Looked at before the old members go.
async function capsToReseat(f, doc) {
  const live = await liveCaps(doc), out = [];
  for (const c of (await capsOf()).filter((q) => sameDoc(q, doc) && q.cmd && capOn(q, f))) {
    const lv = live.find((q) => q.id === c.id), each = (c.at || []).length === c.bodies.length && (c.at || []).every((w) => w.k);
    const mk = !lv ? [] : each ? [...new Set(c.at.filter((w, i) => lv.bodies.includes(c.bodies[i])).map((w) => w.k))] : c.mk || [];
    out.push({ c, lv: lv || null, mk });
  }
  return out;
}
async function reseat(seats) {
  const warnings = [];
  for (const q of seats) { try { await dropCaps(q.c, q.lv); } catch (x) { /* gone with the old members */ } }
  for (const q of seats) { // oldest first: a cap before the castor under it
    if (!q.mk.length) continue;
    const ms = (await membersByKeys(q.mk)).members;
    if (!ms.length) continue;
    try { await (q.c.cmd.name === "feet" ? addFeet : addCaps)({ ...q.c.cmd.p, bodies: ms.map((m) => m.r.b), _noTrim: true }); }
    catch (x) { warnings.push(`${q.c.label} couldn't be put back: ${x && x.message ? x.message : x}`); }
  }
  return warnings;
}
// A set of plates, castors or feet becomes a group of the plugin's own, with its record in it.
async function keepCaps(rec, feats, title, doc) {
  let group = null;
  if (HAS_GROUPS && feats.length) { try { group = (await physcad.timeline.group(feats, { name: title, panel: PANEL, data: { kind: "caps", v: 1, ...rec } })) || null; } catch (x) { group = null; } }
  if (group) return { ...rec, group, feats, inDoc: true };
  try { if (feats.length > 1) { const g = await cmd("timeline.group", { ids: feats, name: title }); group = (g && (g.group || g.id)) || null; } } catch (x) { /* only a label */ }
  const full = { ...rec, doc: doc.name, file: doc.file || null, feats, group }, all = await legacyCaps();
  all.push(full);
  while (all.length > 1 && JSON.stringify(all).length > 60000) all.shift();
  await physcad.storage.set("caps", all);
  return full;
}

// A member's end as a face to put something on: its middle, the way out of the member (o), two
// axes across it (px, py with px x py = o) and its size along them. Square ends, and free ends
// that were cut level or plumb (a leaning leg's foot); null for any other cut.
function endFace(r, k) {
  const [A, B, x, y, off] = r.s.v, a = unit(sub(B, A)), offW = lin([0, 0, 0], x, off[0], y, off[1]), pr = makeProfile(r.s.p), lv = r.lv && r.lv[k];
  if (!lv) {
    if (r.e[k] !== "square") return null;
    const ex = r.s.x || [(r.len - r.L) / 2, (r.len - r.L) / 2];
    return { face: add(k === 0 ? sub(A, mul(a, ex[0])) : add(B, mul(a, ex[1])), offW), o: k === 0 ? mul(a, -1) : a, px: x, py: k === 0 ? mul(y, -1) : y, W: pr.W, H: pr.H, prof: pr, level: false };
  }
  const [P, n] = lv, o = mul(n, -1), E = k === 0 ? A : B, L0 = add(E, offW), C = add(L0, mul(a, dot(sub(P, L0), n) / dot(a, n)));
  let py = sub(a, mul(n, dot(a, n))); py = len(py) < 1e-6 ? x : unit(py); // the way the member leans, on the face
  const px = cross(py, o), pts = pr.outline.map(([qx, qy]) => { const Q = lin(E, x, qx + off[0], y, qy + off[1]), R = add(Q, mul(a, dot(sub(P, Q), n) / dot(a, n))); return [dot(sub(R, C), px), dot(sub(R, C), py)]; });
  const x0 = Math.min(...pts.map((q) => q[0])), x1 = Math.max(...pts.map((q) => q[0])), y0 = Math.min(...pts.map((q) => q[1])), y1 = Math.max(...pts.map((q) => q[1]));
  return { face: lin(C, px, (x0 + x1) / 2, py, (y0 + y1) / 2), o, px, py, W: rnd(x1 - x0, 2), H: rnd(y1 - y0, 2), prof: { W: rnd(x1 - x0, 2), H: rnd(y1 - y0, 2), type: "flat", spec: { radii: false } }, level: true };
}

async function addCaps(p) {
  let { doc, picked, members } = await pickedMembers(p);
  if (!members.length) throw new Error(picked ? "The picked bodies aren't members of a weldment built with this version" : "Pick the members (legs) to cap first: click their bodies");
  const which = ["free", "lower", "upper", "both"].includes(p.end) ? p.end : "free", keep = p.height === "keep", t = Number(p.thickness) || 5;
  const endsOf = (ms, warnings) => {
    const out = [];
    for (const { r, f } of ms) {
      const [A, B] = r.s.v;
      const ends = which === "both" ? [0, 1] : which === "lower" ? [A[2] <= B[2] ? 0 : 1] : which === "upper" ? [A[2] > B[2] ? 0 : 1] : r.j ? [0, 1].filter((k) => !r.j[k]) : [A[2] <= B[2] ? 0 : 1];
      if (!ends.length) { warnings.push(`${r.lab} L${r.len}: both ends are joined, no free end to cap`); continue; }
      for (const k of ends) {
        const fc = endFace(r, k);
        if (!fc) { warnings.push(`${r.lab} L${r.len}: an end with a mitre or a joint cut was left without a cap`); continue; }
        out.push({ r, f, k, fc, key: lineKey(A, B), ek: endKey(A, B, k === 0 ? A : B), free: !(r.j && r.j[k]) });
      }
    }
    return out;
  };
  let warnings = [], ends = endsOf(members, warnings);
  if (!p._noTrim) { // an end that already has a plate is left alone
    const have = (await liveCaps(doc)).filter((c) => !c.spec.part && !c.spec.poly), before = ends.length;
    ends = ends.filter((e) => !have.some((c) => (c.at || []).some((w) => len(sub(w.c, add(e.fc.face, mul(e.fc.o, c.spec.t / 2)))) < 1)));
    if (ends.length < before) warnings.push(`${before - ends.length} end${before - ends.length === 1 ? " already has" : "s already have"} a plate: left as ${before - ends.length === 1 ? "it is" : "they are"}`);
    members = members.filter(({ r }) => ends.some((e) => e.r === r));
  }
  if (!ends.length) throw new Error(warnings[0] || "Nothing to cap");
  capSpec(ends[0].fc.prof, p); // (the sizes are looked over before anything is rebuilt)
  if (keep && !p._noTrim) { // the members give up the plate's thickness, so the whole stays as high as drawn
    const keys = [...new Set(members.map(({ r }) => lineKey(r.s.v[0], r.s.v[1])))];
    await trimEnds(ends.filter((e) => e.free).map((e) => ({ f: e.f.id, ek: e.ek })), t);
    ({ doc, members } = await membersByKeys(keys));
    warnings = []; ends = endsOf(members, warnings);
    if (!ends.length) throw new Error(warnings[0] || "Nothing to cap");
  }
  const jobs = new Map();
  for (const e of ends) {
    const sp = capSpec(e.fc.prof, p), key = JSON.stringify([sp.W, sp.H, sp.t, sp.cr, sp.round, sp.holes, e.r.mat]);
    if (!jobs.has(key)) jobs.set(key, { sp, mat: e.r.mat, comp: e.f.comp, at: [], mk: [], trim: { mm: keep ? t : 0, ends: [] } });
    const job = jobs.get(key);
    job.at.push({ x: e.fc.px, y: e.fc.py, a: e.fc.o, T: e.fc.face, c: add(e.fc.face, mul(e.fc.o, sp.t / 2)), k: e.key, f: e.f.id });
    if (!job.mk.includes(e.key)) job.mk.push(e.key);
    if (keep && e.free) job.trim.ends.push({ f: e.f.id, ek: e.ek });
  }
  const args = {}; for (const k of ["mode", "thickness", "plateW", "plateH", "corner", "centreHole", "fourHoles", "spacingX", "spacingY", "end", "height"]) if (p[k] !== undefined) args[k] = p[k];
  return buildPlates(doc, [...jobs.values()], warnings, "End caps", "end cap", { name: "caps", p: args });
}
// Make sets of equal flat plates: each from one sketch, extruded once per plate, then moved into place.
async function buildPlates(doc, jobs, warnings, title, word, how) {
  const made = [];
  let n = nextNumber((await capsOf()).filter((c) => sameDoc(c, doc)).map((c) => c.name)) - 1;
  const prevComp = doc.activeComponent || null;
  for (const job of jobs) {
    const sp = job.sp, name = `${title} ${++n}`, st = { feats: [], hide: [], name };
    if (job.comp && (doc.components || []).some((c) => c.id === job.comp)) { try { await cmd("component.activate", { id: job.comp }); } catch (x) { /* made where things are */ } }
    const bodies = [];
    try {
      const sk = await newSketch(st, `${name} outline`, "XY", (to) => {
        const q = (v) => to([v[0], v[1], 0]);
        const ents = capOutline(sp).map((e) => (e.kind === "line" ? { kind: "line", a: q(e.a), b: q(e.b) } : e.kind === "arc" ? { kind: "arc", a: q(e.a), m: q(e.m), b: q(e.b) } : { kind: "circle", c: q(e.c), r: e.r }));
        for (const [hx, hy, d] of sp.holes) ents.push({ kind: "circle", c: q([hx, hy]), r: d / 2 });
        return ents;
      });
      for (let i = 0; i < job.at.length; i++) {
        const b = (check(st, await cmd("model.extrude", { sketch: sk.id, regions: [sk.region], distance: (sk.normal[2] < 0 ? -1 : 1) * sp.t, operation: "new" }), "Making the plate").createdBodies || [])[0];
        if (!b) throw new Error("No plate was made");
        bodies.push(b);
        const props = { name: sp.label }, mm = Object.values(MATERIALS).find((q) => q.name === job.mat);
        if (mm) props.material = mm.id;
        try { await cmd("body.update", { body: b, props }); } catch (x) { try { await cmd("body.update", { body: b, props: { name: sp.label } }); } catch (z) { /* its default name */ } }
      }
      for (let i = 0; i < job.at.length; i++) { // all moved after all are made: a move takes the shared sketch along
        const w = job.at[i], aa = axisAngle(w.x, w.y, w.a), mv = { bodies: [bodies[i]], translate: w.T.map((v) => rnd(v, 6)) };
        if (aa) mv.rotate = { center: [0, 0, 0], axis: aa.axis, angle: aa.angle };
        check(st, await cmd("model.move", mv), "Placing the plate");
      }
    } catch (x) { warnings.push(`${sp.label}: ${x && x.message ? x.message : x}`); }
    if (st.hide.length) { try { await cmd("edit.applyOps", { ops: st.hide.map((id) => ({ op: "setBodyProps", body: id, props: { visible: false } })) }); } catch (x) { /* stays shown */ } }
    if (!bodies.length) continue;
    const dens = (Object.values(MATERIALS).find((q) => q.name === job.mat) || MATERIALS.steel).density;
    const rec = { id: uid(), name, label: sp.label, spec: { W: sp.W, H: sp.H, t: sp.t, cr: sp.cr, round: sp.round, holes: sp.holes, holesText: sp.holesText, poly: sp.poly || null, part: !!sp.part }, mat: job.mat, kg: rnd((sp.area * sp.t * dens) / 1e6, 2), bodies, at: job.at.slice(0, bodies.length).map((w) => ({ c: w.c.map((v) => rnd(v, 2)), x: w.x, y: w.y, ...(w.k ? { k: w.k, f: w.f } : {}) })), cmd: how || null, mk: job.mk || null, trim: job.trim || null };
    made.push(await keepCaps(rec, st.feats, `${name}: ${sp.label}`, doc));
  }
  if (prevComp) { try { await cmd("component.activate", { id: prevComp }); } catch (x) { /* stays */ } }
  const count = made.reduce((a, c) => a + c.bodies.length, 0);
  await toast(`${count} ${word}${count === 1 ? "" : "s"} made`, count ? "success" : "error");
  return { made: made.map((c) => ({ id: c.id, name: c.name, label: c.label, count: c.bodies.length, holes: c.spec.holesText })), caps: count, warnings };
}

async function listCaps() {
  const doc = await cmd("document.get"), alive = new Set((doc.bodies || []).map((b) => b.id));
  const caps = await liveCaps(doc);
  void alive;
  return { doc: doc.name, caps: caps.map((c) => ({ id: c.id, name: c.name, label: c.label, count: c.bodies.length, holes: c.spec.holesText || "", kg: c.kg, part: !!c.spec.part })) };
}
async function capBy(p) {
  const doc = await cmd("document.get"), all = await capsOf();
  const c = all.find((q) => sameDoc(q, doc) && ((p.id && q.id === p.id) || (!p.id && p.name && q.name === p.name)));
  if (!c) throw new Error("Those end caps aren't in this document");
  return { c, doc };
}
async function removeCaps(p) {
  const { c, doc } = await capBy(p);
  await dropCaps(c, (await liveCaps(doc, [c]))[0] || null);
  let note;
  if (c.trim && c.trim.mm > 0 && (c.trim.ends || []).length) { // the members get back the length they gave up for it
    try { await trimEnds(c.trim.ends, -c.trim.mm); note = "The members are their full length again"; } catch (x) { note = `The members stay shortened: ${x && x.message ? x.message : x}`; }
  }
  await toast(`${c.name} deleted`, "success");
  return { deleted: c.name, note };
}

// ---- gussets: a triangular plate across the corner two members make
// A gusset in the corner between two picked flat faces (one on each member): exactly where they are
// clicked, so there is no question of which side. Its legs run along the two faces, away from where they meet.
async function gussetOnFaces(p, faces) {
  const a = Number(p.a), b = Number(p.b) || a, t = Number(p.thickness) || 5, relief = Math.max(0, Number(p.relief) || 0);
  if (!(a > 1) || !(b > 1)) throw new Error("Give the gusset's leg length");
  if (relief >= Math.min(a, b) - 1) throw new Error("The corner relief is as big as the gusset");
  const F = [];
  for (const f of faces) {
    const ib = await cmd("inspect.body", { body: f.body }), fc = (ib.faces || []).find((q) => q.name === f.face);
    if (!fc || fc.surface !== "plane" || !fc.normal) throw new Error("Pick two flat faces (a tube's side, not its rounded corner)");
    F.push({ n: unit(fc.normal), c: fc.centroid, body: f.body });
  }
  const [f1, f2] = F, k = dot(f1.n, f2.n);
  if (Math.abs(k) > 0.996) throw new Error("The two faces are parallel: a gusset goes in the corner between two faces");
  // a point on both faces' planes, then along the line they share to the middle of the two faces
  const c1 = dot(f1.n, f1.c), c2 = dot(f2.n, f2.c), det = 1 - k * k, X0 = add(mul(f1.n, (c1 - k * c2) / det), mul(f2.n, (c2 - k * c1) / det)), Lw = unit(cross(f1.n, f2.n));
  const P0 = add(X0, mul(Lw, dot(sub(mul(add(f1.c, f2.c), 0.5), X0), Lw)));
  const d1 = unit(sub(f2.n, mul(f1.n, k))), d2 = unit(sub(f1.n, mul(f2.n, k))), phi = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2)))); // along face 1 and face 2, out of the corner
  const Y = unit(sub(d2, mul(d1, dot(d1, d2)))), Z = cross(d1, Y), V = [a, 0], Wp = [b * Math.cos(phi), b * Math.sin(phi)];
  const poly = relief > 0 ? [[relief, 0], V, Wp, [relief * Math.cos(phi), relief * Math.sin(phi)]] : [[0, 0], V, Wp];
  const area = Math.abs(poly.reduce((s2, q, i) => { const r2 = poly[(i + 1) % poly.length]; return s2 + q[0] * r2[1] - r2[0] * q[1]; }, 0)) / 2, cen = poly.reduce((s2, q) => [s2[0] + q[0] / poly.length, s2[1] + q[1] / poly.length], [0, 0]);
  const sp = { poly: poly.map((q) => q.map((v) => rnd(v, 4))), holes: [], holesText: "", t, W: rnd(Math.max(a, b), 2), H: rnd(Math.max(a, b), 2), cr: 0, round: false, area, label: `Gusset ${dS(a)} x ${dS(b)} x ${dS(t)}` };
  const { doc, members } = await pickedMembers({ bodies: [f1.body, f2.body] }), m0 = members[0];
  return buildPlates(doc, [{ sp, mat: m0 ? m0.r.mat : "Steel", comp: m0 ? m0.f.comp : null, at: [{ x: d1, y: Y, a: Z, T: sub(P0, mul(Z, t / 2)), c: lin(P0, d1, cen[0], Y, cen[1]) }] }], [], "Gussets", "gusset");
}

async function addGussets(p) {
  // two faces picked (or faces: [{body, face} x 2]): the gusset goes in the corner between exactly those
  let faces = Array.isArray(p.faces) ? p.faces : null;
  if (!faces && !p.bodies) { const sel = ((await cmd("selection.get")) || {}).selection || []; if (sel.length === 2 && sel.every((it) => it && it.body && it.face)) faces = sel.map((it) => ({ body: it.body, face: it.face })); }
  if (faces && faces.length === 2) return gussetOnFaces(p, faces);
  const { doc, picked, members } = await pickedMembers(p);
  if (members.length !== 2) throw new Error(picked === 2 ? "Both picked bodies must be members of a weldment" : `Pick the two members that make the corner (${picked} picked)`);
  const a = Number(p.a), b = Number(p.b) || a, t = Number(p.thickness) || 5, relief = Math.max(0, Number(p.relief) || 0);
  if (!(a > 1) || !(b > 1)) throw new Error("Give the gusset's leg length");
  if (relief >= Math.min(a, b) - 1) throw new Error("The corner relief is as big as the gusset");
  const M = members.map(({ r, f }) => { const [A, B, x, y, off] = r.s.v, pr = makeProfile(r.s.p); return { r, f, A, B, u: unit(sub(B, A)), L: len(sub(B, A)), offW: lin([0, 0, 0], x, off[0], y, off[1]), sec: pr.outline.map(([px, py]) => lin([0, 0, 0], x, px, y, py)) }; });
  const on = (P, m) => { const s = dot(sub(P, m.A), m.u); return s > -0.5 && s < m.L + 0.5 && len(sub(add(m.A, mul(m.u, s)), P)) < 0.5; };
  const N = [M[0].A, M[0].B].find((P) => on(P, M[1])) || [M[1].A, M[1].B].find((P) => on(P, M[0]));
  if (!N) throw new Error("The two members' lines don't meet: a gusset goes across a corner");
  // which way each member runs from the corner; one that carries on both ways gets a gusset on each side
  // (one side only, the default: where a member carries on both ways, the gusset goes on its longer part)
  const both = p.sides === "both";
  const ways = (m) => { const dA = len(sub(m.A, N)), dB = len(sub(m.B, N)), all = [dB > 1 ? [m.u, dB] : null, dA > 1 ? [mul(m.u, -1), dA] : null].filter(Boolean); return (both ? all : all.sort((p2, q2) => q2[1] - p2[1]).slice(0, 1)).map((w) => w[0]); };
  const C1 = add(N, M[0].offW), C2 = add(N, M[1].offW), at = [];
  let sp = null;
  for (const u1 of ways(M[0])) for (const u2 of ways(M[1])) {
    const c = dot(u1, u2);
    if (Math.abs(c) > 0.996) continue;
    const n1 = unit(sub(u2, mul(u1, c))), n2 = unit(sub(u1, mul(u2, c))), e1 = Math.max(...M[0].sec.map((q) => dot(q, n1))), e2 = Math.max(...M[1].sec.map((q) => dot(q, n2)));
    // where the two members' inner faces meet, half way between their middles across the corner's plane
    const Z = unit(cross(u1, n1)), Q = add(C1, mul(n1, e1)), P1 = add(Q, mul(u1, (e2 - dot(sub(Q, C2), n2)) / dot(u1, n2))), P0 = add(P1, mul(Z, dot(sub(C2, C1), Z) / 2)), phi = Math.acos(Math.max(-1, Math.min(1, c)));
    const V = [a, 0], Wp = [b * Math.cos(phi), b * Math.sin(phi)];
    const poly = relief > 0 ? [[relief, 0], V, Wp, [relief * Math.cos(phi), relief * Math.sin(phi)]] : [[0, 0], V, Wp];
    const area = Math.abs(poly.reduce((s2, q, i) => { const r2 = poly[(i + 1) % poly.length]; return s2 + q[0] * r2[1] - r2[0] * q[1]; }, 0)) / 2;
    sp = { poly: poly.map((q) => q.map((v) => rnd(v, 4))), holes: [], holesText: "", t, W: rnd(Math.max(a, b), 2), H: rnd(Math.max(a, b), 2), cr: 0, round: false, area, label: `Gusset ${dS(a)} x ${dS(b)} x ${dS(t)}` };
    const cen = poly.reduce((s2, q) => [s2[0] + q[0] / poly.length, s2[1] + q[1] / poly.length], [0, 0]);
    at.push({ x: u1, y: n1, a: Z, T: sub(P0, mul(Z, t / 2)), c: lin(P0, u1, cen[0], n1, cen[1]) });
  }
  if (!at.length) throw new Error("The two members are in line: there is no corner for a gusset");
  return buildPlates(doc, [{ sp, mat: members[0].r.mat, comp: members[0].f.comp, at }], [], "Gussets", "gusset");
}

// ---- stair brackets: a short piece of angle on the inside of each of two stringers at every step,
// level, to carry a wooden tread (the tread itself isn't drawn)
async function addBrackets(p) {
  let { doc, picked, members } = await pickedMembers(p);
  if (members.length !== 2 && !p.bodies) { // nothing useful picked: the stair's two stringers are found (the only two sloped members with free ends)
    const sloped = [];
    for (const f of await liveFrames(doc)) for (const r of f.members) { if (!r.s) continue; const a = unit(sub(r.s.v[1], r.s.v[0])); if (Math.abs(a[2]) > 0.15 && Math.abs(a[2]) < 0.95 && r.j && r.j.some((q) => !q)) sloped.push({ r, f }); }
    if (sloped.length === 2) members = sloped;
  }
  if (members.length !== 2) throw new Error(picked === 2 ? "Both picked bodies must be members of a weldment" : `Pick the two stringers (${picked} picked)`);
  const riser = Number(p.riser) > 0 ? Number(p.riser) : 0, n = Math.round(Number(p.steps) || 0), L = Number(p.length), W = Number(p.w) || 40, H = Number(p.h) || W, t = Number(p.t) || 4, board = Math.max(0, Number(p.board) || 0);
  if (!riser && n < 2) throw new Error("Give the step height, or the number of steps (2 or more)");
  if (!(L > 5)) throw new Error("Give the brackets' length");
  if (!(t > 0) || t >= Math.min(W, H)) throw new Error("The angle's thickness must be less than its legs");
  const M = members.map(({ r, f }) => { const [A, B, x, y, off] = r.s.v, lo = A[2] <= B[2] ? A : B, hi = lo === A ? B : A, pr = makeProfile(r.s.p); return { r, f, lo, hi, sec: pr.outline.map(([px, py]) => lin([0, 0, 0], x, px + off[0], y, py + off[1])) }; });
  for (const m of M) if (m.hi[2] - m.lo[2] < 10) throw new Error("The picked members don't rise: brackets go on sloped stringers");
  const sp = { poly: [[0, 0], [W, 0], [W, t], [t, t], [t, H], [0, H]], holes: [], holesText: riser ? `a step every ${dS(riser)}, tread ${dS(board)} thick` : `on ${n - 1} steps, tread ${dS(board)} thick`, t: L, W, H, cr: 0, round: false, area: t * (W + H - t), part: true, label: `Bracket L ${dS(H)}x${dS(W)}x${dS(t)} x ${dS(L)}` };
  const at = [];
  M.forEach((m, k) => {
    const o = M[1 - k], run = sub(m.hi, m.lo), g = unit([run[0], run[1], 0]);
    if (len(g) < 0.5) throw new Error("A picked member stands upright: brackets go on sloped stringers");
    // inward: level, square to the stringer, towards the other one
    let inw = sub(sub(o.lo, m.lo), mul(g, dot(sub(o.lo, m.lo), g))); inw = unit([inw[0], inw[1], 0]);
    if (len(inw) < 0.5) throw new Error("The two stringers lie on top of each other");
    const face = Math.max(...m.sec.map((q) => dot(q, inw))), a = cross(inw, [0, 0, 1]); // the angle runs along a: across (inw) x up = a
    // the steps: every `riser` down from the top (the lowest one takes what is left); or n equal ones
    const rise = m.hi[2] - m.lo[2], fs = [];
    if (riser) for (let k = 1; k * riser < rise - 1; k++) fs.push(1 - (k * riser) / rise); else for (let i = 1; i < n; i++) fs.push(i / n);
    for (const f of fs) {
      const C = add(m.lo, mul(run, f)), top = m.lo[2] + (m.hi[2] - m.lo[2]) * f - board; // the flange's top: the tread's top is the step's height
      const O = [C[0] + inw[0] * face, C[1] + inw[1] * face, top - t]; // the angle's outer corner, at the middle of its length
      at.push({ x: inw, y: [0, 0, 1], a, T: sub(O, mul(a, L / 2)), c: add(O, add(mul(inw, W / 2), [0, 0, H / 2])) });
    }
  });
  return buildPlates(doc, [{ sp, mat: members[0].r.mat, comp: members[0].f.comp, at }], [], "Brackets", "bracket");
}

// ---- holes through members: a row along one, or one where two cross. Kept with the weldment and
// drilled again when it is rebuilt.
const endKey = (A, B, P) => `${[A, B].map((Q) => Q.map((v) => rnd(v, 1)).join(",")).sort().join("|")}#${P.map((v) => rnd(v, 1)).join(",")}`; // a member's end, by its line and the end's point
const lineKey = (A, B) => [A, B].map((P) => P.map((v) => rnd(v, 1)).join(",")).sort().join("|");
async function drill(recs, hs, feats, warnings) {
  let made = 0;
  const geo = (r) => { const [A, B, x, y, off] = r.s.v, pr = makeProfile(r.s.p), u = unit(sub(B, A)), ex = r.s.x || [0, 0]; return { r, A, B, x, y, u, pr, ex, C0: lin(sub(A, mul(u, ex[0])), x, off[0], y, off[1]), len: len(sub(B, A)) + ex[0] + ex[1], c: (s2) => lin(add(A, mul(u, s2)), x, off[0], y, off[1]) }; };
  const cut = async (g, P, dir, d) => {
    const reach = Math.max(g.pr.W, g.pr.H) + 10;
    const res = await cmd("model.cylinder", { origin: sub(P, mul(dir, reach)).map((v) => rnd(v, 5)), axis: dir.map((v) => rnd(v, 6)), radius: d / 2, height: 2 * reach, operation: "cut", targets: [g.r.b] });
    if (!res || res.state === "error") throw new Error(res && res.message ? res.message : "the hole couldn't be cut");
    if (res.state === "warning") { try { await cmd("timeline.delete", { id: res.id }); } catch (x) { /* stays, doing nothing */ } return; } // it missed this member (a butted one stops short of the crossing)
    if (res.id) feats.push(res.id);
    made++;
  };
  for (const h of hs) {
    try {
      if (h.cross) {
        const ms = h.cross.map((k) => recs.find((r) => r.s && r.b && lineKey(r.s.v[0], r.s.v[1]) === k)).filter(Boolean).map(geo);
        if (ms.length !== 2) continue;
        const w0 = sub(ms[0].C0, ms[1].C0), bb = dot(ms[0].u, ms[1].u), den = 1 - bb * bb;
        if (den < 1e-6) { warnings.push("A hole where two members cross: they run side by side"); continue; }
        const dd = dot(ms[0].u, w0), ee = dot(ms[1].u, w0), P = mul(add(add(ms[0].C0, mul(ms[0].u, (bb * ee - dd) / den)), add(ms[1].C0, mul(ms[1].u, (ee - bb * dd) / den))), 0.5), dir = unit(cross(ms[0].u, ms[1].u));
        for (const g of ms) await cut(g, P, dir, h.d);
      } else {
        const r = recs.find((q) => q.s && q.b && lineKey(q.s.v[0], q.s.v[1]) === h.key);
        if (!r) continue;
        const g = geo(r), dir = h.across === "H" ? g.y : g.x, n = h.count > 0 ? Math.round(h.count) : Math.max(1, Math.floor((g.len - 2 * h.first) / h.spacing + 1e-6) + 1);
        const row = (n - 1) * h.spacing, start = h.from === "middle" ? (g.len - row) / 2 : h.first;
        for (let i = 0; i < n; i++) {
          const s2 = start + i * h.spacing;
          if (s2 < h.d / 2 || s2 > g.len - h.d / 2) { warnings.push(`${r.lab} L${r.len}: a hole at ${num(s2)} would be off the end, left out`); continue; }
          await cut(g, add(g.C0, mul(g.u, h.from === "end" ? g.len - s2 : s2)), dir, h.d);
        }
      }
    } catch (x) { warnings.push(`A hole: ${x && x.message ? x.message : x}`); }
  }
  return made;
}
async function addHoles(p) {
  const { picked, members } = await pickedMembers(p);
  if (!members.length) throw new Error(picked ? "The picked bodies aren't members of a weldment built with this version" : "Pick the members to drill first: click their bodies");
  const d = Number(p.diameter);
  if (!(d > 0.5)) throw new Error("Give the hole diameter");
  const hs = [];
  if (p.cross) {
    if (members.length !== 2) throw new Error("A hole where two members cross needs exactly two picked members");
    hs.push({ cross: members.map(({ r }) => lineKey(r.s.v[0], r.s.v[1])), d });
  } else {
    const first = Math.max(0, Number(p.first) || 0), spacing = Number(p.spacing) || 0, count = Math.round(Number(p.count) || 0);
    if (count !== 1 && !(spacing > d)) throw new Error("Give a spacing bigger than the hole (or a count of 1)");
    for (const { r } of members) hs.push({ key: lineKey(r.s.v[0], r.s.v[1]), d, across: p.across === "H" ? "H" : "W", first, spacing: spacing || 1, count, from: ["start", "end", "middle"].includes(p.from) ? p.from : "start" });
  }
  const frames = await framesOf(), warnings = [];
  let made = 0;
  for (const f of new Set(members.map((m) => m.f.id))) {
    const raw = frames.find((q) => q.id === f); if (!raw) continue;
    const mine = hs.filter((h) => (h.cross ? h.cross : [h.key]).some((k) => raw.members.some((r) => r.s && lineKey(r.s.v[0], r.s.v[1]) === k)));
    // a hole where two members cross drills members of other weldments too: every picked member is looked at
    const n0 = (raw.feats = raw.feats || []).length;
    made += await drill(members.map((m) => m.r), mine, raw.feats, warnings);
    raw.holes = [...(raw.holes || []), ...mine];
    for (const h of mine) hs.splice(hs.indexOf(h), 1);
    // (the new holes join the weldment's own steps, so they go with it when it is deleted or built again)
    if (raw.inDoc && raw.feats.length > n0) { try { await cmd("timeline.moveToGroup", { ids: raw.feats.slice(n0), group: raw.group }); } catch (x) { /* they stay beside it */ } }
    await saveFrame(raw);
  }
  await toast(`${made} hole${made === 1 ? "" : "s"} drilled`, made ? "success" : "error");
  return { holes: made, warnings };
}
async function clearHoles(p) {
  const { f } = await frameBy(p);
  const n = (f.holes || []).length; f.holes = [];
  await saveFrame(f);
  return { cleared: n, note: "The holes come off when the weldment is rebuilt" };
}

// ---- feet and castors: simple stand-in models under the ends of uprights, as bought parts
// (typical sizes of the common pressed-steel swivel castors and levelling feet; makers differ)
const CASTORS = { 50: { plate: [60, 60], holes: [46, 46, 6.5], h: 72, w: 20 }, 75: { plate: [100, 85], holes: [80, 60, 9], h: 100, w: 25 }, 100: { plate: [100, 85], holes: [80, 60, 9], h: 128, w: 32 }, 125: { plate: [100, 85], holes: [80, 60, 9], h: 155, w: 32 }, 160: { plate: [135, 110], holes: [105, 80, 11], h: 195, w: 40 }, 200: { plate: [135, 110], holes: [105, 80, 11], h: 235, w: 50 } };
const FEET = { 8: { base: 40, stud: 30 }, 10: { base: 50, stud: 40 }, 12: { base: 60, stud: 50 }, 16: { base: 80, stud: 60 } };
async function addFeet(p) {
  let { doc, picked, members } = await pickedMembers(p);
  if (!members.length) throw new Error(picked ? "The picked bodies aren't members of a weldment built with this version" : "Pick the legs first: click their bodies");
  const castor = p.kind !== "foot", size = Number(p.size) || (castor ? 100 : 12), spec = castor ? CASTORS[size] : FEET[size];
  if (!spec) throw new Error(castor ? `Castor sizes: ${Object.keys(CASTORS).join(", ")} (wheel diameter)` : `Foot sizes: M${Object.keys(FEET).join(", M")}`);
  if (!p._noTrim) { // a leg that already stands on a castor or a foot is left alone
    const on = new Set((await liveCaps(doc)).filter((c) => c.spec.part && c.cmd && c.cmd.name === "feet").flatMap((c) => c.mk || [])), n0 = members.length;
    members = members.filter(({ r }) => !on.has(lineKey(r.s.v[0], r.s.v[1])));
    if (!members.length) throw new Error(`${n0 === 1 ? "That leg already has" : "Those legs already have"} castors or feet: delete them first to change them`);
  }
  const keep = p.height === "keep", total0 = castor ? spec.h : spec.stud + 10, mk = [], trimmed = [];
  if (p.plate && !p._noTrim) { // a mounting plate first: the castor's own plate size and hole pattern (a foot: the section's size, a hole for its stud)
    const keys0 = [...new Set(members.map(({ r }) => lineKey(r.s.v[0], r.s.v[1])))], have = await liveCaps(doc), bare = [];
    for (const { r } of members) {
      const fr = r.j ? [0, 1].filter((k) => !r.j[k]) : []; let capped = false;
      for (const k of fr) { const fc = endFace(r, k); if (fc) for (const c of have) if (!c.spec.part && !c.spec.poly) for (const w of c.at || []) if (len(sub(w.c, add(fc.face, mul(fc.o, c.spec.t / 2)))) < 1) capped = true; }
      if (!capped) bare.push(r.b);
    }
    if (bare.length) {
      const pt = Number(p.thickness) || 6;
      await addCaps(castor ? { mode: "extended", thickness: pt, plateW: spec.plate[0], plateH: spec.plate[1], corner: Number(p.corner) || 0, fourHoles: spec.holes[2], spacingX: spec.holes[0], spacingY: spec.holes[1], end: "free", height: p.height, bodies: bare }
        : { mode: "flush", thickness: pt, centreHole: size + 1, end: "free", height: p.height, bodies: bare });
      ({ doc, members } = await membersByKeys(keys0));
    }
  }
  let caps = await liveCaps(doc), spots = [], warnings = [];
  const usable = (r, k, say) => { const fc = endFace(r, k); if (!fc) { if (say) warnings.push(`${r.lab} L${r.len}: an end with a mitre or a joint cut was left out`); return null; } if (castor && fc.o[2] > -0.99) { if (say) warnings.push(`${r.lab} L${r.len}: castors go under ends that face the floor (an upright's, or a leaning leg's cut level)`); return null; } return fc; };
  const freeEnds = (r) => { const [A, B] = r.s.v; return r.j ? [0, 1].filter((k) => !r.j[k]) : [A[2] <= B[2] ? 0 : 1]; };
  if (keep && !p._noTrim) { // the legs give up the castor's height, so the whole stays as high as drawn
    const keys = [...new Set(members.map(({ r }) => lineKey(r.s.v[0], r.s.v[1])))], ends = [];
    for (const { r, f } of members) for (const k of freeEnds(r)) if (usable(r, k, false)) ends.push({ f: f.id, ek: endKey(r.s.v[0], r.s.v[1], r.s.v[k]) });
    if (ends.length) { await trimEnds(ends, total0); ({ doc, members } = await membersByKeys(keys)); caps = await liveCaps(doc); }
  }
  for (const { r, f } of members) {
    const [A, B, x, y] = r.s.v;
    for (const k of freeEnds(r)) {
      const fc = usable(r, k, true);
      if (!fc) continue;
      const o = fc.o; let face = fc.face;
      if (!mk.includes(lineKey(A, B))) mk.push(lineKey(A, B));
      if (keep) trimmed.push({ f: f.id, ek: endKey(A, B, k === 0 ? A : B) });
      // on a plate that is already on this end: under the plate
      for (const c of caps) if (!c.spec.part && !c.spec.poly) for (const w of c.at || []) if (len(sub(w.c, add(face, mul(o, c.spec.t / 2)))) < 1) face = add(face, mul(o, c.spec.t));
      spots.push({ face, o, x, y, px: fc.px, comp: f.comp, k: lineKey(A, B), f: f.id });
    }
  }
  if (!spots.length) throw new Error(warnings[0] || "No free end to put one under");
  const st = { feats: [] }, bodies = [], label = castor ? `Castor ${size}` : `Foot M${size}`;
  const prevComp = doc.activeComponent || null;
  if (spots[0].comp && (doc.components || []).some((c) => c.id === spots[0].comp)) { try { await cmd("component.activate", { id: spots[0].comp }); } catch (e) { /* made where things are */ } }
  const r5 = (v) => v.map((q) => rnd(q, 4));
  for (const sp of spots) {
    try {
      let body;
      const first = async (name, args) => { const res = check(st, await cmd(name, { ...args, operation: "new" }), label); body = (res.createdBodies || [])[0]; if (!body) throw new Error("nothing was made"); };
      const more = async (name, args) => check(st, await cmd(name, { ...args, operation: "join", targets: [body] }), label);
      if (castor) {
        // made standing at the origin, square to the axes, then turned and moved under the leg: its plate lies
        // the same way round as the end cap above it (which follows the leg's lean), hole on hole
        const [pw, pl] = spec.plate, D = size, t = 3, cx = 0, cy = 0, z0 = 0, hs = Math.max(8, spec.h - D - t), swing = 0.25 * D, zAxle = z0 - spec.h + D / 2;
        await first("model.box", { origin: r5([cx - pw / 2, cy - pl / 2, z0 - t]), size: [pw, pl, t] });
        await more("model.cylinder", { origin: r5([cx, cy, z0 - t - hs]), axis: [0, 0, 1], radius: rnd(0.22 * pw, 2), height: hs });
        await more("model.box", { origin: r5([cx - spec.w / 2 - 4, cy - 0.2 * D, zAxle]), size: r5([spec.w + 8, swing + 0.4 * D, z0 - t - hs - zAxle + 1]) });
        await more("model.cylinder", { origin: r5([cx - spec.w / 2, cy + swing, zAxle]), axis: [1, 0, 0], radius: D / 2, height: spec.w });
        for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) check(st, await cmd("model.cylinder", { origin: r5([(hx * spec.holes[0]) / 2, (hy * spec.holes[1]) / 2, -t]), axis: [0, 0, 1], radius: spec.holes[2] / 2, height: t, operation: "cut", targets: [body] }), label);
        const mv = { bodies: [body], translate: r5(sp.face) }, ang = deg(Math.atan2(sp.px[1], sp.px[0]));
        if (Math.abs(ang) > 1e-6) mv.rotate = { center: [0, 0, 0], axis: [0, 0, 1], angle: rnd(ang, 6) };
        check(st, await cmd("model.move", mv), label);
      } else {
        await first("model.cylinder", { origin: r5(sp.face), axis: r5(sp.o), radius: size / 2, height: spec.stud });
        await more("model.cylinder", { origin: r5(add(sp.face, mul(sp.o, spec.stud))), axis: r5(sp.o), radius: spec.base / 2, height: 10 });
      }
      try { await cmd("body.update", { body, props: { name: label } }); } catch (e) { /* its default name */ }
      bodies.push({ body, sp });
    } catch (e) { warnings.push(`${label}: ${e && e.message ? e.message : e}`); }
  }
  if (prevComp) { try { await cmd("component.activate", { id: prevComp }); } catch (e) { /* stays */ } }
  if (!bodies.length) throw new Error(warnings[0] || "Nothing was made");
  const n = nextNumber((await capsOf()).filter((c) => sameDoc(c, doc)).map((c) => c.name)), name = `${castor ? "Castors" : "Feet"} ${n}`, total = castor ? spec.h : spec.stud + 10;
  await keepCaps({ id: uid(), name, label, spec: { part: true, W: castor ? spec.plate[0] : spec.base, H: castor ? spec.plate[1] : spec.base, t: total, cr: 0, round: !castor, holes: [], holesText: castor ? `plate ${spec.plate.join(" x ")}, holes ${spec.holes[0]} x ${spec.holes[1]} Ø${spec.holes[2]}, ${spec.h} high` : `M${size} stud, Ø${spec.base} base` }, mat: "bought part", kg: 0, bodies: bodies.map((b) => b.body), at: bodies.map((b) => ({ c: r5(add(b.sp.face, mul(b.sp.o, total / 2))), x: b.sp.x, y: b.sp.y, k: b.sp.k, f: b.sp.f })), cmd: { name: "feet", p: { kind: castor ? "castor" : "foot", size, height: p.height } }, mk, trim: { mm: keep ? total0 : 0, ends: trimmed } }, st.feats, `${name}: ${label}`, doc);
  await toast(`${bodies.length} ${castor ? "castor" : "levelling foot"}${bodies.length === 1 ? "" : castor ? "s" : " (feet)"} placed`, "success");
  return { made: bodies.length, label, warnings };
}

// ---- a table straight from its sizes: its lines as sketches (kept, to edit and rebuild from), then the members
async function quickTable(p) {
  const w = Number(p.tw), d = Number(p.td), h = Number(p.th), s = Number(p.rail) || 0;
  if (!(w > 0) || !(d > 0) || !(h > 0)) throw new Error("Give the table's width, depth and height");
  if (s >= h) throw new Error("The lower rails must be below the top");
  const C = [[0, 0], [w, 0], [w, d], [0, d]], ring = (z) => C.map((c, i) => [[c[0], c[1], z], [C[(i + 1) % 4][0], C[(i + 1) % 4][1], z]]);
  const lines = [...ring(h), ...C.map((c) => [[c[0], c[1], 0], [c[0], c[1], h]])];
  if (s > 0 && p.rails && p.rails !== "none") { const r = ring(s), which = p.rails === "all" ? [0, 1, 2, 3] : p.rails === "long" ? (w >= d ? [0, 2] : [1, 3]) : w >= d ? [1, 3] : [0, 2]; for (const i of which) lines.push(r[i]); }
  // sketches on origin planes moved to where the lines are: the top, the rails' level, the two sides with the legs
  const n = ((await physcad.storage.get("quickCount")) || 0) + 1, name = `Table ${n} lines`, ops = [], ids = [];
  const groups = [["XY", h, (l) => l[0][2] === h && l[1][2] === h], ["XY", s, (l) => s > 0 && l[0][2] === s && l[1][2] === s], ["XZ", 0, (l) => l[0][2] !== l[1][2] && l[0][1] === 0], ["XZ", -d, (l) => l[0][2] !== l[1][2] && l[0][1] === d]];
  for (const [plane, offset, test] of groups) {
    const mine = lines.filter(test); if (!mine.length) continue;
    const id = uid(), to2 = plane === "XY" ? (q) => [q[0], q[1]] : (q) => [q[0], q[2]];
    ops.push({ op: "addFeature", feature: { id, type: "sketch", name: `${name} (${plane === "XY" ? `Z ${num(offset)}` : `Y ${num(-offset)}`})`, plane: { type: "origin", plane, offset }, entities: [] } });
    ops.push({ op: "addSketchEntities", sketch: id, entities: mine.map((l) => ({ kind: "line", a: to2(l[0]), b: to2(l[1]) })) });
    ids.push(id);
  }
  await cmd("edit.applyOps", { ops });
  await physcad.storage.set("quickCount", n);
  try { await cmd("timeline.group", { ids, name }); } catch (x) { /* only a label */ }
  const args = { ...p }; for (const k of ["tw", "td", "th", "rail", "rails"]) delete args[k];
  return build({ ...args, sketches: ids });
}

// A plate's outline and holes as a DXF (R12, millimetres): what a plasma or laser cutter wants.
function capDxf(sp) {
  const sc = INCH ? 1 / IN : 1, n = (v) => String(rnd(v * sc, 5)), ng = (v) => String(rnd(v, 4)); // in inches when the plugin is set to them (angles as they are)
  const out = ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "9", "$INSUNITS", "70", INCH ? "1" : "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const circle = (layer, c, r) => out.push("0", "CIRCLE", "8", layer, "10", n(c[0]), "20", n(c[1]), "30", "0", "40", n(r));
  for (const e of capOutline(sp)) {
    if (e.kind === "circle") circle("OUTLINE", e.c, e.r);
    else if (e.kind === "line") out.push("0", "LINE", "8", "OUTLINE", "10", n(e.a[0]), "20", n(e.a[1]), "30", "0", "11", n(e.b[0]), "21", n(e.b[1]), "31", "0");
    else { // an arc through a, m, b (anticlockwise): its centre, radius and angles
      const [ax, ay] = e.a, [bx, by] = e.b, [mx, my] = e.m, d = 2 * (ax * (my - by) + mx * (by - ay) + bx * (ay - my));
      const cx = ((ax * ax + ay * ay) * (my - by) + (mx * mx + my * my) * (by - ay) + (bx * bx + by * by) * (ay - my)) / d;
      const cy = ((ax * ax + ay * ay) * (bx - mx) + (mx * mx + my * my) * (ax - bx) + (bx * bx + by * by) * (mx - ax)) / d;
      const ang = (q) => { const v = rnd(((deg(Math.atan2(q[1] - cy, q[0] - cx)) % 360) + 360) % 360, 4); return v >= 360 ? 0 : v; };
      out.push("0", "ARC", "8", "OUTLINE", "10", n(cx), "20", n(cy), "30", "0", "40", n(Math.hypot(ax - cx, ay - cy)), "50", ng(ang(e.a)), "51", ng(ang(e.b)));
    }
  }
  for (const [hx, hy, d] of sp.holes) circle("HOLES", [hx, hy], d / 2);
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\r\n") + "\r\n";
}
async function saveCapDxf(p) {
  const { c } = await capBy(p);
  const text = capDxf(c.spec);
  if (p.text) return { dxf: text };
  return { saved: await physcad.files.save(`${c.label.replace(/Ø/g, "D")} ${c.spec.holes.length ? `${c.spec.holes.length} holes ` : ""}(${c.bodies.length} off).dxf`, text), label: c.label, count: c.bodies.length };
}

// ---------------------------------------------------------------- cut list, cut sheet, drawings
function rowsOf(recs) {
  const map = new Map();
  for (const r of recs) {
    const k = `${r.mat}|${r.key}`;
    if (!map.has(k)) map.set(k, { ...r, qty: 0, bodies: [] });
    const row = map.get(k); row.qty++; if (r.b) row.bodies.push(r.b);
  }
  const rows = [...map.values()].sort((a, b) => a.lab.localeCompare(b.lab, undefined, { numeric: true }) || b.len - a.len);
  rows.forEach((r, i) => { r.part = `P${i + 1}`; r.kg = r.kgm ? rnd((r.kgm * r.len) / 1000, 2) : null; r.kgAll = r.kg ? rnd(r.kg * r.qty, 2) : null; delete r.b; });
  const totals = new Map();
  for (const r of rows) {
    const k = `${r.lab}|${r.mat}`;
    const t = totals.get(k) || { profile: r.lab, material: r.mat, pieces: 0, length: 0, kg: 0 };
    t.pieces += r.qty; t.length += r.len * r.qty; t.kg += r.kgAll || 0; totals.set(k, t);
  }
  return { rows, totals: [...totals.values()].map((t) => ({ ...t, length: rnd(t.length, 1), kg: rnd(t.kg, 2) })) };
}

// Every member this plugin built in the open document that is still there.
// Which stock bars to buy and what to cut from each: every piece goes in the first bar it fits in,
// longest pieces first. stock: bar length, kerf: what the saw takes per cut (mm).
function nestBars(rows, stock, kerf) {
  const cut = (c) => `${c.part} ${INCH ? frac(c.len / IN, 32, true) : c.len.toFixed(1)}`, lf = (v) => (INCH ? rnd(v / IN, 2) : v);
  const groups = new Map();
  for (const r of rows) { const k = `${r.lab}|${r.mat}`; if (!groups.has(k)) groups.set(k, { profile: r.lab, material: r.mat, pieces: [] }); for (let i = 0; i < r.qty; i++) groups.get(k).pieces.push({ part: r.part, len: r.len }); }
  const out = [];
  for (const g of groups.values()) {
    const bars = [], tooLong = [];
    for (const p of g.pieces.sort((a, b) => b.len - a.len)) {
      if (p.len > stock + 1e-6) { tooLong.push(p); continue; }
      let bar = bars.find((b) => b.left >= p.len - 1e-6);
      if (!bar) bars.push((bar = { cuts: [], left: stock }));
      bar.cuts.push(p); bar.left = rnd(bar.left - p.len - kerf, 1);
    }
    for (const b of bars) b.left = Math.max(0, b.left);
    out.push({ profile: g.profile, material: g.material, bars: bars.map((b) => ({ cuts: b.cuts.map(cut), left: lf(b.left) })), count: bars.length, offcut: lf(rnd(bars.reduce((a, b) => a + b.left, 0), 1)), tooLong: tooLong.map(cut) });
  }
  return out;
}

async function currentList(p) {
  const doc = await cmd("document.get");
  const alive = new Set((doc.bodies || []).map((b) => b.id));
  const frames = await liveFrames(doc);
  const recs = [];
  const seen = new Set();
  for (const f of frames.reverse()) for (const r of f.members) if (r.b && r.key && alive.has(r.b) && !seen.has(r.b)) { seen.add(r.b); recs.push(r); }
  if (!recs.length) throw new Error("No weldment members in this document yet: build a frame first");
  const out = { doc: doc.name, ...rowsOf(recs) };
  // the end caps, and where every part is (for the numbers on the assembly view)
  out.plates = (await liveCaps(doc)).map((c, i) => ({ part: `C${i + 1}`, qty: c.bodies.length, lab: c.label, mat: c.mat, holes: c.spec.holesText || "", kg: c.kg, kgAll: rnd(c.kg * c.bodies.length, 2), bodies: c.bodies, spec: c.spec, at: c.at }));
  const partOf = new Map(out.rows.map((r) => [`${r.mat}|${r.key}`, r.part]));
  out.marks = [];
  for (const r of recs) {
    if (!r.s) continue;
    const [A, B, x, y, off] = r.s.v, c = lin(mul(add(A, B), 0.5), x, off[0], y, off[1]), pts = [];
    for (const P of [A, B]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) pts.push(lin(P, x, off[0] + (sx * r.W) / 2, y, off[1] + (sy * r.H) / 2));
    out.marks.push({ part: partOf.get(`${r.mat}|${r.key}`), c, pts });
  }
  for (const pl of out.plates) (pl.at || []).forEach((w, i) => { if (i < pl.bodies.length) out.marks.push({ part: pl.part, c: w.c, pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => lin(w.c, w.x, (a * (pl.spec.W || 40)) / 2, w.y, (b * (pl.spec.H || 40)) / 2)) }); });
  out.joints = []; // where members are joined: for weld symbols
  for (const r of recs) { if (!r.s || !r.j) continue; const [A, B, x, y, off] = r.s.v; [A, B].forEach((P, k) => { if (!r.j[k]) return; const Q = lin(P, x, off[0], y, off[1]); if (!out.joints.some((q) => len(sub(q, Q)) < Math.max(r.W, r.H))) out.joints.push(Q); }); }
  out.weld = rnd(recs.reduce((a, r) => a + (r.wl || 0), 0), 0); // mm, an estimate
  out.weldKnown = recs.every((r) => r.wl != null);
  p = p || {};
  // how it is written: mm and kg, or inches and pounds
  out.u = unitNames();
  for (const r of out.rows) { r.lenS = lenS(r.len); r.shS = lenS(r.sh); r.kgS = wS(r.kg); r.kgAllS = wS(r.kgAll); }
  for (const t of out.totals) { t.runS = runS(t.length, 2); t.kgS = wS(t.kg); }
  for (const c of out.plates) { c.kgS = wS(c.kg); c.kgAllS = wS(c.kgAll); }
  out.weldS = `${runS(out.weld, 2)} ${out.u.run}`;
  const per = INCH ? LB : 1; // prices are per lb then
  // money: a price per kg (per lb) for each material
  const price = (mat) => { const k = Object.keys(MATERIALS).find((q) => MATERIALS[q].name === mat); return Number((p.prices || {})[k]) || 0; };
  if (p.prices && Object.values(p.prices).some((v) => Number(v) > 0)) {
    for (const t of out.totals) t.cost = rnd(t.kg * per * price(t.material), 2);
    for (const c of out.plates) c.cost = rnd((c.kgAll || 0) * per * price(c.mat), 2);
    out.cost = rnd(out.totals.reduce((a, t) => a + t.cost, 0) + out.plates.reduce((a, c) => a + c.cost, 0), 2);
  }
  if (Number(p.stock) > 0) { out.stock = Number(p.stock); out.kerf = Math.max(0, Number(p.kerf) || 0); out.nest = nestBars(out.rows, out.stock, out.kerf); out.stockS = INCH ? `${rnd(out.stock / IN, 2)} in` : String(out.stock); }
  return out;
}

function csvOf(list) {
  const q = (v) => (v == null ? "" : /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const u = list.u || unitNames(), fr = (mm) => frac(mm / IN, 32, true);
  const out = [["Part", "Qty", "Profile", "Material", `Length (${u.len})`, `Short side (${u.len})`, ...(u.inch ? ["Length (1/32)", "Short side (1/32)"] : []), "End A", "End B", `${u.wt} each`, `${u.wt} total`]];
  for (const r of list.rows) out.push([r.part, r.qty, r.lab, r.mat, lenShort(r.len), lenShort(r.sh), ...(u.inch ? [fr(r.len), fr(r.sh)] : []), r.e[0], r.e[1], wS(r.kg), wS(r.kgAll)]);
  out.push([], ["Profile", "Material", "Pieces", `Total length (${u.run})`, `Total ${u.wt}`]);
  for (const t of list.totals) out.push([t.profile, t.material, t.pieces, runS(t.length, 3), wS(t.kg)]);
  if ((list.plates || []).length) {
    out.push([], ["Plate", "Qty", "Size", "Material", "Holes", `${u.wt} each`, `${u.wt} total`]);
    for (const c of list.plates) out.push([c.part, c.qty, c.lab, c.mat, c.holes, wS(c.kg), wS(c.kgAll)]);
  }
  if (list.weld) out.push([], [`Weld length, estimate (${u.run})`, runS(list.weld, 2)]);
  if (list.cost != null) { out.push([], ["Cost", "Material", u.wt, "Cost"]); for (const t of list.totals) out.push([t.profile, t.material, wS(t.kg), t.cost]); for (const c of list.plates || []) out.push([c.lab, c.mat, wS(c.kgAll), c.cost]); out.push(["Total", "", "", list.cost]); }
  if (list.nest) {
    out.push([], [`Bars of ${u.inch ? rnd(list.stock / IN, 2) : list.stock} ${u.len}, ${u.inch ? rnd(list.kerf / IN, 3) : list.kerf} ${u.len} per cut`], ["Profile", "Material", "Bars", `Offcuts (${u.len})`]);
    for (const g of list.nest) { out.push([g.profile, g.material, g.count, g.offcut]); g.bars.forEach((b, i) => out.push([`  bar ${i + 1}`, b.cuts.join(" + "), "", b.left])); if (g.tooLong.length) out.push(["  longer than a bar", g.tooLong.join(" + ")]); }
  }
  return out.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

// ---- the cut list as a PDF, written here letter by letter: plain tables in Helvetica, no drawing
// sheet needed. Everything in the file is ASCII (other letters as octal escapes), so it can be
// handed over as text.
const PDF_W = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number); // Helvetica, letters 32 to 126
const PDF_PAGES = { A4: [210, 297], A3: [297, 420], A2: [420, 594], "ANSI A": [215.9, 279.4], "ANSI B": [279.4, 431.8] }; // mm, upright
const pdfClean = (v) => String(v == null ? "" : v).replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/\u2192/g, "->").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
const pdfWidth = (t, fs, bold) => { let w = 0; for (const ch of pdfClean(t)) { const c = ch.charCodeAt(0); w += c < 127 ? PDF_W[c - 32] : c === 176 ? 400 : c === 216 ? 778 : 556; } return (w / 1000) * fs * (bold ? 1.08 : 1); };
const pdfStr = (t) => `(${pdfClean(t).replace(/[\\()]/g, (c) => `\\${c}`).replace(/[\xa0-\xff]/g, (c) => `\\${c.charCodeAt(0).toString(8)}`)})`;
function pdfOf(list, size) {
  const u = list.u || unitNames(), k = String(size || "A4").toUpperCase().replace(/^LETTER$/, "ANSI A").replace(/^TABLOID$/, "ANSI B"), mm = PDF_PAGES[k] || PDF_PAGES.A4, PT = 72 / 25.4;
  const money = (v) => (v == null ? "" : Number(v).toFixed(2)), cost = list.cost != null;
  // the tables: head, which columns are numbers (set to the right), rows
  const tables = [];
  tables.push({ title: "Pieces", head: ["Part", "Qty", "Profile", "Material", `Length${u.inch ? " (in)" : ` (${u.len})`}`, "Short side", "End A", "End B", `${u.wt} each`, `${u.wt} total`], num: [1, 4, 5, 8, 9],
    rows: list.rows.map((r) => [r.part, r.qty, r.lab, r.mat, lenS(r.len), lenS(r.sh), r.e[0], r.e[1], wS(r.kg) ?? "", wS(r.kgAll) ?? ""]) });
  tables.push({ title: "Totals", head: ["Profile", "Material", "Pieces", `Total length (${u.run})`, `Total ${u.wt}`, ...(cost ? ["Cost"] : [])], num: [2, 3, 4, 5],
    rows: list.totals.map((t) => [t.profile, t.material, t.pieces, runS(t.length, 3), wS(t.kg), ...(cost ? [money(t.cost)] : [])]) });
  if ((list.plates || []).length) tables.push({ title: "Plates and parts", head: ["Plate", "Qty", "Size", "Material", "Holes", `${u.wt} each`, `${u.wt} total`, ...(cost ? ["Cost"] : [])], num: [1, 5, 6, 7],
    rows: list.plates.map((c) => [c.part, c.qty, c.lab, c.mat, c.holes, wS(c.kg) ?? "", wS(c.kgAll) ?? "", ...(cost ? [money(c.cost)] : [])]) });
  if (list.nest) {
    const rows = [];
    for (const g of list.nest) { g.bars.forEach((b, i) => rows.push([i ? "" : g.profile, i ? "" : g.count, i + 1, b.cuts.join(" + "), b.left])); if (g.tooLong.length) rows.push([g.profile, "", "", `longer than a bar: ${g.tooLong.join(" + ")}`, ""]); }
    tables.push({ title: `Bars of ${u.inch ? rnd(list.stock / IN, 2) : list.stock} ${u.len} to buy, ${u.inch ? rnd(list.kerf / IN, 3) : list.kerf} ${u.len} per saw cut`, head: ["Profile", "Buy", "Bar", "Cut from it", "Left"], num: [1, 2, 4], rows });
  }
  const sums = [];
  if (cost) sums.push(`Material cost: ${money(list.cost)}`);
  if (list.weld) sums.push(`Weld length (estimate): ${list.weldS || `${runS(list.weld, 2)} ${u.run}`}`);
  // set out: upright unless a table is too wide for that; a table still too wide gets its widest
  // column folded onto several lines, and smaller letters if that isn't enough
  const FS = 8.5, PAD = 3, M = 15 * PT;
  const nat = (t, fs) => t.head.map((h, c) => Math.max(pdfWidth(h, fs, true), ...t.rows.map((r) => pdfWidth(r[c], fs))) + 2 * PAD);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const upright = tables.every((t) => sum(nat(t, FS)) <= mm[0] * PT - 2 * M);
  const PW = (upright ? mm[0] : mm[1]) * PT, PH = (upright ? mm[1] : mm[0]) * PT, UW = PW - 2 * M;
  const pages = [[]]; let y = PH - M;
  const out = (x) => pages[pages.length - 1].push(x);
  const text = (x, yy, t, fs, bold, right) => out(`BT /F${bold ? 2 : 1} ${fs} Tf ${rnd(right ? x - pdfWidth(t, fs, bold) : x, 2)} ${rnd(yy, 2)} Td ${pdfStr(t)} Tj ET`);
  const line = (x1, y1, x2, y2, w) => out(`${w || 0.4} w ${rnd(x1, 2)} ${rnd(y1, 2)} m ${rnd(x2, 2)} ${rnd(y2, 2)} l S`);
  const newPage = () => { pages.push([]); y = PH - M; };
  const fold = (t, w, fs) => { const words = pdfClean(t).split(" "), ls = []; let cur = ""; for (const wd of words) { if (cur && pdfWidth(`${cur} ${wd}`, fs) > w) { ls.push(cur); cur = wd; } else cur = cur ? `${cur} ${wd}` : wd; } ls.push(cur); return ls; };
  text(M, y - 14, `Cut list: ${list.doc}`, 14, true); y -= 26;
  text(M, y, `Lengths are the longest side of each piece, in ${u.inch ? "inches (in brackets: to the nearest 1/32)" : "mm"}. Angles are measured from a square cut. ${new Date().toISOString().slice(0, 10)}`, 7.5); y -= 8;
  for (const t of tables) {
    let fs = FS, w = nat(t, fs), wide = -1;
    if (sum(w) > UW) { wide = w.indexOf(Math.max(...w)); w[wide] = Math.max(90, UW - (sum(w) - w[wide])); }
    if (sum(w) > UW) { const f = UW / sum(w); fs = rnd(FS * f, 2); w = w.map((v) => v * f); }
    const lh = fs * 1.35, TW = sum(w), xs = w.map((_, c) => M + sum(w.slice(0, c)));
    const cells = (r) => r.map((v, c) => (c === wide ? fold(v, w[c] - 2 * PAD, fs) : [v == null ? "" : String(v)]));
    const draw = (r, bold) => {
      const cs = cells(r), h = Math.max(...cs.map((q) => q.length)) * lh + 4;
      if (bold) out(`0.9 g ${rnd(M, 2)} ${rnd(y - h, 2)} ${rnd(TW, 2)} ${rnd(h, 2)} re f 0 g`);
      cs.forEach((q, c) => q.forEach((tx, i) => { const right = t.num.includes(c); text(right ? xs[c] + w[c] - PAD : xs[c] + PAD, y - 2 - fs - i * lh + 1.5, tx, fs, bold, right); }));
      line(M, y - h, M + TW, y - h, bold ? 0.6 : 0.25); y -= h;
    };
    const rowH = (r) => Math.max(...cells(r).map((q) => q.length)) * lh + 4;
    if (y - (20 + rowH(t.head) * 3) < M + 14) newPage();
    y -= 16; text(M, y, t.title, 10, true); y -= 5;
    const head = () => { line(M, y, M + TW, y, 0.6); draw(t.head, true); };
    head();
    for (const r of t.rows) { if (y - rowH(r) < M + 14) { newPage(); head(); } draw(r, false); }
  }
  if (sums.length) { if (y - 16 - sums.length * 13 < M + 14) newPage(); y -= 10; for (const q of sums) { y -= 13; text(M, y, q, 9.5, true); } }
  pages.forEach((pg, i) => { pg.push(`BT /F1 7 Tf ${rnd(M, 2)} ${rnd(M - 4, 2)} Td ${pdfStr(`Cut list: ${list.doc}`)} Tj ET`); const t = `Weldments   page ${i + 1} of ${pages.length}`; pg.push(`BT /F1 7 Tf ${rnd(PW - M - pdfWidth(t, 7), 2)} ${rnd(M - 4, 2)} Td ${pdfStr(t)} Tj ET`); });
  // the file: catalogue, page tree, two fonts, then a page and its drawing for every page
  const objs = [`<< /Type /Catalog /Pages 2 0 R >>`, `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`];
  for (const pg of pages) { const body = pg.join("\n"); objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${rnd(PW, 2)} ${rnd(PH, 2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${objs.length + 2} 0 R >>`); objs.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`); }
  let pdf = "%PDF-1.4\n"; const at = [];
  objs.forEach((o, i) => { at.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}
// Saves a file the plugin made: into the folder given (one the person chose for the plugin: no
// question asked, and where it went is known), or else by asking where.
async function saveOut(name, data, folder) {
  name = String(name).replace(/[\\/:*?"<>|]+/g, "_");
  if (folder) { const f = String(folder), sep = f.includes("\\") && !f.includes("/") ? "\\" : "/", path = f.replace(/[\\/]+$/, "") + sep + name; await physcad.files.write(path, data); return { saved: true, name, path }; }
  const r = await physcad.files.save(name, data);
  return r && typeof r === "object" ? r : { saved: !!r, name };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// One side view of a part: ends at true scale, the middle shortened when the part is long.
// axis 0: looking along the section's height (shows the cut across W); 1: along its width.
function viewSvg(r, axis, y0) {
  const size = axis === 0 ? r.W : r.H, WPX = 540, X0 = 90;
  const k = Math.min(2, 56 / size);
  const at = (end, i) => { const g = r.g[end]; return Math.max(...[0, 1, 2].map((j) => (axis === 0 ? g[i * 3 + j] : g[j * 3 + i]))); };
  const t0 = [0, 1, 2].map((i) => -at(0, i)), t1 = [0, 1, 2].map((i) => r.L + at(1, i));
  const tmin = Math.min(...t0), tmax = Math.max(...t1);
  const broken = (tmax - tmin) * k > WPX;
  const X = (t) => X0 + (broken ? (t - tmin < tmax - t ? (t - tmin) * k : WPX - (tmax - t) * k) : (t - tmin) * k);
  const Y = (i) => y0 + (2 - i) * (size * k) / 2;
  const pts = [[t0[0], 0], [t1[0], 0], [t1[1], 1], [t1[2], 2], [t0[2], 2], [t0[1], 1]].map(([t, i]) => `${rnd(X(t))},${rnd(Y(i))}`).join(" ");
  const right = X(tmax), mid = X0 + (right - X0) / 2, h = size * k;
  let s = `<polygon points="${pts}" class="part"/>`;
  if (broken) s += `<path d="M${mid - 7},${y0 - 5} l6,${h / 2 + 5} l-6,0 l6,${h / 2 + 5} M${mid + 3},${y0 - 5} l6,${h / 2 + 5} l-6,0 l6,${h / 2 + 5}" class="brk"/><rect x="${mid - 1}" y="${y0 - 1}" width="6" height="${h + 2}" class="gap"/>`;
  // one straight cut in this view: its angle; a pointed end is only marked (its angles are in the text above)
  const ang = (t) => {
    const a1 = deg(Math.atan(Math.abs(t[0] - t[1]) / (size / 2)));
    const one = Math.abs((t[0] - t[1]) - (t[1] - t[2])) < 0.05;
    return one ? (a1 > 0.05 ? `${num(a1)}°` : "square") : "2 cuts";
  };
  s += `<text x="${X0 - 8}" y="${y0 + h / 2 + 4}" text-anchor="end" class="lbl">${ang(t0)}</text>`;
  s += `<text x="${right + 8}" y="${y0 + h / 2 + 4}" class="lbl">${ang(t1)}</text>`;
  const yd = y0 + h + 14;
  s += `<path d="M${X0},${yd - 5} v10 M${right},${yd - 5} v10 M${X0},${yd} H${right}" class="dim"/><text x="${mid}" y="${yd + 14}" text-anchor="middle" class="lbl">${lenS(r.len)}</text>`;
  s += `<text x="${X0}" y="${y0 - 8}" class="cap">${axis === 0 ? `Across W (${dS(r.W)} ${INCH ? "in" : "mm"})` : `Across H (${dS(r.H)} ${INCH ? "in" : "mm"})`}</text>`;
  return { svg: s, height: h + 50 };
}

function sheetHtml(list) {
  const css = `body{font:13px/1.4 system-ui,sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:0 0 2px}
table{border-collapse:collapse;margin:10px 0 22px}th,td{border:1px solid #999;padding:3px 8px;text-align:left}td.n,th.n{text-align:right}
.card{border:1px solid #999;padding:10px 12px;margin:0 0 12px;break-inside:avoid}.meta{color:#444}
.part{fill:#e9eef3;stroke:#111;stroke-width:1.3}.dim,.brk{fill:none;stroke:#555;stroke-width:1}.gap{fill:#fff}.lbl{font-size:12px;fill:#111}.cap{font-size:11px;fill:#555}
@media print{body{margin:8mm}}`;
  const u = list.u || unitNames();
  let h = `<!doctype html><html><head><meta charset="utf-8"><title>Cut sheet: ${esc(list.doc)}</title><style>${css}</style></head><body>`;
  h += `<h1>Cut sheet: ${esc(list.doc)}</h1><div class="meta">Lengths are the longest side of each piece, in ${INCH ? "inches (in brackets: to the nearest 1/32)" : "mm"}. Angles are measured from a square cut. Long pieces are drawn shortened in the middle.</div>`;
  h += `<table><tr><th>Part</th><th class="n">Qty</th><th>Profile</th><th>Material</th><th class="n">Length</th><th class="n">Short side</th><th>End A</th><th>End B</th><th class="n">${u.wt} each</th><th class="n">${u.wt} total</th></tr>`;
  for (const r of list.rows) h += `<tr><td>${r.part}</td><td class="n">${r.qty}</td><td>${esc(r.lab)}</td><td>${esc(r.mat)}</td><td class="n">${lenS(r.len)}</td><td class="n">${lenS(r.sh)}</td><td>${esc(r.e[0])}</td><td>${esc(r.e[1])}</td><td class="n">${wS(r.kg) ?? ""}</td><td class="n">${wS(r.kgAll) ?? ""}</td></tr>`;
  h += `</table><table><tr><th>Profile</th><th>Material</th><th class="n">Pieces</th><th class="n">Total length (${u.run})</th><th class="n">Total ${u.wt}</th></tr>`;
  for (const t of list.totals) h += `<tr><td>${esc(t.profile)}</td><td>${esc(t.material)}</td><td class="n">${t.pieces}</td><td class="n">${runS(t.length, 3)}</td><td class="n">${wS(t.kg)}</td></tr>`;
  h += `</table>`;
  for (const r of list.rows) {
    const v0 = viewSvg(r, 0, 28), v1 = viewSvg(r, 1, 28 + v0.height + 20), H = v0.height + v1.height + 50;
    h += `<div class="card"><h2>${r.part}: ${esc(r.lab)}, ${lenS(r.len)} ${u.len}, ${r.qty} off</h2><div class="meta">${esc(r.mat)}. End A: ${esc(r.e[0])}. End B: ${esc(r.e[1])}.${r.kg ? ` ${wS(r.kg)} ${u.wt} each.` : ""}</div>`;
    h += `<svg width="720" height="${Math.ceil(H)}" viewBox="0 0 720 ${Math.ceil(H)}" xmlns="http://www.w3.org/2000/svg">${v0.svg}${v1.svg}</svg></div>`;
  }
  return h + `</body></html>`;
}

// One side view of a piece as shapes on a drawing sheet (sheet mm, y up): its outline (shortened in
// the middle when long), the saw angle at each end and its length underneath.
function viewShapes(r, axis, x, yTop, VW, hh) {
  const size = axis === 0 ? r.W : r.H, out = [];
  const at = (end, i) => { const g = r.g[end]; return Math.max(...[0, 1, 2].map((j) => (axis === 0 ? g[i * 3 + j] : g[j * 3 + i]))); };
  const t0 = [0, 1, 2].map((i) => -at(0, i)), t1 = [0, 1, 2].map((i) => r.L + at(1, i));
  const tmin = Math.min(...t0), tmax = Math.max(...t1);
  const X0 = x + 15, PW = VW - 30, k = hh / size;
  const broken = (tmax - tmin) * k > PW;
  const X = (t) => rnd(X0 + (broken ? (t - tmin < tmax - t ? (t - tmin) * k : PW - (tmax - t) * k) : (t - tmin) * k));
  const yb = yTop - 4 - hh, Y = (i) => rnd(yb + (i * hh) / 2);
  const right = X(tmax), mid = rnd((X0 + right) / 2);
  const line = (a, b, pen, dash) => out.push({ kind: "line", a, b, pen: pen || 0.35, ...(dash ? { dash: true } : {}) });
  const text = (p, t, sz, anchor) => out.push({ kind: "text", at: p, text: t, size: sz, anchor: anchor || "start" });
  const long = (i, a, b) => { // a long edge, with a gap in the middle when shortened
    if (!broken) return line([X(a), Y(i)], [X(b), Y(i)], 0.5);
    line([X(a), Y(i)], [mid - 1.2, Y(i)], 0.5); line([mid + 1.2, Y(i)], [X(b), Y(i)], 0.5);
  };
  long(0, t0[0], t1[0]); long(2, t0[2], t1[2]);
  line([X(t1[0]), Y(0)], [X(t1[1]), Y(1)], 0.5); line([X(t1[1]), Y(1)], [X(t1[2]), Y(2)], 0.5);
  line([X(t0[0]), Y(0)], [X(t0[1]), Y(1)], 0.5); line([X(t0[1]), Y(1)], [X(t0[2]), Y(2)], 0.5);
  if (broken) for (const dx of [-1.2, 1.2]) { // the break marks
    line([mid + dx - 0.6, Y(0) - 1], [mid + dx + 0.6, Y(1)], 0.25); line([mid + dx + 0.6, Y(1)], [mid + dx - 0.6, Y(1)], 0.25); line([mid + dx - 0.6, Y(1)], [mid + dx + 0.6, Y(2) + 1], 0.25);
  }
  const ang = (t) => {
    const a1 = deg(Math.atan(Math.abs(t[0] - t[1]) / (size / 2)));
    const one = Math.abs((t[0] - t[1]) - (t[1] - t[2])) < 0.05;
    return one ? (a1 > 0.05 ? `${num(a1)}°` : "90") : "2 cuts";
  };
  const sq = (t) => ang(t) === "90";
  if (!sq(t0)) text([X0 - 1.5, rnd(yb + hh / 2 - 1)], ang(t0), 2.6, "end");
  if (!sq(t1)) text([right + 1.5, rnd(yb + hh / 2 - 1)], ang(t1), 2.6, "start");
  const yd = rnd(yb - 2.5);
  line([X0, yd - 1], [X0, yd + 1.6], 0.2); line([right, yd - 1], [right, yd + 1.6], 0.2);
  const lt = lenShort(r.len), half = lt.length * 0.95 + 1.5;
  line([X0, yd], [mid - half, yd], 0.2); line([mid + half, yd], [right, yd], 0.2);
  text([mid, rnd(yd - 1)], lt, 2.8, "middle");
  text([X0, rnd(yTop - 2.6)], `across ${axis === 0 ? "W" : "H"} ${dS(size)}`, 2, "start");
  return out;
}

// Compact cut sheets as PhysCAD drawings: several pieces per sheet, each with its number, quantity,
// length and the side views that show its saw cuts.
// One plate or part in a cell of the plates sheet (its top left at x, yTop; cw wide, ch high): what it
// is in words on the left, and its outline with its holes and overall sizes on the right.
function plateShapes(c, x, yTop, cw, ch, T) {
  const wu = INCH ? "lb" : "kg";
  const out = [], sp = c.spec || {}, LBLW = 56, line = (a, b, pen, dash) => out.push({ kind: "line", a: a.map((v) => rnd(v)), b: b.map((v) => rnd(v)), pen: pen || 0.35, ...(dash ? { dash: true } : {}) });
  const castor = /^Castor (\d+)/.exec(c.lab), foot = /^Foot M(\d+)/.exec(c.lab), bracket = /^Bracket/.test(c.lab), gusset = /^Gusset/.test(c.lab), cs = castor ? CASTORS[castor[1]] : null, fs = foot ? FEET[foot[1]] : null;
  // the words
  let ty = yTop - 5.5;
  const say = (text, size) => { for (const part of String(text).match(/.{1,34}(\s|$)|\S+/g) || []) { T([x + 1, ty], part.trim(), size || 2.4); ty -= (size || 2.4) * 1.45; } };
  say(`${c.part} - ${c.qty} off`, 3.6); ty -= 0.6;
  say(c.lab);
  if (castor) { say("Bought part (stand-in model)"); say(`Wheel Ø${castor[1]}, ${cs.h} high`); say(`Plate ${cs.plate[0]} x ${cs.plate[1]}`); say(`4 holes Ø${cs.holes[2]} at ${cs.holes[0]} x ${cs.holes[1]}`); }
  else if (foot) { say("Bought part (stand-in model)"); say(`M${foot[1]} stud, ${fs.stud} long`); say(`Base Ø${fs.base}`); }
  else if (bracket) { say(`${c.mat}: cut from angle`); say(`Length ${dS(sp.t)}`); say(c.holes); if (c.kg) say(`${wS(c.kg)} ${wu} each, ${wS(c.kgAll)} ${wu} in all`); }
  else { say(`${c.mat}, ${dS(sp.t)} thick`); if (c.holes) for (const h of c.holes.split(", ")) say(h); if (gusset) say("Triangle; legs as drawn"); if (c.kg) say(`${wS(c.kg)} ${wu} each, ${wS(c.kgAll)} ${wu} in all`); say("DXF: End caps list in the panel"); }
  // the outline: a polygon (gusset, bracket section), a circle, or a rectangle with rounded corners
  let poly = null, R = 0, W = sp.W || 40, H = sp.H || 40, cr = sp.cr || 0, holes = (sp.holes || []).map((h) => h.slice());
  if (castor) { [W, H] = cs.plate; cr = 0; holes = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [(a * cs.holes[0]) / 2, (b * cs.holes[1]) / 2, cs.holes[2]]); }
  else if (foot) { R = fs.base / 2; W = H = fs.base; holes = [[0, 0, Number(foot[1])]]; }
  else if (sp.poly) { const xs = sp.poly.map((q) => q[0]), ys = sp.poly.map((q) => q[1]), mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2; poly = sp.poly.map((q) => [q[0] - mx, q[1] - my]); W = Math.max(...xs) - Math.min(...xs); H = Math.max(...ys) - Math.min(...ys); }
  else if (sp.round) R = W / 2;
  const aw = cw - LBLW - 26, ah = ch - 22, k = Math.min(aw / W, ah / H, 1), cx = x + LBLW + 8 + aw / 2, cy = yTop - 7 - ah / 2, P = (q) => [cx + q[0] * k, cy + q[1] * k];
  if (poly) poly.forEach((q, i) => line(P(q), P(poly[(i + 1) % poly.length]), 0.5));
  else if (R) out.push({ kind: "circle", c: P([0, 0]).map((v) => rnd(v)), r: rnd(R * k), pen: 0.5 });
  else {
    const hx = W / 2, hy = H / 2, r = Math.min(cr, hx - 0.01, hy - 0.01);
    line(P([-hx + r, -hy]), P([hx - r, -hy]), 0.5); line(P([hx, -hy + r]), P([hx, hy - r]), 0.5); line(P([hx - r, hy]), P([-hx + r, hy]), 0.5); line(P([-hx, hy - r]), P([-hx, -hy + r]), 0.5);
    if (r > 0.05) for (const [ox, oy, a0] of [[hx - r, -hy + r, 270], [hx - r, hy - r, 0], [-hx + r, hy - r, 90], [-hx + r, -hy + r, 180]]) out.push({ kind: "arc", c: P([ox, oy]).map((v) => rnd(v)), r: rnd(r * k), a0, a1: a0 + 90, pen: 0.5 });
  }
  for (const [hx, hy, d] of holes) { const q = P([hx, hy]); out.push({ kind: "circle", c: q.map((v) => rnd(v)), r: rnd((d / 2) * k), pen: 0.35 }); line([q[0] - (d / 2) * k - 1, q[1]], [q[0] + (d / 2) * k + 1, q[1]], 0.13); line([q[0], q[1] - (d / 2) * k - 1], [q[0], q[1] + (d / 2) * k + 1], 0.13); }
  // overall sizes: across underneath, up the right side; and the hole pattern's spacing when there are four
  const x0 = cx - (W / 2) * k, x1 = cx + (W / 2) * k, y0 = cy - (H / 2) * k, y1 = cy + (H / 2) * k, dimY = y0 - 5, dimX = x1 + 5;
  line([x0, dimY], [x1, dimY], 0.18); line([x0, dimY - 1.2], [x0, y0 - 1], 0.18); line([x1, dimY - 1.2], [x1, y0 - 1], 0.18);
  T([cx, dimY - 3.4], `${R && !foot ? "Ø" : ""}${dS(W)}`, 2.6, "middle");
  if (!R) { line([dimX, y0], [dimX, y1], 0.18); line([x1 + 1, y0], [dimX + 1.2, y0], 0.18); line([x1 + 1, y1], [dimX + 1.2, y1], 0.18); T([dimX + 4, cy], dS(H), 2.6, "middle", 90); }
  const four = holes.length >= 4 ? holes.filter((h) => Math.abs(h[0]) > 0.01 && Math.abs(h[1]) > 0.01) : [];
  if (four.length === 4) {
    const sx = Math.max(...four.map((h) => h[0])) * 2, sy = Math.max(...four.map((h) => h[1])) * 2, hy2 = cy + (sy / 2) * k, hx2 = cx - (sx / 2) * k;
    const rr = (four[0][2] / 2) * k + 2.5; // inside the pattern, clear of the holes and of the plate's edge
    line([cx - (sx / 2) * k, hy2 - rr], [cx + (sx / 2) * k, hy2 - rr], 0.13); T([cx, hy2 - rr - 3], dS(sx), 2.1, "middle");
    line([hx2 + rr, cy - (sy / 2) * k], [hx2 + rr, cy + (sy / 2) * k], 0.13); T([hx2 + rr + 3, cy], dS(sy), 2.1, "middle", 90);
  }
  if (k < 0.999) T([x + cw - 2, yTop - ch + 2], `shown 1:${num(1 / k)}`, 2, "end");
  return out;
}

// Drawing sheets (landscape): width, height, and how high the title block reaches (with room over it).
const SHEETS = { A4: [297, 210, 47], A3: [420, 297, 62], A2: [594, 420, 62], A1: [841, 594, 62], "ANSI A": [279.4, 215.9, 48], "ANSI B": [431.8, 279.4, 62], "ANSI C": [558.8, 431.8, 62] };
const sheetOf = (size, def) => { const k = String(size || def).toUpperCase().replace(/^LETTER$/, "ANSI A").replace(/^TABLOID$/, "ANSI B"), name = SHEETS[k] ? k : def, [SW, SH, floor] = SHEETS[name]; return { name, SW, SH, floor, big: SW >= 400 }; };

async function makeCutSheets(p) {
  const list = await currentList();
  list.welds = !!p.welds;
  const sheet = sheetOf(p.size, "A4"), SW = sheet.SW, SH = sheet.SH;
  const left = 14, right = SW - 14, top = SH - 14, RH = 19.5, hh = 6, LBL = 52;
  const CW = (right - left) / 2, VW = CW - LBL; // two pieces side by side; one that needs both views takes the row
  const first = top - 9, floor = sheet.floor; // the title block sits below (it is taller on the bigger sheets)
  const perSheet = Math.max(1, Math.floor((first - floor) / RH));
  const viewsOf = (r) => { const need = [0, 1].filter((ax) => r.g.some((g) => { const v = [0, 1, 2].map((k) => Math.max(...[0, 1, 2].map((j) => (ax === 0 ? g[k * 3 + j] : g[j * 3 + k])))); return Math.abs(v[0] - v[1]) > 0.05 || Math.abs(v[1] - v[2]) > 0.05; })); return need.length ? need : [0]; };
  const pages = [[]];
  let row = 0, col = 0;
  const iso = !!p.iso && (list.marks || []).length > 0; // the first sheet's right half: the assembly, numbered
  for (const r of list.rows) {
    const views = viewsOf(r), narrow = iso && pages.length === 1 && row < perSheet;
    if (views.length > 1 && col) { row++; col = 0; }
    if (row >= perSheet) { pages.push([]); row = 0; col = 0; }
    const one = iso && pages.length === 1;
    pages[pages.length - 1].push({ r, views, row, col, one });
    if (views.length > 1 || col || one) { row++; col = 0; } else col = 1;
    void narrow;
  }
  const made = [], failed = [];
  for (let pi = 0; pi < pages.length && pi < 20; pi++) {
    const cells = pages[pi], rows = cells.map((c) => c.r), shapes = [];
    const T = (at, text, size, anchor) => shapes.push({ kind: "text", at, text, size, anchor: anchor || "start" });
    T([left, top - 4], `Cut sheet: ${list.doc}${pages.length > 1 ? ` (${pi + 1} of ${pages.length})` : ""}`, 4);
    T([right, top - 4], `Lengths: longest side, ${INCH ? "inches" : "mm"}. Angles: from a square cut.`, 2.4, "end");
    shapes.push({ kind: "line", a: [left, first], b: [right, first], pen: 0.35 });
    const lastRow = Math.max(...cells.map((c) => c.row));
    const withIso = iso && pi === 0;
    for (let i = 0; i <= lastRow; i++) shapes.push({ kind: "line", a: [left, rnd(first - (i + 1) * RH)], b: [withIso ? left + CW - 1 : right, rnd(first - (i + 1) * RH)], pen: 0.18 });
    if (withIso) {
      shapes.push({ kind: "line", a: [left + CW - 1, first], b: [left + CW - 1, floor], pen: 0.18 });
      if ((list.plates || []).length) T([left + CW + 2, rnd(floor + 2)], `C1${list.plates.length > 1 ? ` to C${list.plates.length}` : ""}: plates and parts, drawn on the sheet${Math.ceil(list.plates.length / 4) > 1 ? "s" : ""} that follow${Math.ceil(list.plates.length / 4) > 1 ? "" : "s"}`, 2.3);
    }
    for (const { r, views, row: ri, col: ci, one } of cells) {
      const y = rnd(first - ri * RH), x = left + ci * CW;
      if (ci) shapes.push({ kind: "line", a: [x - 1, y], b: [x - 1, rnd(y - RH)], pen: 0.18 });
      T([x + 1, y - 5], `${r.part} - ${r.qty} off`, 3.6);
      T([x + 1, y - 8.6], `${r.lab}, ${r.mat}`, 2.4);
      T([x + 1, y - 11.8], `L ${lenS(r.len)} / short side ${lenShort(r.sh)}${r.kg ? ` / ${wS(r.kg)} ${INCH ? "lb" : "kg"}` : ""}`, 2.3);
      T([x + 1, y - 15], `A: ${r.e[0]}`, 2.3);
      T([x + 1, y - 18.2], `B: ${r.e[1]}`, 2.3);
      const vw = one && views.length > 1 ? VW / 2 : VW;
      views.forEach((ax, n) => shapes.push(...viewShapes(r, ax, x + LBL + n * vw, y, vw, hh)));
    }
    try {
      const subject = withIso ? { bodies: [...list.rows.flatMap((r) => r.bodies), ...(list.plates || []).flatMap((c) => c.bodies)] } : { body: rows[0].bodies[0] };
      const d = await cmd("drawing.create", { ...subject, template: "single", dimensions: "none", size: sheet.name, orientation: "landscape", name: `Cut sheet${pages.length > 1 ? ` ${pi + 1}` : ""}: ${list.doc}`, open: false });
      const id = d && (d.id || (d.drawing && d.drawing.id));
      // the template's own view of the piece isn't wanted on this sheet: parked off it
      try { await cmd("drawing.update", { id, scale: 0.01, title: { title: `Cut sheet ${list.doc}` }, views: [{ id: "v-front", at: [-400, -400], scale: 0.01 }] }); } catch (x) { /* stays where it is */ }
      await cmd("drawing.addShape", { id, shapes });
      if (withIso) { try { await assemblyView(id, list, [left + CW + 1, floor + ((list.plates || []).length ? 6 : 2), right, first - 1]); } catch (x) { failed.push(`Assembly view: ${x && x.message ? x.message : x}`); } }
      made.push(id);
    } catch (x) { failed.push(`Sheet ${pi + 1}: ${x && x.message ? x.message : x}`); }
  }
  // the plates and parts (end caps, gussets, brackets, castors, feet): their own sheets, each drawn with its sizes
  const plates = list.plates || [], rowsP = Math.max(1, Math.floor((first - floor) / 62)), perP = rowsP * 2, PH = (first - floor) / rowsP;
  for (let pg = 0; pg * perP < plates.length && pg < 10; pg++) {
    const mine = plates.slice(pg * perP, (pg + 1) * perP), shapes = [], nP = Math.ceil(plates.length / perP);
    const T = (at, text, size, anchor, rot) => shapes.push({ kind: "text", at: at.map((v) => rnd(v)), text, size, anchor: anchor || "start", ...(rot ? { rot } : {}) });
    T([left, top - 4], `Plates and parts: ${list.doc}${nP > 1 ? ` (${pg + 1} of ${nP})` : ""}`, 4);
    T([right, top - 4], `Sizes in ${INCH ? "inches" : "mm"}. Numbers as on the assembly view.`, 2.4, "end");
    shapes.push({ kind: "line", a: [left, first], b: [right, first], pen: 0.35 });
    mine.forEach((c, i) => {
      const x = left + (i % 2) * CW, y = rnd(first - Math.floor(i / 2) * PH);
      shapes.push({ kind: "line", a: [left, rnd(y - PH)], b: [right, rnd(y - PH)], pen: 0.18 });
      if (i % 2) shapes.push({ kind: "line", a: [x - 1, y], b: [x - 1, rnd(y - PH)], pen: 0.18 });
      shapes.push(...plateShapes(c, x, y, CW - 2, PH, T));
    });
    try {
      const d = await cmd("drawing.create", { body: mine[0].bodies[0], template: "single", dimensions: "none", size: sheet.name, orientation: "landscape", name: `Plates${nP > 1 ? ` ${pg + 1}` : ""}: ${list.doc}`, open: false });
      const id = d && (d.id || (d.drawing && d.drawing.id));
      try { await cmd("drawing.update", { id, scale: 0.01, title: { title: `Plates and parts ${list.doc}` }, views: [{ id: "v-front", at: [-400, -400], scale: 0.01 }] }); } catch (x) { /* stays where it is */ }
      await cmd("drawing.addShape", { id, shapes });
      made.push(id);
    } catch (x) { failed.push(`Plates sheet ${pg + 1}: ${x && x.message ? x.message : x}`); }
  }
  if (made.length && p.open !== false) { try { await cmd("drawing.enter", { id: made[0] }); } catch (x) { /* open it from the drawings list */ } }
  await toast(`${made.length} cut sheet${made.length === 1 ? "" : "s"} made${failed.length ? `, ${failed.length} failed` : ""}`, failed.length ? "error" : "success");
  return { made, failed, parts: list.rows.length, sheets: pages.length, plates: plates.length };
}

// An isometric view of the whole weldment in the box [x0, y0, x1, y1] of a drawing, with a balloon
// on every part carrying its number from the cut list.
const isoUV = (P) => [(P[0] + P[1]) / Math.SQRT2, Math.sqrt(2 / 3) * P[2] + (P[1] - P[0]) / Math.sqrt(6)];
async function assemblyView(id, list, box) {
  const uv = list.marks.flatMap((m) => m.pts.map(isoUV));
  const u0 = Math.min(...uv.map((q) => q[0])), u1 = Math.max(...uv.map((q) => q[0])), v0 = Math.min(...uv.map((q) => q[1])), v1 = Math.max(...uv.map((q) => q[1]));
  const pad = 13, bw = box[2] - box[0] - 2 * pad, bh = box[3] - box[1] - 2 * pad;
  const scale = Math.min(bw / Math.max(u1 - u0, 1), bh / Math.max(v1 - v0, 1));
  const mid = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const v = await cmd("drawing.addView", { id, from: "iso", at: mid, scale: rnd(scale, 5) });
  const view = v && (v.id || (v.view && v.view.id));
  if (!view) throw new Error("the view wasn't made");
  // where the view really is (its middle in its own coordinates), from the drawing itself
  let c = [(u0 + u1) / 2, (v0 + v1) / 2];
  try { const s = await cmd("drawing.svg", { id }); if (s && s.mid && s.mid[view]) c = s.mid[view]; } catch (x) { /* the worked-out middle */ }
  const placed = [], vb = mid[1] - ((v1 - v0) * scale) / 2; // (the view's own caption sits under it: kept clear)
  const marks = list.marks.map((m) => { const q = isoUV(m.c); return { m, q, s: [mid[0] + (q[0] - c[0]) * scale, mid[1] + (q[1] - c[1]) * scale] }; });
  marks.sort((a, b) => Math.atan2(a.s[1] - mid[1], a.s[0] - mid[0]) - Math.atan2(b.s[1] - mid[1], b.s[0] - mid[0]));
  let n = 0;
  for (const k of marks.slice(0, 80)) {
    let dx = k.s[0] - mid[0], dy = k.s[1] - mid[1];
    const l = Math.hypot(dx, dy);
    if (l < 1) { dx = 0.6; dy = 0.8; } else { dx /= l; dy /= l; }
    let at = null;
    for (let step = 0; step < 8 && !at; step++) for (const turn of [0, 0.5, -0.5, 1, -1]) { // out from the middle; further, or to the side, when one is in the way
      const cs = Math.cos(turn), sn = Math.sin(turn), d = 9 + step * 5, off = [(dx * cs - dy * sn) * d, (dx * sn + dy * cs) * d], pos = [k.s[0] + off[0], k.s[1] + off[1]];
      if (pos[0] < box[0] + 4 || pos[0] > box[2] - 4 || pos[1] < box[1] + 4 || pos[1] > box[3] - 4) continue;
      if (placed.some((q) => Math.hypot(q[0] - pos[0], q[1] - pos[1]) < 8.5)) continue;
      if (Math.abs(pos[0] - mid[0]) < 32 && pos[1] < vb + 1 && pos[1] > vb - 13) continue;
      at = off; placed.push(pos); break;
    }
    if (!at) continue;
    try { await cmd("drawing.addBalloon", { id, view, p: k.q.map((t) => rnd(t, 3)), at: at.map((t) => rnd(t, 2)), text: k.m.part, inside: true, size: 2.6 }); n++; } catch (x) { /* that one is left out */ }
  }
  // a weld symbol at the joints (the first dozen; all the same: fillet, all round)
  let welds = 0;
  if (list.welds) for (const J of (list.joints || []).slice(0, 12)) {
    const q = isoUV(J), sPos = [mid[0] + (q[0] - c[0]) * scale, mid[1] + (q[1] - c[1]) * scale];
    let at = null;
    for (const [dx, dy] of [[10, 9], [-10, 9], [10, -9], [-10, -9], [16, 14], [-16, 14]]) { const pos = [sPos[0] + dx, sPos[1] + dy]; if (pos[0] < box[0] + 4 || pos[0] > box[2] - 14 || pos[1] < box[1] + 4 || pos[1] > box[3] - 4 || placed.some((z) => Math.hypot(z[0] - pos[0], z[1] - pos[1]) < 9)) continue; at = [dx, dy]; placed.push(pos); break; }
    if (!at) continue;
    try { await cmd("drawing.addWeldSymbol", { id, view, p: q.map((t) => rnd(t, 3)), at, arrow: { kind: "fillet" }, allAround: true }); welds++; } catch (x) { /* that one is left out */ }
  }
  return { view, balloons: n, welds, scale };
}

async function makeDrawings(p) {
  if (!p.perPart) return makeCutSheets(p);
  const list = await currentList();
  const made = [], failed = [];
  for (const r of list.rows.slice(0, Number(p.max) || 30)) {
    const body = r.bodies[0];
    try {
      const d = await cmd("drawing.create", { body, template: "three-view", dimensions: "basic", name: `${r.part} ${r.lab} L${lenShort(r.len)}`, open: false });
      const id = d && (d.id || (d.drawing && d.drawing.id));
      try { await cmd("drawing.addNote", { id, text: `${r.part}  ${r.lab}  ${r.mat}\nQty ${r.qty}   Length ${lenS(r.len)} ${INCH ? "in" : "mm"}\nEnd A: ${r.e[0]}\nEnd B: ${r.e[1]}`, at: [20, 60] }); } catch (x) { /* drawing without the note */ }
      made.push(id || r.part);
    } catch (x) { failed.push(`${r.part}: ${x && x.message ? x.message : x}`); }
  }
  await toast(`${made.length} drawing${made.length === 1 ? "" : "s"} made${failed.length ? `, ${failed.length} failed` : ""}`, failed.length ? "error" : "success");
  return { made, failed };
}

// ---------------------------------------------------------------- frame analysis (static, beam theory)
// The weldment as a frame of beams with rigid joints: every member a line with its section's
// stiffness. Units: mm, N, MPa. It answers how far the frame bends and how hard each member works;
// it knows nothing of local effects (a tube wall under a point load, the welds themselves).
const STRUCT = { Steel: { E: 210000, nu: 0.3, yield: 235 }, "Stainless steel": { E: 193000, nu: 0.3, yield: 205 }, Aluminium: { E: 69000, nu: 0.33, yield: 160 } };

// A section's area, second moments about its own centre, outermost fibres and torsion constant.
function sectionProps(prof) {
  const pts = (loop) => {
    const out = [];
    for (const e of loop) {
      if (e.kind === "circle") { for (let i = 0; i < 72; i++) out.push([e.c[0] + e.r * Math.cos((2 * Math.PI * i) / 72), e.c[1] + e.r * Math.sin((2 * Math.PI * i) / 72)]); continue; }
      out.push(e.a);
      if (e.kind !== "arc") continue;
      const [ax, ay] = e.a, [bx, by] = e.b, [mx, my] = e.m, d = 2 * (ax * (my - by) + mx * (by - ay) + bx * (ay - my));
      if (Math.abs(d) < 1e-12) continue;
      const cx = ((ax * ax + ay * ay) * (my - by) + (mx * mx + my * my) * (by - ay) + (bx * bx + by * by) * (ay - my)) / d, cy = ((ax * ax + ay * ay) * (bx - mx) + (mx * mx + my * my) * (ax - bx) + (bx * bx + by * by) * (mx - ax)) / d;
      const r = Math.hypot(ax - cx, ay - cy), a0 = Math.atan2(ay - cy, ax - cx), am = Math.atan2(my - cy, mx - cx);
      let a1 = Math.atan2(by - cy, bx - cx), sweep = a1 - a0, viaM = am - a0;
      const wrap = (v) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      sweep = wrap(sweep); viaM = wrap(viaM); if (viaM > sweep) sweep -= 2 * Math.PI; // the way round that passes m
      for (let i = 1; i < 8; i++) out.push([cx + r * Math.cos(a0 + (sweep * i) / 8), cy + r * Math.sin(a0 + (sweep * i) / 8)]);
    }
    return out;
  };
  let A = 0, Sx = 0, Sy = 0, Ixx = 0, Iyy = 0, outer = null;
  prof.loops.forEach((loop, li) => {
    const p = pts(loop); if (!li) outer = p;
    let a = 0, sx = 0, sy = 0, ixx = 0, iyy = 0;
    p.forEach((q, i) => { const r = p[(i + 1) % p.length], c = q[0] * r[1] - r[0] * q[1]; a += c / 2; sx += ((q[0] + r[0]) * c) / 6; sy += ((q[1] + r[1]) * c) / 6; ixx += ((q[1] * q[1] + q[1] * r[1] + r[1] * r[1]) * c) / 12; iyy += ((q[0] * q[0] + q[0] * r[0] + r[0] * r[0]) * c) / 12; });
    const sg = (a < 0 ? -1 : 1) * (li ? -1 : 1); // the outline counts, what is inside it (the bore) comes off
    A += sg * a; Sx += sg * sx; Sy += sg * sy; Ixx += sg * ixx; Iyy += sg * iyy;
  });
  const cx = Sx / A, cy = Sy / A, I3 = Ixx - A * cy * cy, I2 = Iyy - A * cx * cx; // I2: bending across the width (x), I3: across the height (y)
  const c2 = Math.max(...outer.map((q) => Math.abs(q[0] - cx))), c3 = Math.max(...outer.map((q) => Math.abs(q[1] - cy)));
  const sp = prof.spec, t = Number(sp.t), W = prof.W, H = prof.H, f = Number(sp.f);
  let J;
  if (prof.type === "shs" || prof.type === "rhs") J = (4 * ((W - t) * (H - t)) ** 2 * t) / (2 * (W - t + H - t)); // Bredt, thin closed wall
  else if (prof.type === "chs") J = (Math.PI * (W ** 4 - (W - 2 * t) ** 4)) / 32;
  else if (prof.type === "round") J = (Math.PI * W ** 4) / 32;
  else if (prof.type === "square") J = 0.1406 * W ** 4;
  else if (prof.type === "flat") { const b = Math.max(W, H), h = Math.min(W, H); J = ((b * h ** 3) / 3) * (1 - (0.63 * h) / b); }
  else if (prof.type === "angle") J = ((W + H - t) * t ** 3) / 3;
  else if (["ipe", "hea", "heb", "ipn", "upn"].includes(prof.type)) J = (2 * W * f ** 3 + (H - 2 * f) * t ** 3) / 3;
  else J = 0.5 * Math.min(I2, I3); // a T-slot profile: somewhere between open and closed
  return { A, I2, I3, c2, c3, J, cx, cy };
}

// One beam's stiffness in its own axes (1: along it, 2 and 3: across), 12 x 12, row-major.
function beamK(E, G, A, I2, I3, J, L) {
  const k = new Float64Array(144), set = (i, j, v) => { k[i * 12 + j] = v; k[j * 12 + i] = v; };
  const ea = (E * A) / L, gj = (G * J) / L;
  set(0, 0, ea); set(6, 6, ea); set(0, 6, -ea); set(3, 3, gj); set(9, 9, gj); set(3, 9, -gj);
  const b = (EI, d, r, sgn) => { // bending with deflection along d (dofs d, d+6) and turning about r (dofs r, r+6)
    const c = EI / (L * L * L), s6 = 6 * L * c * sgn;
    set(d, d, 12 * c); set(d + 6, d + 6, 12 * c); set(d, d + 6, -12 * c);
    set(r, r, 4 * L * L * c); set(r + 6, r + 6, 4 * L * L * c); set(r, r + 6, 2 * L * L * c);
    set(d, r, s6); set(d, r + 6, s6); set(d + 6, r, -s6); set(d + 6, r + 6, -s6);
  };
  b(E * I2, 1, 5, 1); b(E * I3, 2, 4, -1);
  return k;
}

// Solve a frame. nodes: [[x, y, z]]; els: [{n1, n2, e2, e3 (unit, across), E, G, A, I2, I3, J}];
// fixed: Set of dof numbers held (node * 6 + 0…5: three moves, three turns); F: Float64Array of loads.
// Returns {u, forces: per element its 12 end forces in its own axes} or throws when it isn't held.
function solveFrame(nodes, els, fixed, F) {
  const n = nodes.length * 6, map = new Int32Array(n).fill(-1);
  let nf = 0;
  for (let i = 0; i < n; i++) if (!fixed.has(i)) map[i] = nf++;
  const K = new Float64Array(nf * nf), keep = [];
  for (const e of els) {
    const d = sub(nodes[e.n2], nodes[e.n1]), L = len(d), e1 = mul(d, 1 / L), R = [e1, e.e2, e.e3];
    const k = beamK(e.E, e.G, e.A, e.I2, e.I3, e.J, L), dof = [], T = new Float64Array(144);
    for (let b = 0; b < 4; b++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) T[(b * 3 + i) * 12 + b * 3 + j] = R[i][j];
    for (let i = 0; i < 6; i++) dof.push(e.n1 * 6 + i); for (let i = 0; i < 6; i++) dof.push(e.n2 * 6 + i);
    const kT = new Float64Array(144), kg = new Float64Array(144); // k T, then T' k T
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { let v = 0; for (let m = 0; m < 12; m++) v += k[i * 12 + m] * T[m * 12 + j]; kT[i * 12 + j] = v; }
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { let v = 0; for (let m = 0; m < 12; m++) v += T[m * 12 + i] * kT[m * 12 + j]; kg[i * 12 + j] = v; }
    for (let i = 0; i < 12; i++) { const a = map[dof[i]]; if (a < 0) continue; for (let j = 0; j < 12; j++) { const b2 = map[dof[j]]; if (b2 >= 0) K[a * nf + b2] += kg[i * 12 + j]; } }
    keep.push({ kT, dof });
  }
  // Cholesky: K = L L'
  let big = 0; for (let i = 0; i < nf; i++) big = Math.max(big, K[i * nf + i]);
  for (let j = 0; j < nf; j++) {
    let d = K[j * nf + j];
    for (let m = 0; m < j; m++) d -= K[j * nf + m] * K[j * nf + m];
    if (!(d > big * 1e-10)) throw new Error("The frame isn't held: it can still move or turn as a whole. Give it more supports, or fixed ones");
    d = Math.sqrt(d); K[j * nf + j] = d;
    for (let i = j + 1; i < nf; i++) { let v = K[i * nf + j]; const ri = i * nf, rj = j * nf; for (let m = 0; m < j; m++) v -= K[ri + m] * K[rj + m]; K[ri + j] = v / d; }
  }
  const y = new Float64Array(nf);
  for (let i = 0; i < n; i++) if (map[i] >= 0) y[map[i]] = F[i];
  for (let i = 0; i < nf; i++) { let v = y[i]; for (let m = 0; m < i; m++) v -= K[i * nf + m] * y[m]; y[i] = v / K[i * nf + i]; }
  for (let i = nf - 1; i >= 0; i--) { let v = y[i]; for (let m = i + 1; m < nf; m++) v -= K[m * nf + i] * y[m]; y[i] = v / K[i * nf + i]; }
  const u = new Float64Array(n);
  for (let i = 0; i < n; i++) if (map[i] >= 0) u[i] = y[map[i]];
  const forces = keep.map(({ kT, dof }) => { const f = new Float64Array(12); for (let i = 0; i < 12; i++) { let v = 0; for (let j = 0; j < 12; j++) v += kT[i * 12 + j] * u[dof[j]]; f[i] = v; } return f; });
  return { u, forces };
}

// ---- loads: kept per document, on members by their lines (so they survive a rebuild)
const loadsOf = async () => ((await physcad.storage.get("loads")) || []).filter((l) => l && l.keys);
const DIRS = { down: [0, 0, -1], up: [0, 0, 1], "+x": [1, 0, 0], "-x": [-1, 0, 0], "+y": [0, 1, 0], "-y": [0, -1, 0] };
// Where a point load goes: the picked spots (a sketch point: exactly there; a face of a member:
// its middle; an edge: its middle; or point: [x, y, z] given), each brought onto the centre line of
// the member it is on (the picked body's, else the nearest member's).
async function loadPoints(p) {
  const doc = await cmd("document.get"), recs = [];
  for (const f of await liveFrames(doc)) for (const r of f.members) if (r.s) recs.push(r);
  if (!recs.length) throw new Error("No members here: build a frame first");
  const spots = [];
  if (p.point) spots.push({ P: p.point.map(Number), body: (p.bodies || [])[0] || null });
  else {
    const sel = ((await cmd("selection.get")) || {}).selection || [], bodies = new Map(), sketches = new Map();
    const body = async (id) => { if (!bodies.has(id)) bodies.set(id, await cmd("inspect.body", { body: id })); return bodies.get(id); };
    for (const it of sel) {
      if (!it) continue;
      try {
        const given = [it.point, it.at, it.position, it.p, it.world, it.xyz].find((q) => Array.isArray(q) && q.length === 3 && q.every((v) => typeof v === "number"));
        const skId = it.sketch || (it.type === "feature" && it.id) || null;
        if (given) spots.push({ P: given, body: it.body || null });
        else if (skId && !it.region) {
          // a sketch point however the pick names it; a line's end; or (the whole sketch picked) every point in it
          const names = [it.entity, it.id, it.point, it.vertex, it.key].filter((q) => typeof q === "string" && q !== skId);
          if (!sketches.has(skId)) sketches.set(skId, await cmd("sketch.get", { sketch: skId }));
          const sk = sketches.get(skId), f = sk.frame, yd = cross(f.normal, f.xDir), W = (q) => lin(f.origin, f.xDir, q[0], yd, q[1]);
          const ents = sk.entities || [], pos = (e) => e && (e.p || e.at || e.c), isPt = (e) => e.kind === "point" && pos(e);
          let found = 0;
          for (const nm of names) {
            const [base, end] = String(nm).split(/[:.#\/]/), e = ents.find((q) => q.id === nm) || ents.find((q) => q.id === base);
            if (!e) continue;
            const q = isPt(e) ? pos(e) : e.kind === "line" && end && Array.isArray(e[end]) ? e[end] : null;
            if (q) { spots.push({ P: W(q), body: null }); found++; }
          }
          if (!found && (!names.length || !ents.some((q) => names.includes(q.id)))) for (const e of ents.filter(isPt)) spots.push({ P: W(pos(e)), body: null });
        } else if (it.body && it.face) { const fc = ((await body(it.body)).faces || []).find((q) => q.name === it.face); if (fc && fc.centroid) spots.push({ P: fc.centroid, body: it.body }); }
        else if (it.body && it.edge) { const e = ((await body(it.body)).edges || []).find((q) => q.key === it.edge); if (e && (e.midpoint || e.endpoints)) spots.push({ P: e.midpoint || mul(add(e.endpoints[0], e.endpoints[1]), 0.5), body: it.body }); }
      } catch (x) { /* that pick is left out */ }
    }
  }
  if (!spots.length) {
    let got = ""; try { const sel = ((await cmd("selection.get")) || {}).selection || []; got = sel.length ? ` (picked now: ${sel.slice(0, 3).map((it) => JSON.stringify(it)).join(" ").slice(0, 220)})` : " (nothing is picked now)"; } catch (x) { /* just the hint */ }
    throw new Error(`Pick where the load goes first: a sketch point on the member (exactly there), or a face or edge of the member (its middle)${p.point ? "" : got}`);
  }
  const out = [];
  for (const s of spots) {
    let best = null;
    const own = s.body && recs.some((q) => q.b === s.body);
    for (const r of recs) {
      if (own && r.b !== s.body) continue;
      const [A, B] = r.s.v, u = unit(sub(B, A)), L = len(sub(B, A)), t = Math.max(0, Math.min(L, dot(sub(s.P, A), u))), Q = add(A, mul(u, t)), d = len(sub(Q, s.P));
      if (!best || d < best.d) best = { r, t, Q, d, L };
    }
    if (!best || (!own && best.d > Math.max(best.r.W || 0, best.r.H || 0) + 5)) throw new Error("A picked point isn't on a member: put the sketch point on the member's line or surface");
    out.push({ k: lineKey(best.r.s.v[0], best.r.s.v[1]), at: best.Q.map((v) => rnd(v, 2)), t: best.t, r: best.r });
  }
  return { doc, pts: out };
}
async function addLoad(p) {
  if (p.how === "point") {
    const N = Number(p.newton) > 0 ? Number(p.newton) : (Number(p.kg) || 0) * 9.81, dir = DIRS[p.dir] || DIRS.down;
    if (!(N > 0)) throw new Error("Give the load in kg (or newton)");
    const { doc, pts } = await loadPoints(p), all = await loadsOf();
    const where = pts.length === 1 ? `at ${lenShort(pts[0].t)} ${INCH ? "in" : "mm"} along ${pts[0].r.lab} L${lenShort(pts[0].r.len)}` : `shared between ${pts.length} points`;
    const label = `${Number(p.newton) > 0 ? `${num(N)} N` : INCH ? `${num(Number(p.kg) * LB)} lb` : `${num(Number(p.kg))} kg`} ${p.dir && DIRS[p.dir] ? p.dir : "down"}, ${where}`;
    all.push({ id: uid(), doc: doc.name, file: doc.file || null, keys: [...new Set(pts.map((q) => q.k))], how: "point", pts: pts.map((q) => ({ k: q.k, at: q.at })), F: mul(dir, N), label });
    while (all.length > 300) all.shift();
    await physcad.storage.set("loads", all);
    return { added: label, loads: (await listLoads()).loads };
  }
  const { doc, picked, members } = await pickedMembers(p);
  if (!members.length) throw new Error(picked ? "The picked bodies aren't members of a weldment built with this version" : "Pick the members the load is on first: click their bodies");
  const N = Number(p.newton) > 0 ? Number(p.newton) : (Number(p.kg) || 0) * 9.81, dir = DIRS[p.dir] || DIRS.down, how = p.how === "middle" ? "middle" : "spread";
  if (!(N > 0)) throw new Error("Give the load in kg (or newton)");
  const all = await loadsOf(), keys = [...new Set(members.map(({ r }) => lineKey(r.s.v[0], r.s.v[1])))];
  const label = `${Number(p.newton) > 0 ? `${num(N)} N` : INCH ? `${num(Number(p.kg) * LB)} lb` : `${num(Number(p.kg))} kg`} ${p.dir && DIRS[p.dir] ? p.dir : "down"}, ${how === "middle" ? `at the middle of ${keys.length} member${keys.length === 1 ? "" : "s"}` : `spread along ${keys.length} member${keys.length === 1 ? "" : "s"}`}`;
  all.push({ id: uid(), doc: doc.name, file: doc.file || null, keys, how, F: mul(dir, N), label });
  while (all.length > 300) all.shift();
  await physcad.storage.set("loads", all);
  return { added: label, loads: (await listLoads()).loads };
}
async function listLoads() {
  const doc = await cmd("document.get"), live = new Set();
  for (const f of await liveFrames(doc)) for (const r of f.members) if (r.s) live.add(lineKey(r.s.v[0], r.s.v[1]));
  return { loads: (await loadsOf()).filter((l) => sameDoc(l, doc) && l.keys.some((k) => live.has(k))).map((l) => ({ id: l.id, label: l.label })) };
}
async function removeLoad(p) {
  const doc = await cmd("document.get"), all = await loadsOf();
  await physcad.storage.set("loads", all.filter((l) => !(sameDoc(l, doc) && (p.all || l.id === p.id))));
  return listLoads();
}

// Work the open document's weldments out as one frame.
async function analyse(p) {
  const doc = await cmd("document.get"), list = await currentList();
  const partOf = new Map(list.rows.map((r) => [`${r.mat}|${r.key}`, r.part]));
  const recs = []; for (const f of await liveFrames(doc)) for (const r of f.members) if (r.s) recs.push(r);
  if (!recs.length) throw new Error("No members to work out: build a frame with this version first");
  const props = new Map(), warnings = [];
  const M = recs.map((r) => {
    const [A, B, x, y] = r.s.v, key = JSON.stringify(r.s.p);
    if (!props.has(key)) props.set(key, sectionProps(makeProfile(r.s.p)));
    const mt = { ...(STRUCT[r.mat] || STRUCT.Steel) }, yk = Object.keys(MATERIALS).find((q) => MATERIALS[q].name === r.mat);
    if (p.yields && Number(p.yields[yk]) > 0) mt.yield = Number(p.yields[yk]);
    return { r, A, B, x, y, L: len(sub(B, A)), u: unit(sub(B, A)), sp: props.get(key), mt, key: lineKey(A, B), part: partOf.get(`${r.mat}|${r.key}`) || "?" };
  }).filter((m) => m.L > 1);
  const loads = (await loadsOf()).filter((l) => sameDoc(l, doc));
  // nodes: member ends, where another member's end lands on a member, the middle of a member with a load there; then even pieces
  const nodes = [], nodeAt = (P) => { let i = nodes.findIndex((q) => len(sub(q, P)) < 0.5); if (i < 0) { nodes.push(P); i = nodes.length - 1; } return i; };
  const per = Math.max(2, Math.min(8, 2 * Math.floor(240 / M.length / 2))), els = [];
  M.forEach((m, mi) => {
    const cuts = [0, m.L];
    for (const o of M) if (o !== m) for (const P of [o.A, o.B]) { const t = dot(sub(P, m.A), m.u); if (t > 1 && t < m.L - 1 && len(sub(add(m.A, mul(m.u, t)), P)) < 0.5) cuts.push(t); }
    if (loads.some((l) => l.how === "middle" && l.keys.includes(m.key))) cuts.push(m.L / 2);
    for (const l of loads) if (l.how === "point") for (const q of l.pts || []) if (q.k === m.key) { const t = dot(sub(q.at, m.A), m.u); if (t > 1 && t < m.L - 1) cuts.push(t); }
    cuts.sort((a, b) => a - b);
    const ts = [0];
    for (let i = 1; i < cuts.length; i++) { const d = cuts[i] - cuts[i - 1]; if (d < 0.5) continue; const k = Math.max(1, Math.round(d / (m.L / per))); for (let j = 1; j <= k; j++) ts.push(cuts[i - 1] + (d * j) / k); }
    m.els = [];
    for (let i = 1; i < ts.length; i++) { const n1 = nodeAt(add(m.A, mul(m.u, ts[i - 1]))), n2 = nodeAt(add(m.A, mul(m.u, ts[i]))); if (n1 === n2) continue; m.els.push(els.length); els.push({ n1, n2, e2: m.x, e3: m.y, E: m.mt.E, G: m.mt.E / (2 * (1 + m.mt.nu)), A: m.sp.A, I2: m.sp.I2, I3: m.sp.I3, J: m.sp.J, mi, Le: ts[i] - ts[i - 1] }); }
  });
  if (nodes.length * 6 > 2400) throw new Error(`This frame is too big to work out here (${M.length} members)`);
  // supports: the free ends that point down (feet); a frame without any: everything at its lowest level
  const feet = new Set();
  for (const m of M) [m.A, m.B].forEach((P, k) => { if (m.r.j && !m.r.j[k] && (k === 0 ? -m.u[2] : m.u[2]) < -0.5) feet.add(nodeAt(P)); });
  if (!feet.size) { const z0 = Math.min(...nodes.map((q) => q[2])); nodes.forEach((q, i) => { if (q[2] < z0 + 1) feet.add(i); }); warnings.push("No free ends pointing down: held at every joint of its lowest level"); }
  const fixed = new Set(), pinned = p.feet === "pinned";
  for (const i of feet) for (let d = 0; d < (pinned ? 3 : 6); d++) fixed.add(i * 6 + d);
  // loads
  const F = new Float64Array(nodes.length * 6), total = [0, 0, 0], put = (ni, f) => { for (let d = 0; d < 3; d++) { F[ni * 6 + d] += f[d]; total[d] += f[d]; } };
  if (p.selfWeight !== false) for (const e of els) { const w = ((M[e.mi].r.kgm || 0) * 9.81) / 1000 * e.Le; put(e.n1, [0, 0, -w / 2]); put(e.n2, [0, 0, -w / 2]); }
  const used = [], loadAt = []; // loadAt: where the loads push, for the picture
  for (const l of loads) {
    const ms = M.filter((m) => l.keys.includes(m.key)); if (!ms.length) continue;
    used.push(l.label);
    if (l.how === "point") { const on = (l.pts || []).map((q) => ({ q, m: M.find((mm) => mm.key === q.k) })).filter((z) => z.m); for (const { q, m } of on) { const P = add(m.A, mul(m.u, Math.max(0, Math.min(m.L, dot(sub(q.at, m.A), m.u))))); loadAt.push({ P, F: mul(l.F, 1 / on.length) }); put(nodeAt(P), mul(l.F, 1 / on.length)); } }
    else if (l.how === "middle") for (const m of ms) { const P = add(m.A, mul(m.u, m.L / 2)); loadAt.push({ P, F: mul(l.F, 1 / ms.length) }); put(nodeAt(P), mul(l.F, 1 / ms.length)); }
    else { const Lt = ms.reduce((a, m) => a + m.L, 0); for (const m of ms) { loadAt.push({ P: add(m.A, mul(m.u, m.L / 2)), F: mul(l.F, m.L / Lt), spread: [m.A, m.B] }); for (const ei of m.els) { const e = els[ei], f = mul(l.F, e.Le / Lt / 2); put(e.n1, f); put(e.n2, f); } } }
  }
  if (len(total) < 1e-6) throw new Error("Nothing loads the frame: tick its own weight, or add a load");
  const sol = solveFrame(nodes, els, fixed, F);
  // what each member takes
  const out = M.map((m) => {
    let stress = 0, Nmax = 0, Nmin = 0, Mmax = 0;
    for (const ei of m.els) { const f = sol.forces[ei];
      for (const [n, m2, m3] of [[-f[0], f[4], f[5]], [f[6], f[10], f[11]]]) { stress = Math.max(stress, Math.abs(n) / m.sp.A + (Math.abs(m3) * m.sp.c2) / m.sp.I2 + (Math.abs(m2) * m.sp.c3) / m.sp.I3); Nmax = Math.max(Nmax, n); Nmin = Math.min(Nmin, n); Mmax = Math.max(Mmax, Math.hypot(m2, m3)); } }
    const ncr = (Math.PI ** 2 * m.mt.E * Math.min(m.sp.I2, m.sp.I3)) / (m.L * m.L);
    m.util = stress / m.mt.yield;
    return { part: m.part, lab: m.r.lab, len: m.r.len, body: m.r.b, stress: rnd(stress, 1), yield: m.mt.yield, sf: stress > 1e-9 ? rnd(m.mt.yield / stress, 2) : null, axial: rnd(Math.abs(Nmin) > Nmax ? Nmin : Nmax, 0), moment: rnd(Mmax / 1000, 1), buckling: Nmin < -1 ? rnd(ncr / -Nmin, 1) : null };
  }).sort((a, b) => (a.sf == null ? 1e9 : a.sf) - (b.sf == null ? 1e9 : b.sf));
  let dmax = 0, dat = 0;
  nodes.forEach((q, i) => { const d = Math.hypot(sol.u[i * 6], sol.u[i * 6 + 1], sol.u[i * 6 + 2]); if (d > dmax) { dmax = d; dat = i; } });
  const size = Math.max(...[0, 1, 2].map((k) => Math.max(...nodes.map((q) => q[k])) - Math.min(...nodes.map((q) => q[k]))));
  const worst = out[0], bk = out.filter((o) => o.buckling != null).sort((a, b) => a.buckling - b.buckling)[0] || null;
  const r2 = (v) => v.map((q) => rnd(q, 2));
  return {
    members: out, nodes: nodes.length, supports: feet.size, feet: pinned ? "pinned" : "fixed", loads: used, selfWeight: p.selfWeight !== false,
    totalLoad: { newton: rnd(len(total), 0), kg: rnd(len(total) / 9.81, 1), vector: total.map((v) => rnd(v, 0)) },
    deflection: { mm: rnd(dmax, 3), at: r2(nodes[dat]), ratio: dmax > 1e-9 ? Math.round(size / dmax) : null },
    minSafety: worst.sf, worst: worst.sf == null ? null : `${worst.part} (${worst.lab} L${worst.len})`, buckling: bk ? { factor: bk.buckling, member: `${bk.part} (${bk.lab} L${bk.len})` } : null,
    segs: els.map((e) => ({ a: r2(nodes[e.n1]), b: r2(nodes[e.n2]), da: [0, 1, 2].map((d) => rnd(sol.u[e.n1 * 6 + d], 4)), db: [0, 1, 2].map((d) => rnd(sol.u[e.n2 * 6 + d], 4)), util: rnd(M[e.mi].util, 3) })),
    feetAt: [...feet].map((i) => r2(nodes[i])), loadAt: loadAt.map((q) => ({ at: r2(q.P), F: q.F.map((v) => rnd(v, 0)), spread: q.spread ? q.spread.map(r2) : null })), warnings,
    note: "Beam theory: rigid joints, members as lines. Stress is axial plus bending against the yield strength; local effects and the welds are not looked at.",
  };
}

// The analysis as a drawing sheet: the frame seen from the front and as an isometric (the model's
// own views), the picture of how it bends, the loads and what holds it, the results, and a table
// of what every member takes. pdf: true saves that sheet as a PDF as well.
async function analysisReport(p) {
  const a = await analyse(p), list = await currentList();
  const sheet = sheetOf(p.size, "A3"), A3 = sheet.big, SW = sheet.SW, SH = sheet.SH, left = 14, right = SW - 14, top = SH - 14, first = top - 9, floor = sheet.floor;
  const x1 = rnd(left + (right - left) * 0.31), x2 = rnd(left + (right - left) * 0.64), half = rnd((first + floor) / 2), pm = rnd(first - (first - floor) * 0.52);
  const fs = A3 ? 2.5 : 2.1, lh = fs * 1.55, r2 = (q) => q.map((v) => rnd(v, 2));
  const shapes = [];
  const T = (at, text, size, anchor) => shapes.push({ kind: "text", at: r2(at), text, size: size || fs, anchor: anchor || "start" });
  const Ln = (q, w, pen, dash) => shapes.push({ kind: "line", a: r2(q), b: r2(w), pen: pen || 0.18, ...(dash ? { dash: true } : {}) });
  const wrap = (text, width, size) => { const n = Math.max(12, Math.floor(width / ((size || fs) * 0.52))), out = []; let cur = ""; for (const w of String(text).split(/\s+/)) { if (cur && (cur + " " + w).length > n) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; } if (cur) out.push(cur); return out; };
  T([left, top - 4], `Analysis: ${list.doc}`, 4);
  T([right, top - 4], `Static beam analysis by the Weldments plugin, ${new Date().toISOString().slice(0, 10)}`, 2.4, "end");
  Ln([left, first], [right, first], 0.35); Ln([x1, first], [x1, floor]); Ln([x2, first], [x2, floor]); Ln([left, half], [x1, half]); Ln([x1, pm], [x2, pm]);
  T([left + 1.5, first - 4], "Isometric", fs); T([left + 1.5, half - 4], "Front", fs);
  // ---- how it bends: as built (dashed) and bent (solid, heavier the harder a piece works)
  {
    const size = Math.max(...[0, 1, 2].map((k) => Math.max(...a.segs.flatMap((g) => [g.a[k], g.b[k]])) - Math.min(...a.segs.flatMap((g) => [g.a[k], g.b[k]]))));
    const ex = a.deflection.mm > 1e-9 ? (0.06 * size) / a.deflection.mm : 1, moved = (P, d) => [P[0] + d[0] * ex, P[1] + d[1] * ex, P[2] + d[2] * ex];
    const pts = a.segs.flatMap((g) => [isoUV(g.a), isoUV(g.b), isoUV(moved(g.a, g.da)), isoUV(moved(g.b, g.db))]);
    const u0 = Math.min(...pts.map((q) => q[0])), u1 = Math.max(...pts.map((q) => q[0])), v0 = Math.min(...pts.map((q) => q[1])), v1 = Math.max(...pts.map((q) => q[1]));
    const box = [x1 + 14, pm + 4 * lh + 6, x2 - 14, first - 16], k = Math.min((box[2] - box[0]) / Math.max(u1 - u0, 1), (box[3] - box[1]) / Math.max(v1 - v0, 1));
    const ox = (box[0] + box[2]) / 2 - ((u0 + u1) / 2) * k, oy = (box[1] + box[3]) / 2 - ((v0 + v1) / 2) * k, S = (P) => { const q = isoUV(P); return [ox + q[0] * k, oy + q[1] * k]; };
    T([x1 + 1.5, first - 4], "How it bends", fs);
    for (const g of a.segs) Ln(S(g.a), S(g.b), 0.13, true);
    for (const g of a.segs) Ln(S(moved(g.a, g.da)), S(moved(g.b, g.db)), g.util >= 1 ? 0.9 : g.util >= 0.5 ? 0.6 : 0.35);
    for (const f of a.feetAt) { const q = S(f); Ln(q, [q[0] - 2, q[1] - 3.2], 0.25); Ln(q, [q[0] + 2, q[1] - 3.2], 0.25); Ln([q[0] - 2.6, q[1] - 3.2], [q[0] + 2.6, q[1] - 3.2], 0.25); }
    for (const l of a.loadAt || []) { // an arrow the way it pushes, its head on the member
      const d0 = isoUV(l.F), dl = Math.hypot(d0[0], d0[1]); if (dl < 1e-9) continue;
      const d = [d0[0] / dl, d0[1] / dl], tip = S(l.at), tail = [tip[0] - d[0] * 10, tip[1] - d[1] * 10], nrm = [-d[1], d[0]];
      Ln(tail, tip, 0.35); for (const sg of [-1, 1]) Ln(tip, [tip[0] - d[0] * 2.4 + nrm[0] * sg * 1.1, tip[1] - d[1] * 2.4 + nrm[1] * sg * 1.1], 0.35);
      if (l.spread) { const q = l.spread.map(S), o = [-d[0] * 1.6, -d[1] * 1.6]; Ln([q[0][0] + o[0], q[0][1] + o[1]], [q[1][0] + o[0], q[1][1] + o[1]], 0.25); }
      const kg = len(l.F) / 9.81;
      T([tail[0] + (d[0] > 0.3 ? -1 : 1), tail[1] + (d[1] < 0 ? 1 : -3)], `${INCH ? `${num(kg * LB)} lb` : `${num(kg)} kg`}${l.spread ? " spread" : ""}`, fs * 0.9, d[0] > 0.3 ? "end" : "start");
    }
    { const q = S(moved(a.deflection.at, [0, 0, 0])); shapes.push({ kind: "circle", c: r2(q), r: 1.1, pen: 0.25 }); }
    wrap(`Dashed: as built. Solid: bent, shown ${ex >= 10 ? Math.round(ex) : ex.toFixed(1)} times too much; a heavier line works harder (heaviest: at or past its yield strength). Arrows: the loads. Triangles: the feet that hold it. Circle: where it moves most.`, x2 - x1 - 4).slice(0, 4).forEach((t, i) => T([x1 + 1.5, pm + 4 * lh - i * lh], t, fs * 0.9));
  }
  // ---- the loads and the results, in words
  {
    const dS = (mm) => (INCH ? `${rnd(mm / IN, 3)} in` : `${mm} mm`), sf = a.minSafety;
    const verdict = sf == null ? "" : sf < 1 ? "It yields: too weak for this load." : sf < 1.5 ? "Very little margin." : sf < 3 ? "Some margin; many frames are built to 2 to 3." : "Plenty of margin.";
    const yl = [...new Set(a.members.map((m) => m.yield))];
    const blocks = [["Loads", [...a.loads.map((l) => `- ${l}`), a.selfWeight ? "- The frame's own weight" : "(The frame's own weight is left out.)", INCH ? `In all: ${num(a.totalLoad.kg * LB)} lb` : `In all: ${a.totalLoad.kg} kg (${a.totalLoad.newton} N)`, `Held by ${a.supports} ${a.feet} ${a.supports === 1 ? "foot" : "feet"}.`]],
      ["Results", [`Largest deflection: ${dS(a.deflection.mm)} at ${a.deflection.at.map((v) => (INCH ? rnd(v / IN, 2) : v)).join(", ")}${a.deflection.ratio ? ` (1/${a.deflection.ratio} of the frame's size).` : "."}`,
        sf == null ? "No stress to speak of." : `Lowest safety factor against yield: ${sf}, in ${a.worst}. ${verdict}`,
        a.buckling ? `Buckling: the member nearest to it, ${a.buckling.member}, carries 1/${a.buckling.factor} of its buckling load${a.buckling.factor < 3 ? ": too close." : "."}` : "",
        `Yield strength used: ${yl.map((v) => (INCH ? `${rnd(v / 6.89476, 1)} ksi` : `${v} MPa`)).join(", ")}.`, ...a.warnings, a.note].filter(Boolean)]];
    let y = pm - 5;
    for (const [head, lines] of blocks) {
      if (y < floor + 3) break;
      T([x1 + 1.5, y], head, fs * 1.15); y -= lh * 1.15;
      for (const ln of lines) for (const t of wrap(ln, x2 - x1 - 4)) { if (y < floor + 2) break; T([x1 + 1.5, y], t); y -= lh; }
      y -= lh * 0.6;
    }
  }
  // ---- what every member takes, weakest first
  {
    const cols = [[`Stress ${INCH ? "ksi" : "MPa"}`, (m) => (INCH ? rnd(m.stress / 6.89476, 2) : m.stress)], ["Safety", (m) => m.sf], [`Force ${INCH ? "lbf" : "N"}`, (m) => (INCH ? rnd(m.axial / 4.44822, 0) : m.axial)], [`Moment ${INCH ? "lbf ft" : "Nm"}`, (m) => (INCH ? rnd(m.moment / 1.35582, 1) : m.moment)], ["Buckling", (m) => m.buckling]];
    const w = right - x2 - 3, cw = w * 0.136, xs = cols.map((c, i) => right - 1.5 - (cols.length - 1 - i) * cw), ts = A3 ? 2.4 : 2;
    let y = first - 4;
    T([x2 + 1.5, y], "Members, weakest first", fs); y -= lh * 1.4;
    T([x2 + 1.5, y], "Member", ts); cols.forEach((c, i) => T([xs[i], y], c[0], ts * 0.92, "end")); y -= 1.4; Ln([x2 + 1.5, y], [right - 1.5, y]); y -= ts * 1.5;
    const pitch = ts * 1.62, fit = Math.max(1, Math.floor((y - floor - 3 * lh) / pitch)), rows = a.members.slice(0, fit);
    for (const m of rows) { T([x2 + 1.5, y], `${m.part}  ${m.lab} L${lenShort(m.len)}`.slice(0, A3 ? 34 : 26), ts); cols.forEach((c, i) => { const v = c[1](m); T([xs[i], y], v == null ? "-" : String(v), ts, "end"); }); y -= pitch; }
    if (a.members.length > rows.length) { T([x2 + 1.5, y], `and ${a.members.length - rows.length} more, all with more margin`, ts); y -= pitch; }
    wrap("Force: along the member, minus is compression. Moment: its largest bending moment. Buckling: how many times its load it would take to buckle (below 3 is too close).", w, ts).forEach((t, i) => T([x2 + 1.5, y - 1 - i * ts * 1.5], t, ts * 0.92));
  }
  const bodies = [...list.rows.flatMap((r) => r.bodies), ...(list.plates || []).flatMap((c) => c.bodies)];
  const d = await cmd("drawing.create", { bodies, template: "single", dimensions: "none", size: sheet.name, orientation: "landscape", name: `Analysis: ${list.doc}`, open: p.open !== false });
  const id = d && (d.id || (d.drawing && d.drawing.id));
  const failed = [];
  // the two views of the model, each fitted in its box
  const fitIn = (uv, box) => { const u0 = Math.min(...uv.map((q) => q[0])), u1 = Math.max(...uv.map((q) => q[0])), v0 = Math.min(...uv.map((q) => q[1])), v1 = Math.max(...uv.map((q) => q[1])); return { scale: rnd(Math.min((box[2] - box[0] - 16) / Math.max(u1 - u0, 1), (box[3] - box[1] - 22) / Math.max(v1 - v0, 1)), 5), at: [rnd((box[0] + box[2]) / 2), rnd((box[1] + box[3]) / 2 - 2)] }; };
  const P3 = list.marks.flatMap((m) => m.pts), fr = fitIn(P3.map((q) => [q[0], q[2]]), [left, floor, x1, half]), is = fitIn(P3.map(isoUV), [left, half, x1, first]);
  try { await cmd("drawing.update", { id, scale: fr.scale, title: { title: `Analysis ${list.doc}` }, views: [{ id: "v-front", at: fr.at, scale: fr.scale }] }); } catch (x) { failed.push(`Front view: ${x && x.message ? x.message : x}`); }
  try { await cmd("drawing.addView", { id, from: "iso", at: is.at, scale: is.scale }); } catch (x) { failed.push(`Isometric view: ${x && x.message ? x.message : x}`); }
  await cmd("drawing.addShape", { id, shapes });
  let saved = null;
  if (p.pdf) { try { const e = await cmd("drawing.export", { id, format: "pdf", ...(p.path ? { path: p.path } : {}) }); saved = (e && (e.path || e.saved || (e.files && e.files[0]))) || true; } catch (x) { failed.push(`PDF: ${x && x.message ? x.message : x}`); } }
  await toast(`Analysis sheet made${saved ? " and saved as PDF" : ""}`, failed.length ? "error" : "success");
  return { made: [id], failed, saved, minSafety: a.minSafety, deflection: a.deflection };
}

// ---------------------------------------------------------------- commands
if (typeof physcad !== "undefined") {
  // every command first reads how things are to be written (mm or inches)
  const register = (c) => physcad.commands.register({ ...c, run: async (p) => { await loadUnits(); return c.run(p); } });
  const obj = (properties) => ({ type: "object", properties });
  const N = { type: "number" }, S = { type: "string" }, B = { type: "boolean" };
  register({
    id: "build", title: "Build frame",
    description: "Build frame members along the picked sketch lines / straight body edges. type: shs|rhs|chs|angle|flat|round|square with w, h, d, t (mm) as the type needs; beams ipe|hea|heb|ipn|upn with h, w (flange width), t (web), f (flange thickness); tslot (aluminium construction profile) with w, h; joint: mitre|butt (at a corner only one pair of members is mitred, the rest butt against it); maxMitre: the steepest cut the saw makes, degrees from square (default 45; corners that need more are butted); gap: weld gap in mm left at every joint (default 0); fit: true notches members that butt against a round tube so they fit round it; joinLines: false keeps lines that carry on from each other as separate pieces (default: one member); footCut: level (default) | plumb | none: how the free end of a sloped member is cut; priority: frame (legs butt under the frame) | legs (legs run through) | equal; rotation (degrees about each line); alignX / alignY: -1|0|1 (which side of the section sits on the line); material: steel|stainless|aluminium. Long frames answer {more: true}: run again with resume: true.",
    params: obj({ type: S, w: N, h: N, d: N, t: N, f: N, radii: B, joint: S, priority: S, maxMitre: N, gap: N, fit: B, joinLines: B, footCut: S, rotation: N, alignX: N, alignY: N, material: S, component: B, resume: B, dryRun: B, lines: { type: "array" }, sketches: { type: "array" } }),
    run: (p) => build(p || {}),
  });
  register({ id: "catalog", title: "Profile catalogue", description: "The built-in profile types and sizes.", run: async () => ({ catalog: CATALOG, materials: Object.entries(MATERIALS).map(([id, m]) => ({ id, name: m.name })) }) });
  register({ id: "picked", title: "Picked lines", description: "How many usable lines are picked. all: true first picks every sketch of the document that has lines to build on (not the plugin's own profile sketches), ready for build.", params: obj({ all: B }), run: async (p) => { let sketches; if (p && p.all) sketches = await pickAllSketches(); const r = await readLines({}); let members = 0; try { members = (await pickedMembers({})).members.length; } catch (e) { /* none */ } return { lines: r.lines.length, ignored: r.ignored, members, ...(sketches === undefined ? {} : { sketches }) }; } });
  register({ id: "cutList", title: "Cut list", description: "The cut list of the weldment members in this document: rows, totals, plates, the weld length (an estimate) and csv. stock (bar length, mm) with kerf (mm per cut) adds which bars to buy and what to cut from each; prices: {steel, stainless, aluminium} per kg adds the cost.", params: obj({ stock: N, kerf: N, prices: { type: "object" } }), run: async (p) => { const l = await currentList(p); return { ...l, csv: csvOf(l) }; } });
  register({
    id: "saveCutList", title: "Save cut list (PDF)", description: "Save the cut list as a PDF (format: pdf, the default; size: A4 (default) | A3 | A2 | ANSI A (letter) | ANSI B (tabloid)) or as a CSV file (format: csv): the pieces, the totals, plates, and with stock / kerf / prices the bar plan and the cost. folder: a folder the person chose for this plugin: saved straight into it (the answer has its path); without: a dialog asks where.",
    params: obj({ stock: N, kerf: N, prices: { type: "object" }, format: S, size: S, folder: S }),
    run: async (p) => { p = p || {}; const l = await currentList(p), csv = p.format === "csv"; return saveOut(`${l.doc} cut list.${csv ? "csv" : "pdf"}`, csv ? csvOf(l) : pdfOf(l, p.size), p.folder); },
  });
  register({
    id: "saveCutSheet", title: "Save cut sheet (HTML)", description: "Save a printable cut sheet: the cut list and a dimensioned sketch of every different piece with its saw angles. folder: as for saveCutList.",
    params: obj({ folder: S }),
    run: async (p) => { const l = await currentList(); return saveOut(`${l.doc} cut sheet.html`, sheetHtml(l), (p || {}).folder); },
  });
  register({ id: "drawings", title: "Make drawings", description: "Cut sheets as PhysCAD drawings: several pieces per sheet, each with its number, quantity, length and saw angles. size: A4 (default), A3, A2, ANSI A or ANSI B. iso: true puts an isometric view of the whole weldment on the first sheet, with a balloon on every part carrying its cut list number; welds: true adds a weld symbol (fillet, all round) at up to twelve joints of it. perPart: true makes one three-view drawing per piece instead (max: how many at most, default 30).", params: obj({ size: { type: "string" }, perPart: { type: "boolean" }, iso: { type: "boolean" }, welds: { type: "boolean" }, open: { type: "boolean" }, max: N }), run: (p) => makeDrawings(p || {}) });
  register({
    id: "caps", title: "Add end caps",
    description: "Put a plate on the end of the picked members (pick their bodies; or bodies: [ids]). mode: flush (the section's own outline) | extended (plateW x plateH mm, corner: corner radius); thickness (mm); centreHole: its diameter; fourHoles: their diameter, with spacingX and spacingY (hole centre to centre, mm); end: free (ends not joined to anything, the default) | lower | upper | both. legs: true takes every leg in the document (standing members with a free lower end) instead of the picked ones. height: extend (the plate is added on the end, the default) | keep (the member is shortened by the plate's thickness, so the overall size stays as drawn; the weldment is rebuilt).",
    params: obj({ legs: B, height: S, mode: S, thickness: N, plateW: N, plateH: N, corner: N, centreHole: N, fourHoles: N, spacingX: N, spacingY: N, end: S, bodies: { type: "array" } }),
    run: (p) => addCaps(p || {}),
  });
  register({ id: "gusset", title: "Add gusset", description: "A triangular plate in a corner. Best: pick the two flat faces it sits on, one on each member (or faces: [{body, face}, {body, face}]): it goes in the corner between exactly those. Or pick the two members (their bodies; or bodies: [two ids]): a mm along the first, b along the second (default a), thickness, relief: how much of the inner corner is cut off (room for the weld). sides: one (the default: where a member carries on past the corner, only on its longer part) | both (a gusset on each side of such a member).", params: obj({ faces: { type: "array" }, sides: S, a: N, b: N, thickness: N, relief: N, bodies: { type: "array" } }), run: (p) => addGussets(p || {}) });
  register({ id: "brackets", title: "Stair brackets", description: "A level piece of angle on the inside of each of the two picked stringers (or bodies: [two ids]) at every step, to carry a wooden tread: riser (the step height: a bracket pair every that much down from the top; the lowest step takes what is left) or steps (how many equal rises the stair has), length of each bracket, the angle's legs w (across, under the tread) and h (up, against the stringer) and thickness t, board: the tread's thickness (its top comes at the step's height).", params: obj({ riser: N, steps: N, length: N, w: N, h: N, t: N, board: N, bodies: { type: "array" } }), run: (p) => addBrackets(p || {}) });
  register({ id: "holes", title: "Drill holes", description: "Holes through the picked members (or bodies: [ids]): diameter; a row along each: first (mm from the end), spacing, count (0: as many as fit), from: start | end | middle (the row centred), across: W | H (through which side of the section). cross: true instead drills one hole where the two picked members' lines cross, square to both (through whichever of them is there: a butted member stops short of it). The holes are kept with the weldment and drilled again when it is rebuilt.", params: obj({ diameter: N, first: N, spacing: N, count: N, from: S, across: S, cross: B, bodies: { type: "array" } }), run: (p) => addHoles(p || {}) });
  register({ id: "holesClear", title: "Forget holes", description: "Forget a weldment's holes (id from frames, or name): they come off at its next rebuild.", params: obj({ id: S, name: S }), run: (p) => clearHoles(p || {}) });
  register({ id: "feet", title: "Add castors or feet", description: "A stand-in model of a castor (kind: castor, size: wheel diameter 50 | 75 | 100 | 125 | 160 | 200) or a levelling foot (kind: foot, size: 8 | 10 | 12 | 16 for M8…M16) under the free end of every picked upright; under its end cap when it has one. legs: true takes every leg in the document instead of the picked ones. plate: true first makes a matching mounting plate on each leg that has none (a castor: its own plate size and hole pattern; a foot: the section's size with a hole for the stud), thickness mm thick (default 6), corner: its corner radius. height: extend (added below, the default) | keep (the leg is shortened by the castor's or foot's height, so the top stays as high as drawn; the weldment is rebuilt).", params: obj({ legs: B, plate: B, thickness: N, corner: N, height: S, kind: S, size: N, bodies: { type: "array" } }), run: (p) => addFeet(p || {}) });
  register({ id: "castors", title: "Castor sizes", description: "The castor and foot sizes, with each castor's plate and hole pattern (typical values).", run: async () => ({ castors: Object.entries(CASTORS).map(([size, c]) => ({ size: Number(size), plate: c.plate, holes: c.holes, height: c.h })), feet: Object.entries(FEET).map(([size, f]) => ({ size: Number(size), base: f.base, stud: f.stud })) }) });
  register({ id: "loadAdd", title: "Add a load", description: "A load on the picked members (or bodies: [ids]), kept for the analysis: kg (or newton), dir: down | up | +x | -x | +y | -y, how: spread (shared out along the members by their length) | middle (shared equally between the members' middles) | point (at the picked spots, shared equally: a sketch point on a member is exactly there, a picked face or edge of a member is its middle; or point: [x, y, z]; each is brought onto its member's centre line).", params: obj({ kg: N, newton: N, dir: S, how: S, bodies: { type: "array" }, point: { type: "array" } }), run: (p) => addLoad(p || {}) });
  register({ id: "analysisReport", title: "Analysis sheet", description: "The analysis as a drawing sheet: the frame from the front and as an isometric, the picture of how it bends with the loads and feet, the loads and results in words, and a table of what every member takes. feet, selfWeight, yields as analyse; size: A3 (default) | A4 | A2 | ANSI A | ANSI B; pdf: true also saves it as a PDF (path, or a dialog); open: false leaves the drawings workspace closed.", params: obj({ feet: S, selfWeight: B, yields: { type: "object" }, size: S, pdf: B, path: S, open: B }), run: (p) => analysisReport(p || {}) });
  register({ id: "loadList", title: "Loads", description: "The loads kept for this document's analysis.", run: () => listLoads() });
  register({ id: "loadRemove", title: "Remove a load", description: "Remove a load (id from loadList), or all: true.", params: obj({ id: S, all: B }), run: (p) => removeLoad(p || {}) });
  register({ id: "analyse", title: "Work the frame out", description: "A static beam analysis of the document's weldments as one frame with rigid joints. feet: fixed | pinned (the free ends that point down are the supports); selfWeight: false leaves the members' own weight out; yields: {steel, stainless, aluminium} MPa (default 235, 205, 160). Answers: the largest deflection, and per member its stress, safety factor against yield, axial force (N, minus is compression), bending moment (Nm) and buckling factor; the weakest member; the frame's pieces with their movement, for drawing.", params: obj({ feet: S, selfWeight: B, yields: { type: "object" } }), run: (p) => analyse(p || {}) });
  register({ id: "capList", title: "End caps in this document", description: "The sets of end caps made in the open document.", run: () => listCaps() });
  register({ id: "capRemove", title: "Delete end caps", description: "Delete a set of end caps. id (from capList) or name.", params: obj({ id: S, name: S }), run: (p) => removeCaps(p || {}) });
  register({ id: "capDxf", title: "Save end cap DXF", description: "Save a set of end caps' flat outline with its holes as a DXF (R12, mm) for plasma or laser cutting. id (from capList) or name; text: true answers the DXF as text instead of saving it.", params: obj({ id: S, name: S, text: B }), run: (p) => saveCapDxf(p || {}) });
  register({ id: "frames", title: "Weldments in this document", description: "The weldments built in the open document: id, name, profile, how many members, and the settings each was built with.", run: () => listFrames() });
  register({ id: "turn", title: "Turn member", description: "Turn members about their own line in quarter turns (a beam's leg with its web the other way), leaving the rest of the weldment as it is. The picked members (or bodies: [ids], or the members on the picked sketch lines); by: quarter turns to add (default 1; 4 is back where it was). The turn is kept with the weldment and survives Rebuild; a member that was turned is butted against its neighbours, not mitred. reset: true takes all turns off the picked members' weldments (or the one given by id / name).", params: obj({ bodies: { type: "array" }, by: N, reset: B, id: S, name: S }), run: (p) => turnMembers(p || {}) });
  register({ id: "remove", title: "Delete weldment", description: "Delete a weldment: its members, their features and its component. id (from frames) or name.", params: obj({ id: S, name: S }), run: (p) => removeFrame(p || {}) });
  register({
    id: "update", title: "Rebuild weldment",
    description: "Build a weldment again from the lines it was built on, after its sketch changed. id (from frames) or name; any of build's settings (type, w, h, d, t, radii, joint, priority, maxMitre, gap, fit, rotation, alignX, alignY, material) to change them. Work done on its members by hand (holes, cuts) is lost. Long frames answer {more: true}: run build {resume: true} until it doesn't.",
    params: obj({ id: S, name: S, type: S, w: N, h: N, d: N, t: N, f: N, radii: B, joint: S, priority: S, maxMitre: N, gap: N, fit: B, joinLines: B, footCut: S, rotation: N, alignX: N, alignY: N, material: S }),
    run: (p) => updateFrame(p || {}),
  });
  // (a panel's frame only ever grows: to fold the panel down it is closed and opened again, as a new short one)
  register({ id: "units", title: "Units", description: "How names, cut lists, sheets and drawings are written: inch: true for inches and pounds, false (the default) for mm and kg. The model itself is not changed. Without inch: answers the setting.", params: obj({ inch: B }), run: async (p) => { if (p && typeof p.inch === "boolean") { await physcad.storage.set("units", { inch: p.inch }); INCH = p.inch; } return { inch: INCH }; } });
  register({ id: "refold", title: "Fold the panel", description: "Close the panel and open it again (its frame can only be made shorter that way).", run: async () => { await physcad.ui.closePanel("panel"); await physcad.ui.openPanel("panel"); return true; } });
  register({ id: "open", title: "Weldments", description: "Open the Weldments panel.", run: () => physcad.ui.openPanel("panel") });
  physcad.ui.addToolbarButton({ command: "open", tip: "Weldments" });
}
if (typeof module !== "undefined") module.exports = { wire: WIRE, frac, setInch: (v) => { INCH = !!v; }, sectionProps, beamK, solveFrame, analysisReport, addLoad, analyse, STRUCT, nestBars, addGussets, addHoles, addFeet, quickTable, addCaps, listCaps, removeCaps, saveCapDxf, capDxf, capSpec, CATALOG, makeProfile, planFrame, splitCrossings, build, turnMembers, listFrames, removeFrame, updateFrame, axisAngle, envelope, currentList, csvOf, pdfOf, sheetHtml, makeDrawings, rowsOf };
