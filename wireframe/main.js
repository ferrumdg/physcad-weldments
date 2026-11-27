// Wireframe for PhysCAD: 3D wireframes out of ordinary sketches. PhysCAD sketches are flat, so a
// frame in space is several sketches on several planes; this plugin works out the planes and makes
// the sketches (on origin planes at an offset: no construction planes needed), so a table or a
// box is a few clicks. The result is plain sketch lines: editable, and what Weldments builds on.
// One file, no imports (PhysCAD plugin rule). All lengths mm.
"use strict";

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
  truss: { name: "Roof truss", fields: [["w", "Span (X)", 3000], ["h", "Height", 800], ["n", "Panels (even)", 4]], lines(p) {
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
  await physcad.ui.toast(`${name}: ${lines.length} line${lines.length === 1 ? "" : "s"} in ${made.length} sketch${made.length === 1 ? "" : "es"}${old ? " (redrawn)" : ""}`, "success");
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
  await physcad.ui.toast(`${w.name} deleted`, "success");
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
  reg("shape", "Frame from sizes", "A ready-made wireframe from its sizes. type: table | shelf | grid (flat frame with cross members) | gate | trestle | stairs | truss; its sizes as the shapes command lists them (stairs: riser is the step height, every step but the lowest; 0: n equal steps); at: [x, y, z] where its corner goes (default the origin).", { type: S, at: A, w: N, d: N, h: N, n: N, s: N, l: N, z: N, riser: N, gap: N, tie: N, stretcher: N, lean: N, legs: S, sides: S, diag: S, cross: S, bottom: B, brace: B }, shape);
  physcad.commands.register({ id: "shapes", title: "Ready-made frames", description: "The ready-made frames and the sizes each takes.", run: async () => ({ shapes: Object.entries(SHAPES).map(([type, s]) => ({ type, name: s.name, fields: s.fields.map(([id, label, def, tip]) => ({ id, label, def, tip: tip || "" })), selects: (s.selects || []).map(([id, label, options, tip, sets]) => ({ id, label, options, tip: tip || "", sets: sets || "" })), checks: (s.checks || []).map(([id, label, def]) => ({ id, label, def })) })) }) });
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
  // (a panel's frame only ever grows: to fold the panel down it is closed and opened again, as a new short one)
  physcad.commands.register({ id: "refold", title: "Fold the panel", description: "Close the panel and open it again (its frame can only be made shorter that way).", run: async () => { await physcad.ui.closePanel("panel"); await physcad.ui.openPanel("panel"); return true; } });
  physcad.commands.register({ id: "open", title: "Wireframe", description: "Open the Wireframe panel.", run: () => physcad.ui.openPanel("panel") });
  physcad.ui.addToolbarButton({ command: "open", tip: "Wireframe" });
}
if (typeof module !== "undefined") module.exports = { assignPlanes, cleanLines, nodesOf, placeOn, ordered, tableLines, FRAMES, SHAPES, shapeLines, braceOf, braceAllOf, divideOf, mirrorOf, repeatOf, checkLines };
