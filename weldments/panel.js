// The Weldments panel. Three steps as tabs: Lines (the wireframe), Members (profile, joints,
// build, plates and holes), Output (cut list, drawings, analysis). It sets things up and runs the
// plugin's commands.
const $ = (id) => document.getElementById(id);
// One message line for all three steps, above the part that scrolls: always in view.
const status = (text, err) => { const el = $("status"), was = el.textContent; el.textContent = text || ""; el.classList.toggle("err", !!err); if ((was.match(/\n/g) || []).length !== (el.textContent.match(/\n/g) || []).length || !was !== !el.textContent) remeasure(); };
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
let manual = 0; // a height set by hand (dragging the grip under the panel): then the panel keeps to that and stops sizing itself
const setMax = (v) => { limit = Math.max(160, Math.floor(manual || v)); document.documentElement.style.setProperty("--maxh", `${limit}px`); };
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
  // A measurement only counts when it was taken with the frame as it is now. When the content has
  // just grown, PhysCAD makes the frame taller a moment later, and a measurement from in between
  // shows the panel "cut off" at the frame's old height: taking that for the room there is kept
  // the panel short for good. So: anything measured before the frame last changed size, or while
  // the frame is still shorter than its content, is thrown away and looked at again.
  let lastResize = 0, again = 0;
  window.addEventListener("resize", () => { lastResize = performance.now(); });
  const el = document.documentElement;
  const io = new IntersectionObserver((es) => {
    const e = es[es.length - 1], r = e.intersectionRect;
    room = e.intersectionRatio > 0.995 || !(r.height > 60) ? 0 : r.height;
    if (!room) return;
    if (e.time <= lastResize + 1 || el.scrollHeight > window.innerHeight + 4) {
      room = 0; clearTimeout(again); again = setTimeout(() => { io.unobserve(el); io.observe(el); }, 150);
      return;
    }
    clearTimeout(roomTimer);
    const v = room - topOf() - 44 - $("bar").offsetHeight;
    if (v < limit - 2) setMax(v);
  }, { threshold: Array.from({ length: 401 }, (_, i) => i / 400) });
  io.observe(el);
  for (const d of document.querySelectorAll("details.sec")) d.addEventListener("toggle", () => {
    if (d.open && $("oneOpen").checked) for (const o of d.closest(".tab").querySelectorAll("details.sec")) if (o !== d) o.open = false; // opening one closes the rest (of its step)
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
  drawPlacement(o);
}
// Placement as pictures: the section seen along a member, with the line (the dot) on one of nine
// spots that can be clicked; and a frame seen from above, with where its bars come to lie against
// the lines it was drawn with.
function drawPlacement(o) {
  const box = $("placeView"); if (!box) return;
  const ax = o.alignX || 0, ay = o.alignY || 0, acc = "var(--accent, #6aa9ff)";
  let W = Number(o.w) || Number(o.d) || Number(o.h) || 50, H = Number(o.h) || Number(o.d) || Number(o.w) || 50;
  if (o.type === "shs" || o.type === "chs" || o.type === "round" || o.type === "square") H = W;
  const k = 46 / Math.max(W, H), w = Math.max(14, W * k), h = Math.max(14, H * k), round = o.type === "chs" || o.type === "round";
  // the line stays put in the middle of the picture; the section moves (and turns) round it
  const cx = 62, cy = 54, sx = cx - (ax * w) / 2, sy = cy + (ay * h) / 2; // the section's middle (y runs down on screen)
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 122">`;
  s += `<g transform="rotate(${-(Number(o.rotation) || 0)} ${cx} ${cy})">`;
  s += round ? `<ellipse cx="${sx}" cy="${sy}" rx="${w / 2}" ry="${h / 2}" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.2"/>` : `<rect x="${sx - w / 2}" y="${sy - h / 2}" width="${w}" height="${h}" rx="2" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.2"/>`;
  for (const j of [1, 0, -1]) for (const i of [-1, 0, 1]) {
    const px = sx + (i * w) / 2, py = sy - (j * h) / 2, on = i === ax && j === ay;
    s += on ? `<circle cx="${px}" cy="${py}" r="4.2" fill="${acc}"/><path d="M${px - 9} ${py} h18 M${px} ${py - 9} v18" stroke="${acc}" stroke-width="1"/>`
      : `<circle class="spot" data-x="${i}" data-y="${j}" cx="${px}" cy="${py}" r="4.2"><title>${["Left", "Centre", "Right"][i + 1]} / ${["Bottom", "Centre", "Top"][j + 1]}</title></circle>`;
  }
  s += `</g><text class="cap" x="${cx}" y="116" text-anchor="middle">Looking along a member</text>`;
  // a frame from above: its lines (dashed) and its bars
  const fx = 148, fy = 22, fw = 80, fh = 56, t = 9, d = (ax * t) / 2 - t / 2; // d: from the line to the bar's outer edge, outwards
  const outer = [fx - d - t, fy - d - t, fw + 2 * (d + t), fh + 2 * (d + t)], inner = [fx - d, fy - d, fw + 2 * d, fh + 2 * d];
  s += `<path fill-rule="evenodd" d="M${outer[0]} ${outer[1]} h${outer[2]} v${outer[3]} h${-outer[2]} z M${inner[0]} ${inner[1]} h${inner[2]} v${inner[3]} h${-inner[2]} z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.2"/>`;
  s += `<rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="none" stroke="${acc}" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  s += `<text class="cap" x="${fx + fw / 2}" y="116" text-anchor="middle">A frame from above: ${ax < 0 ? "inside its lines" : ax > 0 ? "outside its lines" : "centred on its lines"}</text>`;
  box.innerHTML = `${s}</svg>`;
  for (const c of box.querySelectorAll(".spot")) c.addEventListener("click", () => { setSeg("alignX", c.dataset.x); setSeg("alignY", c.dataset.y); summaries(); });
}
const fold = (ids, open) => { for (const id of ids) $(`sec-${id}`).open = open; };

// ---- the three steps
let tab = "lines";
const TABS = ["lines", "members", "output", "settings"];
function setTab(t, keep) {
  tab = TABS.includes(t) ? t : "lines";
  for (const b of $("tabs").querySelectorAll("button")) b.classList.toggle("on", b.dataset.tab === tab);
  for (const k of TABS) $(`tab-${k}`).classList.toggle("on", k === tab);
  if (!keep) status("");
  $("scroll").scrollTop = 0;
  physcad.storage.set("tab", tab);
  showBar(); refreshPicked(); remeasure();
}
let wirePicked = async () => {}; // (the Lines step's own look at what is picked: set further down)
async function refreshPicked() {
  if (tab === "lines") return wirePicked();
  if (tab === "settings") { $("picked").textContent = "What stays the same from job to job. It is kept as you change it."; return; }
  try {
    const r = await run("picked"), n = (k, w) => `${k} ${w}${k === 1 ? "" : "s"} picked`;
    $("picked").textContent = tab === "output" ? (r.members ? `${n(r.members, "member")}: a load goes on these.` : "Lists and drawings are of every weldment in the document.")
      : r.members ? `${n(r.members, "member")}: for end caps, gussets and holes.` : r.lines ? `${n(r.lines, "line")}: Build frame puts members on them.` : "Nothing picked: pick sketch lines, a sketch or straight body edges.";
  } catch (e) { /* nothing picked */ }
}

// The grip under the panel: drag it to set the panel's height by hand, double-click it to let the
// panel size itself again.
async function watchGrip() {
  const g = $("grip"), sc = $("scroll");
  const show = () => { g.classList.toggle("set", !!manual); g.title = manual ? "The height is set by hand: drag to change it, double-click to let the panel size itself again" : "Drag to set the panel's height yourself"; };
  manual = Number(await physcad.storage.get("panelH")) || 0;
  if (manual) setMax(manual);
  show();
  let from = null;
  g.addEventListener("pointerdown", (e) => { from = { y: e.screenY, h: sc.clientHeight }; try { g.setPointerCapture(e.pointerId); } catch (x) { /* dragged without */ } e.preventDefault(); });
  g.addEventListener("pointermove", (e) => { if (!from) return; const h = from.h + (e.screenY - from.y); if (Math.abs(e.screenY - from.y) < 3 && !from.moved) return; from.moved = true; manual = Math.max(160, Math.min(4000, Math.round(h))); setMax(manual); show(); });
  const done = () => { if (from && from.moved) physcad.storage.set("panelH", manual); from = null; };
  g.addEventListener("pointerup", done); g.addEventListener("pointercancel", done);
  g.addEventListener("dblclick", () => { manual = 0; physcad.storage.set("panelH", 0); show(); remeasure(); });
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

// ---- settings that are the panel's own: page sizes and where files are saved
let prefs = { psize: "A4", dsize: "A4", rsize: "A3", folder: "" };
const savePrefs = () => physcad.storage.set("prefs", prefs);
function showFolder() {
  $("folderNow").textContent = prefs.folder ? `The cut list PDF and the cut sheet are saved into:\n${prefs.folder}` : "The cut list PDF and the cut sheet: you are asked where to save, every time.";
  $("folderNow").style.whiteSpace = "pre-wrap"; $("folderNow").style.wordBreak = "break-all";
  $("folderAsk").style.display = prefs.folder ? "" : "none";
}
async function initPrefs() {
  try { prefs = { ...prefs, ...((await physcad.storage.get("prefs")) || {}) }; } catch (e) { /* defaults */ }
  for (const id of ["psize", "dsize", "rsize"]) {
    if ([...$(id).options].some((o) => o.value === prefs[id])) $(id).value = prefs[id];
    $(id).addEventListener("change", () => { prefs[id] = $(id).value; savePrefs(); });
  }
  $("folderPick").addEventListener("click", () => busy($("folderPick"), async () => { const f = await physcad.files.pickFolder(); if (f) { prefs.folder = String(f); await savePrefs(); showFolder(); remeasure(); } }));
  $("folderAsk").addEventListener("click", async () => { prefs.folder = ""; await savePrefs(); showFolder(); remeasure(); });
  for (const id of ["stock", "kerf", "prSteel", "prStainless", "prAlu"]) $(id).addEventListener("change", () => saveList());
  $("maxMitre").addEventListener("change", () => physcad.storage.set("settings", settings()));
  showFolder();
}
// Saves one of the files; says where it went. A folder that can't be written to any more is forgotten.
async function saveFile(id, args, what) {
  let r;
  try { r = await run(id, { ...args, ...(prefs.folder ? { folder: prefs.folder } : {}) }); }
  catch (e) { if (!prefs.folder) throw e; throw new Error(`${e && e.message ? e.message : e}\n(Saving into ${prefs.folder} didn't work: choose the folder again under Settings.)`); }
  if (r && r.saved) status(`${what} saved: ${r.path || r.name || ""}`); else status(`${what} not saved.`);
}

async function init() {
  about();
  await initPrefs().catch(() => {});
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
    try { showTable(await run("cutList", listOpts())); } catch (e) { hideTable(); }
    status(inch ? "Written in inches and pounds from now on. Weldments and plates already built keep their names until they are rebuilt." : "Written in mm and kg from now on.");
  });
  $("size").addEventListener("change", applySize);
  for (const f of FIELDS) $(f).addEventListener("change", () => {
    const c = entry(), cur = c.fields.map((k) => Number($(k).value));
    const i = c.sizes.findIndex((z) => cur.every((v, k) => Math.abs(v - z[k]) < 1e-6));
    $("size").value = i < 0 ? "custom" : String(i);
  });
  watchRoom();
  watchGrip().catch(() => {});
  for (const b of $("tabs").querySelectorAll("button")) b.addEventListener("click", () => setTab(b.dataset.tab));
  $("toMembers").addEventListener("click", () => setTab("members"));
  $("toOutput").addEventListener("click", () => setTab("output"));
  const one = await physcad.storage.get("oneOpen");
  $("oneOpen").checked = one == null ? true : !!one; // on unless switched off
  const keepOne = () => { if (!$("oneOpen").checked) return; for (const t of document.querySelectorAll(".tab")) { const open = [...t.querySelectorAll("details.sec")].filter((d) => d.open); for (const d of open.slice(1)) d.open = false; } };
  $("oneOpen").addEventListener("change", () => { physcad.storage.set("oneOpen", $("oneOpen").checked); keepOne(); });
  keepOne();
  for (const ev of ["change", "click", "input"]) document.addEventListener(ev, () => setTimeout(summaries, 0));
  physcad.events.on("selectionChanged", refreshPicked);
  await initLines();
  setTab((await physcad.storage.get("tab")) || "lines", true);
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
  try { showTable(await run("cutList", listOpts())); } catch (e) { hideTable(); }
}
function buildArgs() { const args = { ...settings() }; delete args.size; return args; }

async function buildPicked() {
  await physcad.storage.set("settings", settings());
  const r = await runBuild("build", buildArgs());
  status(r.text, r.bad);
  await after();
}
$("build").addEventListener("click", () => busy($("build"), buildPicked));
$("pickSketches").addEventListener("click", () => busy($("pickSketches"), async () => {
  const r = await run("picked", { all: true });
  status(`${r.sketches} sketch${r.sketches === 1 ? "" : "es"} picked: ${r.lines} line${r.lines === 1 ? "" : "s"}. Build frame puts members on them.`);
  await refreshPicked();
}));

// Rebuild and Apply replace what is there. The first press says what will be replaced and turns
// the button into "Replace?"; a second press within a few seconds does it.
function sure(btn, fs, word, go) {
  if (btn.dataset.sure === "1") { btn.dataset.sure = ""; btn.textContent = btn.dataset.label; go(); return; }
  if (!fs.length) return;
  const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`, n = fs.reduce((a, f) => a + f.members, 0), holes = fs.reduce((a, f) => a + (f.holes || 0), 0), ends = fs.reduce((a, f) => a + (f.onEnds || 0), 0);
  const more = [holes ? "its holes are drilled again" : "", ends ? `the ${pl(ends, "plate, castor or foot").replace("foots", "feet")} on its ends ${ends === 1 ? "is" : "are"} taken off and put back on` : ""].filter(Boolean);
  status(`${word} takes out ${fs.length === 1 ? `the ${pl(n, "member")} of ${fs[0].name}` : `the ${pl(n, "member")} of ${fs.length} weldments`} and builds ${n === 1 ? "it" : "them"} again${more.length ? `; ${more.join(", and ")}` : ""}. Anything done to the members by hand is lost. Other things in the component stay. One Undo takes it all back.\nPress again to go on.`);
  btn.dataset.label = btn.textContent; btn.dataset.sure = "1"; btn.textContent = "Replace?";
  setTimeout(() => { if (btn.dataset.sure === "1") { btn.dataset.sure = ""; btn.textContent = btn.dataset.label; } }, 8000);
}
// The weldments already built: rebuild (after the sketch changed), rebuild with the settings above, delete.
async function refreshFrames() {
  try { frames = (await run("frames")).frames || []; } catch (e) { frames = []; }
  const box = $("frames");
  box.textContent = "";
  $("turnrow").style.display = frames.some((f) => f.canUpdate) ? "" : "none";
  $("allrow").style.display = frames.filter((f) => f.canUpdate).length > 1 ? "" : "none";
  $("frameshint").textContent = frames.length ? "Rebuild a weldment after changing its sketch. Holes or cuts made in its members by hand are lost." : "None yet.";
  for (const f of frames) {
    const row = document.createElement("div"); row.className = "frame";
    const head = document.createElement("div");
    const b = document.createElement("b"); b.textContent = f.name;
    head.append(b, document.createTextNode(`  ${f.label}, ${f.members} member${f.members === 1 ? "" : "s"}${f.turned ? `, ${f.turned} turned` : ""}`));
    const btns = document.createElement("div"); btns.className = "btns";
    const mk = (text, tip, fn) => { const x = document.createElement("button"); x.textContent = text; x.title = tip; x.addEventListener("click", () => fn(x)); btns.append(x); return x; };
    if (f.canUpdate) {
      mk("Rebuild", "Build it again from its lines, with the settings it was built with", (x) => sure(x, [f], "Rebuild", () => busy(x, async () => { const r = await runBuild("update", { id: f.id }); status(r.text, r.bad); await after(); })));
      mk("Apply", "Build it again with the profile, joints and placement set above", (x) => sure(x, [f], "Apply", () => busy(x, async () => { const a = buildArgs(); delete a.component; const r = await runBuild("update", { id: f.id, ...a }); status(r.text, r.bad); await after(); })));
    }
    if (f.canUpdate && f.turned) mk("Reset turns", "Put the members that were turned on their own back the way the others are", (x) => busy(x, async () => { status("Building…"); const r = await run("turn", { reset: true, id: f.id }); status([`${f.name}: turns taken off.`, ...(r.warnings || [])].join("\n")); await after(); }));
    mk("Delete", "Take its members and everything made for them out of the document", (x) => {
      if (x.dataset.sure !== "1") { x.dataset.sure = "1"; x.textContent = "Really delete?"; setTimeout(() => { x.dataset.sure = ""; x.textContent = "Delete"; }, 4000); return; }
      busy(x, async () => { const r = await run("remove", f.id ? { id: f.id } : { name: f.name }); status(`${f.name} deleted${r && r.plates ? `, with the ${r.plates} plate${r.plates === 1 ? "" : "s"}, castors or feet on its ends` : ""}.${r && r.componentKept ? " Its component holds other things, so it stays." : ""} One Undo brings it back.`); await after(); await refreshCaps(); });
    });
    row.append(head, btns); box.append(row);
  }
  showBar(); summaries(); remeasure();
}
// The row under the scrolling part: the weldment to build again, always in view on the Members step.
function showBar() {
  const can = frames.filter((f) => f.canUpdate), sel = $("barFrame"), was = sel.value;
  $("bar").classList.toggle("on", tab === "members" && can.length > 0);
  sel.innerHTML = "";
  for (const f of can) { const o = document.createElement("option"); o.value = f.id || f.name; o.textContent = `${f.name}: ${f.label}`; sel.append(o); }
  if (can.length > 1) { const o = document.createElement("option"); o.value = "*"; o.textContent = `All ${can.length} weldments`; sel.append(o); }
  if ([...sel.options].some((o) => o.value === was)) sel.value = was; else if (can.length) sel.value = can[can.length - 1].id || can[can.length - 1].name; // the newest one
}
async function barRun(apply) {
  const can = frames.filter((f) => f.canUpdate), v = $("barFrame").value, which = v === "*" ? can : can.filter((f) => (f.id || f.name) === v);
  const a = apply ? buildArgs() : {}; delete a.component;
  if (apply) await physcad.storage.set("settings", settings());
  const out = []; let bad = false;
  for (const f of which) { const r = await runBuild("update", { ...(f.id ? { id: f.id } : { name: f.name }), ...a }); out.push(r.text); bad = bad || r.bad; }
  status(out.join("\n"), bad);
  await refreshFrames(); await refreshCaps();
  try { showTable(await run("cutList", listOpts())); } catch (e) { hideTable(); }
}
const barFrames = () => { const can = frames.filter((f) => f.canUpdate), v = $("barFrame").value; return v === "*" ? can : can.filter((f) => (f.id || f.name) === v); };
$("barRebuild").addEventListener("click", () => sure($("barRebuild"), barFrames(), "Rebuild", () => busy($("barRebuild"), () => barRun(false))));
$("barApply").addEventListener("click", () => sure($("barApply"), barFrames(), "Apply", () => busy($("barApply"), () => barRun(true))));
$("turn").addEventListener("click", () => busy($("turn"), async () => {
  status("Turning…");
  const r = await run("turn", {});
  status([r.turned ? `${r.turned} member${r.turned === 1 ? "" : "s"} turned 90° (${r.weldments.join(", ")} built again).` : "Nothing turned.", ...(r.warnings || [])].join("\n"));
  await after();
}));
$("rebuildAll").addEventListener("click", () => sure($("rebuildAll"), frames.filter((q) => q.canUpdate), "Rebuild all", () => busy($("rebuildAll"), async () => {
  const out = []; let bad = false;
  for (const f of frames.filter((q) => q.canUpdate)) { const r = await runBuild("update", { id: f.id }); out.push(r.text); bad = bad || r.bad; }
  status(out.join("\n"), bad);
  await after();
})));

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
// ---- gussets, holes, castors and feet
const gStatus = (text, err) => { $("gStatus").textContent = text || ""; $("gStatus").style.color = err ? "var(--error)" : ""; remeasure(); };
const tryG = (id, fn) => $(id).addEventListener("click", async () => { const b = $(id); b.disabled = true; try { await fn(); } catch (e) { gStatus(e && e.message ? e.message : String(e), true); } b.disabled = false; });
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
  // the loads: an arrow the way each pushes, its head on the (bent) member where it acts
  const ends = a.segs.flatMap((g) => [[g.a, g.da], [g.b, g.db]]), AL = size * 0.13;
  const arrows = (a.loadAt || []).map((l) => {
    let best = null; for (const [P, d] of ends) { const q = Math.hypot(P[0] - l.at[0], P[1] - l.at[1], P[2] - l.at[2]); if (!best || q < best.q) best = { q, P, d }; }
    const tip = best && best.q < size * 0.05 ? moved(best.P, best.d) : l.at, n = Math.hypot(l.F[0], l.F[1], l.F[2]) || 1;
    return { tip, tail: [tip[0] - (l.F[0] / n) * AL, tip[1] - (l.F[1] / n) * AL, tip[2] - (l.F[2] / n) * AL], kg: n / 9.81, spread: !!l.spread };
  });
  const pts = [...a.segs.flatMap((s) => [iso(s.a), iso(s.b), iso(moved(s.a, s.da)), iso(moved(s.b, s.db))]), ...arrows.map((w) => iso(w.tail))];
  const x0 = Math.min(...pts.map((q) => q[0])), x1 = Math.max(...pts.map((q) => q[0])), y0 = Math.min(...pts.map((q) => q[1])), y1 = Math.max(...pts.map((q) => q[1]));
  const W = 270, pad = arrows.length ? 16 : 10, k = (W - 2 * pad) / Math.max(x1 - x0, 1), H = Math.round((y1 - y0) * k + 2 * pad);
  const T = (q) => `${(pad + (q[0] - x0) * k).toFixed(1)},${(pad + (q[1] - y0) * k).toFixed(1)}`;
  const col = (u) => { const t = Math.max(0, Math.min(1, u)); return `hsl(${Math.round(125 - 125 * t)}, 75%, 50%)`; }; // green: at ease; red: at its yield strength
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%">`;
  for (const g of a.segs) s += `<polyline points="${T(iso(g.a))} ${T(iso(g.b))}" stroke="#7d8794" stroke-width="1" stroke-dasharray="3 2" fill="none"/>`;
  for (const g of a.segs) s += `<polyline points="${T(iso(moved(g.a, g.da)))} ${T(iso(moved(g.b, g.db)))}" stroke="${col(g.util)}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
  for (const f of a.feetAt) { const q = T(iso(f)).split(",").map(Number); s += `<path d="M${q[0]} ${q[1]} l-5 8 h10 z" fill="#7d8794"/>`; }
  for (const w of arrows) {
    const [x1, y1] = T(iso(w.tail)).split(",").map(Number), [x2, y2] = T(iso(w.tip)).split(",").map(Number), L = Math.hypot(x2 - x1, y2 - y1) || 1, dx = (x2 - x1) / L, dy = (y2 - y1) / L;
    const hx = x2 - dx * 7, hy = y2 - dy * 7, label = inch ? `${r3(w.kg * LB, 0)} lb` : `${r3(w.kg, 0)} kg`;
    s += `<g stroke="currentColor" fill="currentColor"><line x1="${x1}" y1="${y1}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke-width="1.4"/><path d="M${x2} ${y2} L${(hx - dy * 3).toFixed(1)} ${(hy + dx * 3).toFixed(1)} L${(hx + dy * 3).toFixed(1)} ${(hy - dx * 3).toFixed(1)} z" stroke="none"/><text x="${(x1 + 3).toFixed(1)}" y="${(y1 + (Math.abs(dx) > 0.3 ? -3 : dy > 0 ? 2 : 9)).toFixed(1)}" font-size="8" stroke="none">${label}${w.spread ? " spread" : ""}</text></g>`;
  }
  $("femView").innerHTML = `${s}</svg><p class="note" style="margin: 2px 0 6px">Dashed: as built. Solid: bent, shown ${ex >= 10 ? Math.round(ex) : ex.toFixed(1)} times too much. Green is at ease, red is at the yield strength.${arrows.length ? " Arrows: the loads, where they push." : ""}</p>`;
}
$("femAdd").addEventListener("click", async () => {
  const b = $("femAdd"); b.disabled = true;
  try { const r = await run("loadAdd", { kg: metric("femKg"), dir: $("femDir").value, how: $("femHow").value }); femStatus(`Added: ${r.added}.`); await refreshLoads(); } catch (e) { femStatus(e && e.message ? e.message : String(e), true); }
  b.disabled = false;
});
const femHowShown = () => { const pt = $("femHow").value === "point"; $("femPointHint").style.display = pt ? "" : "none"; $("femAdd").textContent = pt ? "Add this load at the picked point" : "Add this load on the picked members"; remeasure(); };
$("femHow").addEventListener("change", femHowShown);
const femArgs = () => ({ feet: $("femFeet").value, selfWeight: $("femSelf").checked, yields: { steel: metric("ySteel"), stainless: metric("yStainless"), aluminium: metric("yAlu") } });
for (const [id, pdf] of [["femSheet", false], ["femPdf", true]]) $(id).addEventListener("click", async () => {
  const b = $(id); b.disabled = true; femStatus("Making the report sheet…");
  try {
    const r = await run("analysisReport", { ...femArgs(), size: prefs.rsize, pdf });
    femStatus([`Report sheet made: it is in the drawings${pdf && r.saved ? ", and saved as a PDF" : ""}.`, ...(r.failed || [])].join("\n"), (r.failed || []).length > 0);
  } catch (e) { femStatus(e && e.message ? e.message : String(e), true); }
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
    putMetric("femKg", fs.kg > 0 ? fs.kg : 100); if (fs.dir) $("femDir").value = fs.dir; if (fs.how) $("femHow").value = fs.how; femHowShown();
    await refreshLoads();
  } catch (e) { /* defaults */ }
  try {
    const cat = await run("castors"); castors = cat.castors;
    $("capFit").innerHTML = `<option value="">(own sizes)</option>` + castors.map((c) => `<option value="${c.size}" title="Plate ${c.plate.join(" x ")}, holes ${c.holes[0]} x ${c.holes[1]} Ø${c.holes[2]}">Castor ${c.size} (${c.plate.join(" x ")})</option>`).join("");
    $("footKind").innerHTML = castors.map((c) => `<option value="castor:${c.size}" title="${c.size} mm wheel, ${c.height} mm high">Castor ${c.size}</option>`).join("") + cat.feet.map((f) => `<option value="foot:${f.size}">Foot M${f.size}</option>`).join("");
    $("footKind").value = "castor:100";
  } catch (e) { /* no list */ }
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
  $("table").innerHTML = h + `</table>`;
  const pcs = l.rows.reduce((a, r) => a + r.qty, 0);
  $("listNote").textContent = `${l.rows.length} different piece${l.rows.length === 1 ? "" : "s"}, ${pcs} in all${l.nest ? `; bars of ${l.stockS || l.stock}` : ""}.`;
  $("sum-list").textContent = `${pcs} piece${pcs === 1 ? "" : "s"}`;
  $("list").textContent = "Hide cut list"; remeasure();
}
function hideTable() { $("table").innerHTML = ""; $("listNote").textContent = ""; $("list").textContent = "Show cut list"; remeasure(); }
// what the cut list is worked out with: the bar plan and the prices
const listOpts = () => ({ stock: Number($("stock").value) || 0, kerf: Number($("kerf").value) || 0, prices: { steel: Number($("prSteel").value) || 0, stainless: Number($("prStainless").value) || 0, aluminium: Number($("prAlu").value) || 0 } });
const saveList = () => physcad.storage.set("listOpts", { ...listOpts(), welds: $("weldSym").checked });
$("list").addEventListener("click", () => busy($("list"), async () => {
  if ($("table").innerHTML) { hideTable(); status(""); return; }
  await saveList(); $("listNote").textContent = "Working the cut list out…";
  try { showTable(await run("cutList", listOpts())); } catch (e) { hideTable(); throw e; }
  status(`Cut list: ${$("listNote").textContent}`);
  try { $("table").scrollIntoView({ block: "nearest" }); } catch (e) { /* shown anyway */ }
}));
$("pdf").addEventListener("click", () => busy($("pdf"), async () => { await saveList(); await saveFile("saveCutList", { ...listOpts(), format: "pdf", size: prefs.psize }, "Cut list PDF"); }));
$("sheet").addEventListener("click", () => busy($("sheet"), async () => { await saveFile("saveCutSheet", {}, "Cut sheet"); }));
const drawn = (r) => status(`${r.made.length} drawing${r.made.length === 1 ? "" : "s"} made.${r.failed.length ? "\n" + r.failed.join("\n") : ""}`, r.failed.length > 0);
$("drawings").addEventListener("click", () => busy($("drawings"), async () => drawn(await run("drawings", { size: prefs.dsize, iso: $("iso").checked, welds: $("weldSym").checked }))));
$("partdrawings").addEventListener("click", () => busy($("partdrawings"), async () => drawn(await run("drawings", { perPart: true }))));


// ================================================================ the Lines step
// (what used to be the Wireframe plugin's panel; its commands are the plugin's wire… ones)
const LINES = (() => {
const run = (id, args) => physcad.commands.run(`wire${id[0].toUpperCase()}${id.slice(1)}`, args || {});
const val = (id) => Number($(id).value);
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
  if (tab === "lines") $("picked").textContent = parts.length ? `${parts.join(" and ")} picked.` : "Nothing picked: the tools below say what each needs.";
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
  const box = $("wires"); box.textContent = "";
  $("wallrow").style.display = ws.length ? "" : "none";
  $("wRebuildAll").style.display = ws.some((w) => w.canRebuild) ? "" : "none";
  $("wireshint").textContent = ws.length ? "New lines are picked as they are made, ready for the Members step." : "None yet: make a frame from sizes, or draw a sketch and raise it.";
  $("sum-wires").textContent = ws.length ? String(ws.length) : "none";
  for (const w of ws) {
    const row = document.createElement("div"); row.className = "frame";
    const head = document.createElement("div"), b = document.createElement("b"); b.textContent = w.name;
    head.append(b, document.createTextNode(`  ${w.what}, ${w.lines} line${w.lines === 1 ? "" : "s"}`));
    const btns = document.createElement("div"); btns.className = "btns";
    const mk = (text, tip, fn) => { const x = document.createElement("button"); x.textContent = text; x.title = tip; x.addEventListener("click", () => fn(x)); btns.append(x); return x; };
    mk("Members →", "Pick this wireframe's lines and go to the Members step, to build on them", (x) => busy(x, async () => { const r = await run("select", { id: w.id }); setTab("members"); status(`${r.selected} line${r.selected === 1 ? "" : "s"} of ${w.name} picked: choose the profile and press Build frame.`); }));
    mk("Pick", "Pick this wireframe's lines (and the outline it was raised from)", (x) => busy(x, async () => { const r = await run("select", { id: w.id }); status(`${r.selected} line${r.selected === 1 ? "" : "s"} picked.`); }));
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

const KEEP = ["rh", "jfd", "jtd", "sat", "ax", "ay", "az", "bx", "by", "bz", "bleg", "dcount", "rx", "ry", "rz", "rcount", "mat"], KEEPSEL = ["jfrom", "jto", "splane", "mplane", "stype", "rcross"], KEEPCHK = ["routline", "psketch", "shapeBuild"];
async function save() {
  const s = { shapeVals };
  for (const id of KEEP) s[id] = val(id);
  for (const id of KEEPSEL) s[id] = $(id).value;
  for (const id of KEEPCHK) s[id] = $(id).checked;
  await physcad.storage.set("linesPanel", s);
}
const after = async (r) => { made(r); await save(); await refreshList(); };
const go = (id, fn) => $(id).addEventListener("click", () => busy($(id), fn));

go("shapeGo", async () => {
  const r = await run("shape", shapeArgs()); await after(r);
  if (r.note) status(`${$("status").textContent}\n${r.note}`);
  if ($("shapeBuild").checked) { setTab("members", true); await buildPicked(); } // its lines are picked: members on them at once
});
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
go("wRebuildAll", async () => { const r = await run("rebuild", {}); status([`${r.rebuilt.length} wireframe${r.rebuilt.length === 1 ? "" : "s"} made again.`, ...r.failed].join("\n"), r.failed.length > 0); await refreshList(); });

async function init() {
  const s = (await physcad.storage.get("linesPanel")) || {};
  shapes = (await run("shapes")).shapes; shapeVals = s.shapeVals || {};
  $("stype").innerHTML = shapes.map((q) => `<option value="${q.type}">${q.name}</option>`).join("");
  $("stype").addEventListener("change", showShape);
  for (const id of KEEP) if (typeof s[id] === "number" && isFinite(s[id])) $(id).value = s[id];
  for (const id of KEEPSEL) if (s[id]) $(id).value = s[id];
  for (const id of KEEPCHK) if (typeof s[id] === "boolean") $(id).checked = s[id];
  showShape();
  for (const id of ["jfrom", "jto", "jfd", "jtd"]) for (const ev of ["change", "input"]) $(id).addEventListener(ev, () => setTimeout(refreshPicked, 0));
  try { physcad.events.on("documentOpened", () => { refreshList(); }); } catch (e) { /* not in this version */ }
  await refreshList();
}
return { init, refreshPicked };
})();
wirePicked = LINES.refreshPicked;
const initLines = LINES.init;

init().catch((e) => status(e && e.message ? e.message : String(e), true));
