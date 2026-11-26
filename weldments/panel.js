// The Weldments panel: picks the profile and joint options and runs the plugin's commands.
const $ = (id) => document.getElementById(id);
const status = (text, err) => { $("status").textContent = text || ""; $("status").classList.toggle("err", !!err); };
const run = (id, args) => physcad.commands.run(id, args || {});
const FIELDS = ["h", "w", "d", "t", "f"];
const LABELS = { shs: { w: "Side", t: "Wall" }, rhs: { h: "Height", w: "Width", t: "Wall" }, chs: { d: "Diameter", t: "Wall" }, angle: { h: "Leg (up)", w: "Leg (across)", t: "Thickness" }, flat: { w: "Width", t: "Thickness" }, round: { d: "Diameter" }, square: { w: "Side" }, tslot: { w: "Width", h: "Height" } };
for (const b of ["ipe", "hea", "heb", "ipn", "upn"]) LABELS[b] = { h: "Height", w: "Flange width", t: "Web", f: "Flange" };
let catalog = [], allCatalog = [], lastType = "", inch = false;
// Units: the plugin works in mm, kg, N and MPa. With the inches switch on, the boxes that aren't
// PhysCAD length boxes are typed and shown in US units; these turn them into what is sent and back.
const IN = 25.4, LB = 2.20462, KSI = 6.894757;
const r3 = (v, d = 3) => { const f = 10 ** d; return Math.round(v * f) / f; };
const mmOf = (id) => Number($(id).value) * (inch ? IN : 1);
const UNIT_BOXES = { bkH: IN, bkW: IN, bkT: IN, femKg: 1 / LB, ySteel: KSI, yStainless: KSI, yAlu: KSI, prSteel: LB, prStainless: LB, prAlu: LB }; // box: how many metric units one US unit is
const metric = (id) => (Number($(id).value) || 0) * (inch ? UNIT_BOXES[id] : 1);
const putMetric = (id, v) => { $(id).value = inch ? r3(v / UNIT_BOXES[id]) : v; };
function unitLabels() {
  const set = (row, text) => { const lab = $(row) && $(row).querySelector("label"); if (lab) lab.textContent = text; else if ($(row)) $(row).setAttribute("label", text); };
  set("row-bk", inch ? "Angle (in)" : "Angle"); set("row-load", inch ? "Load (lb)" : "Load (kg)"); set("row-yield", inch ? "Yield ksi" : "Yield MPa"); set("row-price", inch ? "Price per lb" : "Price per kg");
}
function fillTypes() {
  catalog = allCatalog.filter((c) => !c.us || $("showUS").checked);
  const cur = $("type").value;
  $("type").innerHTML = catalog.map((c) => `<option value="${c.type}">${c.name}</option>`).join("");
  if (catalog.some((c) => c.type === cur)) { $("type").value = cur; return true; }
  return false;
}
let frames = [];

const entry = () => catalog.find((c) => c.type === $("type").value);
function fillSizes(keep) {
  const c = entry();
  const n = c.fields.length;
  const geo = c.base || c.type; // (a US entry is drawn as its metric counterpart)
  $("size").innerHTML = c.sizes.map((s, i) => `<option value="${i}">${c.us ? c.names[i] : c.names ? `${c.names[i]}  (${s.slice(0, n).join(" x ")})` : s.slice(0, n).join(" x ")}</option>`).join("") + `<option value="custom">Custom…</option>`;
  for (const f of FIELDS) {
    $(`row-${f}`).style.display = c.fields.includes(f) ? "" : "none";
    const lab = $(`row-${f}`).querySelector("label"); if (lab && LABELS[geo][f]) lab.textContent = LABELS[geo][f];
  }
  $("radii").parentElement.style.display = geo === "shs" || geo === "rhs" || LABELS[geo].f ? "" : "none";
  if (!keep && c.material) setSeg("material", c.material); // aluminium profiles are aluminium
  else if (!keep && lastType && (catalog.find((q) => q.type === lastType) || {}).material) setSeg("material", "steel");
  lastType = c.type;
  if (!keep) { $("size").value = String(Math.min(8, c.sizes.length - 1)); applySize(); }
}
function applySize() {
  const c = entry(), i = $("size").value;
  if (i === "custom") return;
  c.fields.forEach((f, k) => { $(f).value = c.sizes[Number(i)][k]; });
}
function settings() {
  const c = entry(), o = { type: c.type, size: $("size").value };
  for (const f of c.fields) o[f] = Number($(f).value);
  o.radii = $("radii").checked; o.material = $("material").value; o.joint = $("joint").value; o.priority = $("priority").value;
  o.rotation = Number($("rotation").value) || 0; o.alignX = Number($("alignX").value) || 0; o.alignY = Number($("alignY").value) || 0;
  o.component = $("component").checked;
  o.maxMitre = Number($("maxMitre").value) || 45; o.gap = Math.max(0, Number($("gap").value) || 0); o.fit = $("fit").checked;
  o.joinLines = $("joinLines").checked; o.footCut = $("footCut").value;
  return o;
}
function setSeg(id, v) { const el = $(id); el.setAttribute("value", String(v)); for (const b of el.querySelectorAll("button")) b.classList.toggle("on", b.getAttribute("value") === String(v)); }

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
// What a closed section is set to, next to its title.
function summaries() {
  const c = entry(); if (!c) return;
  const o = settings(), sz = (v) => (inch ? r3(v / IN) : r3(v, 2));
  $("sum-profile").textContent = `${c.name} ${c.fields.map((f) => sz(o[f])).join(" x ")}, ${o.material}`;
  $("sum-joints").textContent = `${o.joint}, saw ${o.maxMitre}°${o.gap ? `, gap ${sz(o.gap)}` : ""}${o.fit ? ", notched" : ""}`;
  $("sum-placement").textContent = `${o.rotation ? `turned ${o.rotation}°, ` : ""}${["left", "centre", "right"][o.alignX + 1]} / ${["bottom", "centre", "top"][o.alignY + 1]}`;
  $("sum-frames").textContent = frames.length ? String(frames.length) : "none";
}
const fold = (ids, open) => { for (const id of ids) $(`sec-${id}`).open = open; };

async function refreshPicked() {
  try { const r = await run("picked"); $("picked").textContent = r.members ? `${r.members} member${r.members === 1 ? "" : "s"} picked (for end caps).` : r.lines ? `${r.lines} line${r.lines === 1 ? "" : "s"} picked.` : "Pick sketch lines, a sketch or straight body edges."; }
  catch (e) { /* nothing picked */ }
}

// The drop-down lists open in the system's own colours: give their rows the theme's (dark rows for
// light text, light rows for dark text).
function listColours() {
  const m = /(\d+)[^\d]+(\d+)[^\d]+(\d+)/.exec(getComputedStyle(document.body).color || "");
  if (!m) return;
  const light = 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] > 140, st = document.documentElement.style;
  st.setProperty("--optbg", light ? "#23262b" : "#ffffff");
  st.setProperty("--opttext", light ? "#e6e7ea" : "#1d1f23");
}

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
  listColours(); setInterval(listColours, 3000); // follows a theme change
  allCatalog = (await run("catalog")).catalog;
  $("showUS").checked = !!(await physcad.storage.get("showUS")); // off unless switched on
  fillTypes();
  try { inch = !!(await run("units")).inch; } catch (e) { inch = false; }
  $("inch").checked = inch; unitLabels();
  if (inch) for (const id of ["bkH", "bkW", "bkT"]) $(id).value = r3(Number($(id).value) / IN); // (the others are filled from what was saved)
  const s = (await physcad.storage.get("settings")) || {};
  if (s.type && catalog.some((c) => c.type === s.type)) $("type").value = s.type;
  fillSizes(false);
  if (s.type) {
    if (s.size != null) $("size").value = s.size;
    for (const f of entry().fields) if (typeof s[f] === "number") $(f).value = s[f];
    $("radii").checked = s.radii !== false; $("component").checked = s.component !== false;
    if (s.material) setSeg("material", s.material);
    if (s.joint) setSeg("joint", s.joint);
    if (s.priority) $("priority").value = s.priority;
    if (typeof s.maxMitre === "number") $("maxMitre").value = s.maxMitre;
    if (typeof s.gap === "number") $("gap").value = s.gap;
    $("fit").checked = !!s.fit;
    if (typeof s.joinLines === "boolean") $("joinLines").checked = s.joinLines;
    if (s.footCut) $("footCut").value = s.footCut;
    if (typeof s.rotation === "number") $("rotation").value = s.rotation;
    setSeg("alignX", s.alignX || 0); setSeg("alignY", s.alignY || 0);
  }
  $("type").addEventListener("change", () => fillSizes(false));
  $("showUS").addEventListener("change", () => { physcad.storage.set("showUS", $("showUS").checked); if (!fillTypes()) fillSizes(false); remeasure(); });
  $("inch").addEventListener("change", async () => {
    const vals = Object.keys(UNIT_BOXES).map((id) => [id, metric(id)]); // what the boxes mean, kept across the switch
    try { inch = !!(await run("units", { inch: $("inch").checked })).inch; } catch (e) { status(e && e.message ? e.message : String(e), true); }
    $("inch").checked = inch; unitLabels();
    for (const [id, v] of vals) $(id).value = inch ? r3(v / UNIT_BOXES[id]) : r3(v, id.startsWith("bk") ? 1 : 2);
    await saveList(); refreshCaps(); refreshLoads();
    try { showTable(await run("cutList", listOpts())); } catch (e) { $("table").innerHTML = ""; }
    status(inch ? "Written in inches and pounds from now on. Weldments and plates already built keep their names until they are rebuilt." : "Written in mm and kg from now on.");
  });
  $("size").addEventListener("change", applySize);
  for (const f of FIELDS) $(f).addEventListener("change", () => {
    const c = entry(), cur = c.fields.map((k) => Number($(k).value));
    const i = c.sizes.findIndex((z) => cur.every((v, k) => Math.abs(v - z[k]) < 1e-6));
    $("size").value = i < 0 ? "custom" : String(i);
  });
  watchRoom();
  const one = await physcad.storage.get("oneOpen");
  $("oneOpen").checked = one == null ? true : !!one; // on unless switched off
  const keepOne = () => { if (!$("oneOpen").checked) return; const open = [...document.querySelectorAll("details.sec")].filter((d) => d.open); for (const d of open.slice(1)) d.open = false; };
  $("oneOpen").addEventListener("change", () => { physcad.storage.set("oneOpen", $("oneOpen").checked); keepOne(); });
  keepOne();
  for (const ev of ["change", "click", "input"]) document.addEventListener(ev, () => setTimeout(summaries, 0));
  physcad.events.on("selectionChanged", refreshPicked);
  refreshPicked();
  for (const ev of ["documentOpened"]) { try { physcad.events.on(ev, () => { refreshFrames(); refreshCaps(); }); } catch (e) { /* not in this version */ } }
  refreshFrames();
  initCaps();
}

async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { status(e && e.message ? e.message : String(e), true); }
  finally { btn.disabled = false; }
}

// Runs a build or rebuild to its end (long frames come back in several goes) and says how it went.
async function runBuild(id, args) {
  status("Building…");
  let r = await run(id, args);
  while (r && r.more) { status(`Building… ${r.done} of ${r.total}`); r = await run("build", { resume: true }); }
  const lines = [`${r.name}: ${r.built} member${r.built === 1 ? "" : "s"} built.`];
  if (r.failed && r.failed.length) lines.push(`${r.failed.length} failed.`);
  for (const w of r.warnings || []) lines.push(w);
  return { text: lines.join("\n"), bad: !!(r.failed && r.failed.length) };
}
async function after() {
  await refreshFrames();
  fold(["profile", "joints", "placement"], false); fold(["frames"], true); // room for the list
  try { showTable(await run("cutList", listOpts())); } catch (e) { $("table").innerHTML = ""; }
}
function buildArgs() { const args = { ...settings() }; delete args.size; return args; }

$("build").addEventListener("click", () => busy($("build"), async () => {
  await physcad.storage.set("settings", settings());
  const r = await runBuild("build", buildArgs());
  status(r.text, r.bad);
  await after();
}));

// The weldments already built: rebuild (after the sketch changed), rebuild with the settings above, delete.
async function refreshFrames() {
  try { frames = (await run("frames")).frames || []; } catch (e) { frames = []; }
  const box = $("frames");
  box.textContent = "";
  $("allrow").style.display = frames.filter((f) => f.canUpdate).length > 1 ? "" : "none";
  $("frameshint").textContent = frames.length ? "Rebuild a weldment after changing its sketch. Holes or cuts made in its members by hand are lost." : "None yet.";
  for (const f of frames) {
    const row = document.createElement("div"); row.className = "frame";
    const head = document.createElement("div");
    const b = document.createElement("b"); b.textContent = f.name;
    head.append(b, document.createTextNode(`  ${f.label}, ${f.members} member${f.members === 1 ? "" : "s"}`));
    const btns = document.createElement("div"); btns.className = "btns";
    const mk = (text, tip, fn) => { const x = document.createElement("button"); x.textContent = text; x.title = tip; x.addEventListener("click", () => fn(x)); btns.append(x); return x; };
    if (f.canUpdate) {
      mk("Rebuild", "Build it again from its lines, with the settings it was built with", (x) => busy(x, async () => { const r = await runBuild("update", { id: f.id }); status(r.text, r.bad); await after(); }));
      mk("Apply", "Build it again with the profile, joints and placement set above", (x) => busy(x, async () => { const a = buildArgs(); delete a.component; const r = await runBuild("update", { id: f.id, ...a }); status(r.text, r.bad); await after(); }));
    }
    mk("Delete", "Take its members and everything made for them out of the document", (x) => {
      if (x.dataset.sure !== "1") { x.dataset.sure = "1"; x.textContent = "Really delete?"; setTimeout(() => { x.dataset.sure = ""; x.textContent = "Delete"; }, 4000); return; }
      busy(x, async () => { await run("remove", f.id ? { id: f.id } : { name: f.name }); status(`${f.name} deleted.`); await after(); });
    });
    row.append(head, btns); box.append(row);
  }
  summaries(); remeasure();
}
$("rebuildAll").addEventListener("click", () => busy($("rebuildAll"), async () => {
  const out = []; let bad = false;
  for (const f of frames.filter((q) => q.canUpdate)) { const r = await runBuild("update", { id: f.id }); out.push(r.text); bad = bad || r.bad; }
  status(out.join("\n"), bad);
  await after();
}));

// ---- end caps
const capShow = () => {
  const ext = $("capMode").getAttribute("value") === "extended";
  $("capExt").style.display = ext ? "" : "none";
  $("capFourRows").style.display = $("capFour").checked ? "" : "none";
  $("capCentreRows").style.display = $("capCentre").checked ? "" : "none";
};
function capSettings() {
  const ext = $("capMode").getAttribute("value") === "extended";
  const o = { mode: ext ? "extended" : "flush", thickness: Number($("capT").value) || 5, end: $("capEnd").value, height: $("capHeight").value, legs: $("capAll").checked, centreHole: $("capCentre").checked ? Number($("capCentreD").value) || 0 : 0 };
  if (ext) Object.assign(o, { plateW: Number($("capW").value), plateH: Number($("capH").value), corner: Number($("capR").value) || 0, fourHoles: $("capFour").checked ? Number($("capFourD").value) || 0 : 0, spacingX: Number($("capSX").value), spacingY: Number($("capSY").value) });
  return o;
}
const capStatus = (text, err) => { $("capStatus").textContent = text || ""; $("capStatus").style.color = err ? "var(--error)" : ""; };
let capCount = 0;
async function refreshCaps() {
  let caps = [];
  try { caps = (await run("capList")).caps || []; } catch (e) { caps = []; }
  capCount = caps.reduce((a, c) => a + c.count, 0);
  const box = $("caps"); box.textContent = "";
  for (const c of caps) {
    const row = document.createElement("div"); row.className = "frame";
    const head = document.createElement("div"), b = document.createElement("b"); b.textContent = `${c.count} x ${c.label}`;
    head.append(b, document.createTextNode(c.holes ? `  ${c.holes}` : ""));
    const btns = document.createElement("div"); btns.className = "btns";
    const mk = (text, tip, fn) => { const x = document.createElement("button"); x.textContent = text; x.title = tip; x.addEventListener("click", () => fn(x)); btns.append(x); return x; };
    if (!c.part) mk("DXF…", "Save the plate's outline and holes as a DXF for plasma or laser cutting", (x) => busy(x, async () => { try { const r = await run("capDxf", { id: c.id }); if (r && r.saved) capStatus(`DXF of ${c.label} saved (cut ${c.count}).`); } catch (e) { capStatus(e && e.message ? e.message : String(e), true); } }));
    mk("Delete", "Take these plates out of the document", (x) => {
      if (x.dataset.sure !== "1") { x.dataset.sure = "1"; x.textContent = "Really delete?"; setTimeout(() => { x.dataset.sure = ""; x.textContent = "Delete"; }, 4000); return; }
      busy(x, async () => { await run("capRemove", { id: c.id }); capStatus(`${c.label} deleted.`); await refreshCaps(); });
    });
    row.append(head, btns); box.append(row);
  }
  $("sum-caps").textContent = capCount ? String(capCount) : "";
  remeasure();
}
$("capAdd").addEventListener("click", async () => {
  const btn = $("capAdd"); btn.disabled = true; capStatus("Making the plates…");
  try {
    await physcad.storage.set("capSettings", { ...capSettings(), four: $("capFour").checked, centre: $("capCentre").checked, fourD: Number($("capFourD").value), centreD: Number($("capCentreD").value), plateW: Number($("capW").value), plateH: Number($("capH").value), corner: Number($("capR").value), spacingX: Number($("capSX").value), spacingY: Number($("capSY").value) });
    const r = await run("caps", capSettings());
    capStatus([`${r.caps} end cap${r.caps === 1 ? "" : "s"} made.`, ...(r.warnings || [])].join("\n"), !r.caps);
    await refreshCaps();
  } catch (e) { capStatus(e && e.message ? e.message : String(e), true); }
  btn.disabled = false;
});
for (const id of ["capMode", "capFour", "capCentre"]) for (const ev of ["click", "change"]) $(id).addEventListener(ev, () => setTimeout(() => { capShow(); remeasure(); }, 0));
// ---- the quick table, gussets, holes, castors and feet
const gStatus = (text, err) => { $("gStatus").textContent = text || ""; $("gStatus").style.color = err ? "var(--error)" : ""; remeasure(); };
const tryG = (id, fn) => $(id).addEventListener("click", async () => { const b = $(id); b.disabled = true; try { await fn(); } catch (e) { gStatus(e && e.message ? e.message : String(e), true); } b.disabled = false; });
$("quickGo").addEventListener("click", () => busy($("quickGo"), async () => {
  await physcad.storage.set("settings", settings());
  await physcad.storage.set("quick", { qw: Number($("qw").value), qd: Number($("qd").value), qh: Number($("qh").value), qrail: Number($("qrail").value), qrails: $("qrails").value });
  const r = await runBuild("quickTable", { ...buildArgs(), tw: Number($("qw").value), td: Number($("qd").value), th: Number($("qh").value), rails: $("qrails").value, rail: Number($("qrail").value) });
  status(r.text, r.bad);
  await after();
}));
tryG("gussetGo", async () => { const r = await run("gusset", { a: Number($("gA").value), thickness: Number($("gT").value), relief: Number($("gR").value) || 0, sides: $("gSides").value }); gStatus(`${r.caps} gusset${r.caps === 1 ? "" : "s"} made. Its DXF is under End caps.`); await refreshCaps(); });
tryG("bracketGo", async () => {
  const r = await run("brackets", { riser: Number($("bkRiser").value) || 0, steps: Number($("bkSteps").value), length: Number($("bkLen").value), h: mmOf("bkH"), w: mmOf("bkW"), t: mmOf("bkT"), board: Number($("bkBoard").value) || 0 });
  gStatus(`${r.caps} bracket${r.caps === 1 ? "" : "s"} made. They are listed under End caps and in the cut list.`); await refreshCaps();
});
const holeArgs = () => ({ diameter: Number($("hD").value), first: Number($("hFirst").value) || 0, spacing: Number($("hSpacing").value) || 0, count: Number($("hCount").value) || 0, from: $("hFrom").value, across: $("hAcross").getAttribute("value") || "W" });
tryG("holeGo", async () => { const r = await run("holes", holeArgs()); gStatus([`${r.holes} hole${r.holes === 1 ? "" : "s"} drilled.`, ...(r.warnings || [])].join("\n"), !r.holes); });
tryG("holeCross", async () => { const r = await run("holes", { diameter: Number($("hD").value), cross: true }); gStatus([`${r.holes} hole${r.holes === 1 ? "" : "s"} drilled.`, ...(r.warnings || [])].join("\n"), !r.holes); });
let castors = [];
$("capFit").addEventListener("change", () => {
  const c = castors.find((q) => String(q.size) === $("capFit").value); if (!c) return;
  setSeg("capMode", "extended"); $("capW").value = c.plate[0]; $("capH").value = c.plate[1]; $("capFour").checked = true; $("capFourD").value = c.holes[2]; $("capSX").value = c.holes[0]; $("capSY").value = c.holes[1];
  $("footKind").value = `castor:${c.size}`; capShow(); remeasure();
});
$("footAdd").addEventListener("click", async () => {
  const b = $("footAdd"); b.disabled = true;
  try { const [kind, size] = $("footKind").value.split(":"); const r = await run("feet", { kind, size: Number(size), height: $("capHeight").value, legs: $("capAll").checked, plate: $("footPlate").checked, thickness: Number($("capT").value) || 6, corner: Number($("capR").value) || 0 });
    await physcad.storage.set("capMore", { all: $("capAll").checked, plate: $("footPlate").checked }); capStatus([`${r.made} x ${r.label} placed.`, ...(r.warnings || [])].join("\n")); await refreshCaps(); } catch (e) { capStatus(e && e.message ? e.message : String(e), true); }
  b.disabled = false;
});

// ---- analysis
const femStatus = (text, err) => { $("femStatus").textContent = text || ""; $("femStatus").style.color = err ? "var(--error)" : ""; remeasure(); };
async function refreshLoads() {
  let ls = []; try { ls = (await run("loadList")).loads || []; } catch (e) { ls = []; }
  const box = $("femLoads"); box.textContent = "";
  for (const l of ls) {
    const row = document.createElement("div"); row.className = "frame"; row.style.display = "flex"; row.style.gap = "8px"; row.style.alignItems = "center";
    const t = document.createElement("span"); t.style.flex = "1"; t.textContent = l.label;
    const x = document.createElement("button"); x.textContent = "Remove"; x.style.height = "22px"; x.style.flex = "none"; x.addEventListener("click", async () => { await run("loadRemove", { id: l.id }); refreshLoads(); });
    row.append(t, x); box.append(row);
  }
  $("sum-fem").textContent = ls.length ? `${ls.length} load${ls.length === 1 ? "" : "s"}` : "";
  remeasure();
}
// The frame as it stands (grey) and as it bends (coloured by how hard each piece works), seen from the front right, above.
function drawFrame(a) {
  const iso = (P) => [(P[0] + P[1]) / Math.SQRT2, -(Math.sqrt(2 / 3) * P[2] + (P[1] - P[0]) / Math.sqrt(6))];
  const all = a.segs.flatMap((s) => [s.a, s.b]), size = Math.max(...[0, 1, 2].map((k) => Math.max(...all.map((q) => q[k])) - Math.min(...all.map((q) => q[k]))));
  const ex = a.deflection.mm > 1e-9 ? (0.06 * size) / a.deflection.mm : 1, moved = (P, d) => [P[0] + d[0] * ex, P[1] + d[1] * ex, P[2] + d[2] * ex];
  const pts = a.segs.flatMap((s) => [iso(s.a), iso(s.b), iso(moved(s.a, s.da)), iso(moved(s.b, s.db))]);
  const x0 = Math.min(...pts.map((q) => q[0])), x1 = Math.max(...pts.map((q) => q[0])), y0 = Math.min(...pts.map((q) => q[1])), y1 = Math.max(...pts.map((q) => q[1]));
  const W = 270, pad = 10, k = (W - 2 * pad) / Math.max(x1 - x0, 1), H = Math.round((y1 - y0) * k + 2 * pad);
  const T = (q) => `${(pad + (q[0] - x0) * k).toFixed(1)},${(pad + (q[1] - y0) * k).toFixed(1)}`;
  const col = (u) => { const t = Math.max(0, Math.min(1, u)); return `hsl(${Math.round(125 - 125 * t)}, 75%, 50%)`; }; // green: at ease; red: at its yield strength
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%">`;
  for (const g of a.segs) s += `<polyline points="${T(iso(g.a))} ${T(iso(g.b))}" stroke="#7d8794" stroke-width="1" stroke-dasharray="3 2" fill="none"/>`;
  for (const g of a.segs) s += `<polyline points="${T(iso(moved(g.a, g.da)))} ${T(iso(moved(g.b, g.db)))}" stroke="${col(g.util)}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
  for (const f of a.feetAt) { const q = T(iso(f)).split(",").map(Number); s += `<path d="M${q[0]} ${q[1]} l-5 8 h10 z" fill="#7d8794"/>`; }
  $("femView").innerHTML = `${s}</svg><p class="note" style="margin: 2px 0 6px">Dashed: as built. Solid: bent, shown ${ex >= 10 ? Math.round(ex) : ex.toFixed(1)} times too much. Green is at ease, red is at the yield strength.</p>`;
}
$("femAdd").addEventListener("click", async () => {
  const b = $("femAdd"); b.disabled = true;
  try { const r = await run("loadAdd", { kg: metric("femKg"), dir: $("femDir").value, how: $("femHow").value }); femStatus(`Added: ${r.added}.`); await refreshLoads(); } catch (e) { femStatus(e && e.message ? e.message : String(e), true); }
  b.disabled = false;
});
$("femRun").addEventListener("click", async () => {
  const b = $("femRun"); b.disabled = true; femStatus("Working it out…");
  try {
    const y = { steel: metric("ySteel"), stainless: metric("yStainless"), aluminium: metric("yAlu") };
    await physcad.storage.set("fem", { feet: $("femFeet").value, self: $("femSelf").checked, y, kg: metric("femKg"), dir: $("femDir").value, how: $("femHow").value });
    const a = await run("analyse", { feet: $("femFeet").value, selfWeight: $("femSelf").checked, yields: y });
    const sf = a.minSafety, verdict = sf == null ? "" : sf < 1 ? "It yields: too weak for this load." : sf < 1.5 ? "Very little margin." : sf < 3 ? "Some margin; many frames are built to 2 to 3." : "Plenty of margin.";
    femStatus([
      inch ? `Load in all: ${r3(a.totalLoad.kg * LB, 1)} lb, on ${a.supports} ${a.feet} feet.` : `Load in all: ${a.totalLoad.kg} kg (${a.totalLoad.newton} N), on ${a.supports} ${a.feet} feet.`,
      `Largest deflection: ${inch ? `${r3(a.deflection.mm / IN)} in` : `${a.deflection.mm} mm`} at ${a.deflection.at.map((v) => (inch ? r3(v / IN, 2) : v)).join(", ")}${a.deflection.ratio ? ` (1/${a.deflection.ratio} of the frame's size)` : ""}.`,
      sf == null ? "No stress to speak of." : `Lowest safety factor against yield: ${sf}, in ${a.worst}. ${verdict}`,
      a.buckling ? `Buckling: the member nearest to it, ${a.buckling.member}, carries 1/${a.buckling.factor} of its buckling load${a.buckling.factor < 3 ? ": too close" : ""}.` : "",
      ...a.warnings, a.note,
    ].filter(Boolean).join("\n"), sf != null && sf < 1);
    drawFrame(a);
    const cell = (v, n) => `<td${n ? ' class="n"' : ""}>${v == null ? "" : String(v)}</td>`;
    $("femTable").innerHTML = `<table><tr><th>Member</th><th class="n">${inch ? "ksi" : "MPa"}</th><th class="n">Safety</th><th class="n">Force ${inch ? "lbf" : "N"}</th><th class="n">${inch ? "lbf ft" : "Nm"}</th></tr>${a.members.slice(0, 14).map((m) => `<tr>${cell(`${m.part} L${inch ? r3(m.len / IN, 2) : m.len}`)}${cell(inch && m.stress != null ? r3(m.stress / KSI, 2) : m.stress, 1)}${cell(m.sf, 1)}${cell(inch && m.axial != null ? r3(m.axial / 4.44822, 0) : m.axial, 1)}${cell(inch && m.moment != null ? r3(m.moment / 1.35582, 1) : m.moment, 1)}</tr>`).join("")}</table><p class="hint note">Weakest first. Force: along the member, minus is compression. ${inch ? "lbf ft" : "Nm"}: its largest bending moment.</p>`;
  } catch (e) { femStatus(e && e.message ? e.message : String(e), true); $("femView").textContent = ""; $("femTable").textContent = ""; }
  b.disabled = false; remeasure();
});

async function initCaps() {
  try {
    const fs = (await physcad.storage.get("fem")) || {};
    if (fs.feet) $("femFeet").value = fs.feet; if (typeof fs.self === "boolean") $("femSelf").checked = fs.self;
    const fy = fs.y || {}; putMetric("ySteel", fy.steel || 235); putMetric("yStainless", fy.stainless || 205); putMetric("yAlu", fy.aluminium || 160);
    putMetric("femKg", fs.kg > 0 ? fs.kg : 100); if (fs.dir) $("femDir").value = fs.dir; if (fs.how) $("femHow").value = fs.how;
    await refreshLoads();
  } catch (e) { /* defaults */ }
  try {
    const cat = await run("castors"); castors = cat.castors;
    $("capFit").innerHTML = `<option value="">(own sizes)</option>` + castors.map((c) => `<option value="${c.size}" title="Plate ${c.plate.join(" x ")}, holes ${c.holes[0]} x ${c.holes[1]} Ø${c.holes[2]}">Castor ${c.size} (${c.plate.join(" x ")})</option>`).join("");
    $("footKind").innerHTML = castors.map((c) => `<option value="castor:${c.size}" title="${c.size} mm wheel, ${c.height} mm high">Castor ${c.size}</option>`).join("") + cat.feet.map((f) => `<option value="foot:${f.size}">Foot M${f.size}</option>`).join("");
    $("footKind").value = "castor:100";
  } catch (e) { /* no list */ }
  const q = (await physcad.storage.get("quick")) || {};
  for (const k of ["qw", "qd", "qh", "qrail"]) if (typeof q[k] === "number" && q[k] > 0) $(k).value = q[k];
  if (q.qrails) $("qrails").value = q.qrails;
  const lo = (await physcad.storage.get("listOpts")) || {};
  if (typeof lo.stock === "number") $("stock").value = lo.stock;
  if (typeof lo.kerf === "number") $("kerf").value = lo.kerf;
  if (lo.prices) { $("prSteel").value = lo.prices.steel || 0; $("prStainless").value = lo.prices.stainless || 0; $("prAlu").value = lo.prices.aluminium || 0; }
  $("weldSym").checked = !!lo.welds;
  const s = (await physcad.storage.get("capSettings")) || {};
  if (s.mode) setSeg("capMode", s.mode);
  const put = (id, v) => { if (typeof v === "number" && v > 0) $(id).value = v; };
  put("capT", s.thickness); put("capW", s.plateW); put("capH", s.plateH); put("capFourD", s.fourD); put("capCentreD", s.centreD); put("capSX", s.spacingX); put("capSY", s.spacingY);
  if (typeof s.corner === "number") $("capR").value = s.corner;
  $("capFour").checked = !!s.four; $("capCentre").checked = !!s.centre;
  if (s.end) $("capEnd").value = s.end;
  if (s.height) $("capHeight").value = s.height;
  const more = (await physcad.storage.get("capMore")) || {};
  $("capAll").checked = !!more.all; if (typeof more.plate === "boolean") $("footPlate").checked = more.plate;
  $("capAll").addEventListener("change", () => physcad.storage.set("capMore", { all: $("capAll").checked, plate: $("footPlate").checked }));
  capShow();
  await refreshCaps();
}

function showTable(l) {
  const cell = (v, n) => `<td${n ? ' class="n"' : ""}>${String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</td>`;
  const u = l.u || { len: "mm", wt: "kg", run: "m" };
  let h = `<table><tr><th>Part</th><th class="n">Qty</th><th>Profile</th><th class="n">Length${u.inch ? " (in)" : ""}</th><th>End A</th><th>End B</th></tr>`;
  for (const r of l.rows) h += `<tr>${cell(r.part)}${cell(r.qty, 1)}${cell(r.lab)}${cell(r.lenS || r.len.toFixed(1), 1)}${cell(r.e[0])}${cell(r.e[1])}</tr>`;
  h += `</table><table><tr><th>Profile</th><th class="n">Pieces</th><th class="n">Total ${u.run}</th><th class="n">${u.wt}</th></tr>`;
  for (const t of l.totals) h += `<tr>${cell(t.profile)}${cell(t.pieces, 1)}${cell(t.runS || (t.length / 1000).toFixed(2), 1)}${cell(t.kgS ?? t.kg, 1)}</tr>`;
  if (l.cost != null) h += `<tr><td colspan="3"><b>Material cost</b></td>${cell(l.cost.toFixed(2), 1)}</tr>`;
  if (l.weld) h += `<tr><td colspan="3">Weld length (estimate)</td>${cell(l.weldS || `${(l.weld / 1000).toFixed(2)} m`, 1)}</tr>`;
  if (l.nest) {
    h += `</table><table><tr><th>Bars of ${l.stockS || l.stock}</th><th class="n">Buy</th><th>Cut from each</th><th class="n">Left</th></tr>`;
    for (const g of l.nest) { g.bars.forEach((b, i) => { h += `<tr>${cell(i ? "" : g.profile)}${cell(i ? "" : g.count, 1)}${cell(b.cuts.join(" + "))}${cell(b.left, 1)}</tr>`; }); if (g.tooLong.length) h += `<tr>${cell(g.profile)}${cell("")}${cell(`longer than a bar: ${g.tooLong.join(" + ")}`)}${cell("")}</tr>`; }
  }
  if ((l.plates || []).length) {
    h += `</table><table><tr><th>Plate</th><th class="n">Qty</th><th>Size</th><th>Holes</th><th class="n">${u.wt}</th></tr>`;
    for (const c of l.plates) h += `<tr>${cell(c.part)}${cell(c.qty, 1)}${cell(c.lab)}${cell(c.holes)}${cell(c.kgAllS ?? c.kgAll, 1)}</tr>`;
  }
  $("table").innerHTML = h + `</table>`; remeasure();
}
// what the cut list is worked out with: the bar plan and the prices
const listOpts = () => ({ stock: Number($("stock").value) || 0, kerf: Number($("kerf").value) || 0, prices: { steel: Number($("prSteel").value) || 0, stainless: Number($("prStainless").value) || 0, aluminium: Number($("prAlu").value) || 0 } });
const saveList = () => physcad.storage.set("listOpts", { ...listOpts(), welds: $("weldSym").checked });
$("list").addEventListener("click", () => busy($("list"), async () => { fold(["profile", "joints", "placement"], false); await saveList(); showTable(await run("cutList", listOpts())); status(""); }));
$("csv").addEventListener("click", () => busy($("csv"), async () => { await saveList(); await run("saveCutList", listOpts()); }));
$("sheet").addEventListener("click", () => busy($("sheet"), async () => { await run("saveCutSheet"); }));
const drawn = (r) => status(`${r.made.length} drawing${r.made.length === 1 ? "" : "s"} made.${r.failed.length ? "\n" + r.failed.join("\n") : ""}`, r.failed.length > 0);
$("drawings").addEventListener("click", () => busy($("drawings"), async () => drawn(await run("drawings", { size: $("dsize").value, iso: $("iso").checked, welds: $("weldSym").checked }))));
$("partdrawings").addEventListener("click", () => busy($("partdrawings"), async () => drawn(await run("drawings", { perPart: true }))));

init().catch((e) => status(e && e.message ? e.message : String(e), true));
