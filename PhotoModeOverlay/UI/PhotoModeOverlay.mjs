/*!
 * Cities: Skylines II UI Module
 *
 * Id: PhotoModeOverlay
 * Version: 2.0.2
 * Dependencies:
 *
 * Hand-written (no build step). Uses the game's own React and cs2/* modules, and the game's own
 * photo mode classes and components, so the panel looks like (and scales with) the game's panel.
 */

const React = window.React;
const h = React.createElement;
const api = window["cs2/api"];
const modding = window["cs2/modding"];
const ui = window["cs2/ui"] || {};

const G = "PhotoModeOverlay";
const stateBinding = api.bindValue(G, "state", "{}");
const hotkeyBinding = api.bindValue(G, "hotkey", "");
const shutterBinding = api.bindValue(G, "shutter", "");

// The game's own state: which panel is open, and whether its UI is hidden ("Hide UI" = free camera screen).
// Photo mode stays the active panel while the UI is hidden, even though the photo mode panel (and our
// PMO button in it) is gone, so this is what tells "UI hidden" apart from "left photo mode".
const activePanelBinding = api.bindValue("game", "activePanel", null);
const activeScreenBinding = api.bindValue("game", "activeScreen", 0);
const PHOTO_MODE_PANEL = "Game.UI.InGame.PhotoModePanel";
const SCREEN_FREE_CAMERA = 1;

const log = (msg) => console.log("[PhotoModeOverlay] " + msg);

// ---------------------------------------------------------------- the game's own styles and components

/** Looks up one of the game's UI modules; missing ones fall back to plain elements. */
function gameModule(path, name) {
  try {
    const m = modding.getModule(path, name);
    if (!m) log("Not found in the game's UI: " + path + " / " + name);
    return m;
  } catch (e) {
    log("Not found in the game's UI: " + path + " / " + name + ": " + e);
    return undefined;
  }
}

const cls = {
  photo: gameModule("game-ui/game/components/photo-mode/photo-mode-panel.module.scss", "classes") || {},
  photoTheme: gameModule("game-ui/game/components/photo-mode/photo-mode-panel-theme.module.scss", "classes") || {},
  panel: gameModule("game-ui/common/panel/panel.module.scss", "classes") || {},
  panelTheme: gameModule("game-ui/common/panel/themes/default.module.scss", "classes") || {},
  row: gameModule("game-ui/game/components/photo-mode/widgets/photo-mode-container.module.scss", "classes") || {},
  toggle: gameModule("game-ui/game/widgets/toggle-field/toggle-field.module.scss", "classes"),
  dropdownTheme: gameModule("game-ui/menu/themes/dropdown.module.scss", "classes"),
  dropdownField: gameModule("game-ui/game/widgets/dropdown-field/dropdown-field.module.scss", "classes") || {},
};
const GameCheckbox = gameModule("game-ui/common/input/toggle/checkbox/checkbox.tsx", "Checkbox");
const GameSlider = gameModule("game-ui/common/input/slider/slider.tsx", "Slider");

const cx = (...names) => names.filter((n) => typeof n === "string" && n).join(" ");

/** If one of the game's components fails to draw, show a plain stand-in instead of breaking the panel. */
class Safe extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e) { log("A game component failed; using a plain one instead: " + e); }
  render() { return this.state.failed ? this.props.fallback || null : this.props.children; }
}

// ---------------------------------------------------------------- formats and overlays

const FORMATS = [
  { key: "thumb", label: "Thumb 1:1", tab: "Thumb 1:1" },
  { key: "preview", label: "Preview 16:9", tab: "Preview 16:9" },
  { key: "youtube", label: "YouTube 16:9", tab: "YouTube 16:9" },
];
const THUMB_W = 9 / 16; // a square inside the 16:9 frame

/** YouTube red, see-through so it reads as a zone rather than a solid block. */
const TIMESTAMP_RED = "rgba(255,0,0,0.6)";

// Values written to the layout file's overlays.guides ("none" when the Guides switch is off).
// Readers treat a value they don't know as "thirds".
const GUIDE_TYPES = [
  { value: "thirds", label: "Thirds" },
  { value: "centre", label: "Centre lines" },
  { value: "golden", label: "Golden ratio" },
  { value: "diagonals", label: "Diagonals" },
];
const GOLDEN = [0.382, 0.618];

/** The panel's overlay switches. Stored in PMO's own ui_settings.json, not a shared file. */
const DEFAULT_OVERLAYS = {
  guidesOn: true, guides: "thirds",
  margins: true, margin_pct: 5,
  crop_tint: true, crop_tint_opacity: 0.6,
  timestamp_zone: true,
  pdx_badge: true,
  loading_screen: false,
  logo_text: true,
  reference_opacity: 0.7, // the Reference image row's slider (the row itself is off each session)
};
const REFERENCE_MIN = 0.1;

/** Overlay rows in panel order, and the formats each one applies to. */
const OVERLAY_ROWS = [
  { key: "guidesOn", label: "Guides", formats: ["thumb", "preview", "youtube"] },
  { key: "margins", label: "Margins", formats: ["thumb", "preview", "youtube"] },
  // Thumb always; Preview and YouTube only on screens that aren't 16:9 (see cropTintApplies).
  { key: "crop_tint", label: "Crop tint", formats: ["thumb", "preview", "youtube"] },
  { key: "timestamp_zone", label: "Video timestamp", formats: ["youtube"] },
  { key: "pdx_badge", label: "PDX Mods badge", formats: ["thumb"] },
  { key: "loading_screen", label: "Loading screen", formats: ["preview"] },
  // ModShot's picture of a split thumbnail's filled slots, for lining up the next one. Not an overlay
  // switch in ui_settings.json: off at the start of every session (store.s.referenceOn).
  { key: "reference", label: "Reference image", formats: ["youtube"] },
  { key: "logo_text", label: "Text and images", formats: ["thumb", "preview", "youtube"] },
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n;

/** The format's crop, as fractions of the clean 16:9 frame (docs/SHARED-FORMATS.md). */
function cropFor(format, thumbCropX) {
  if (format === "thumb") return { x: round(clamp(thumbCropX, 0, 1 - THUMB_W), 5), y: 0, w: THUMB_W, h: 1 };
  return { x: 0, y: 0, w: 1, h: 1 };
}

/** The overlays object for the layout file. Rows that don't apply to the format are left out. */
function overlaysFor(format, o) {
  const out = {
    // The shared doc names the guide type ("thirds"); "none" records the Guides switch being off.
    guides: o.guidesOn ? o.guides : "none",
    margins: !!o.margins,
    margin_pct: o.margin_pct,
    logo_text: !!o.logo_text,
  };
  if (format === "thumb") { out.crop_tint = !!o.crop_tint; out.crop_tint_opacity = o.crop_tint_opacity; }
  if (format === "youtube") out.timestamp_zone = !!o.timestamp_zone;
  if (format === "thumb") out.pdx_badge = !!o.pdx_badge;
  if (format === "preview") out.loading_screen = !!o.loading_screen;
  return out;
}

/** Rounds like Unity's Mathf.RoundToInt (halves go to the even number), so edges match the C# side. */
function roundToInt(v) {
  const f = Math.floor(v);
  if (Math.abs(v - f - 0.5) < 1e-6) return f % 2 === 0 ? f : f + 1;
  return Math.round(v);
}

/** Same centred 16:9 frame the C# side crops to (Capture.Frame16x9). */
function frameRect(W, H) {
  let w = W, hh = H;
  if (W * 9 > H * 16) w = roundToInt((H * 16) / 9);
  else if (W * 9 < H * 16) hh = roundToInt((W * 9) / 16);
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - hh) / 2), w, h: hh };
}

/** True when the screen is 16:9, so the clean shot keeps all of it. */
function is16x9(W, H) {
  const f = frameRect(W, H);
  return f.x === 0 && f.y === 0;
}

/**
 * The part of the screen that is saved, in whole screen pixels: the format's crop inside the 16:9
 * frame, rounded exactly as the C# side crops (Capture.RenderPreview and the cropped copy).
 */
function savedRect(frame, c) {
  return {
    x: frame.x + roundToInt(c.x * frame.w), y: frame.y + roundToInt(c.y * frame.h),
    w: Math.max(1, roundToInt(c.w * frame.w)), h: Math.max(1, roundToInt(c.h * frame.h)),
  };
}

/** Crop tint's strongest setting: the scene always stays faintly visible under it. */
const CROP_TINT_MAX = 0.9;

/** The Crop tint row applies to Thumb (its square crop) and, on screens that aren't 16:9, to every format. */
const cropTintApplies = (format, W, H) => format === "thumb" || !is16x9(W, H);

// ---------------------------------------------------------------- text and image layers

// Layers follow docs/SHARED-FORMATS.md. Format version 2: x and y are fractions of the crop's width and
// height, lengths (text size, outline, shadow) fractions of the crop's height, image width a fraction
// of the crop's width. Stored back to front.

const clone = (o) => JSON.parse(JSON.stringify(o));
const num = (v, fallback) => (typeof v === "number" && isFinite(v) ? v : fallback);
const NEW_TEXT = "Your text here";

function normAngle(a) {
  a = ((a + 180) % 360 + 360) % 360 - 180;
  return round(a, 2);
}

/** Only the four classic Windows styles are split off; weights stay in the family ("Arial Black"). */
function splitFace(face) {
  face = (face || "").trim();
  for (const style of ["Bold Italic", "Regular", "Italic", "Bold"]) {
    if (face.toLowerCase().endsWith(" " + style.toLowerCase())) {
      return { family: face.slice(0, face.length - style.length - 1).trim(), style };
    }
  }
  return { family: face, style: "Regular" };
}

const faceOf = (l) => (l.font_style && l.font_style !== "Regular" ? `${l.font_family} ${l.font_style}` : l.font_family || "Arial Black");

function hexToRgba(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = m ? parseInt(m[1], 16) : 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

let idCount = 0;
const newId = (prefix) => prefix + Date.now().toString(36) + (idCount++).toString(36);

const DEFAULT_OUTLINE_TEXT = { enabled: true, color: "#000000", width: 0.006 };
const DEFAULT_OUTLINE_IMAGE = { enabled: false, color: "#FFFFFF", width: 0.006 };
const DEFAULT_SHADOW = { enabled: false, color: "#000000", opacity: 0.6, offset_x: 0.004, offset_y: 0.006, blur: 0.008 };

function newTextLayer() {
  return {
    type: "text", id: newId("t"), visible: true,
    text: NEW_TEXT, follow_name: false,
    font_family: "Arial Black", font_style: "Regular", size: 0.12, color: "#FFFFFF",
    align: "center", line_spacing: 1.0, x: 0.5, y: 0.5, rotation: 0,
    outline: { ...DEFAULT_OUTLINE_TEXT },
    shadow: { ...DEFAULT_SHADOW },
  };
}

function newImageLayer(file) {
  return {
    type: "image", id: newId("i"), visible: true,
    file, x: 0.5, y: 0.5, width: 0.15, rotation: 0,
    outline: { ...DEFAULT_OUTLINE_IMAGE },
  };
}

const isEmptyText = (l) => l.type === "text" && !l.follow_name && !(l.text || "").trim();

/** Layers read from a file (working layout or preset): known types only, every layer with an id, no empty text. */
function readLayers(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list
    .filter((l) => l && typeof l === "object" && (l.type === "text" || l.type === "image") && !isEmptyText(l))
    .map((l) => {
      const copy = clone(l);
      if (typeof copy.id !== "string" || !copy.id || seen.has(copy.id)) copy.id = newId(copy.type === "text" ? "t" : "i");
      seen.add(copy.id);
      return copy;
    });
}

/** Layers as written to a layout or preset: empty text layers are never written; Use name text is the Name. */
function layersForSave(list, name) {
  return clone(list)
    .filter((l) => !isEmptyText(l))
    .map((l) => { if (l.type === "text" && l.follow_name) l.text = name; return l; });
}

// ---------------------------------------------------------------- store

const store = {
  s: {
    inPhotoMode: false,      // our PMO button is in the game's photo mode panel right now
    photoActive: false,      // photo mode is on (also while the game's UI is hidden)
    open: true,              // PMO shown at all (the PMO button in the game's panel)
    panelHidden: false,      // the pill and panel hidden by the hotkey; overlays stay
    hideAll: false,          // the pill's Hide all UI: the game's UI and the pill hidden, overlays stay
    collapsed: false,        // only the bottom row (the pill) shows
    docked: true,            // on top of the game's photo mode panel (first run)
    undockedPos: { x: 0.7, y: 0.5 }, // where the pill was put, top-left corner as fractions of the screen
    format: "youtube",       // first run: YouTube 16:9
    thumbCropX: (1 - THUMB_W) / 2,
    overlays: { ...DEFAULT_OVERLAYS },
    overlaysOn: true,        // the pill's master switch; the individual switches are kept as they are
    mapName: "",
    layers: { thumb: [], preview: [], youtube: [] },  // each format keeps its own text and image layers
    presets: { thumb: "", preview: "", youtube: "" }, // the preset each format's layers came from
    selectedId: null,        // the selected layer (in the current format)
    editingId: null,         // the text layer being typed into on screen
    editStartText: "",       // its text when typing began, for Undo
    removed: null,           // { format, index, layer, n }: an emptied text layer, for "Text removed · Undo"
    recentColours: [],
    snap: true,              // layers snap to the crop's edges, centre and margins while dragged (Shift = free)
    snapLines: null,         // { x: [px], y: [px] } in the crop, while a drag is snapped
    workingExtra: {},        // fields in current_layout.json this version doesn't use, kept on save
    uiExtra: {},             // fields in ui_settings.json this version doesn't use, kept on save
    restored: false,
    uiRestored: false,
    rootMounted: false,
    hotkeysInGame: false,
    capturing: false,        // true while the game takes its picture: everything of ours gets out of the way
    previewPose: false,      // true while the rough preview is rendered: only the overlays show
    roughPreview: true,      // panel switch: also save a rough preview (cropped to the format, overlays drawn)
    onboarded: false,        // the first-run pointer has been dismissed
    referenceOn: false,      // Reference image row (YouTube): never saved, so it's off at the start of every session
    cardOpen: false,         // the YouTube preview card is open (only shows in the YouTube format)
    cardPos: null,           // { x, y }: where the card was dragged (top-left, fractions of the screen), or null
  },
  listeners: new Set(),
  set(patch) {
    Object.assign(this.s, typeof patch === "function" ? patch(this.s) : patch);
    this.listeners.forEach((f) => f());
  },
};

// Handy when debugging in the game's UI dev tools: window.__pmoStore.s
window.__pmoStore = store;

function useStore() {
  const [, force] = React.useReducer((x) => x + 1, 0);
  React.useEffect(() => {
    store.listeners.add(force);
    return () => store.listeners.delete(force);
  }, []);
  return store.s;
}

function useServerState() {
  const raw = api.useValue(stateBinding);
  return React.useMemo(() => {
    try { return JSON.parse(raw || "{}"); } catch (e) { return {}; }
  }, [raw]);
}

// ---------------------------------------------------------------- saving state

let uiTimer = null;
function scheduleUiSave() {
  if (!store.s.uiRestored) return;
  if (uiTimer) clearTimeout(uiTimer);
  uiTimer = setTimeout(() => {
    const s = store.s;
    api.trigger(G, "saveUi", JSON.stringify({
      ...s.uiExtra, format_version: 1,
      open: s.open, collapsed: s.collapsed, format: s.format, thumbCropX: s.thumbCropX,
      dock: { docked: s.docked, x: s.undockedPos.x, y: s.undockedPos.y },
      overlays: s.overlays, overlaysOn: s.overlaysOn, recentColours: s.recentColours, snap: s.snap,
      roughPreview: s.roughPreview, onboarded: s.onboarded, card: s.cardOpen, cardPos: s.cardPos,
      gamePanel: lastGamePanel,
    }));
  }, 400);
}

/** current_layout.json (PMO's own file): the Name, and each format's layers and preset. */
let workTimer = null;
function scheduleWorkingSave() {
  if (!store.s.restored) return;
  if (workTimer) clearTimeout(workTimer);
  workTimer = setTimeout(() => {
    const s = store.s;
    const formats = {};
    for (const f of FORMATS) formats[f.key] = { preset: s.presets[f.key] || "", layers: s.layers[f.key] || [] };
    api.trigger(G, "saveWorking", JSON.stringify({ ...s.workingExtra, format_version: 2, map_name: s.mapName.trim(), formats }));
  }, 600);
}

function setOverlay(key, value) {
  store.set((s) => ({ overlays: { ...s.overlays, [key]: value } }));
  scheduleUiSave();
}

function setFormat(format) {
  if (format === store.s.format) return;
  deselect();
  store.set({ format });
  scheduleUiSave();
}

// ---------------------------------------------------------------- layer actions

const currentLayers = () => store.s.layers[store.s.format] || [];
const findLayer = (id) => currentLayers().find((l) => l.id === id);

/** Changes one format's layer list (the current one unless given). fn gets a copy and may return a new list. */
function setLayers(fn, format = store.s.format) {
  store.set((s) => {
    const list = clone(s.layers[format] || []);
    return { layers: { ...s.layers, [format]: fn(list) || list } };
  });
  scheduleWorkingSave();
}

function updateLayer(id, fn) {
  setLayers((list) => list.map((l) => (l.id === id ? fn(l) || l : l)));
}

function selectLayer(id) {
  if (store.s.editingId && store.s.editingId !== id) finishEdit();
  // A drag doesn't move focus, so a text box (the Name field, font search) could keep the arrow keys.
  if (store.s.editingId !== id && isTyping()) { try { document.activeElement.blur(); } catch (e) { /* keep */ } }
  if (store.s.selectedId !== id) store.set({ selectedId: id });
}

function deselect() {
  if (store.s.editingId) finishEdit();
  if (store.s.selectedId) store.set({ selectedId: null });
}

/** Double-click on text: type into it on screen. */
function startEdit(id) {
  const l = findLayer(id);
  if (!l || l.type !== "text" || l.follow_name) return;
  store.set({ selectedId: id, editingId: id, editStartText: l.text || "" });
}

/** Typing ends. A text layer whose text was cleared is removed, with "Text removed · Undo" for about 5 seconds. */
let removedCount = 0;
function finishEdit() {
  const s = store.s;
  const id = s.editingId;
  if (!id) return;
  store.set({ editingId: null });
  const l = findLayer(id);
  if (!l || !isEmptyText(l)) return;
  const index = currentLayers().findIndex((x) => x.id === id);
  // Undo brings it back with its text settings, and the text it had before it was cleared.
  const layer = { ...clone(l), text: s.editStartText.trim() ? s.editStartText : NEW_TEXT };
  setLayers((list) => list.filter((x) => x.id !== id));
  store.set({ selectedId: null, removed: { format: s.format, index, layer, n: ++removedCount } });
}

function undoRemove() {
  const r = store.s.removed;
  if (!r) return;
  setLayers((list) => { list.splice(clamp(r.index, 0, list.length), 0, r.layer); return list; }, r.format);
  store.set({ removed: null });
  if (r.format === store.s.format) selectLayer(r.layer.id);
}

/** Adds a layer to the current format, selects it, and makes sure text and images are showing. */
function addLayer(layer) {
  deselect();
  setLayers((list) => { list.push(layer); return list; });
  store.set((s) => ({ selectedId: layer.id, overlaysOn: true, overlays: { ...s.overlays, logo_text: true } }));
  scheduleUiSave();
}

function deleteLayer(id) {
  setLayers((list) => list.filter((l) => l.id !== id));
  if (store.s.selectedId === id) store.set({ selectedId: null, editingId: null });
}

/** d = +1 brings forward (later in the list = in front), -1 sends back. */
function moveLayer(id, d) {
  setLayers((list) => {
    const i = list.findIndex((l) => l.id === id), j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return list;
    const t = list[i]; list[i] = list[j]; list[j] = t;
    return list;
  });
}

function duplicateLayer(id) {
  const l = findLayer(id);
  if (!l) return;
  const copy = { ...clone(l), id: newId(l.type === "text" ? "t" : "i"), x: round(num(l.x, 0.5) + 0.03), y: round(num(l.y, 0.5) + 0.03) };
  setLayers((list) => { list.splice(list.findIndex((x) => x.id === id) + 1, 0, copy); return list; });
  store.set({ selectedId: copy.id });
}

// ---------------------------------------------------------------- presets

/** Presets for this format, plus those without a format (older ones, or from ModShot), which fit any. */
const presetsFor = (server, format) => (server.presets || []).filter((p) => p && (!p.format || p.format === format));

function applyPreset(p) {
  deselect();
  const layers = readLayers(p.layers);
  store.set((s) => ({ layers: { ...s.layers, [s.format]: layers }, presets: { ...s.presets, [s.format]: p.preset || "" } }));
  scheduleWorkingSave();
}

/** Saves the current format's layers as a preset with that format. The C# side adds the fixed fields. */
function savePreset(name) {
  const s = store.s;
  const n = name.trim();
  if (!n) return;
  api.trigger(G, "savePreset", JSON.stringify({ name: n, layout: { preset: n, format: s.format, layers: layersForSave(currentLayers(), "") } }));
  store.set((st0) => ({ presets: { ...st0.presets, [st0.format]: n } }));
  scheduleWorkingSave();
}

function cycleFormat() {
  const i = FORMATS.findIndex((f) => f.key === store.s.format);
  setFormat(FORMATS[(i + 1) % FORMATS.length].key);
}

// ---------------------------------------------------------------- capture

/** What the panel sends with a capture; the C# side adds format_version, created_by, image and map_name. */
function captureLayout() {
  const s = store.s;
  return {
    preset: s.presets[s.format] || "",
    format: s.format,
    crop: cropFor(s.format, s.thumbCropX),
    overlays: overlaysFor(s.format, s.overlays),
    layers: layersForSave(currentLayers(), s.mapName.trim()),
  };
}

/** Pill button: hide the game's UI (as its own Hide UI button does) and the pill; the overlays stay.
 *  Bringing the game's UI back brings the pill back too. */
function hideAllUi() {
  store.set({ hideAll: true });
  if (!document.body.classList.contains("hide-ui")) {
    try { api.trigger("game", "setActiveScreen", 1); } catch (e) { log("Couldn't hide the game's UI: " + e); }
  }
}

/** Ctrl+Shift+H: hide the pill and panel, or bring them back (also after Hide all UI). */
function togglePanelHidden() {
  const s = store.s;
  if (s.panelHidden || s.hideAll) store.set({ panelHidden: false, hideAll: false });
  else store.set({ panelHidden: true });
}

// Which load of current_layout.json / ui_settings.json the panel has applied (server.loadId bumps after a restore).
let loadedWorking = -1, loadedUi = -1;

// The rough preview is a render of the screen, which includes the game's UI. For that one frame, hide the
// game's UI the way its own Hide UI does (the "hide-ui" class on <body>, which fades the game's UI container
// out) without changing the game's state, and draw only the overlays outside that container.
let previewAddedHideUi = false;

function startPreviewPose() {
  previewAddedHideUi = !document.body.classList.contains("hide-ui");
  if (previewAddedHideUi) document.body.classList.add("hide-ui");
  store.set({ capturing: false, previewPose: true });
}

function endPreviewPose() {
  if (previewAddedHideUi) document.body.classList.remove("hide-ui");
  previewAddedHideUi = false;
  if (store.s.previewPose) store.set({ previewPose: false });
}

function capture() {
  deselect(); // ends typing, so an emptied text layer isn't captured
  const s = store.s;
  // Max detail and the cropped copy are set in Options; the rough preview is the panel's switch.
  api.trigger(G, "capture", JSON.stringify({ name: s.mapName, layout: captureLayout(), options: { roughPreview: s.roughPreview } }));
}

// ---------------------------------------------------------------- the game's photo mode panel

// Our PMO button sits right after the game's "take picture" button, inside the photo mode panel.
let pmoButtonEl = null;

/** The game's "take picture" button: the element just before our PMO button. */
function findTakePictureButton() {
  let el = pmoButtonEl;
  // Walk up past any wrapper (e.g. a tooltip) until there's a previous sibling.
  for (let i = 0; el && i < 4 && !el.previousElementSibling; i++) el = el.parentElement;
  const prev = el && el.previousElementSibling;
  if (!prev) return null;
  if ((prev.tagName || "").toLowerCase() === "button") return prev;
  return prev.querySelector ? prev.querySelector("button") || prev : prev;
}

function pressGameShutter() {
  const btn = findTakePictureButton();
  if (!btn) {
    // The game's UI is hidden, so its button isn't on screen: call what the button calls.
    try { api.trigger("photoMode", "takeScreenshot"); return true; } catch (e) { log("takeScreenshot failed: " + e); return false; }
  }
  if (typeof btn.click === "function") btn.click();
  else btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  return true;
}

/** The photo mode panel itself: the highest ancestor of our button that uses the panel's CSS classes. */
function findPhotoPanel() {
  const names = Object.values(cls.photo || {}).filter((v) => typeof v === "string" && v);
  let found = null;
  for (let el = pmoButtonEl && pmoButtonEl.parentElement; el && el !== document.body; el = el.parentElement) {
    const list = typeof el.className === "string" ? el.className.split(/\s+/) : [];
    if (list.some((c) => names.includes(c))) found = el;
  }
  return found;
}

// Our full-screen layer (overlays below, our panel and pill above them).
let rootEl = null;

// The game's Hide UI adds "hide-ui" to <body>, and its CSS then sets opacity 0 on everything in the
// game's UI container, which includes our layer. While the UI is hidden, the overlays are drawn in
// a layer of our own outside that container instead.
const ReactDOM = window.ReactDOM;
let hiddenUiHost = null;
function hiddenUiLayer() {
  if (!hiddenUiHost) {
    hiddenUiHost = document.createElement("div");
    hiddenUiHost.id = "pmo-hidden-ui-overlays";
    Object.assign(hiddenUiHost.style, { position: "absolute", left: "0", top: "0", right: "0", bottom: "0", pointerEvents: "none" });
    document.body.appendChild(hiddenUiHost);
  }
  return hiddenUiHost;
}

// The overlays' layer while the game's UI shows: inside the game's UI, just before the branch that holds
// the game's photo mode panel. Everything the game draws after it (its panel, and the dropdown lists it
// opens in a portal layer at the end of its main screen) then draws over the overlays, with no z-index
// on the game's elements. (2.0.0–2.0.1 raised the panel's branch instead, which put it over those lists.)
// The game's layout containers let clicks through (pointer-events: none), so layers stay clickable.
let underHost = null;
let underPlacedFor = null;

function underLayerHost() {
  if (!underHost) {
    underHost = document.createElement("div");
    underHost.id = "pmo-overlays";
    Object.assign(underHost.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none" });
  }
  return underHost;
}

/** Puts the overlays' layer just before the game panel's branch (where it meets our root's branch). */
function placeUnderLayer() {
  const panel = findPhotoPanel();
  if (!panel || !rootEl) return false;
  const host = underLayerHost();
  if (panel === underPlacedFor && host.parentElement) return true;
  const ours = new Set();
  for (let el = rootEl; el; el = el.parentElement) ours.add(el);
  let branch = panel;
  while (branch.parentElement && branch.parentElement !== document.body && !ours.has(branch.parentElement)) branch = branch.parentElement;
  const parent = branch.parentElement;
  if (!parent || !ours.has(parent)) return false;
  if (host.parentElement !== parent || host.nextSibling !== branch) parent.insertBefore(host, branch);
  // Line the layer up with the screen's top-left corner, whatever box it is placed in.
  host.style.left = "0px";
  host.style.top = "0px";
  const r = host.getBoundingClientRect();
  if (Math.round(r.left) !== 0) host.style.left = -Math.round(r.left) + "px";
  if (Math.round(r.top) !== 0) host.style.top = -Math.round(r.top) + "px";
  underPlacedFor = panel;
  return true;
}

/** The overlays' layer once it is in place under the game's UI, else null (then they draw in our root). */
function useUnderLayer() {
  const [host, setHost] = React.useState(null);
  React.useEffect(() => {
    let frame = 0, prev = null;
    const tick = () => {
      const now = placeUnderLayer() ? underHost : null;
      if (now !== prev) { prev = now; setHost(now); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return host;
}

/**
 * The game panel's size and corner as last seen: { width, marginRight, marginBottom } in CSS px, or null.
 * Kept outside the panel component, because hiding the game's UI redraws PMO in another layer (a fresh
 * panel component), and saved in ui_settings.json (gamePanel), so a panel that isn't showing (UI hidden,
 * or after a restart) still gives PMO's panel its width and where to sit. 2.0.0–2.0.1 lost it on Hide UI
 * and stretched the panel to a fraction of the screen width.
 */
let lastGamePanel = null;
let gamePanelUnsaved = false; // measured before ui_settings.json loaded, so not saved yet

/** Records the game panel's box; saves it when it changed. */
function rememberGamePanel(box) {
  const next = { width: box.width, marginRight: Math.max(0, window.innerWidth - box.right), marginBottom: Math.max(0, window.innerHeight - box.bottom) };
  const old = lastGamePanel;
  if (old && old.width === next.width && old.marginRight === next.marginRight && old.marginBottom === next.marginBottom) return;
  lastGamePanel = next;
  gamePanelUnsaved = !store.s.uiRestored;
  scheduleUiSave();
}

/**
 * The game panel's on-screen box, read every frame (never hard-coded: it changes with UI scale).
 * Returns { box, last }: box is null while the panel isn't showing; last is lastGamePanel.
 */
function useGamePanelBox() {
  const [state, setState] = React.useState({ box: null, last: lastGamePanel });
  React.useEffect(() => {
    let frame = 0, prevKey = "";
    const tick = () => {
      const el = findPhotoPanel();
      let box = null;
      // With the game's UI hidden its panel is still there, but invisible and slid off the bottom:
      // count it as not showing, so the pill stays where the panel's bottom-right corner was.
      if (el && !document.body.classList.contains("hide-ui")) {
        const r = el.getBoundingClientRect();
        let visible = r.width > 0 && r.height > 0;
        try { visible = visible && window.getComputedStyle(el).visibility !== "hidden"; } catch (e) { /* keep */ }
        if (visible) box = { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width) };
      }
      const key = box ? `${box.left},${box.top},${box.right},${box.bottom}` : "none";
      if (key !== prevKey) {
        prevKey = key;
        if (box) rememberGamePanel(box);
        setState({ box, last: lastGamePanel });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return state;
}

function useWindowSize() {
  const [size, setSize] = React.useState({ w: window.innerWidth, h: window.innerHeight });
  React.useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

// ---------------------------------------------------------------- small pieces

function Tip({ tip, children }) {
  return ui.Tooltip && tip ? h(ui.Tooltip, { tooltip: tip }, children) : children;
}

/** A white icon from the game's Media folder, drawn as a mask like the game's tinted icons. */
function MaskIcon({ src, size = "24rem", opacity = 1 }) {
  return h("div", {
    style: {
      width: size, height: size, flex: "0 0 auto", opacity, backgroundColor: "#FFFFFF",
      maskImage: `url(${src})`, maskSize: "100%", maskRepeat: "no-repeat", maskPosition: "center",
    },
  });
}

/** Mod icon: viewfinder corners with a faint thirds grid. Drawn with bars (no SVG needed). */
function FrameIcon({ size = 22, colour = "#FFFFFF", opacity = 1 }) {
  const u = (n) => n + "rem";
  const t = Math.max(2, Math.round(size / 10)); // stroke
  const arm = Math.round(size * 0.32);
  const bar = (key, left, top, w, hh, a = 1) => h("div", { key, style: { position: "absolute", left: u(left), top: u(top), width: u(w), height: u(hh), backgroundColor: colour, opacity: a } });
  const e = size - t;
  const third = (n) => Math.round((size * n) / 3);
  return h("div", { style: { position: "relative", width: u(size), height: u(size), flex: "0 0 auto", opacity } },
    bar("tl1", 0, 0, arm, t), bar("tl2", 0, 0, t, arm),
    bar("tr1", size - arm, 0, arm, t), bar("tr2", e, 0, t, arm),
    bar("bl1", 0, e, arm, t), bar("bl2", 0, size - arm, t, arm),
    bar("br1", size - arm, e, arm, t), bar("br2", e, size - arm, t, arm),
    bar("v1", third(1), t + 1, 1, size - 2 * t - 2, 0.45), bar("v2", third(2), t + 1, 1, size - 2 * t - 2, 0.45),
    bar("h1", t + 1, third(1), size - 2 * t - 2, 1, 0.45), bar("h2", t + 1, third(2), size - 2 * t - 2, 1, 0.45));
}

/** Follows the mouse until the button is released (document listeners, as in 0.x). */
function startDrag(e, onMove, onEnd) {
  e.stopPropagation();
  e.preventDefault();
  const sx = e.clientX, sy = e.clientY;
  const move = (ev) => onMove(ev, ev.clientX - sx, ev.clientY - sy);
  const up = () => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    if (onEnd) onEnd();
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

/** Six dots: the drag handle. Drag to move the pill; double-click to dock it. */
function Grip({ onMouseDown, onDoubleClick }) {
  const dot = (key, l, t) => h("div", { key, style: { position: "absolute", left: l + 4 + "rem", top: t + 10 + "rem", width: "4rem", height: "4rem", borderRadius: "2rem", backgroundColor: "rgba(255,255,255,0.6)" } });
  // The hit area is bigger than the dots, so the grip is easy to catch.
  return h(Tip, { tip: "Drag to move · double-click to dock" },
    h("div", { onMouseDown, onDoubleClick, style: { position: "relative", width: "20rem", height: "40rem", flex: "0 0 20rem", marginLeft: "-4rem", marginRight: "2rem", cursor: "move" } },
      dot("a", 0, 0), dot("b", 8, 0), dot("c", 0, 8), dot("d", 8, 8), dot("e", 0, 16), dot("f", 8, 16)));
}

/** 40 × 40 square button in the game's tab-button style (selected = the game's blue). */
function SquareButton({ selected, disabled, tip, onClick, children, style }) {
  return h(Tip, { tip },
    h("button", {
      className: cx(cls.photo.tabButton, selected && "selected"),
      disabled, onClick: disabled ? undefined : onClick,
      style: {
        width: "40rem", height: "40rem", flex: "0 0 40rem", padding: 0, margin: 0, borderRadius: "3rem",
        display: "flex", alignItems: "center", justifyContent: "center", opacity: disabled ? 0.5 : 1, ...style,
      },
    }, children));
}

function Checkbox({ checked, onToggle }) {
  const plain = h("div", {
    onClick: onToggle,
    style: { width: "20rem", height: "20rem", border: "2rem solid rgba(255,255,255,0.75)", backgroundColor: checked ? "#1E8BE0" : "rgba(0,0,0,0.5)", borderRadius: "2rem", marginLeft: "6rem" },
  });
  if (!GameCheckbox || !cls.toggle) return plain;
  return h(Safe, { fallback: plain },
    h("div", { className: cls.toggle.toggleField }, h(GameCheckbox, { checked: !!checked, theme: cls.toggle, onChange: () => onToggle() })));
}

/**
 * Our own dropdown in the game's dropdown style. (The game's Dropdown draws its list through a popup
 * layer our panel isn't part of, so its list never opened.) The button goes in the row; the list opens
 * inside the panel, right under the row, so it can't be clipped or lost behind anything.
 */
function DropdownButton({ label, open, onClick }) {
  const t = cls.dropdownTheme || {};
  return h("button", {
    className: cx(t.dropdownToggle, cls.dropdownField.dropdown),
    onClick,
    style: {
      minWidth: "120rem", height: "28rem", padding: "0 8rem", display: "flex", flexDirection: "row", alignItems: "center",
      justifyContent: "space-between", color: "#FFFFFF", fontSize: "13rem", marginLeft: "auto",
      ...(t.dropdownToggle ? null : { border: "2rem solid rgba(255,255,255,0.6)", backgroundColor: "rgba(0,0,0,0.35)" }),
    },
  }, h("div", null, label), h(MaskIcon, { src: open ? "Media/Glyphs/StrokeArrowUp.svg" : "Media/Glyphs/StrokeArrowDown.svg", size: "12rem", opacity: 0.8 }));
}

function DropdownList({ items, value, onPick }) {
  const t = cls.dropdownTheme || {};
  return h("div", {
    style: { margin: "0 0 6rem 30rem", padding: "4rem 0", backgroundColor: "rgba(0,0,0,0.45)", border: "1rem solid rgba(255,255,255,0.25)", borderRadius: "3rem" },
  }, items.map((it) => h("div", {
    key: it.value,
    className: cx(t.dropdownItem, it.value === value && "selected"),
    onClick: () => onPick(it.value),
    style: {
      padding: "5rem 10rem", fontSize: "13rem", color: "#FFFFFF", cursor: "pointer",
      backgroundColor: it.value === value ? "rgba(76,179,230,0.35)" : "transparent",
    },
  }, it.label)));
}

function OpacitySlider({ value, onChange, min = 0, max = 100 }) {
  const pct = clamp(Math.round(value * 100), min, max);
  const label = h("div", { style: { width: "38rem", textAlign: "right", fontSize: "12rem", opacity: 0.8 } }, pct + "%");
  const step = (d) => onChange(clamp(pct + d, min, max) / 100);
  const plain = h("div", { style: { display: "flex", alignItems: "center" } },
    h("button", { onClick: () => step(-10), style: { width: "22rem", height: "22rem" } }, "−"),
    h("button", { onClick: () => step(10), style: { width: "22rem", height: "22rem", marginLeft: "4rem" } }, "+"));
  const slider = GameSlider
    ? h(Safe, { fallback: plain }, h(GameSlider, { value: pct, start: min, end: max, onChange: (v) => onChange(clamp(Math.round(v), min, max) / 100), style: { width: "110rem" } }))
    : plain;
  return h("div", { style: { display: "flex", alignItems: "center" } }, slider, label);
}

/** The tiny copy of YouTube's duration badge at the right of the Video timestamp row. */
function TinyTimestamp() {
  return h("div", { style: { backgroundColor: TIMESTAMP_RED, color: "#FFFFFF", fontWeight: "bold", fontSize: "10rem", lineHeight: "14rem", padding: "1rem 4rem", borderRadius: "4rem" } }, "00:00");
}

/** One row in the game's photo mode style: [checkbox] TITLE ......... [control]. */
function Row({ checked, onToggle, label, group, disabled, children }) {
  return h("div", { className: cx(cls.row.container, cls.row.active, group && cls.row.group), style: { paddingRight: "0", ...(disabled ? { opacity: 0.45 } : null) } },
    h("div", { className: cls.row.children, style: { flexWrap: "nowrap" } },
      onToggle ? h("div", { className: cls.row.beforeTitleGroup }, h(Checkbox, { checked, onToggle })) : null,
      h("div", { className: cx(cls.row.title, group && cls.row.groupTitle), style: { whiteSpace: "nowrap" } }, label),
      children ? h("div", { style: { display: "flex", alignItems: "center", marginLeft: "auto" } }, children) : null));
}

/** A small button in the game's tab-button style, for rows and the layer toolbar. */
function SmallButton({ selected, tip, onClick, children, style }) {
  return h(Tip, { tip },
    h("button", {
      className: cx(cls.photo.tabButton, selected && "selected"),
      onClick,
      style: {
        width: "auto", minWidth: "28rem", height: "28rem", padding: "0 8rem", margin: "0 0 0 4rem", borderRadius: "3rem",
        display: "flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto",
        color: "#FFFFFF", fontSize: "11rem", fontWeight: "bold", textTransform: "uppercase", whiteSpace: "nowrap", ...style,
      },
    }, children));
}

/** Folder icon, drawn with bars. */
function FolderIcon() {
  return h("div", { style: { position: "relative", width: "16rem", height: "13rem" } },
    h("div", { style: { position: "absolute", left: 0, top: 0, width: "7rem", height: "4rem", backgroundColor: "#FFFFFF", borderRadius: "1rem" } }),
    h("div", { style: { position: "absolute", left: 0, top: "3rem", width: "16rem", height: "10rem", border: "2rem solid #FFFFFF", borderRadius: "1rem" } }));
}

const POP = { backgroundColor: "rgba(0,0,0,0.45)", border: "1rem solid rgba(255,255,255,0.25)", borderRadius: "3rem" };
const SMALL_TEXT = { fontSize: "12rem", color: "rgba(255,255,255,0.65)" };
const FIELD = {
  height: "28rem", padding: "0 8rem", fontSize: "13rem", color: "#FFFFFF",
  backgroundColor: "rgba(0,0,0,0.35)", border: "2rem solid rgba(255,255,255,0.6)", borderRadius: "0",
};

/** The files in the shared Images folder, with Open folder and Refresh. */
function ImageList({ server, current, onPick }) {
  const images = server.images || [];
  return h("div", { style: { ...POP, padding: "4rem 0" } },
    h("div", { style: { ...SMALL_TEXT, padding: "2rem 10rem 4rem", textTransform: "uppercase", fontSize: "11rem" } }, "Images folder"),
    images.length === 0 ? h("div", { style: { ...SMALL_TEXT, padding: "4rem 10rem" } }, "No images yet. Put PNG, JPG or WebP files (up to 20 MB) in the Images folder, then press Refresh.") : null,
    h("div", { style: { maxHeight: "220rem", overflowY: "auto" } },
      images.map((f) => h("div", {
        key: f, onClick: () => onPick(f),
        style: {
          display: "flex", alignItems: "center", padding: "4rem 10rem", fontSize: "13rem", color: "#FFFFFF", cursor: "pointer",
          backgroundColor: f === current ? "rgba(76,179,230,0.35)" : "transparent",
        },
      },
      h("img", { src: (server.imageHost || "") + encodeURIComponent(f) + "?r=" + (server.revision || 0), style: { width: "24rem", height: "24rem", marginRight: "8rem", objectFit: "contain" } }),
      h("div", { style: { overflow: "hidden", whiteSpace: "nowrap" } }, f)))),
    h("div", { style: { display: "flex", padding: "6rem 6rem 2rem" } },
      h(SmallButton, { onClick: () => api.trigger(G, "openFolder", "images") }, "Open folder"),
      h(SmallButton, { onClick: () => api.trigger(G, "refresh") }, "Refresh")));
}

function Stepper({ value, onChange, step, min, max, format }) {
  return h("div", { style: { display: "flex", alignItems: "center" } },
    h(SmallButton, { onClick: () => onChange(round(clamp(value - step, min, max))) }, "−"),
    h("div", { style: { width: "52rem", textAlign: "center", fontSize: "13rem", color: "#FFFFFF" } }, format(value)),
    h(SmallButton, { onClick: () => onChange(round(clamp(value + step, min, max))) }, "+"));
}

// ---------------------------------------------------------------- colour picker (as in 0.3.0)

const SWATCHES = ["#FFFFFF", "#000000", "#FFD23F", "#FF5A36", "#4CB3E6", "#7BD88F"];
const ACCENT = "#4CB3E6";

function hexToHsv(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hue = 0;
  if (d) {
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { h: hue, s: max ? d / max : 0, v: max };
}

function hsvToHex(hue, sat, val) {
  const c = val * sat, x = c * (1 - Math.abs(((hue / 60) % 2) - 1)), m = val - c;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return ("#" + to(r) + to(g) + to(b)).toUpperCase();
}

function rememberColour(c) {
  const list = [c, ...store.s.recentColours.filter((x) => x !== c)].slice(0, 8);
  store.set({ recentColours: list });
  scheduleUiSave();
}

/** Shade square, hue slider, hex box, swatches and the last 8 colours used. */
function ColourPicker({ value, onChange }) {
  const [draft, setDraft] = React.useState(value);
  const [hsv, setHsv] = React.useState(() => hexToHsv(value));
  const squareEl = React.useRef(null);
  const hueEl = React.useRef(null);
  const lastPicked = React.useRef(value);
  const recent = useStore().recentColours;
  React.useEffect(() => { setDraft(value); if ((value || "").toUpperCase() !== hsvToHex(hsv.h, hsv.s, hsv.v)) setHsv(hexToHsv(value)); }, [value]);

  const pick = (c, remember) => { lastPicked.current = c; onChange(c); if (remember) rememberColour(c); };
  const fromSquare = (ev) => {
    const r = squareEl.current.getBoundingClientRect();
    const sat = clamp((ev.clientX - r.left) / r.width, 0, 1), val = clamp(1 - (ev.clientY - r.top) / r.height, 0, 1);
    setHsv((o) => { const n = { ...o, s: sat, v: val }; pick(hsvToHex(n.h, n.s, n.v)); return n; });
  };
  const fromHue = (ev) => {
    const r = hueEl.current.getBoundingClientRect();
    const hue = clamp((ev.clientX - r.left) / r.width, 0, 0.9999) * 360;
    setHsv((o) => { const n = { ...o, h: hue }; pick(hsvToHex(n.h, n.s, n.v)); return n; });
  };
  const drag = (handler) => (e) => { handler(e); startDrag(e, (ev) => handler(ev), () => rememberColour(lastPicked.current || value)); };

  const sw = (c, key) => h("div", {
    key, onClick: () => pick(c, true),
    style: {
      width: "22rem", height: "22rem", marginRight: "4rem", marginBottom: "4rem", borderRadius: "3rem", backgroundColor: c, cursor: "pointer",
      border: `2rem solid ${value && value.toUpperCase() === c ? ACCENT : "rgba(255,255,255,0.25)"}`,
    },
  });

  return h("div", { style: { width: "280rem" } },
    h("div", {
      ref: squareEl, onMouseDown: drag(fromSquare),
      style: { position: "relative", width: "100%", height: "120rem", borderRadius: "3rem", backgroundColor: hsvToHex(hsv.h, 1, 1), cursor: "crosshair", overflow: "hidden" },
    },
      h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, background: "linear-gradient(to right, #FFFFFF, rgba(255,255,255,0))" } }),
      h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, background: "linear-gradient(to bottom, rgba(0,0,0,0), #000000)" } }),
      h("div", { style: { position: "absolute", left: `calc(${hsv.s * 100}% - 6rem)`, top: `calc(${(1 - hsv.v) * 100}% - 6rem)`, width: "12rem", height: "12rem", borderRadius: "6rem", border: "2rem solid #FFFFFF", pointerEvents: "none" } })),
    h("div", {
      ref: hueEl, onMouseDown: drag(fromHue),
      style: {
        position: "relative", width: "100%", height: "14rem", marginTop: "6rem", marginBottom: "6rem", borderRadius: "7rem", cursor: "pointer",
        background: "linear-gradient(to right, #FF0000, #FFFF00, #00FF00, #00FFFF, #0000FF, #FF00FF, #FF0000)",
      },
    },
      h("div", { style: { position: "absolute", left: `calc(${(hsv.h / 360) * 100}% - 4rem)`, top: "-2rem", width: "8rem", height: "18rem", borderRadius: "3rem", border: "2rem solid #FFFFFF", pointerEvents: "none" } })),
    h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap" } },
      SWATCHES.map((c) => sw(c, "s" + c)),
      h("input", {
        style: { ...FIELD, width: "84rem", height: "24rem", marginBottom: "4rem", marginLeft: "auto" }, value: draft,
        onChange: (e) => {
          const v = e.target.value;
          setDraft(v);
          if (/^#[0-9a-fA-F]{6}$/.test(v)) pick(v.toUpperCase(), true);
        },
      })),
    recent.length ? h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap" } },
      h("div", { style: { ...SMALL_TEXT, marginRight: "6rem", marginBottom: "4rem" } }, "Recent"),
      recent.map((c) => sw(c, "r" + c))) : null);
}

// ---------------------------------------------------------------- panel

function Header() {
  return h("div", { className: cls.photoTheme.header || cls.panelTheme.header },
    h("div", {
      className: cls.photoTheme.title || cls.panelTheme.title,
      style: { justifyContent: "center", paddingLeft: "14rem", paddingRight: "14rem", marginTop: "10rem", marginBottom: "10rem" },
    },
      h(FrameIcon, { size: 20, colour: "currentColor" }),
      h("div", { style: { marginLeft: "10rem" } }, "Photo Mode Overlay")));
}

function FormatTabs() {
  const s = useStore();
  return h("div", { style: { display: "flex", flexDirection: "row", padding: "10rem 0 4rem 0" } },
    FORMATS.map((f, i) => h("button", {
      key: f.key,
      className: cx(cls.photo.tabButton, s.format === f.key && "selected"),
      onClick: () => setFormat(f.key),
      style: {
        flex: "1 1 0", width: "auto", height: "32rem", marginLeft: i === 0 ? 0 : "6rem", borderRadius: "3rem",
        color: "#FFFFFF", fontSize: "12rem", fontWeight: "bold", textTransform: "uppercase", whiteSpace: "nowrap",
      },
    }, f.tab)));
}

function NameRow() {
  const s = useStore();
  return h(Row, { label: "Name" },
    h("input", {
      value: s.mapName,
      placeholder: "Optional: map, asset or video",
      onChange: (e) => store.set({ mapName: e.target.value }),
      style: {
        width: "250rem", height: "28rem", padding: "0 8rem", fontSize: "13rem", color: "#FFFFFF",
        backgroundColor: "rgba(0,0,0,0.35)", border: "2rem solid rgba(255,255,255,0.6)", borderRadius: "0",
      },
    }));
}

function OverlayRows({ server }) {
  const s = useStore();
  const o = s.overlays;
  const [guidesOpen, setGuidesOpen] = React.useState(false);
  const [imagesOpen, setImagesOpen] = React.useState(false);
  const guide = GUIDE_TYPES.find((g) => g.value === o.guides) || GUIDE_TYPES[0];
  const flip = (key) => () => setOverlay(key, !o[key]);
  const win = useWindowSize();
  const rows = OVERLAY_ROWS.filter((r) => r.formats.includes(s.format) && (r.key !== "crop_tint" || cropTintApplies(s.format, win.w, win.h)));
  return h(React.Fragment, null,
    h(Row, { label: "Overlays", group: true }),
    rows.map((r) => {
      let control = null;
      if (r.key === "guidesOn") {
        return h(React.Fragment, { key: r.key },
          h(Row, { label: r.label, checked: !!o[r.key], onToggle: flip(r.key) },
            h(DropdownButton, { label: guide.label, open: guidesOpen, onClick: () => setGuidesOpen(!guidesOpen) })),
          guidesOpen ? h(DropdownList, {
            items: GUIDE_TYPES, value: guide.value,
            // Picking a type also turns Guides on.
            onPick: (v) => { setOverlay("guides", v); if (!o.guidesOn) setOverlay("guidesOn", true); setGuidesOpen(false); },
          }) : null);
      }
      if (r.key === "logo_text") {
        return h(React.Fragment, { key: r.key },
          h(Row, { label: r.label, checked: !!o[r.key], onToggle: flip(r.key) },
            h(SmallButton, { tip: "Add a text layer", onClick: () => { setImagesOpen(false); addLayer(newTextLayer()); } }, "+ Text"),
            h(SmallButton, { tip: "Add an image from the Images folder", selected: imagesOpen, onClick: () => setImagesOpen(!imagesOpen) }, "+ Image")),
          imagesOpen ? h("div", { style: { margin: "0 0 6rem 30rem" } },
            h(ImageList, { server, onPick: (f) => { setImagesOpen(false); addLayer(newImageLayer(f)); } })) : null,
          h(Tip, { tip: "Dragged text and images snap to the crop's edges, centre and margins. Hold Shift to drag freely." },
            h("div", null, h(Row, { label: "Snap to edges and centre", checked: s.snap, onToggle: () => { store.set({ snap: !s.snap }); scheduleUiSave(); } }))));
      }
      else if (r.key === "crop_tint") control = h(OpacitySlider, { value: o.crop_tint_opacity, max: CROP_TINT_MAX * 100, onChange: (v) => setOverlay("crop_tint_opacity", v) });
      else if (r.key === "timestamp_zone") control = h(TinyTimestamp, null);
      else if (r.key === "reference") {
        // Disabled until ModShot has written Reference\reference.png (and it passes the image checks).
        const has = !!server.reference;
        return h(Tip, {
          key: r.key,
          tip: has
            ? "ModShot's picture of the split thumbnail so far: line the shot up through the open slot. Never in a saved picture."
            : "No reference image yet. In ModShot, press Line up in game… on an empty slot of a split thumbnail.",
        }, h("div", null, h(Row, {
          label: r.label, disabled: !has, checked: has && s.referenceOn,
          onToggle: () => {
            if (!has) return;
            const on = !s.referenceOn;
            store.set({ referenceOn: on });
            if (on) api.trigger(G, "referenceOn", "1"); // read the file again
          },
        }, has ? h(OpacitySlider, { value: o.reference_opacity, min: REFERENCE_MIN * 100, onChange: (v) => setOverlay("reference_opacity", v) }) : null)));
      }
      return h(Row, { key: r.key, label: r.label, checked: !!o[r.key], onToggle: flip(r.key) }, control);
    }));
}

/** Capture: what is saved with each shot besides the clean shot and its layout file. */
function CaptureRows() {
  const s = useStore();
  return h(React.Fragment, null,
    h(Row, { label: "Capture", group: true }),
    h(Tip, { tip: "Also save …_preview.jpg: cropped to the format, with the overlays drawn in. The clean shot never has them." },
      h("div", null, h(Row, { label: "Save rough preview", checked: s.roughPreview, onToggle: () => { store.set({ roughPreview: !s.roughPreview }); scheduleUiSave(); } }))));
}

/** Preset: pick one for this format, + saves this format's layers as a preset, and the Images folder button. */
function PresetRow({ server }) {
  const s = useStore();
  const [open, setOpen] = React.useState(false);
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState("");
  const list = presetsFor(server, s.format);
  const current = s.presets[s.format] || "";
  const sameName = (p, n) => (p.preset || "").toLowerCase() === n.trim().toLowerCase();
  const exists = (n) => list.some((p) => sameName(p, n));
  // One file per name: a name another format's preset uses can't be saved here (the C# side checks too).
  const taken = (n) => (server.presets || []).some((p) => sameName(p, n) && p.format && p.format !== s.format);
  const save = () => { if (!name.trim() || taken(name)) return; savePreset(name); setNaming(false); setName(""); };

  return h(React.Fragment, null,
    h(Row, { label: "Preset" },
      h(DropdownButton, { label: current || "None", open, onClick: () => { setOpen(!open); setNaming(false); setConfirmDelete(""); } }),
      h(SmallButton, { tip: "Save this format's text and images as a preset", selected: naming, onClick: () => { setNaming(!naming); setOpen(false); setName(current); } }, "+"),
      h(SmallButton, { tip: "Open the Images folder", onClick: () => api.trigger(G, "openFolder", "images") }, h(FolderIcon, null))),
    open ? h("div", { style: { ...POP, margin: "0 0 6rem 30rem", padding: "4rem 0" } },
      list.length === 0 ? h("div", { style: { ...SMALL_TEXT, padding: "4rem 10rem" } }, "No presets for this format yet. Press + to save one.") : null,
      list.map((p) => h("div", {
        key: p._file || p.preset,
        style: { display: "flex", alignItems: "center", backgroundColor: p.preset === current ? "rgba(76,179,230,0.35)" : "transparent" },
      },
      h("div", {
        onClick: () => { applyPreset(p); setOpen(false); setConfirmDelete(""); },
        style: { flex: "1 1 auto", padding: "5rem 10rem", fontSize: "13rem", color: "#FFFFFF", cursor: "pointer", overflow: "hidden", whiteSpace: "nowrap" },
      }, p.preset, p.format ? null : h("span", { style: { ...SMALL_TEXT, marginLeft: "6rem" } }, "any format")),
      h(SmallButton, {
        tip: "Delete this preset",
        style: { marginRight: "6rem", color: confirmDelete === p._file ? "#FF6B6B" : "#FFFFFF" },
        onClick: () => {
          if (confirmDelete === p._file) { api.trigger(G, "deletePreset", p._file); setConfirmDelete(""); }
          else setConfirmDelete(p._file);
        },
      }, confirmDelete === p._file ? "Delete?" : "×")))) : null,
    naming ? h("div", { style: { display: "flex", alignItems: "center", margin: "0 0 6rem 30rem" } },
      h("input", {
        value: name, placeholder: "Preset name",
        onChange: (e) => setName(e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter") save(); },
        style: { ...FIELD, flex: "1 1 auto", width: "auto" },
      }),
      name.trim() && taken(name)
        ? h(SmallButton, { tip: "Another format's preset has this name. Choose another name.", style: { color: "#FF6B6B" } }, "Name taken")
        : h(SmallButton, { onClick: save }, name.trim() && exists(name) ? "Replace" : "Save"),
      h(SmallButton, { onClick: () => setNaming(false) }, "Cancel")) : null);
}

// The panel's own keys, used when the Options hotkeys couldn't be registered.
const FALLBACK_KEYS = { capture: "Ctrl+Shift+S", hidePanel: "Ctrl+Shift+H", guides: "Ctrl+Shift+G", collapse: "Ctrl+Shift+P", format: "Ctrl+Shift+F" };

/** The hotkey for an action as bound in Options ("" if it isn't bound). */
function keyFor(server, name) {
  if (!store.s.hotkeysInGame) return FALLBACK_KEYS[name];
  const k = server.keys && server.keys[name];
  return typeof k === "string" ? k : "";
}

const withKey = (tip, key) => (key ? `${tip} (${key})` : tip);

/** Preview card icon: a small video thumbnail with the red duration badge. Drawn with boxes. */
function CardIcon() {
  return h("div", { style: { position: "relative", width: "24rem", height: "16rem", border: "2rem solid #FFFFFF", borderRadius: "3rem" } },
    h("div", { style: { position: "absolute", right: "1rem", bottom: "1rem", width: "8rem", height: "5rem", borderRadius: "1rem", backgroundColor: "#FF0000" } }));
}

/** YouTube's desktop home feed thumbnail, in real screen pixels, at any resolution. */
const CARD_FEED_WIDTH = 360;
const CARD_FEED_HEIGHT = 202;
/** The badge in the card is YouTube's real, solid one (the main view's zone is see-through on purpose). */
const CARD_BADGE_RED = "#FF0000";

/**
 * The YouTube preview card: the last grab at home feed size, with the red 00:00 badge. Refreshed only when
 * Refresh is pressed (the mod hides the game's UI and our panel for a moment and grabs the screen).
 * cardW and cardH are in CSS px, worked out so the picture is 360 × 202 real screen pixels.
 * onHeaderDown / onHeaderDoubleClick are set while the card can be dragged.
 */
function PreviewCard({ server, style, cardW, cardH, cardRef, onHeaderDown, onHeaderDoubleClick }) {
  const k = cardW / CARD_FEED_WIDTH; // YouTube's sizes are for a 360-wide thumbnail
  const busy = !!server.busy;
  const px = (n) => Math.max(1, Math.round(n * k)) + "px";
  const picture = server.cardSrc
    ? h("img", { src: server.cardSrc, style: { position: "absolute", left: 0, top: 0, width: cardW + "px", height: cardH + "px" } })
    : h("div", {
      style: {
        position: "absolute", left: 0, top: 0, width: cardW + "px", height: cardH + "px", display: "flex", alignItems: "center",
        justifyContent: "center", padding: "0 16rem", textAlign: "center", color: "rgba(255,255,255,0.75)", fontSize: "12rem",
      },
    }, "Press Refresh to see the shot at YouTube's home feed size.");
  return h("div", {
    ref: cardRef,
    className: cx(cls.panel.panel),
    "data-pmo-keep": "1",
    onMouseDown: (e) => e.stopPropagation(),
    style: { position: "absolute", pointerEvents: "auto", ...style },
  },
  // Padding in px, so the card's outer width is known exactly (cardW + 20).
  h("div", { className: cls.panelTheme.content, style: { padding: "8px 10px 10px 10px" } },
    h("div", {
      onMouseDown: onHeaderDown, onDoubleClick: onHeaderDoubleClick,
      style: { display: "flex", flexDirection: "row", alignItems: "center", width: cardW + "px", marginBottom: "8rem", cursor: onHeaderDown ? "move" : "default" },
    },
      h("div", { style: { color: "#FFFFFF", fontSize: "13rem", fontWeight: "bold", textTransform: "uppercase", whiteSpace: "nowrap" } }, "YouTube preview"),
      h("div", { style: { flex: "1 1 auto" } }),
      h(SmallButton, {
        tip: "Grab the shot again (the screen flickers once)",
        // The grab's size in real screen pixels, whatever the UI scale.
        onClick: busy ? undefined : () => api.trigger(G, "cardRefresh", String(CARD_FEED_WIDTH)),
        style: busy ? { opacity: 0.5 } : null,
      }, server.cardBusy ? "Refreshing…" : "Refresh")),
    // The picture, with YouTube's rounded corners and the duration badge at feed size.
    h("div", { style: { position: "relative", width: cardW + "px", height: cardH + "px", overflow: "hidden", borderRadius: px(8), backgroundColor: "#000000" } },
      picture,
      h("div", {
        style: {
          position: "absolute", right: px(4), bottom: px(4), padding: `${px(1)} ${px(4)}`, borderRadius: px(4),
          backgroundColor: CARD_BADGE_RED, color: "#FFFFFF", fontSize: px(12), lineHeight: px(18), fontWeight: "bold",
        },
      }, "00:00"))));
}

/**
 * Where the YouTube preview card goes: { left, top, draggable }, all in CSS px.
 * 1. Outside the saved 16:9 frame, when a strip beside it (wide screens) or above/below it (tall screens)
 *    fits the card: the side away from PMO's panel first, then the other. Never over anything in `avoid`
 *    (PMO's panel and pill, the game's panel).
 * 2. Otherwise (16:9 screens, or no free spot): where it was dragged to (fractions of the screen, clamped
 *    on screen), or else beside the pill on the side with more room, level with it. Draggable then.
 */
function placeCard({ win, outerW, outerH, pill, pillH, width, openDown, topReserve, avoid, cardPos }) {
  const m = 10;
  const frame = frameRect(win.w, win.h);
  const fitY = (y) => Math.round(clamp(y, 0, Math.max(0, win.h - outerH)));
  const free = (left, top) => !avoid.some((a) => left < a.right && left + outerW > a.left && top < a.bottom && top + outerH > a.top);
  const panelOnRight = pill.left + width / 2 >= win.w / 2;
  const levelTop = openDown ? pill.top : pill.top + pillH - outerH; // level with the pill

  if (frame.x > 0) {
    // Wider than 16:9: the left and right strips.
    const rightW = win.w - (frame.x + frame.w);
    const sides = [];
    if (frame.x >= outerW) sides.push({ side: "left", left: Math.round((frame.x - outerW) / 2) });
    if (rightW >= outerW) sides.push({ side: "right", left: frame.x + frame.w + Math.round((rightW - outerW) / 2) });
    const away = panelOnRight ? "left" : "right";
    sides.sort((a, b) => (a.side === away ? 0 : 1) - (b.side === away ? 0 : 1));
    for (const sd of sides) {
      for (const y of [levelTop, win.h - m - outerH, topReserve]) {
        const top = fitY(y);
        if (free(sd.left, top)) return { left: sd.left, top, draggable: false };
      }
    }
  } else if (frame.y > 0) {
    // Taller than 16:9: the top and bottom strips.
    const bottomH = win.h - (frame.y + frame.h);
    const tops = [];
    if (bottomH >= outerH) tops.push(frame.y + frame.h + Math.round((bottomH - outerH) / 2));
    if (frame.y >= outerH) tops.push(Math.round((frame.y - outerH) / 2));
    const xs = panelOnRight ? [m, win.w - m - outerW] : [win.w - m - outerW, m];
    for (const top of tops) for (const left of xs) if (left >= 0 && free(left, top)) return { left, top, draggable: false };
  }

  if (cardPos) {
    return {
      left: Math.round(clamp(cardPos.x * win.w, 0, Math.max(0, win.w - outerW))),
      top: fitY(cardPos.y * win.h),
      draggable: true,
    };
  }
  const onRight = pill.left + width / 2 < win.w / 2;
  const left = onRight ? Math.min(win.w - outerW, pill.left + width + m) : Math.max(0, pill.left - m - outerW);
  return { left: Math.round(left), top: fitY(levelTop), draggable: true };
}

/** The bottom row: identical in the open panel and on its own as the pill. */
function BottomRow({ server, openDown, rowRef, onGripDown, onGripDoubleClick }) {
  const s = useStore();
  const fmt = FORMATS.find((f) => f.key === s.format) || FORMATS[2];
  const busy = !!server.busy;
  // The chevron points the way the panel will open, and the other way to close it.
  const pointsUp = s.collapsed ? !openDown : openDown;
  return h("div", { ref: rowRef, style: { display: "flex", flexDirection: "row", alignItems: "center", padding: "6rem 8rem" } },
    h(Grip, { onMouseDown: onGripDown, onDoubleClick: onGripDoubleClick }),
    h(SquareButton, { tip: withKey("Take picture", keyFor(server, "capture")), disabled: busy, onClick: capture },
      h(MaskIcon, { src: "Media/PhotoMode/TakePicture.svg", size: "24rem" })),
    h(SquareButton, {
      tip: "Hide all UI (the overlays stay)" + (keyFor(server, "hidePanel") ? ". Hide / show panel: " + keyFor(server, "hidePanel") : ""),
      style: { marginLeft: "6rem" }, onClick: hideAllUi,
    },
      h(MaskIcon, { src: "Media/PhotoMode/HideUIOn.svg", size: "24rem" })),
    h(Tip, { tip: withKey("Format: click to change", keyFor(server, "format")) },
      h("button", {
        className: cls.photo.tabButton,
        onClick: cycleFormat,
        style: {
          flex: "1 1 auto", width: "auto", height: "40rem", margin: "0 0 0 6rem", padding: "0 10rem", borderRadius: "3rem",
          display: "flex", alignItems: "center", justifyContent: "space-between",
          color: "#FFFFFF", fontSize: "13rem", fontWeight: "bold", textTransform: "uppercase", whiteSpace: "nowrap",
        },
      }, h("div", null, busy && !server.cardBusy ? "Capturing…" : fmt.label), h(MaskIcon, { src: "Media/Glyphs/ArrowCircular.svg", size: "16rem", opacity: 0.8 }))),
    h(SquareButton, {
      tip: withKey(s.overlaysOn ? "Overlays on: click to hide them" : "Overlays off: click to show them", keyFor(server, "guides")),
      selected: s.overlaysOn,
      style: { marginLeft: "6rem" },
      onClick: () => { store.set({ overlaysOn: !s.overlaysOn }); scheduleUiSave(); },
    }, h(FrameIcon, { size: 22, opacity: s.overlaysOn ? 1 : 0.4 })),
    s.format === "youtube" ? h(SquareButton, {
      tip: s.cardOpen ? "Close the YouTube preview card" : "YouTube preview card: see the shot at home feed size",
      selected: s.cardOpen,
      style: { marginLeft: "6rem" },
      onClick: () => { store.set({ cardOpen: !s.cardOpen }); scheduleUiSave(); },
    }, h(CardIcon, null)) : null,
    h(SquareButton, {
      tip: withKey(s.collapsed ? "Open the panel" : "Shrink to the pill", keyFor(server, "collapse")),
      style: { marginLeft: "6rem" },
      onClick: toggleCollapsed,
    }, h(MaskIcon, { src: pointsUp ? "Media/Glyphs/ThickStrokeArrowUp.svg" : "Media/Glyphs/ThickStrokeArrowDown.svg", size: "16rem" })));
}

// The message last shown; set to the current one when the mod first connects, so an old
// message isn't replayed each time photo mode opens.
let shownMessageId;

/** Messages from the mod (saved, errors), shown for a few seconds just above the panel. */
function useToast(server) {
  const [toast, setToast] = React.useState(null);
  React.useEffect(() => {
    // The panel is unmounted while the picture is taken, so "already shown" lives outside it.
    if (server.messageId === undefined || server.messageId === shownMessageId) return undefined;
    shownMessageId = server.messageId;
    if (!server.message) return undefined;
    const error = server.messageKind === "error";
    setToast({ text: server.message, error });
    const t = setTimeout(() => setToast(null), error ? 10000 : 5000);
    return () => clearTimeout(t);
  }, [server.messageId]);
  return toast;
}

function Toast({ text, error }) {
  return h("div", {
    style: {
      marginBottom: "6rem", padding: "6rem 10rem", borderRadius: "4rem", fontSize: "12rem", color: "#FFFFFF",
      backgroundColor: error ? "rgba(160,30,30,0.92)" : "rgba(20,28,38,0.92)", wordBreak: "break-all",
    },
  }, text);
}

function dockPill() {
  store.set({ docked: true });
  scheduleUiSave();
}

/**
 * The panel's body. It scrolls when it doesn't fit (small screens, large UI scale), and since Gameface
 * draws no scrollbar of its own, it draws a slim one like the game's panels: only while there is more
 * to see. Wheel scrolling works anywhere over the body; the thumb can be dragged.
 */
function ScrollBody({ children }) {
  const ref = React.useRef(null);
  const [m, setM] = React.useState({ top: 0, view: 0, full: 0 });
  const measure = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = { top: el.scrollTop, view: el.clientHeight, full: el.scrollHeight };
    setM((prev) => (prev.top === next.top && prev.view === next.view && prev.full === next.full ? prev : next));
  }, []);
  React.useEffect(() => {
    // Rows open and close (lists, pickers) and the window resizes, so check a few times a second.
    const t = setInterval(measure, 250);
    measure();
    return () => clearInterval(t);
  }, [measure]);

  const overflow = m.full - m.view > 1;
  let bar = null;
  if (overflow) {
    const thumbH = Math.max(20, Math.round((m.view * m.view) / m.full));
    const thumbTop = Math.round(((m.view - thumbH) * m.top) / (m.full - m.view));
    const onThumbDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const el = ref.current;
      if (!el) return;
      const startY = e.clientY, startTop = el.scrollTop;
      const perPx = (m.full - m.view) / Math.max(1, m.view - thumbH);
      const move = (ev) => { el.scrollTop = startTop + (ev.clientY - startY) * perPx; measure(); };
      const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    };
    bar = h("div", { style: { position: "absolute", right: "2rem", top: 0, bottom: 0, width: "4rem", borderRadius: "2rem", backgroundColor: "rgba(255,255,255,0.08)", pointerEvents: "none" } },
      h("div", {
        onMouseDown: onThumbDown,
        style: { position: "absolute", left: 0, right: 0, top: thumbTop + "px", height: thumbH + "px", borderRadius: "2rem", backgroundColor: "rgba(255,255,255,0.4)", pointerEvents: "auto" },
      }));
  }
  return h("div", { style: { position: "relative", flex: "0 1 auto", minHeight: 0, display: "flex", flexDirection: "column" } },
    h("div", { ref, onScroll: measure, style: { flex: "0 1 auto", minHeight: 0, overflowY: "auto", padding: overflow ? "0 14rem 8rem 10rem" : "0 10rem 8rem 10rem" } }, children),
    bar);
}

function Panel({ server }) {
  const s = useStore();
  const win = useWindowSize();
  const { box, last } = useGamePanelBox();
  const toast = useToast(server);
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => { const t = setTimeout(() => setWaited(true), 3000); return () => clearTimeout(t); }, []);

  // The pill's height, measured (it follows the game's UI scale).
  const rowRef = React.useRef(null);
  const [pillH, setPillH] = React.useState(52);
  React.useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const ph = Math.round(el.getBoundingClientRect().height);
    if (ph > 0 && Math.abs(ph - pillH) > 1) setPillH(ph);
  });

  // PMO's panel box and the preview card's height, measured after each render, for placing the card.
  const panelRef = React.useRef(null);
  const cardRef = React.useRef(null);
  const [measured, setMeasured] = React.useState({ panel: null, cardH: 0 });
  const [cardDrag, setCardDrag] = React.useState(null); // { x, y } fractions while the card is dragged
  React.useEffect(() => {
    const p = panelRef.current ? panelRef.current.getBoundingClientRect() : null;
    const panel = p && p.width > 0 ? { left: Math.round(p.left), top: Math.round(p.top), right: Math.round(p.right), bottom: Math.round(p.bottom) } : null;
    const cardH = cardRef.current ? Math.round(cardRef.current.getBoundingClientRect().height) : 0;
    const same = (a, b) => (!a && !b) || (a && b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);
    if (!same(panel, measured.panel) || Math.abs(cardH - measured.cardH) > 1) setMeasured({ panel, cardH });
  });

  // Dock spot: on top of the game's panel (same left edge and width, a small gap), measured each frame.
  // If the game's panel isn't showing, it's where that panel's bottom-right corner was.
  const gap = Math.round(win.h * 0.009) + 2;
  let width, dock;
  if (box) {
    width = box.width;
    dock = { left: box.left, top: box.top - gap - pillH };
  } else {
    // The game panel isn't showing: keep its last width (400 px if never seen; never a share of the
    // screen) and sit in the bottom-right corner, right-aligned like the game panel was.
    const l = last || { width: 400, marginRight: 10, marginBottom: 10 };
    width = l.width;
    dock = { left: win.w - l.marginRight - width, top: win.h - l.marginBottom - pillH };
  }
  const clampPos = (p) => ({ left: Math.round(clamp(p.left, 0, Math.max(0, win.w - width))), top: Math.round(clamp(p.top, 0, Math.max(0, win.h - pillH))) });
  const snap = Math.max(30, Math.round(win.h * 0.05)); // how close to the dock spot counts as "near"
  const dockRef = React.useRef(dock);
  dockRef.current = dock;

  // Where the pill is: being dragged, docked, or where it was put (kept as fractions, clamped on screen).
  const [drag, setDrag] = React.useState(null); // { left, top, near } while dragging
  let pill;
  if (drag) pill = { left: drag.left, top: drag.top };
  else if (s.docked) pill = dock;
  else pill = clampPos({ left: s.undockedPos.x * win.w, top: s.undockedPos.y * win.h });

  // Docked: always opens upward. Undocked: toward the side with more room.
  const willDock = drag ? drag.near : s.docked;
  const openDown = !willDock && pill.top + pillH / 2 < win.h / 2;

  const onGripDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const start = { left: pill.left, top: pill.top };
    let moved = false, lastPos = start, lastNear = s.docked;
    startDrag(e, (ev, dx, dy) => {
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return; // a click (or double-click) isn't a drag
      moved = true;
      lastPos = clampPos({ left: start.left + dx, top: start.top + dy });
      const d = dockRef.current;
      lastNear = Math.abs(lastPos.left - d.left) < snap * 2 && Math.abs(lastPos.top - d.top) < snap;
      setDrag({ ...lastPos, near: lastNear });
    }, () => {
      if (!moved) return;
      if (lastNear) store.set({ docked: true });
      else store.set({ docked: false, undockedPos: { x: round(lastPos.left / window.innerWidth), y: round(lastPos.top / window.innerHeight) } });
      setDrag(null);
      scheduleUiSave();
    });
  };

  let notice = null;
  if (server.version === undefined && waited) notice = { text: "Not connected to the mod's DLL: PhotoModeOverlay.dll isn't running. Look in Logs\\Modding.log.", error: true };
  else if (server.setupNeeded) {
    const problem = server.setupProblem || "Folders aren't set: locations.json is missing.";
    notice = { text: problem + (problem.includes("Options") ? "" : " Fix them in Options → Photo Mode Overlay."), error: true };
  }
  const message = notice || toast;

  const line = "1rem solid #4c5766";
  const row = h("div", { key: "row", style: s.collapsed ? null : openDown ? { borderBottom: line } : { borderTop: line } },
    h(BottomRow, { server, openDown, rowRef, onGripDown, onGripDoubleClick: dockPill }));
  const body = s.collapsed ? null : h(ScrollBody, { key: "body" },
    h(FormatTabs, null),
    h(NameRow, null),
    h(OverlayRows, { server }),
    h(PresetRow, { server }),
    h(CaptureRows, null));
  const header = s.collapsed ? null : h(Header, { key: "header" });
  const content = (key, ...children) => h("div", { key, className: cls.panelTheme.content, style: { display: "flex", flexDirection: "column", minHeight: 0, flex: "0 1 auto" } }, children);
  const msg = message ? h("div", { key: "msg", style: openDown ? { marginTop: "6rem" } : null }, h(Toast, message)) : null;

  // The pill row never moves when the panel opens or closes: opening upward the panel grows above it
  // (anchored at the pill's bottom edge), opening downward it grows below it (anchored at its top edge).
  // Never cover the game's top-right buttons when growing upward: leave the top strip free.
  const topReserve = Math.round(win.h * 0.06);
  const style = openDown
    ? { top: pill.top + "px", maxHeight: Math.max(80, win.h - pill.top - 10) + "px" }
    : { bottom: win.h - (pill.top + pillH) + "px", maxHeight: Math.max(80, pill.top + pillH - topReserve) + "px" };
  const parts = openDown
    ? [content("pill", row), header, body ? content("main", body) : null, msg]
    : [msg && h("div", { key: "msgwrap", style: { marginBottom: "0" } }, h(Toast, message)), header, content("main", body, row)];

  const dockSpot = drag && drag.near ? h("div", {
    style: {
      position: "absolute", left: dock.left + "px", top: dock.top + "px", width: width + "px", height: pillH + "px",
      border: "2rem solid #4CB3E6", backgroundColor: "rgba(76,179,230,0.25)", borderRadius: "4rem", pointerEvents: "none",
    },
  }) : null;

  // First run: "Do you use ModShot?" until answered (kept in Options), then one pointer at the
  // collapse button until Got it.
  const askModShot = !!server.askModShot;
  const pointerButton = (label, onClick) => h("button", {
    key: label,
    onClick,
    style: { padding: "4rem 12rem", marginLeft: "8rem", borderRadius: "3rem", backgroundColor: "#1E8BE0", color: "#FFFFFF", fontWeight: "bold", fontSize: "13rem", border: "none" },
  }, label);
  const pointer = (s.onboarded && !askModShot) || drag ? null : h("div", {
    style: {
      position: "absolute", right: Math.max(0, win.w - (pill.left + width)) + "px", width: "250rem", pointerEvents: "auto",
      ...(openDown ? { top: pill.top + pillH + 10 + "px" } : { bottom: win.h - pill.top + 10 + "px" }),
    },
  },
  h("div", {
    style: {
      position: "relative", padding: "10rem 12rem", borderRadius: "4rem", backgroundColor: "#FFF3C4", color: "#1B1B1B",
      fontSize: "14rem", lineHeight: "19rem",
    },
  },
  askModShot ? h("div", { style: { fontWeight: "bold", marginBottom: "4rem" } }, "Do you use ModShot?") : null,
  askModShot
    ? h("div", null, "Yes saves a layout file (.json) with each shot, so you can finish it in the ModShot app. You can change this in Options.")
    : "This is your overlay panel. Shrink it to a pill here.",
  h("div", { style: { display: "flex", justifyContent: "flex-end", marginTop: "8rem" } },
    askModShot
      ? [
        pointerButton("No", () => api.trigger(G, "modshotAnswer", "no")),
        pointerButton("Yes", () => api.trigger(G, "modshotAnswer", "yes")),
      ]
      : pointerButton("Got it", () => { store.set({ onboarded: true }); scheduleUiSave(); })),
  // The point, at the collapse button (the last one in the row).
  askModShot ? null : h("div", {
    style: {
      position: "absolute", right: "18rem", width: "14rem", height: "14rem", backgroundColor: "#FFF3C4", transform: "rotate(45deg)",
      ...(openDown ? { top: "-7rem" } : { bottom: "-7rem" }),
    },
  })));

  // YouTube preview card (see placeCard): outside the saved 16:9 frame when there's room, else beside the
  // pill, where it can be dragged anywhere.
  let card = null;
  if (s.cardOpen && s.format === "youtube") {
    // Real screen pixels per CSS px (1 unless the UI is scaled), so the picture is 360 × 202 on screen.
    const ratio = server.screenW > 0 && win.w > 0 ? server.screenW / win.w : 1;
    const cardW = Math.max(1, Math.round(CARD_FEED_WIDTH / ratio));
    const cardH = Math.max(1, Math.round(CARD_FEED_HEIGHT / ratio));
    const outerW = cardW + 20; // the card's own padding
    const outerH = measured.cardH || cardH + 50;
    const placed = placeCard({
      win, outerW, outerH, pill, pillH, width, openDown, topReserve,
      avoid: [measured.panel, box].filter(Boolean),
      cardPos: cardDrag || s.cardPos,
    });
    const onHeaderDown = placed.draggable ? (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const start = { left: placed.left, top: placed.top };
      let moved = false, lastPos = start;
      startDrag(e, (ev, dx, dy) => {
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        moved = true;
        lastPos = { left: clamp(start.left + dx, 0, Math.max(0, win.w - outerW)), top: clamp(start.top + dy, 0, Math.max(0, win.h - outerH)) };
        setCardDrag({ x: lastPos.left / win.w, y: lastPos.top / win.h });
      }, () => {
        if (moved) store.set({ cardPos: { x: round(lastPos.left / window.innerWidth), y: round(lastPos.top / window.innerHeight) } });
        setCardDrag(null);
        if (moved) scheduleUiSave();
      });
    } : undefined;
    // Double-click the card's title: back beside the pill.
    const onHeaderDoubleClick = placed.draggable ? () => { store.set({ cardPos: null }); scheduleUiSave(); } : undefined;
    card = h(PreviewCard, { server, cardW, cardH, cardRef, onHeaderDown, onHeaderDoubleClick, style: { left: placed.left + "px", top: placed.top + "px" } });
  }

  return h(React.Fragment, null,
    dockSpot,
    pointer,
    card,
    h("div", {
      ref: panelRef,
      className: cx(cls.panel.panel),
      "data-pmo-keep": "1", // clicks in the panel keep the selected layer selected
      onMouseDown: (e) => e.stopPropagation(),
      style: { position: "absolute", left: pill.left + "px", width: width + "px", display: "flex", flexDirection: "column", pointerEvents: "auto", ...style },
    }, parts));
}

// ---------------------------------------------------------------- overlays

// Zones as fractions of the crop (docs/SHARED-FORMATS.md; both apps draw them at exactly these sizes).
const TIMESTAMP_ZONE = { w: 0.12, h: 0.12 };                 // YouTube: bottom-right
const PDX_BADGE_ZONE = { w: 0.2, h: 0.2 };                   // Thumb: bottom-right
const LOADING_ZONES = [                                        // Preview, for maps
  { key: "logo", label: "Game logo", x0: 0.41, x1: 0.59, y0: 0.09, y1: 0.8 },
  { key: "tips", label: "Tips", x0: 0.3, x1: 0.7, y0: 0.82, y1: 0.96 },
];
const CROP_TINT = "40,40,40";       // grey, with the panel's opacity
const GUIDE_WHITE = "rgba(255,255,255,0.75)";
const MARGIN_GREEN = "rgba(123,216,143,0.9)";

function box(key, x, y, w, hh, style, children) {
  return h("div", {
    key,
    style: { position: "absolute", left: Math.round(x) + "px", top: Math.round(y) + "px", width: Math.max(1, Math.round(w)) + "px", height: Math.max(1, Math.round(hh)) + "px", ...style },
  }, children);
}

/** Thirds and margins, inside the crop (cw × ch, at 0,0). Dashed lines don't draw in Gameface: solid bars. */
function GuideLines({ o, cw, ch }) {
  const out = [];
  if (o.guidesOn) {
    const lines = (fx) => fx.forEach((f, n) => {
      out.push(box("v" + n, cw * f - 1, 0, 2, ch, { backgroundColor: GUIDE_WHITE }));
      out.push(box("h" + n, 0, ch * f - 1, cw, 2, { backgroundColor: GUIDE_WHITE }));
    });
    if (o.guides === "thirds") lines([1 / 3, 2 / 3]);
    else if (o.guides === "centre") lines([0.5]);
    else if (o.guides === "golden") lines(GOLDEN);
    else if (o.guides === "diagonals") {
      // Corner to corner: a bar as long as the diagonal, centred and rotated.
      const len = Math.hypot(cw, ch), deg = (Math.atan2(ch, cw) * 180) / Math.PI;
      for (const [k, a] of [["d1", deg], ["d2", -deg]]) {
        out.push(box(k, (cw - len) / 2, ch / 2 - 1, len, 2, { backgroundColor: GUIDE_WHITE, transform: `rotate(${a}deg)`, transformOrigin: "50% 50%" }));
      }
    }
  }
  if (o.margins) {
    const p = o.margin_pct / 100, mx = cw * p, my = ch * p;
    out.push(box("m1", mx, my, cw - 2 * mx, 2, { backgroundColor: MARGIN_GREEN }));
    out.push(box("m2", mx, ch - my - 2, cw - 2 * mx, 2, { backgroundColor: MARGIN_GREEN }));
    out.push(box("m3", mx, my, 2, ch - 2 * my, { backgroundColor: MARGIN_GREEN }));
    out.push(box("m4", cw - mx - 2, my, 2, ch - 2 * my, { backgroundColor: MARGIN_GREEN }));
  }
  return out;
}

/** The format's zones, inside the crop. */
function Zones({ format, o, cw, ch, preview }) {
  const out = [];
  if (format === "youtube" && o.timestamp_zone && !preview) { // the rough preview leaves it out
    const zw = cw * TIMESTAMP_ZONE.w, zh = ch * TIMESTAMP_ZONE.h;
    out.push(box("ts", cw - zw, ch - zh, zw, zh, {
      backgroundColor: TIMESTAMP_RED, borderRadius: zh * 0.22 + "px", color: "#FFFFFF", fontWeight: "bold",
      fontSize: zh * 0.42 + "px", display: "flex", alignItems: "center", justifyContent: "center",
    }, "00:00"));
  }
  if (format === "thumb" && o.pdx_badge) {
    // The round PDX Mods badge on maps in the game's Select Map grid.
    const zw = cw * PDX_BADGE_ZONE.w, zh = ch * PDX_BADGE_ZONE.h, d = Math.min(zw, zh);
    out.push(box("pdx", cw - zw + (zw - d) / 2, ch - zh + (zh - d) / 2, d, d, {
      borderRadius: d / 2 + "px", backgroundColor: "rgba(20,30,45,0.6)", border: Math.max(2, Math.round(d * 0.03)) + "px solid rgba(255,255,255,0.85)",
      color: "#FFFFFF", fontWeight: "bold", fontSize: Math.max(10, d * 0.16) + "px", textAlign: "center",
      display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1.1,
    }, "PDX Mods"));
  }
  if (format === "preview" && o.loading_screen) {
    for (const z of LOADING_ZONES) {
      out.push(box(z.key, cw * z.x0, ch * z.y0, cw * (z.x1 - z.x0), ch * (z.y1 - z.y0), {
        backgroundColor: "rgba(20,30,45,0.6)", border: "2px solid rgba(255,255,255,0.6)", borderRadius: "4px",
        color: "#FFFFFF", fontSize: Math.max(11, ch * 0.022) + "px", fontWeight: "bold", textTransform: "uppercase",
        display: "flex", alignItems: "center", justifyContent: "center", letterSpacing: "1px",
      }, z.label));
    }
  }
  return out;
}

/**
 * Handle for moving the Thumb crop left and right (double-click: back to the centre).
 * Only the handle takes the mouse, so the rest of the screen keeps controlling the camera.
 */
function CropHandle({ frame, crop }) {
  const travel = frame.w * (1 - THUMB_W); // how far the crop's left edge can move, in px
  const onMouseDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const x0 = store.s.thumbCropX;
    startDrag(e, (ev, dx) => {
      store.set({ thumbCropX: round(clamp(x0 + dx / frame.w, 0, 1 - THUMB_W), 5) });
    }, scheduleUiSave);
  };
  const recentre = () => { store.set({ thumbCropX: round((1 - THUMB_W) / 2, 5) }); scheduleUiSave(); };
  if (travel < 1) return null;
  const w = 76, hh = 26;
  const cx0 = crop.x + crop.w / 2;
  return h(Tip, { tip: "Drag to move the thumbnail crop · double-click to centre it" },
    h("div", {
      onMouseDown, onDoubleClick: recentre,
      style: {
        position: "absolute", left: Math.round(cx0 - w / 2) + "px", top: Math.round(crop.h - hh - 10) + "px", width: w + "px", height: hh + "px",
        borderRadius: hh / 2 + "px", backgroundColor: "rgba(20,30,45,0.75)", border: "2px solid rgba(255,255,255,0.8)",
        display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "auto", cursor: "ew-resize",
      },
    },
    h(MaskIcon, { src: "Media/Glyphs/ThickStrokeArrowLeft.svg", size: "12px", opacity: 0.9 }),
    h("div", { style: { width: "18px" } }),
    h(MaskIcon, { src: "Media/Glyphs/ThickStrokeArrowRight.svg", size: "12px", opacity: 0.9 })));
}

// ---------------------------------------------------------------- text and image layers on screen

// The selected layer's box on screen, so the toolbar can follow it.
let selectedBodyEl = null;

function SelectHandle({ style, onMouseDown, round: isRound }) {
  return h("div", {
    onMouseDown,
    style: {
      position: "absolute", width: "10px", height: "10px", backgroundColor: "#FFFFFF", border: `2px solid ${ACCENT}`,
      borderRadius: isRound ? "7px" : "0", pointerEvents: "auto", cursor: "pointer", ...style,
    },
  });
}

/**
 * One layer, drawn in a stand-in font (the layer records the real one). The anchor is (x, y) in the crop;
 * text hangs from its alignment edge, images from their centre; rotation is around the anchor.
 */
function LayerView({ layer, cw, ch, cropRef, selected, editing, interactive, imageHost, images, revision, mapName }) {
  const [broken, setBroken] = React.useState(false);
  const [ratio, setRatio] = React.useState(0); // image height / width, once it has loaded
  const bodyRef = React.useRef(null);
  const imgRef = React.useRef(null);
  React.useEffect(() => { setBroken(false); setRatio(0); }, [layer.file, revision]);
  React.useEffect(() => {
    // If the load event didn't give the size, measure the drawn picture.
    const im = imgRef.current;
    if (!ratio && im && im.offsetWidth > 0 && im.offsetHeight > 0) setRatio(im.offsetHeight / im.offsetWidth);
  });
  if (layer.visible === false) return null;

  const ax = num(layer.x, 0.5) * cw, ay = num(layer.y, 0.5) * ch;
  const anchorOnScreen = () => {
    const r = cropRef.current ? cropRef.current.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: r.left + ax, y: r.top + ay };
  };
  const left = (e) => e.button === undefined || e.button === 0;

  const onBodyDown = (e) => {
    if (!interactive || editing || !left(e)) return;
    selectLayer(layer.id);
    const x0 = num(layer.x, 0.5), y0 = num(layer.y, 0.5);
    // The layer's box in the crop when the drag starts, for snapping its edges and centre.
    let b0 = null;
    if (bodyRef.current && cropRef.current) {
      const r = bodyRef.current.getBoundingClientRect(), c = cropRef.current.getBoundingClientRect();
      b0 = { l: r.left - c.left, t: r.top - c.top, r: r.right - c.left, b: r.bottom - c.top };
    }
    let lastLines = "";
    startDrag(e, (ev, dx, dy) => {
      const sn = b0 && store.s.snap && !ev.shiftKey ? snapMove(b0, dx, dy, cw, ch) : null;
      if (sn) { dx += sn.dx; dy += sn.dy; }
      const lines = sn ? { x: sn.x, y: sn.y } : null;
      const key = JSON.stringify(lines);
      if (key !== lastLines) { lastLines = key; store.set({ snapLines: lines }); }
      updateLayer(layer.id, (l) => {
        l.x = round(clamp(x0 + dx / cw, -0.5, 1.5));
        l.y = round(clamp(y0 + dy / ch, -0.5, 1.5));
      });
    }, () => store.set({ snapLines: null }));
  };

  // Corners resize: text size or image width scales with the distance from the anchor.
  const onResizeDown = (e) => {
    if (!left(e)) return;
    const a = anchorOnScreen();
    const d0 = Math.max(4, Math.hypot(e.clientX - a.x, e.clientY - a.y));
    const key = layer.type === "text" ? "size" : "width";
    const v0 = num(layer[key], key === "size" ? 0.12 : 0.15);
    startDrag(e, (ev) => updateLayer(layer.id, (l) => {
      const d = Math.hypot(ev.clientX - a.x, ev.clientY - a.y);
      l[key] = round(clamp((v0 * d) / d0, 0.01, 2));
    }));
  };

  // The round handle rotates around the anchor: 5° steps, Shift = free.
  const onRotateDown = (e) => {
    if (!left(e)) return;
    const a = anchorOnScreen();
    const angle = (ev) => (Math.atan2(ev.clientY - a.y, ev.clientX - a.x) * 180) / Math.PI;
    const a0 = angle(e), r0 = num(layer.rotation, 0);
    startDrag(e, (ev) => updateLayer(layer.id, (l) => {
      let deg = r0 + angle(ev) - a0;
      if (!ev.shiftKey) deg = Math.round(deg / 5) * 5;
      l.rotation = normAngle(deg);
    }));
  };

  let body;
  let shiftX = "-50%";
  if (layer.type === "text") {
    const px = num(layer.size, 0.12) * ch;
    const showName = !!layer.follow_name;
    const faint = showName && !mapName; // a Use name layer with the Name field empty: a faint "Name", still selectable
    const text = showName ? mapName || "Name" : layer.text || "";
    const o = layer.outline || {};
    const sh = layer.shadow || {};
    const shadow = sh.enabled
      ? `${num(sh.offset_x, 0) * ch}px ${num(sh.offset_y, 0) * ch}px ${num(sh.blur, 0) * ch}px ${hexToRgba(sh.color, num(sh.opacity, 0.6))}`
      : "none";
    shiftX = layer.align === "left" ? "0%" : layer.align === "right" ? "-100%" : "-50%";
    const lineH = px * 1.2 * num(layer.line_spacing, 1);
    const textStyle = {
      fontSize: px + "px", lineHeight: lineH + "px", whiteSpace: "pre", textAlign: layer.align || "center", fontWeight: "bold",
    };
    // Gameface ignores -webkit-text-stroke, so the outline is a ring of offset copies with the text on top.
    const ow = o.enabled && !editing ? Math.max(1, num(o.width, 0) * ch) : 0;
    const offsets = [];
    if (ow > 0) {
      for (const r of ow > 5 ? [ow, ow / 2] : [ow]) {
        const steps = r > 3 ? 16 : 8;
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2;
          offsets.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
      }
    }
    body = h("div", { style: { position: "relative", minWidth: px * 0.6 + "px", minHeight: lineH + "px", opacity: faint ? 0.4 : 1 } },
      offsets.map(([dx, dy], k) => h("div", {
        key: k,
        style: { ...textStyle, position: "absolute", left: dx + "px", top: dy + "px", color: o.color || "#000000", textShadow: shadow },
      }, text)),
      // While typing, this copy only sizes the box; the text box on top shows the text.
      h("div", { style: { ...textStyle, position: "relative", color: layer.color || "#FFFFFF", textShadow: ow > 0 ? "none" : shadow, opacity: editing ? 0 : 1 } }, text || " "),
      editing ? h("textarea", {
        ref: (el) => {
          if (el && !el.__pmoFocused) {
            el.__pmoFocused = true;
            setTimeout(() => { try { el.focus(); el.select(); } catch (e) { /* keep */ } }, 0);
          }
        },
        value: layer.text || "",
        onChange: (e) => { const v = e.target.value; updateLayer(layer.id, (l) => { l.text = v; }); },
        onBlur: finishEdit,
        onMouseDown: (e) => e.stopPropagation(),
        style: {
          ...textStyle, position: "absolute", left: 0, top: 0, width: `calc(100% + ${px}px)`, height: "100%",
          padding: 0, margin: 0, border: "none", backgroundColor: "rgba(0,0,0,0.25)", color: layer.color || "#FFFFFF",
          overflow: "hidden", resize: "none", pointerEvents: "auto",
        },
      }) : null);
  } else {
    const w = num(layer.width, 0.15) * cw;
    // Only images the mod has checked (allowed name, real image, at most 20 MB) are ever loaded.
    const known = typeof layer.file === "string" ? (images || []).find((f) => f.toLowerCase() === layer.file.toLowerCase()) : undefined;
    const src = known ? imageHost + encodeURIComponent(known) + "?r=" + revision : "";
    body = broken || !known
      ? h("div", {
        style: {
          width: w + "px", height: w * 0.6 + "px", border: "2px solid #FFFFFF", backgroundColor: "rgba(0,0,0,0.4)", color: "#FFFFFF",
          display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", textAlign: "center",
        },
      }, "Missing image: " + (layer.file || ""))
      : h("div", { style: { position: "relative", width: w + "px" } },
        imageOutline(layer.outline, src, w, ratio, ch),
        h("img", {
          ref: imgRef, src,
          onError: () => setBroken(true),
          onLoad: (e) => {
            const im = e.target;
            const r = im && im.naturalWidth > 0 ? im.naturalHeight / im.naturalWidth : im && im.offsetWidth > 0 ? im.offsetHeight / im.offsetWidth : 0;
            if (r > 0) setRatio(r);
          },
          style: { position: "relative", width: w + "px", display: "block" },
        }));
  }

  const show = selected && interactive;
  const corner = (key, pos) => h(SelectHandle, { key, style: pos, onMouseDown: onResizeDown });
  return h("div", {
    style: { position: "absolute", left: ax + "px", top: ay + "px", transform: `rotate(${num(layer.rotation, 0)}deg)`, transformOrigin: "0 0" },
  },
  h("div", {
    "data-pmo-keep": "1",
    ref: (el) => { bodyRef.current = el; if (el && show) selectedBodyEl = el; },
    onMouseDown: onBodyDown,
    onDoubleClick: interactive && layer.type === "text" ? () => startEdit(layer.id) : undefined,
    style: {
      position: "absolute", left: 0, top: 0, transform: `translate(${shiftX}, -50%)`,
      pointerEvents: interactive ? "auto" : "none", cursor: interactive && !editing ? "move" : "default",
    },
  },
  body,
  show ? h("div", { style: { position: "absolute", left: "-6px", top: "-6px", right: "-6px", bottom: "-6px", border: `2px solid ${ACCENT}`, pointerEvents: "none" } }) : null,
  show && !editing ? [
    corner("c1", { left: "-12px", top: "-12px" }), corner("c2", { right: "-12px", top: "-12px" }),
    corner("c3", { left: "-12px", bottom: "-12px" }), corner("c4", { right: "-12px", bottom: "-12px" }),
    h("div", { key: "stem", style: { position: "absolute", left: "50%", top: "-34px", width: "2px", height: "28px", backgroundColor: ACCENT, pointerEvents: "none" } }),
    h(SelectHandle, { key: "rot", round: true, style: { left: "calc(50% - 6px)", top: "-46px", width: "14px", height: "14px", marginLeft: "-1px" }, onMouseDown: onRotateDown }),
  ] : null),
  // The anchor: the point the layer is placed by (for text, its alignment edge).
  show && layer.type === "text" ? h("div", {
    style: { position: "absolute", left: "-5px", top: "-5px", width: "10px", height: "10px", borderRadius: "5px", backgroundColor: "#FFD23F", border: "1px solid #0B1218", pointerEvents: "none" },
  }) : null);
}

/** Ring of offset copies of the image's shape in the outline colour (as for text: Gameface has no outline filter). */
function imageOutline(outline, src, w, ratio, ch) {
  const o = outline || {};
  if (!o.enabled || !(ratio > 0)) return null;
  const ow = Math.max(1, num(o.width, 0.006) * ch);
  const out = [];
  for (const r of ow > 5 ? [ow, ow / 2] : [ow]) {
    const steps = r > 3 ? 16 : 8;
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      out.push(h("div", {
        key: r + ":" + k,
        style: {
          position: "absolute", left: Math.cos(a) * r + "px", top: Math.sin(a) * r + "px", width: w + "px", height: w * ratio + "px",
          backgroundColor: o.color || "#FFFFFF", maskImage: `url(${src})`, maskSize: "100% 100%", maskRepeat: "no-repeat",
        },
      }));
    }
  }
  return out;
}

const SNAP_PX = 8;

/** Snap targets along one side of the crop: its edges and centre, and the margins when they're showing. */
function snapTargets(len) {
  const s = store.s, t = [0, len / 2, len];
  if (s.overlaysOn && s.overlays.margins) { const m = (len * s.overlays.margin_pct) / 100; t.push(m, len - m); }
  return t;
}

/** Nearest snap along one axis for a box from a0 to a1 moved by d: its start, centre or end on a target. */
function snapAxis(a0, a1, d, len) {
  let best = null;
  for (const edge of [a0, (a0 + a1) / 2, a1]) {
    for (const t of snapTargets(len)) {
      const gap = t - (edge + d);
      if (Math.abs(gap) <= SNAP_PX && (!best || Math.abs(gap) < Math.abs(best.adj))) best = { adj: gap, at: t };
    }
  }
  return best;
}

/** Extra movement that snaps the dragged box, and the lines to show (px in the crop). */
function snapMove(b0, dx, dy, cw, ch) {
  const sx = snapAxis(b0.l, b0.r, dx, cw), sy = snapAxis(b0.t, b0.b, dy, ch);
  return { dx: sx ? sx.adj : 0, dy: sy ? sy.adj : 0, x: sx ? [sx.at] : [], y: sy ? [sy.at] : [] };
}

/** Follows the selected layer's box on screen each frame. */
function useSelectedBox(id) {
  const [box, setBox] = React.useState(null);
  React.useEffect(() => {
    let frame = 0, prev = "";
    const tick = () => {
      let b = null;
      const el = selectedBodyEl;
      if (el && el.isConnected !== false) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 || r.height > 0) b = { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
      }
      const key = b ? `${b.left},${b.top},${b.right},${b.bottom}` : "";
      if (key !== prev) { prev = key; setBox(b); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [id]);
  return box;
}

/** A 32 × 32 toolbar button. */
function ToolButton({ selected, tip, onClick, children, style }) {
  return h(SmallButton, { selected, tip, onClick, style: { width: "32rem", minWidth: "32rem", height: "32rem", padding: 0, ...style } }, children);
}

const Sep = () => h("div", { style: { width: "1rem", height: "24rem", margin: "0 4rem 0 8rem", backgroundColor: "rgba(255,255,255,0.2)" } });

/** Three bars, aligned left, centre or right. */
function AlignIcon({ align }) {
  const bar = (key, w) => h("div", { key, style: { width: w + "rem", height: "2rem", margin: "1.5rem 0", backgroundColor: "#FFFFFF" } });
  return h("div", { style: { display: "flex", flexDirection: "column", width: "14rem", alignItems: align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center" } },
    bar("a", 14), bar("b", 9), bar("c", 14), bar("d", 9));
}

/** "A" with a bar in the outline colour. */
function OutlineIcon({ colour, on }) {
  return h("div", { style: { display: "flex", flexDirection: "column", alignItems: "center" } },
    h("div", { style: { fontSize: "15rem", lineHeight: "15rem", fontWeight: "bold", color: "#FFFFFF" } }, "A"),
    h("div", { style: { width: "14rem", height: "3rem", marginTop: "1rem", backgroundColor: on ? colour : "rgba(255,255,255,0.3)" } }));
}

/** Two squares, one offset behind: shadow. */
function ShadowIcon() {
  return h("div", { style: { position: "relative", width: "16rem", height: "16rem" } },
    h("div", { style: { position: "absolute", left: "4rem", top: "4rem", width: "12rem", height: "12rem", backgroundColor: "rgba(255,255,255,0.45)" } }),
    h("div", { style: { position: "absolute", left: 0, top: 0, width: "12rem", height: "12rem", border: "2rem solid #FFFFFF" } }));
}

/** Two outlined squares: duplicate. */
function DuplicateIcon() {
  return h("div", { style: { position: "relative", width: "16rem", height: "16rem" } },
    h("div", { style: { position: "absolute", left: "4rem", top: 0, width: "12rem", height: "12rem", border: "2rem solid #FFFFFF" } }),
    h("div", { style: { position: "absolute", left: 0, top: "4rem", width: "12rem", height: "12rem", border: "2rem solid #FFFFFF", backgroundColor: "rgba(30,39,52,1)" } }));
}

function FontList({ fonts, onPick }) {
  const [q, setQ] = React.useState("");
  const matches = React.useMemo(() => {
    const t = q.trim().toLowerCase();
    return (fonts || []).filter((f) => !t || f.toLowerCase().includes(t)).slice(0, 10);
  }, [q, fonts]);
  return h("div", { style: { width: "280rem" } },
    h("input", {
      ref: (el) => { if (el && !el.__pmoFocused) { el.__pmoFocused = true; setTimeout(() => { try { el.focus(); } catch (e) { /* keep */ } }, 0); } },
      value: q, placeholder: "Search fonts",
      onChange: (e) => setQ(e.target.value),
      onKeyDown: (e) => { if (e.key === "Enter" && q.trim()) onPick(matches[0] || q.trim()); },
      style: { ...FIELD, width: "100%" },
    }),
    h("div", { style: { marginTop: "4rem" } },
      q.trim() && !matches.some((f) => f.toLowerCase() === q.trim().toLowerCase())
        ? h("div", { onClick: () => onPick(q.trim()), style: { padding: "4rem 6rem", cursor: "pointer", color: ACCENT, fontSize: "13rem" } }, `Use "${q.trim()}"`)
        : null,
      matches.map((f) => h("div", { key: f, onClick: () => onPick(f), style: { padding: "4rem 6rem", cursor: "pointer", fontSize: "13rem", color: "#FFFFFF" } }, f)),
      (fonts || []).length === 0 ? h("div", { style: { ...SMALL_TEXT, padding: "4rem 6rem" } }, "Couldn't list the Windows fonts; type a font's name.") : null),
    h("div", { style: { ...SMALL_TEXT, marginTop: "6rem" } }, "Shown in a stand-in font here; ModShot uses the real one."));
}

function OnOff({ on, onClick }) {
  return h(SmallButton, { selected: on, onClick, style: { margin: 0, minWidth: "48rem" } }, on ? "On" : "Off");
}

function OutlineSettings({ value, onChange }) {
  return h("div", null,
    h("div", { style: { display: "flex", alignItems: "center", marginBottom: "8rem" } },
      h("div", { style: { ...SMALL_TEXT, width: "60rem", textTransform: "uppercase" } }, "Outline"),
      h(OnOff, { on: !!value.enabled, onClick: () => onChange({ ...value, enabled: !value.enabled }) }),
      h("div", { style: { marginLeft: "auto" } },
        h(Stepper, { value: num(value.width, 0.006), step: 0.001, min: 0.001, max: 0.05, format: (v) => (v * 100).toFixed(1) + "%", onChange: (v) => onChange({ ...value, enabled: true, width: v }) }))),
    h(ColourPicker, { value: value.color || "#000000", onChange: (c) => onChange({ ...value, enabled: true, color: c }) }));
}

function ShadowSettings({ value, onChange }) {
  const dist = num(value.offset_y, 0.006);
  return h("div", null,
    h("div", { style: { display: "flex", alignItems: "center", marginBottom: "6rem" } },
      h("div", { style: { ...SMALL_TEXT, width: "60rem", textTransform: "uppercase" } }, "Shadow"),
      h(OnOff, { on: !!value.enabled, onClick: () => onChange({ ...value, enabled: !value.enabled }) })),
    h("div", { style: { display: "flex", alignItems: "center", marginBottom: "4rem" } },
      h("div", { style: { ...SMALL_TEXT, width: "80rem" } }, "Distance"),
      h(Stepper, {
        value: dist, step: 0.002, min: 0, max: 0.05, format: (v) => (v * 100).toFixed(1) + "%",
        // One distance moves the shadow down and to the right, with a matching blur.
        onChange: (v) => onChange({ ...value, enabled: true, offset_x: round(v * 0.67), offset_y: v, blur: round(v * 1.33) }),
      })),
    h("div", { style: { display: "flex", alignItems: "center", marginBottom: "8rem" } },
      h("div", { style: { ...SMALL_TEXT, width: "80rem" } }, "Opacity"),
      h(Stepper, { value: num(value.opacity, 0.6), step: 0.1, min: 0.1, max: 1, format: (v) => Math.round(v * 100) + "%", onChange: (v) => onChange({ ...value, enabled: true, opacity: v }) })),
    h(ColourPicker, { value: value.color || "#000000", onChange: (c) => onChange({ ...value, enabled: true, color: c }) }));
}

/** Changing alignment moves the anchor to the new edge, so the text stays where it is on screen. */
function setAlign(layer, align, cw, ch) {
  const factor = (a) => (a === "left" ? 0 : a === "right" ? 1 : 0.5);
  const width = selectedBodyEl ? selectedBodyEl.offsetWidth || 0 : 0;
  const shift = (factor(align) - factor(layer.align || "center")) * width;
  const rad = (num(layer.rotation, 0) * Math.PI) / 180;
  updateLayer(layer.id, (l) => {
    l.align = align;
    if (cw > 0 && ch > 0) {
      l.x = round(num(l.x, 0.5) + (shift * Math.cos(rad)) / cw);
      l.y = round(num(l.y, 0.5) + (shift * Math.sin(rad)) / ch);
    }
  });
}

/** Floating toolbar above (or below) the selected layer. Its settings open beside it, away from the layer. */
function LayerToolbar({ server, layer, win, cw, ch }) {
  const [pop, setPop] = React.useState(null);
  React.useEffect(() => setPop(null), [layer.id]);
  const box = useSelectedBox(layer.id);
  // The toolbar's and its settings' real sizes (they follow the UI scale), so both stay on screen.
  const barRef = React.useRef(null), paneRef = React.useRef(null);
  const [dims, setDims] = React.useState({ bw: 0, bh: 0, pw: 0, ph: 0 });
  React.useEffect(() => {
    const b = barRef.current, p = paneRef.current;
    const d = { bw: b ? b.offsetWidth : 0, bh: b ? b.offsetHeight : 0, pw: p ? p.offsetWidth : 0, ph: p ? p.offsetHeight : 0 };
    if (d.bw !== dims.bw || d.bh !== dims.bh || d.pw !== dims.pw || d.ph !== dims.ph) setDims(d);
  });
  if (!box) return null;

  const set = (fn) => updateLayer(layer.id, fn);
  const toggle = (name) => setPop(pop === name ? null : name);
  const isText = layer.type === "text";
  const items = [];
  if (isText) {
    const o = { ...DEFAULT_OUTLINE_TEXT, enabled: false, ...(layer.outline || {}) };
    const sh = { ...DEFAULT_SHADOW, ...(layer.shadow || {}) };
    items.push(
      h(SmallButton, {
        key: "font", tip: "Font", selected: pop === "font", onClick: () => toggle("font"),
        style: { margin: 0, width: "150rem", justifyContent: "space-between", textTransform: "none", fontWeight: "normal", fontSize: "13rem" },
      }, h("div", { style: { overflow: "hidden", whiteSpace: "nowrap" } }, faceOf(layer)), h(MaskIcon, { src: "Media/Glyphs/StrokeArrowDown.svg", size: "10rem", opacity: 0.8 })),
      h(ToolButton, { key: "colour", tip: "Colour", selected: pop === "colour", onClick: () => toggle("colour") },
        h("div", { style: { width: "18rem", height: "18rem", borderRadius: "2rem", backgroundColor: layer.color || "#FFFFFF", border: "1rem solid rgba(255,255,255,0.6)" } })),
      h(ToolButton, { key: "outline", tip: "Outline", selected: pop === "outline" || !!o.enabled, onClick: () => toggle("outline") }, h(OutlineIcon, { colour: o.color, on: !!o.enabled })),
      h(ToolButton, { key: "shadow", tip: "Shadow", selected: pop === "shadow" || !!sh.enabled, onClick: () => toggle("shadow") }, h(ShadowIcon, null)),
      h(Sep, { key: "s1" }),
      ...["left", "center", "right"].map((a) => h(ToolButton, {
        key: a,
        tip: (a === "center" ? "Centre" : a === "left" ? "Align left" : "Align right")
          + ": lines line up this way, and the yellow dot moves to this edge. In ModShot, a wider or narrower real font grows from the dot.",
        selected: (layer.align || "center") === a, onClick: () => setAlign(layer, a, cw, ch),
      }, h(AlignIcon, { align: a }))),
      h(SmallButton, {
        key: "name", tip: "Show the Name field instead of this text", selected: !!layer.follow_name,
        onClick: () => { if (store.s.editingId === layer.id) finishEdit(); set((l) => { l.follow_name = !l.follow_name; if (!l.follow_name && !(l.text || "").trim()) l.text = NEW_TEXT; }); },
      }, "Use name"));
  } else {
    const o = { ...DEFAULT_OUTLINE_IMAGE, ...(layer.outline || {}) };
    items.push(
      h(SmallButton, { key: "image", tip: "Change image", selected: pop === "image", onClick: () => toggle("image"), style: { margin: 0 } }, "Change image"),
      h(ToolButton, { key: "outline", tip: "Outline", selected: pop === "outline" || !!o.enabled, onClick: () => toggle("outline") }, h(OutlineIcon, { colour: o.color, on: !!o.enabled })));
  }
  items.push(
    h(Sep, { key: "s2" }),
    h(ToolButton, { key: "up", tip: "Bring forward", onClick: () => moveLayer(layer.id, 1) }, h(MaskIcon, { src: "Media/Glyphs/ThickStrokeArrowUp.svg", size: "14rem" })),
    h(ToolButton, { key: "down", tip: "Send back", onClick: () => moveLayer(layer.id, -1) }, h(MaskIcon, { src: "Media/Glyphs/ThickStrokeArrowDown.svg", size: "14rem" })),
    h(ToolButton, { key: "dup", tip: "Duplicate", onClick: () => duplicateLayer(layer.id) }, h(DuplicateIcon, null)),
    h(ToolButton, { key: "del", tip: "Delete", onClick: () => deleteLayer(layer.id), style: { fontSize: "20rem", fontWeight: "normal" } }, "×"));

  let popover = null;
  if (pop === "font") popover = h(FontList, { fonts: server.fonts, onPick: (face) => { const f = splitFace(face); set((l) => { l.font_family = f.family; l.font_style = f.style; }); setPop(null); } });
  else if (pop === "colour") popover = h(ColourPicker, { value: layer.color || "#FFFFFF", onChange: (c) => set((l) => { l.color = c; }) });
  else if (pop === "outline") {
    const base = isText ? { ...DEFAULT_OUTLINE_TEXT, enabled: false } : DEFAULT_OUTLINE_IMAGE;
    popover = h(OutlineSettings, { value: { ...base, ...(layer.outline || {}) }, onChange: (v) => set((l) => { l.outline = { ...(l.outline || {}), ...v }; }) });
  }
  else if (pop === "shadow") popover = h(ShadowSettings, { value: { ...DEFAULT_SHADOW, ...(layer.shadow || {}) }, onChange: (v) => set((l) => { l.shadow = { ...(l.shadow || {}), ...v }; }) });
  else if (pop === "image") popover = h("div", { style: { width: "280rem" } }, h(ImageList, { server, current: layer.file, onPick: (f) => { set((l) => { l.file = f; }); setPop(null); } }));

  const PANEL_BG = { backgroundColor: "rgba(30,39,52,0.96)", border: "1rem solid #4c5766", borderRadius: "4rem" };
  // Toolbar: above the layer (clear of the rotate handle), else below it, else (a layer as big as the
  // screen) over the layer's top edge. Always fully on screen.
  const M = 8, GAP = 6;
  const barW = dims.bw || 560, barH = dims.bh || 44;
  let top;
  if (box.top - 56 - barH >= M) top = box.top - 56 - barH;
  else if (box.bottom + 24 + barH <= win.h - M) top = box.bottom + 24;
  else top = clamp(box.top + M, M, win.h - barH - M);
  const left = clamp(box.left, M, Math.max(M, win.w - barW - M));
  const bar = h("div", {
    key: "bar", ref: barRef,
    style: { ...PANEL_BG, position: "absolute", left: left + "px", top: top + "px", display: "flex", flexDirection: "row", alignItems: "center", padding: "5rem", pointerEvents: "auto" },
  }, items);

  // Settings: on the side of the toolbar away from the layer if they fit, else where there's more room;
  // scrolls if even that isn't enough.
  let pane = null;
  if (popover) {
    const roomAbove = top - GAP - M, roomBelow = win.h - (top + barH + GAP) - M;
    const popH = dims.ph || 320;
    const awayIsAbove = top < box.top;
    const upward = awayIsAbove ? popH <= roomAbove || roomAbove >= roomBelow : !(popH <= roomBelow) && roomAbove > roomBelow;
    const pl = clamp(left, M, Math.max(M, win.w - (dims.pw || 300) - M));
    pane = h("div", {
      key: "pop", ref: paneRef,
      style: {
        ...PANEL_BG, position: "absolute", left: pl + "px", padding: "8rem", pointerEvents: "auto", overflowY: "auto",
        maxHeight: Math.max(120, upward ? roomAbove : roomBelow) + "px",
        ...(upward ? { bottom: win.h - top + GAP + "px" } : { top: top + barH + GAP + "px" }),
      },
    }, popover);
  }
  return h("div", {
    "data-pmo-keep": "1",
    onMouseDown: (e) => e.stopPropagation(),
    style: { position: "absolute", left: 0, top: 0, width: win.w + "px", height: win.h + "px", pointerEvents: "none" },
  }, bar, pane);
}

/** "Text removed · Undo", for about 5 seconds after an emptied text layer is removed. */
function UndoMessage() {
  const s = useStore();
  const r = s.removed;
  React.useEffect(() => {
    if (!r) return undefined;
    const t = setTimeout(() => { if (store.s.removed === r) store.set({ removed: null }); }, 5000);
    return () => clearTimeout(t);
  }, [r && r.n]);
  if (!r) return null;
  return h("div", {
    "data-pmo-keep": "1",
    style: {
      position: "absolute", left: "50%", bottom: "14%", transform: "translateX(-50%)", pointerEvents: "auto",
      display: "flex", alignItems: "center", padding: "6rem 6rem 6rem 14rem", borderRadius: "4rem",
      backgroundColor: "rgba(20,28,38,0.92)", color: "#FFFFFF", fontSize: "14rem",
    },
  },
  h("div", null, "Text removed"),
  h("div", { style: { opacity: 0.5, margin: "0 8rem" } }, "·"),
  h(SmallButton, { onClick: undoRemove, style: { margin: 0 } }, "Undo"));
}

/**
 * ModShot's reference image, stretched over the whole 16:9 frame. A new file (new src) loads in a hidden
 * copy first and replaces the shown one only once it has loaded, so the old picture never flashes away.
 */
function ReferenceImage({ src, w, hh, opacity }) {
  const [shown, setShown] = React.useState(src);
  const full = { position: "absolute", left: 0, top: 0, width: Math.round(w) + "px", height: Math.round(hh) + "px" };
  return h("div", { style: full },
    shown ? h("img", { key: shown, src: shown, style: { ...full, opacity } }) : null,
    src && src !== shown ? h("img", {
      key: src, src,
      onLoad: () => setShown(src),
      onError: () => log("Couldn't load the reference image: " + src),
      style: { ...full, opacity: 0 },
    }) : null);
}

/** preview: drawn for the rough preview, so nothing to click or edit (no handles, toolbar or messages). */
function Overlays({ server, preview }) {
  const s = useStore();
  const size = useWindowSize();
  const cropRef = React.useRef(null);
  const o = s.overlays;
  const frame = frameRect(size.w, size.h); // the 16:9 picture the clean shot keeps
  const c = cropFor(s.format, s.thumbCropX);
  // The crop in px, relative to the frame.
  const crop = { x: frame.w * c.x, y: frame.h * c.y, w: frame.w * c.w, h: frame.h * c.h };
  const out = [];

  // Reference image (YouTube): fills the frame, under everything else. Never in a saved picture: the rough
  // preview and the preview card are drawn with `preview`, and nothing of ours shows for the clean shot.
  if (s.overlaysOn && s.referenceOn && s.format === "youtube" && server.reference && !preview) {
    out.push(h(ReferenceImage, { key: "reference", src: server.reference, w: frame.w, hh: frame.h, opacity: clamp(o.reference_opacity, REFERENCE_MIN, 1) }));
  }

  // Text and images: under the tint, zones and guides (which let clicks through), so they can still be
  // picked and the tint shows what falls outside the crop. Only editable while the pill or panel shows.
  const layersOn = s.overlaysOn && !!o.logo_text;
  const interactive = layersOn && !s.panelHidden && !s.hideAll && !preview;
  React.useEffect(() => { if (!interactive && store.s.selectedId) deselect(); }, [interactive]);
  const list = s.layers[s.format] || [];
  const selected = interactive ? list.find((l) => l.id === s.selectedId) : null;
  if (layersOn) {
    out.push(h("div", {
      key: "layers", ref: cropRef,
      style: { position: "absolute", left: Math.round(crop.x) + "px", top: Math.round(crop.y) + "px", width: Math.round(crop.w) + "px", height: Math.round(crop.h) + "px" },
    }, list.map((layer) => h(LayerView, {
      key: layer.id, layer, cw: crop.w, ch: crop.h, cropRef,
      selected: !!selected && selected.id === layer.id, editing: s.editingId === layer.id, interactive,
      imageHost: server.imageHost || "", images: server.images || [], revision: server.revision || 0, mapName: s.mapName.trim(),
    })),
    s.snapLines && !preview ? s.snapLines.x.map((x, i) => box("sx" + i, x - 1, 0, 2, crop.h, { backgroundColor: ACCENT })) : null,
    s.snapLines && !preview ? s.snapLines.y.map((y, i) => box("sy" + i, 0, y - 1, crop.w, 2, { backgroundColor: ACCENT })) : null));
  }

  if (s.overlaysOn) {
    // Crop tint: one grey area over everything that isn't saved, the strips outside the 16:9 frame
    // (screens that aren't 16:9) and the bands outside Thumb's square alike. Edges in whole screen
    // pixels, rounded as the capture crops, so the shading lines up with the saved image.
    const alpha = clamp(o.crop_tint_opacity, 0, CROP_TINT_MAX);
    if (o.crop_tint && alpha > 0 && cropTintApplies(s.format, size.w, size.h)) {
      const tint = { backgroundColor: `rgba(${CROP_TINT},${alpha})` };
      const r = savedRect(frame, c);
      // Drawn inside the frame's box (which doesn't clip), so offset by the frame's corner.
      const at = (key, x0, y0, x1, y1) => { if (x1 > x0 && y1 > y0) out.push(box(key, x0 - frame.x, y0 - frame.y, x1 - x0, y1 - y0, tint)); };
      at("tl", 0, 0, r.x, size.h);
      at("tr", r.x + r.w, 0, size.w, size.h);
      at("tt", r.x, 0, r.x + r.w, r.y);
      at("tb", r.x, r.y + r.h, r.x + r.w, size.h);
    }
    out.push(h("div", {
      key: "crop",
      style: { position: "absolute", left: Math.round(crop.x) + "px", top: Math.round(crop.y) + "px", width: Math.round(crop.w) + "px", height: Math.round(crop.h) + "px", overflow: "hidden" },
    },
    Zones({ format: s.format, o, cw: crop.w, ch: crop.h, preview }),
    preview ? null : GuideLines({ o, cw: crop.w, ch: crop.h }))); // the rough preview leaves out guides and margins
    if (s.format === "thumb" && !preview) out.push(h(CropHandle, { key: "handle", frame, crop }));
  }

  // The strips outside the 16:9 frame are shaded only by the crop tint above (nothing when it's off).
  return h("div", { style: { position: "absolute", left: 0, top: 0, width: size.w + "px", height: size.h + "px", pointerEvents: "none", overflow: "hidden" } },
    h("div", { style: { position: "absolute", left: frame.x + "px", top: frame.y + "px", width: frame.w + "px", height: frame.h + "px" } }, out));
}

/**
 * The selected layer's floating toolbar and the "Text removed · Undo" message. Drawn with our panel,
 * above the game's UI, while the overlays themselves sit under it.
 */
function OverlayControls({ server }) {
  const s = useStore();
  const size = useWindowSize();
  const frame = frameRect(size.w, size.h);
  const c = cropFor(s.format, s.thumbCropX);
  const interactive = s.overlaysOn && !!s.overlays.logo_text && !s.panelHidden && !s.hideAll;
  const selected = interactive ? (s.layers[s.format] || []).find((l) => l.id === s.selectedId) : null;
  return h("div", { style: { position: "absolute", left: 0, top: 0, width: size.w + "px", height: size.h + "px", pointerEvents: "none" } },
    selected ? h(LayerToolbar, { server, layer: selected, win: size, cw: frame.w * c.w, ch: frame.h * c.h }) : null,
    h(UndoMessage, null));
}

// ---------------------------------------------------------------- hotkeys

function isTyping() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea";
}

function toggleOverlays() {
  store.set({ overlaysOn: !store.s.overlaysOn });
  scheduleUiSave();
}

function toggleCollapsed() {
  store.set({ collapsed: !store.s.collapsed });
  scheduleUiSave();
}

function onKeyDown(e) {
  const s = store.s;
  if (!s.photoActive || !s.open) return;
  const key = (e.key || "").toLowerCase();

  // Esc while typing into a text layer ends typing (and keeps photo mode open).
  if (s.editingId && key === "escape") { e.preventDefault(); e.stopPropagation(); finishEdit(); return; }

  if (!s.hotkeysInGame && e.ctrlKey && e.shiftKey) {
    // Fallback when the Options hotkeys couldn't be registered.
    if (key === "s") { e.preventDefault(); capture(); return; }
    if (key === "h") { e.preventDefault(); togglePanelHidden(); return; }
    if (key === "g") { e.preventDefault(); toggleOverlays(); return; }
    if (key === "p") { e.preventDefault(); toggleCollapsed(); return; }
    if (key === "f") { e.preventDefault(); if (!s.capturing && !s.previewPose) cycleFormat(); return; }
  }

  // The selected layer: arrow keys nudge it (Shift = 10 ×), Delete removes it. No undo hotkey, on purpose.
  if (!s.selectedId || isTyping() || e.ctrlKey || e.altKey) return;
  // The game's browser may name keys the old way ("Left", "Del") or only give key codes.
  const code = e.keyCode || e.which || 0;
  const dirs = {
    arrowleft: [-1, 0], left: [-1, 0], arrowright: [1, 0], right: [1, 0],
    arrowup: [0, -1], up: [0, -1], arrowdown: [0, 1], down: [0, 1],
  };
  const dir = dirs[key] || { 37: [-1, 0], 38: [0, -1], 39: [1, 0], 40: [0, 1] }[code];
  if (dir) {
    e.preventDefault();
    e.stopPropagation();
    const f = frameRect(window.innerWidth, window.innerHeight);
    const c = cropFor(s.format, s.thumbCropX);
    const step = e.shiftKey ? 10 : 1; // screen pixels
    updateLayer(s.selectedId, (l) => {
      l.x = round(clamp(num(l.x, 0.5) + (dir[0] * step) / (f.w * c.w), -0.5, 1.5));
      l.y = round(clamp(num(l.y, 0.5) + (dir[1] * step) / (f.h * c.h), -0.5, 1.5));
    });
  } else if (key === "delete" || key === "del" || code === 46) {
    e.preventDefault();
    e.stopPropagation();
    deleteLayer(s.selectedId);
  }
}

/** Clicking anywhere that isn't a layer, its toolbar or our panel deselects the layer. */
function onMouseDownAnywhere(e) {
  if (!store.s.selectedId) return;
  for (let el = e.target; el && el !== document; el = el.parentElement) {
    if (el.getAttribute && el.getAttribute("data-pmo-keep")) return;
  }
  deselect();
}

// ---------------------------------------------------------------- root + photo mode button

function Root() {
  const s = useStore();
  const server = useServerState();
  const under = useUnderLayer();

  React.useEffect(() => { store.set({ rootMounted: true }); }, []);

  const activePanel = api.useValue(activePanelBinding);
  const activeScreen = api.useValue(activeScreenBinding);
  const panelType = activePanel && typeof activePanel.__Type === "string" ? activePanel.__Type : "";
  // If the game's binding can't be read, fall back to "our button is showing".
  const photoActive = panelType ? panelType.startsWith(PHOTO_MODE_PANEL) : s.inPhotoMode;
  const uiHidden = activeScreen === SCREEN_FREE_CAMERA || document.body.classList.contains("hide-ui");
  React.useEffect(() => { if (store.s.photoActive !== photoActive) store.set({ photoActive }); }, [photoActive]);

  // The game hides the cursor while its UI is hidden; keep it usable while our pill shows then.
  const cursorMode = !uiHidden || !photoActive ? "release" : s.open && !s.panelHidden && !s.hideAll ? "show" : "restore";

  // Hide all UI lasts until the game's UI comes back.
  const wasHidden = React.useRef(uiHidden);
  React.useEffect(() => {
    if (wasHidden.current && !uiHidden && store.s.hideAll) store.set({ hideAll: false });
    wasHidden.current = uiHidden;
  }, [uiHidden]);
  const sentCursor = React.useRef("release");
  React.useEffect(() => {
    if (sentCursor.current === cursorMode) return;
    sentCursor.current = cursorMode;
    api.trigger(G, "cursor", cursorMode);
  }, [cursorMode]);

  // Restore the Name and each format's layers once, and again after Restore in Options.
  React.useEffect(() => {
    if (server.version === undefined || loadedWorking === (server.loadId || 0)) return;
    if (loadedWorking < 0) shownMessageId = server.messageId; // first load: don't replay an old message
    loadedWorking = server.loadId || 0;
    deselect();
    let working = {};
    try { working = server.working ? JSON.parse(server.working) || {} : {}; } catch (e) { /* start fresh */ }
    const { format_version, map_name, formats, layers, preset, guides, image, created_by, ...extra } = working;
    const patch = { workingExtra: extra, mapName: typeof map_name === "string" ? map_name : "", restored: true };
    const lists = { thumb: [], preview: [], youtube: [] }, names = { thumb: "", preview: "", youtube: "" };
    if (formats && typeof formats === "object") {
      for (const f of FORMATS) {
        const w = formats[f.key];
        if (w && typeof w === "object") { lists[f.key] = readLayers(w.layers); names[f.key] = typeof w.preset === "string" ? w.preset : ""; }
      }
    } else if (Array.isArray(layers)) {
      // 0.3.0's working layout: one set of layers on the full 16:9 frame, made for YouTube thumbnails.
      lists.youtube = readLayers(layers);
      names.youtube = typeof preset === "string" ? preset : "";
    }
    patch.layers = lists;
    patch.presets = names;
    store.set(patch);
  }, [server.version, server.loadId]);
  React.useEffect(scheduleWorkingSave, [s.mapName]);

  // Restore the panel state once, and again after Restore in Options.
  React.useEffect(() => {
    if (server.version === undefined || loadedUi === (server.loadId || 0)) return;
    loadedUi = server.loadId || 0;
    const patch = { uiRestored: true };
    try {
      const u = server.ui ? JSON.parse(server.ui) || {} : {};
      const { format_version, open, collapsed, format, thumbCropX, overlays, overlaysOn, dock, panel, modshotAsked, recentColours, snap, roughPreview, onboarded, card, cardPos, gamePanel, maxDetail, waitSeconds, ...extra } = u;
      patch.uiExtra = extra; // fields this version doesn't use, kept on save (0.x's maxDetail moved to Options)
      if (typeof roughPreview === "boolean") patch.roughPreview = roughPreview;
      if (typeof onboarded === "boolean") patch.onboarded = onboarded;
      if (typeof card === "boolean") patch.cardOpen = card;
      if (cardPos && typeof cardPos.x === "number" && typeof cardPos.y === "number") patch.cardPos = { x: clamp(cardPos.x, 0, 1), y: clamp(cardPos.y, 0, 1) };
      // The game panel as last seen, unless it has been measured live since.
      if (!lastGamePanel && gamePanel && [gamePanel.width, gamePanel.marginRight, gamePanel.marginBottom].every((v) => typeof v === "number" && isFinite(v)) && gamePanel.width >= 100) {
        lastGamePanel = { width: Math.round(gamePanel.width), marginRight: clamp(Math.round(gamePanel.marginRight), 0, 1000), marginBottom: clamp(Math.round(gamePanel.marginBottom), 0, 1000) };
      }
      if (typeof snap === "boolean") patch.snap = snap;
      if (Array.isArray(recentColours)) patch.recentColours = recentColours.filter((c) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 8);
      if (typeof open === "boolean") patch.open = open;
      if (typeof collapsed === "boolean") patch.collapsed = collapsed;
      if (dock && typeof dock === "object") {
        if (typeof dock.docked === "boolean") patch.docked = dock.docked;
        if (typeof dock.x === "number" && typeof dock.y === "number") patch.undockedPos = { x: clamp(dock.x, 0, 1), y: clamp(dock.y, 0, 1) };
      }
      if (FORMATS.some((f) => f.key === format)) patch.format = format;
      if (typeof thumbCropX === "number") patch.thumbCropX = clamp(thumbCropX, 0, 1 - THUMB_W);
      if (overlays && typeof overlays === "object") {
        const o = { ...DEFAULT_OVERLAYS };
        for (const k of Object.keys(DEFAULT_OVERLAYS)) if (typeof overlays[k] === typeof DEFAULT_OVERLAYS[k]) o[k] = overlays[k];
        if (!GUIDE_TYPES.some((g) => g.value === o.guides)) o.guides = "thirds";
        o.crop_tint_opacity = clamp(o.crop_tint_opacity, 0, CROP_TINT_MAX);
        o.margin_pct = clamp(o.margin_pct, 0, 25);
        o.reference_opacity = clamp(o.reference_opacity, REFERENCE_MIN, 1);
        patch.overlays = o;
      }
      if (typeof overlaysOn === "boolean") patch.overlaysOn = overlaysOn;
    } catch (e) { /* defaults */ }
    store.set(patch);
    // The game panel was measured before the settings loaded (saves wait for that): save it now.
    if (gamePanelUnsaved) { gamePanelUnsaved = false; scheduleUiSave(); }
  }, [server.version, server.loadId]);

  // Options-menu hotkeys: only active while PMO is on in photo mode.
  const active = photoActive && s.open;
  React.useEffect(() => {
    api.trigger(G, "setActive", active ? "1" : "0");
  }, [active]);
  React.useEffect(() => {
    if (!!server.hotkeysInGame !== store.s.hotkeysInGame) store.set({ hotkeysInGame: !!server.hotkeysInGame });
  }, [server.hotkeysInGame]);
  const hotkey = api.useValue(hotkeyBinding);
  React.useEffect(() => {
    if (!hotkey || !active) return;
    const name = hotkey.split(":")[0];
    if (name === "capture") capture();
    else if (isTyping()) return; // typing in the Name box shouldn't toggle things
    else if (name === "hidePanel") togglePanelHidden();
    else if (name === "guides") toggleOverlays();
    else if (name === "collapse") toggleCollapsed();
    else if (name === "format" && !server.busy) cycleFormat(); // not mid-capture: the crop is in use
  }, [hotkey]);

  // The mod asks us to press the game's "take picture": hide everything of ours first, then press it.
  const shutter = api.useValue(shutterBinding);
  React.useEffect(() => {
    if (!shutter) return;
    const stage = shutter.split(":")[0];
    if (stage === "shot") {
      store.set({ capturing: true });
      setTimeout(() => {
        if (!pressGameShutter()) {
          store.set({ capturing: false });
          api.trigger(G, "shutterFailed", "Couldn't find the game's take-picture button.");
        }
      }, 150);
    } else if (stage === "preview") {
      startPreviewPose();
    } else if (stage === "done") {
      endPreviewPose();
      store.set({ capturing: false });
    }
  }, [shutter]);
  React.useEffect(() => {
    if (!server.busy && (store.s.capturing || store.s.previewPose)) { endPreviewPose(); store.set({ capturing: false }); }
  }, [server.busy]);

  // Overlays stay while the game's UI is hidden; only PMO's own switch or leaving photo mode removes them.
  // Our panel and pill hide with the game's UI.
  if (!photoActive || !s.open || s.capturing) return null;
  if (s.previewPose) {
    // Rough preview: only the overlays, drawn outside the game's (hidden) UI, nothing to click.
    const only = h(Overlays, { key: "overlays", server, preview: true });
    return h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" } },
      ReactDOM && typeof ReactDOM.createPortal === "function" ? ReactDOM.createPortal(only, hiddenUiLayer()) : only);
  }
  // The overlays go under the game's UI (see underLayerHost); our panel, pill, toolbar and messages stay
  // here, after the game's UI, so they draw over it. No z-index anywhere, so the lists the game's dropdowns
  // open (drawn last) stay on top of everything. With the game's UI hidden, all of it is drawn outside the
  // game's UI container (which the game makes invisible), so the overlays and the pill stay on screen.
  const full = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" };
  const portal = ReactDOM && typeof ReactDOM.createPortal === "function";
  const outside = uiHidden && portal;
  const drawing = h(Overlays, { key: "overlays", server });
  const content = [
    !outside && under && portal ? ReactDOM.createPortal(drawing, under, "overlays") : drawing,
    h(OverlayControls, { key: "controls", server }),
    s.panelHidden || s.hideAll ? null : h("div", { key: "panel", style: full }, h(Panel, { server })),
  ];
  return h("div", { ref: (el) => { rootEl = el; if (el) underPlacedFor = null; }, style: full },
    outside ? ReactDOM.createPortal(h("div", { style: full }, content), hiddenUiLayer()) : content);
}

function PhotoModeButton() {
  const s = useStore();
  const [fallback, setFallback] = React.useState(false);
  React.useEffect(() => {
    store.set({ inPhotoMode: true });
    const t = setTimeout(() => setFallback(!store.s.rootMounted), 1000);
    return () => {
      clearTimeout(t);
      pmoButtonEl = null;
      underPlacedFor = null;
      store.set({ inPhotoMode: false });
    };
  }, []);
  const button = h("button", {
    ref: (el) => { if (el) pmoButtonEl = el; },
    className: cx(cls.photo.footerButton, cls.photo.tabButton, s.open && "selected"),
    onClick: () => { store.set({ open: !store.s.open, panelHidden: false, hideAll: false }); scheduleUiSave(); },
    style: {
      width: "40rem", height: "40rem", flex: "0 0 40rem", padding: 0, borderRadius: "3rem", opacity: 1,
      color: "#FFFFFF", fontWeight: "bold", fontSize: "13rem",
    },
  }, "PMO");
  const withTip = h(Tip, { tip: s.open ? "Hide Photo Mode Overlay" : "Show Photo Mode Overlay" }, button);
  // Fallback: if the Game slot didn't mount our root, draw it from here.
  return h(React.Fragment, null, withTip, fallback ? h(Root, null) : null);
}

function srcOf(node, depth = 0) {
  const p = node && node.props;
  if (!p || depth > 5) return undefined;
  return typeof p.src === "string" ? p.src : srcOf(p.children, depth + 1);
}

const register = (moduleRegistry) => {
  document.addEventListener("keydown", onKeyDown, true); // capture phase (Gameface lesson from 0.x)
  document.addEventListener("mousedown", onMouseDownAnywhere, true); // click elsewhere to deselect

  // Add our button next to the photo mode "take picture" button.
  moduleRegistry.extend("game-ui/game/components/tutorials/tutorial-target/tutorial-target.tsx", "TutorialTarget", (Original) =>
    React.forwardRef((props, ref) => {
      const original = h(Original, { ...props, ref });
      if (srcOf(props.children) !== "Media/PhotoMode/TakePicture.svg") return original;
      return h(React.Fragment, null, original, h(PhotoModeButton, null));
    }));

  try {
    moduleRegistry.append("Game", Root);
  } catch (e) {
    log("Could not append to Game; using the photo mode button fallback. " + e);
  }
};

const hasCSS = false;
export { hasCSS };
export default register;
