// The Wireframe panel: sets up each tool and runs the plugin's commands.
const $ = (id) => document.getElementById(id);
const status = (text, err) => { $("status").textContent = text || ""; $("status").classList.toggle("err", !!err); remeasure(); };
const run = (id, args) => physcad.commands.run(id, args || {});
const val = (id) => Number($(id).value);

// PhysCAD makes a panel's frame as tall as its content and its side column doesn't scroll, so the
// panel sizes itself: it lets itself grow to its content, sees how much of that the window really
// shows, and keeps to that (scrolling inside). Measured again whenever its content or the window changes.
let cap = 520, roomTimer = 0, lastOuter = 0, room = 0, limit = 4000; // room: how much of the frame shows, when it is cut off (0: all of it shows); limit: the height kept to now
const outerH = () => { const h = window.outerHeight || (window.screen && window.screen.availHeight) || 900; return h > 200 ? h : 900; };
const setMax = (v) => { limit = Math.max(160, Math.floor(v)); document.documentElement.style.setProperty("--maxh", `${limit}px`); };
const topOf = () => { const s = $("scroll"); return s ? s.offsetTop : 0; };
// Lets the panel grow once, to find out how much room there is. Only ever called for something that
// happened (a section opened or closed, the window changed), never for the panel's own change of
// height: growing again every time everything fits made the panel jump up and down on a small screen.
function remeasure() {
  cap = Math.round(outerH() * 0.6);
  setMax(4000);
  clearTimeout(roomTimer);
  roomTimer = setTimeout(() => { if (!room && $("scroll").clientHeight > outerH() - 120) setMax(cap); }, 700); // the watcher saw nothing: a safe size
}
function watchRoom() {
  if (!window.IntersectionObserver) { setMax(cap); return; }
  // The frame is watched whole: the part of it that shows is the room there is. When it is cut off
  // the panel is made shorter, to fit. When all of it shows it is left as it is (not made taller
  // again: that is what remeasure is for).
  new IntersectionObserver((es) => {
    const e = es[es.length - 1], r = e.intersectionRect;
    room = e.intersectionRatio > 0.995 || !(r.height > 60) ? 0 : r.height;
    if (!room) return;
    clearTimeout(roomTimer);
    const v = room - topOf() - 34;
    if (v < limit - 2) setMax(v);
  }, { threshold: Array.from({ length: 401 }, (_, i) => i / 400) }).observe(document.documentElement);
  for (const d of document.querySelectorAll("details.sec")) d.addEventListener("toggle", () => {
    if (d.open && $("oneOpen").checked) for (const o of document.querySelectorAll("details.sec")) if (o !== d) o.open = false; // opening one closes the rest
    remeasure();
  });
  setInterval(() => { const h = outerH(); if (h !== lastOuter) { lastOuter = h; remeasure(); } }, 1000);
}
// The drop-down lists open in the system's own colours: give their rows the theme's.
function listColours() {
  const m = /(\d+)[^\d]+(\d+)[^\d]+(\d+)/.exec(getComputedStyle(document.body).color || "");
  if (!m) return;
  const light = 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] > 140, st = document.documentElement.style;
  st.setProperty("--optbg", light ? "#23262b" : "#ffffff");
  st.setProperty("--opttext", light ? "#e6e7ea" : "#1d1f23");
}

async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { status(e && e.message ? e.message : String(e), true); }
  finally { btn.disabled = false; }
}
const made = (r) => status(`${r.name}: ${r.lines} line${r.lines === 1 ? "" : "s"} in ${r.sketches.length} sketch${r.sketches.length === 1 ? "" : "es"}${r.planes.length ? ` and ${r.planes.length} plane${r.planes.length === 1 ? "" : "s"}` : ""}. ${r.selected} line${r.selected === 1 ? " is" : "s are"} picked.`);

// ---- what is picked, and where a join would run
const joinArgs = () => ({ from: $("jfrom").value, fromDist: val("jfd"), to: $("jto").value, toDist: val("jtd") });
const xyz = (p) => p.map((v) => String(Math.round(v * 100) / 100)).join(", ");
async function refreshPicked() {
  $("row-jfd").style.display = $("jfrom").value.startsWith("from") ? "" : "none";
  $("row-jtd").style.display = $("jto").value.startsWith("from") ? "" : "none";
  let r;
  try { r = await run("picks", joinArgs()); } catch (e) { return; }
  const parts = [];
  if (r.lines) parts.push(`${r.lines} line${r.lines === 1 ? "" : "s"}`);
  if (r.points) parts.push(`${r.points} point${r.points === 1 ? "" : "s"}`);
  $("picked").textContent = parts.length ? `${parts.join(" and ")} picked.` : "Nothing picked.";
  const pv = $("jprev");
  if (r.count !== 2) pv.textContent = r.count ? `${r.count} picked: a join needs exactly two.` : "";
  else if (r.error) pv.textContent = r.error;
  else pv.textContent = `${r.picks.map((q, i) => (q.point ? `${i + 1}: point ${xyz(q.point)}` : `${i + 1}: start ${xyz(q.start)}  end ${xyz(q.end)}`)).join("\n")}\nline: ${xyz(r.from)}  to  ${xyz(r.to)}`;
  pv.style.whiteSpace = "pre-wrap";
}

// ---- the wireframes already made
async function refreshList() {
  let ws = [];
  try { ws = (await run("list")).wireframes || []; } catch (e) { ws = []; }
  const box = $("list"); box.textContent = "";
  $("allrow").style.display = ws.length ? "" : "none";
  $("rebuildAll").style.display = ws.some((w) => w.canRebuild) ? "" : "none";
  $("listhint").textContent = ws.length ? "New lines are picked as they are made: open Weldments and press Build frame." : "None yet.";
  $("sum-list").textContent = ws.length ? String(ws.length) : "none";
  for (const w of ws) {
    const row = document.createElement("div"); row.className = "frame";
    const head = document.createElement("div"), b = document.createElement("b"); b.textContent = w.name;
    head.append(b, document.createTextNode(`  ${w.what}, ${w.lines} line${w.lines === 1 ? "" : "s"}`));
    const btns = document.createElement("div"); btns.className = "btns";
    const mk = (text, tip, fn) => { const x = document.createElement("button"); x.textContent = text; x.title = tip; x.addEventListener("click", () => fn(x)); btns.append(x); return x; };
    mk("Pick lines", "Pick this wireframe's lines (and the outline it was raised from)", (x) => busy(x, async () => { const r = await run("select", { id: w.id }); status(`${r.selected} line${r.selected === 1 ? "" : "s"} picked.`); }));
    if (w.canRebuild) mk("Rebuild", "Make it again from the lines it was made from, after they changed", (x) => busy(x, async () => { const r = await run("rebuild", { id: w.id }); status(r.failed.length ? r.failed.join("\n") : `${w.name} made again.`, r.failed.length > 0); await refreshList(); }));
    mk("Delete", "Take this wireframe's sketches out of the document", (x) => {
      if (x.dataset.sure !== "1") { x.dataset.sure = "1"; x.textContent = "Really delete?"; setTimeout(() => { x.dataset.sure = ""; x.textContent = "Delete"; }, 4000); return; }
      busy(x, async () => { await run("remove", { id: w.id }); status(`${w.name} deleted.`); await refreshList(); });
    });
    row.append(head, btns); box.append(row);
  }
  remeasure();
}

// ---- frames from sizes: the fields come from the plugin's own list of shapes
let shapes = [], shapeVals = {};
const sid = (k) => `sf-${k}`;
function showShape() {
  const sh = shapes.find((q) => q.type === $("stype").value); if (!sh) return;
  const v = shapeVals[sh.type] || {}, box = $("sfields"); box.textContent = "";
  for (const f of sh.fields) { const row = document.createElement("pc-row"); row.setAttribute("label", f.label); const n = document.createElement("input"); n.type = "number"; n.id = sid(f.id); n.value = v[f.id] != null ? v[f.id] : f.def; if (f.tip) { row.title = f.tip; n.title = f.tip; } row.append(n); box.append(row); }
  for (const s of sh.selects) { const row = document.createElement("pc-row"); row.setAttribute("label", s.label); const el = document.createElement("select"); el.id = sid(s.id); for (const [val2, text] of s.options) { const o = document.createElement("option"); o.value = val2; o.textContent = text; el.append(o); } if (v[s.id]) el.value = v[s.id]; if (s.tip) { row.title = s.tip; el.title = s.tip; }
    if (s.sets) { // a list of usual values for a field: picking one fills the field in; typing in the field shows which one it is, if any
      const fld = $(sid(s.sets)), show = () => { const hit = s.options.find(([val3]) => val3 !== "" && Number(val3) === Number(fld.value)); el.value = hit ? hit[0] : ""; };
      el.addEventListener("change", () => { if (el.value !== "") fld.value = el.value; });
      if (fld) { fld.addEventListener("input", show); show(); }
    }
    row.append(el); box.append(row); }
  for (const c of sh.checks) { const lab = document.createElement("label"); lab.className = "chk"; const el = document.createElement("input"); el.type = "checkbox"; el.id = sid(c.id); el.checked = v[c.id] != null ? !!v[c.id] : !!c.def; lab.append(el, document.createTextNode(` ${c.label}`)); box.append(lab); }
  $("sum-shape").textContent = sh.name;
  remeasure();
}
function shapeArgs() {
  const sh = shapes.find((q) => q.type === $("stype").value), o = { type: sh.type };
  for (const f of sh.fields) o[f.id] = Number($(sid(f.id)).value);
  for (const s of sh.selects) if (!s.sets) o[s.id] = $(sid(s.id)).value;
  for (const c of sh.checks) o[c.id] = $(sid(c.id)).checked;
  shapeVals[sh.type] = { ...o };
  return o;
}

const KEEP = ["rh", "jfd", "jtd", "sat", "ax", "ay", "az", "bx", "by", "bz", "bleg", "dcount", "rx", "ry", "rz", "rcount", "mat"], KEEPSEL = ["jfrom", "jto", "splane", "mplane", "stype", "rcross"], KEEPCHK = ["routline", "psketch"];
async function save() {
  const s = { shapeVals };
  for (const id of KEEP) s[id] = val(id);
  for (const id of KEEPSEL) s[id] = $(id).value;
  for (const id of KEEPCHK) s[id] = $(id).checked;
  await physcad.storage.set("panel", s);
}
const after = async (r) => { made(r); await save(); await refreshList(); };
const go = (id, fn) => $(id).addEventListener("click", () => busy($(id), fn));

go("shapeGo", async () => { const r = await run("shape", shapeArgs()); await after(r); if (r.note) status(`${$("status").textContent}\n${r.note}`); });
go("raiseGo", async () => after(await run("raise", { height: val("rh"), outline: $("routline").checked, cross: $("rcross").value })));
go("joinGo", async () => after(await run("connect", joinArgs())));
go("braceGo", async () => after(await run("brace", { leg: val("bleg") })));
go("braceAll", async () => after(await run("brace", { leg: val("bleg"), all: true })));
go("divideGo", async () => after(await run("divide", { count: val("dcount") })));
go("repeatGo", async () => after(await run("repeat", { step: [val("rx"), val("ry"), val("rz")], count: val("rcount") })));
go("mirrorGo", async () => after(await run("mirror", { plane: $("mplane").value, at: val("mat") })));
go("lineGo", async () => after(await run("line", { a: [val("ax"), val("ay"), val("az")], b: [val("bx"), val("by"), val("bz")] })));
go("sketchGo", async () => { const r = await run("sketchAt", { plane: $("splane").value, at: val("sat") }); await save(); status(`A sketch on ${r.plane} at ${r.at} is open: draw, then finish it.`); });
go("planeGo", async () => { const r = await run("plane3", { sketch: $("psketch").checked }); await save(); status(`Plane made through ${r.points.map((p) => p.join(", ")).join(" / ")}.${r.sketch ? " A sketch on it is open." : ""}`); });
go("checkGo", async () => { const r = await run("check"); $("checkOut").textContent = r.problems.length ? `${r.problems.join("\n")}\n(the lines concerned are picked)` : `${r.lines} line${r.lines === 1 ? "" : "s"} looked at: nothing wrong. ${r.freeEnds} free end${r.freeEnds === 1 ? "" : "s"} (feet, open ends).`; status(""); });
go("splitGo", async () => { const r = await run("split"); $("checkOut").textContent = r.cuts ? `${r.cuts} line${r.cuts === 1 ? "" : "s"} cut at a joint.` : "No line ends in the middle of another: nothing to cut."; status(""); });
go("pickAll", async () => { const r = await run("select", {}); status(`${r.selected} line${r.selected === 1 ? "" : "s"} of ${r.wireframes} wireframe${r.wireframes === 1 ? "" : "s"} picked.`); });
go("rebuildAll", async () => { const r = await run("rebuild", {}); status([`${r.rebuilt.length} wireframe${r.rebuilt.length === 1 ? "" : "s"} made again.`, ...r.failed].join("\n"), r.failed.length > 0); await refreshList(); });

// Folding the whole panel down to one line, by a click on that line. Opening is just showing the
// content again. Folding has to do more: PhysCAD only ever makes a panel's frame taller, never
// shorter, so the plugin closes its panel and opens it again, folded: a new, short frame.
async function watchFold() {
  const bar = $("foldbar"), nm = ((typeof physcad !== "undefined" && physcad.plugin) || {}).name || "This panel";
  const show = (folded) => { document.body.classList.toggle("folded", folded); bar.textContent = folded ? `\u25B8 ${nm}: click to open` : "\u25BE click to fold this panel away"; };
  show(!!(await physcad.storage.get("folded")));
  bar.addEventListener("click", async () => {
    if (document.body.classList.contains("folded")) { await physcad.storage.set("folded", false); show(false); remeasure(); return; }
    await physcad.storage.set("folded", true);
    try { await run("refold"); } catch (e) { show(true); } // (if it can't be opened again as new, it is at least emptied)
  });
}

// who made it, and which version this is
const MAKER = "FERRUM D Gentile", SITE = "https://ferrum-d.com"; // SITE: the maker's website, shown as a link when set
function about() {
  const p = (typeof physcad !== "undefined" && physcad.plugin) || {}, el = $("about");
  el.textContent = `${p.name || ""} ${p.version || ""} · ${MAKER}`.trim();
  if (SITE) { const a = document.createElement("a"); a.textContent = SITE.replace(/^https?:\/\//, "").replace(/\/$/, ""); a.style.cssText = "margin-left: 8px; color: var(--accent, #6aa9ff); cursor: pointer; text-decoration: underline"; a.addEventListener("click", () => { try { window.open(SITE, "_blank", "noopener"); } catch (e) { /* shown as text */ } }); el.append(a); }
}

async function init() {
  about();
  watchFold().catch(() => {});
  listColours(); setInterval(listColours, 3000);
  const s = (await physcad.storage.get("panel")) || {};
  shapes = (await run("shapes")).shapes; shapeVals = s.shapeVals || {};
  $("stype").innerHTML = shapes.map((q) => `<option value="${q.type}">${q.name}</option>`).join("");
  $("stype").addEventListener("change", showShape);
  for (const id of KEEP) if (typeof s[id] === "number" && isFinite(s[id])) $(id).value = s[id];
  for (const id of KEEPSEL) if (s[id]) $(id).value = s[id];
  for (const id of KEEPCHK) if (typeof s[id] === "boolean") $(id).checked = s[id];
  showShape();
  watchRoom();
  const one = await physcad.storage.get("oneOpen");
  $("oneOpen").checked = one == null ? true : !!one; // on unless switched off
  const keepOne = () => { if (!$("oneOpen").checked) return; const open = [...document.querySelectorAll("details.sec")].filter((d) => d.open); for (const d of open.slice(1)) d.open = false; };
  $("oneOpen").addEventListener("change", () => { physcad.storage.set("oneOpen", $("oneOpen").checked); keepOne(); });
  keepOne();
  for (const id of ["jfrom", "jto", "jfd", "jtd"]) for (const ev of ["change", "input"]) $(id).addEventListener(ev, () => setTimeout(refreshPicked, 0));
  physcad.events.on("selectionChanged", refreshPicked);
  try { physcad.events.on("documentOpened", () => { refreshList(); refreshPicked(); }); } catch (e) { /* not in this version */ }
  await refreshPicked();
  await refreshList();
}
init().catch((e) => status(e && e.message ? e.message : String(e), true));
