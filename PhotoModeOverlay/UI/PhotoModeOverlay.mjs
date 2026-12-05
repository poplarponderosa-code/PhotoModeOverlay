/*!
 * Cities: Skylines II UI Module
 *
 * Id: PhotoModeOverlay
 * Version: 2.0.0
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
};

/** Overlay rows in panel order, and the formats each one applies to. */
const OVERLAY_ROWS = [
  { key: "guidesOn", label: "Guides", formats: ["thumb", "preview", "youtube"] },
  { key: "margins", label: "Margins", formats: ["thumb", "preview", "youtube"] },
  { key: "crop_tint", label: "Crop tint", formats: ["thumb"] },
  { key: "timestamp_zone", label: "Video timestamp", formats: ["youtube"] },
  { key: "pdx_badge", label: "PDX Mods badge", formats: ["thumb"] },
  { key: "loading_screen", label: "Loading screen", formats: ["preview"] },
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
  };
  if (format === "thumb") { out.crop_tint = !!o.crop_tint; out.crop_tint_opacity = o.crop_tint_opacity; }
  if (format === "youtube") out.timestamp_zone = !!o.timestamp_zone;
  if (format === "thumb") out.pdx_badge = !!o.pdx_badge;
  if (format === "preview") out.loading_screen = !!o.loading_screen;
  return out;
}

/** Same centred 16:9 frame the C# side crops to. */
function frameRect(W, H) {
  let w = W, hh = H;
  if (W * 9 > H * 16) w = Math.round((H * 16) / 9);
  else if (W * 9 < H * 16) hh = Math.round((W * 9) / 16);
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - hh) / 2), w, h: hh };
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
    working: {},             // current_layout.json as read: layers etc. are kept for Phase 2
    uiExtra: {},             // fields in ui_settings.json this version doesn't use, kept on save
    restored: false,
    uiRestored: false,
    rootMounted: false,
    hotkeysInGame: false,
    capturing: false,        // true while the game takes its picture: everything of ours gets out of the way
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
      overlays: s.overlays, overlaysOn: s.overlaysOn,
    }));
  }, 400);
}

let workTimer = null;
function scheduleWorkingSave() {
  if (!store.s.restored) return;
  if (workTimer) clearTimeout(workTimer);
  workTimer = setTimeout(() => api.trigger(G, "saveWorking", JSON.stringify({ ...store.s.working, map_name: store.s.mapName.trim() })), 600);
}

function setOverlay(key, value) {
  store.set((s) => ({ overlays: { ...s.overlays, [key]: value } }));
  scheduleUiSave();
}

function setFormat(format) {
  store.set({ format });
  scheduleUiSave();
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
    preset: "",
    format: s.format,
    crop: cropFor(s.format, s.thumbCropX),
    overlays: overlaysFor(s.format, s.overlays),
    layers: [], // text and images arrive in Phase 2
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

function capture() {
  const s = store.s;
  // Max detail moves to Options in Phase 3; until then captures never change the level of detail.
  api.trigger(G, "capture", JSON.stringify({ name: s.mapName, layout: captureLayout(), options: { maxDetail: false } }));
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

/** Only ever sets z-index: changing the game's position styles moved its panel to the left. */
function raise(el) {
  el.style.zIndex = "1000";
}

/**
 * Puts the game's photo mode panel above our overlays so it stays usable and the overlays go under it.
 * The panel sits in a layout wrapper with a transform (its own stacking context), so a z-index on the
 * panel alone stays trapped: raise every element from the panel up to where it meets our layer's branch.
 */
function raisePhotoPanel() {
  const panel = findPhotoPanel();
  if (!panel || !rootEl) return;
  const ours = new Set();
  for (let el = rootEl; el; el = el.parentElement) ours.add(el);
  for (let el = panel; el && el !== document.body && !ours.has(el); el = el.parentElement) raise(el);
}

/**
 * The game panel's on-screen box, read every frame (never hard-coded: it changes with UI scale).
 * Returns { box, last }: box is null while the panel isn't showing; last is the last box seen.
 */
let raisedPanel = null;

function useGamePanelBox() {
  const [state, setState] = React.useState({ box: null, last: null });
  React.useEffect(() => {
    let frame = 0, prevKey = "";
    const tick = () => {
      const el = findPhotoPanel();
      if (el && el !== raisedPanel) { raisedPanel = el; raisePhotoPanel(); }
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
        setState((old) => ({ box, last: box || old.last }));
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

function OpacitySlider({ value, onChange }) {
  const pct = Math.round(value * 100);
  const label = h("div", { style: { width: "38rem", textAlign: "right", fontSize: "12rem", opacity: 0.8 } }, pct + "%");
  const step = (d) => onChange(clamp(pct + d, 0, 100) / 100);
  const plain = h("div", { style: { display: "flex", alignItems: "center" } },
    h("button", { onClick: () => step(-10), style: { width: "22rem", height: "22rem" } }, "−"),
    h("button", { onClick: () => step(10), style: { width: "22rem", height: "22rem", marginLeft: "4rem" } }, "+"));
  const slider = GameSlider
    ? h(Safe, { fallback: plain }, h(GameSlider, { value: pct, start: 0, end: 100, onChange: (v) => onChange(clamp(Math.round(v), 0, 100) / 100), style: { width: "110rem" } }))
    : plain;
  return h("div", { style: { display: "flex", alignItems: "center" } }, slider, label);
}

/** The tiny copy of YouTube's duration badge at the right of the Video timestamp row. */
function TinyTimestamp() {
  return h("div", { style: { backgroundColor: TIMESTAMP_RED, color: "#FFFFFF", fontWeight: "bold", fontSize: "10rem", lineHeight: "14rem", padding: "1rem 4rem", borderRadius: "4rem" } }, "00:00");
}

/** One row in the game's photo mode style: [checkbox] TITLE ......... [control]. */
function Row({ checked, onToggle, label, group, children }) {
  return h("div", { className: cx(cls.row.container, cls.row.active, group && cls.row.group), style: { paddingRight: "0" } },
    h("div", { className: cls.row.children, style: { flexWrap: "nowrap" } },
      onToggle ? h("div", { className: cls.row.beforeTitleGroup }, h(Checkbox, { checked, onToggle })) : null,
      h("div", { className: cx(cls.row.title, group && cls.row.groupTitle), style: { whiteSpace: "nowrap" } }, label),
      children ? h("div", { style: { display: "flex", alignItems: "center", marginLeft: "auto" } }, children) : null));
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

function OverlayRows() {
  const s = useStore();
  const o = s.overlays;
  const [guidesOpen, setGuidesOpen] = React.useState(false);
  const guide = GUIDE_TYPES.find((g) => g.value === o.guides) || GUIDE_TYPES[0];
  const flip = (key) => () => setOverlay(key, !o[key]);
  const rows = OVERLAY_ROWS.filter((r) => r.formats.includes(s.format));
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
      else if (r.key === "crop_tint") control = h(OpacitySlider, { value: o.crop_tint_opacity, onChange: (v) => setOverlay("crop_tint_opacity", v) });
      else if (r.key === "timestamp_zone") control = h(TinyTimestamp, null);
      return h(Row, { key: r.key, label: r.label, checked: !!o[r.key], onToggle: flip(r.key) }, control);
    }));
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
    h(SquareButton, { tip: "Take picture" + (s.hotkeysInGame ? "" : " (Ctrl+Shift+S)"), disabled: busy, onClick: capture },
      h(MaskIcon, { src: "Media/PhotoMode/TakePicture.svg", size: "24rem" })),
    h(SquareButton, { tip: "Hide all UI (the overlays stay)", style: { marginLeft: "6rem" }, onClick: hideAllUi },
      h(MaskIcon, { src: "Media/PhotoMode/HideUIOn.svg", size: "24rem" })),
    h(Tip, { tip: "Format: click to change" },
      h("button", {
        className: cls.photo.tabButton,
        onClick: cycleFormat,
        style: {
          flex: "1 1 auto", width: "auto", height: "40rem", margin: "0 0 0 6rem", padding: "0 10rem", borderRadius: "3rem",
          display: "flex", alignItems: "center", justifyContent: "space-between",
          color: "#FFFFFF", fontSize: "13rem", fontWeight: "bold", textTransform: "uppercase", whiteSpace: "nowrap",
        },
      }, h("div", null, busy ? "Capturing…" : fmt.label), h(MaskIcon, { src: "Media/Glyphs/ArrowCircular.svg", size: "16rem", opacity: 0.8 }))),
    h(SquareButton, {
      tip: s.overlaysOn ? "Overlays on: click to hide them" : "Overlays off: click to show them",
      selected: s.overlaysOn,
      style: { marginLeft: "6rem" },
      onClick: () => { store.set({ overlaysOn: !s.overlaysOn }); scheduleUiSave(); },
    }, h(FrameIcon, { size: 22, opacity: s.overlaysOn ? 1 : 0.4 })),
    h(SquareButton, {
      tip: s.collapsed ? "Open the panel" : "Shrink to the pill",
      style: { marginLeft: "6rem" },
      onClick: () => { store.set({ collapsed: !s.collapsed }); scheduleUiSave(); },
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

  // Dock spot: on top of the game's panel (same left edge and width, a small gap), measured each frame.
  // If the game's panel isn't showing, it's where that panel's bottom-right corner was.
  const gap = Math.round(win.h * 0.009) + 2;
  let width, dock;
  if (box) {
    width = box.width;
    dock = { left: box.left, top: box.top - gap - pillH };
  } else {
    const l = last || { right: win.w - 10, bottom: win.h - 10, width: Math.round((win.w * 400) / 1920) };
    width = l.width;
    dock = { left: l.right - width, top: l.bottom - pillH };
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
  const body = s.collapsed ? null : h("div", { key: "body", style: { flex: "0 1 auto", minHeight: 0, overflowY: "auto", padding: "0 10rem 8rem 10rem" } },
    h(FormatTabs, null),
    h(NameRow, null),
    h(OverlayRows, null));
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

  return h(React.Fragment, null,
    dockSpot,
    h("div", {
      className: cx(cls.panel.panel),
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
function Zones({ format, o, cw, ch }) {
  const out = [];
  if (format === "youtube" && o.timestamp_zone) {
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

function Overlays() {
  const s = useStore();
  const size = useWindowSize();
  const o = s.overlays;
  const frame = frameRect(size.w, size.h); // the 16:9 picture the clean shot keeps
  const c = cropFor(s.format, s.thumbCropX);
  // The crop in px, relative to the frame.
  const crop = { x: frame.w * c.x, y: frame.h * c.y, w: frame.w * c.w, h: frame.h * c.h };
  const out = [];

  if (s.overlaysOn) {
    // Crop tint: grey outside the 1:1 crop (only when the crop differs from the frame's shape).
    if (s.format === "thumb" && o.crop_tint && crop.w < frame.w - 1) {
      const tint = { backgroundColor: `rgba(${CROP_TINT},${o.crop_tint_opacity})` };
      if (crop.x > 0) out.push(box("tl", 0, 0, crop.x, frame.h, tint));
      if (crop.x + crop.w < frame.w) out.push(box("tr", crop.x + crop.w, 0, frame.w - crop.x - crop.w, frame.h, tint));
    }
    out.push(h("div", {
      key: "crop",
      style: { position: "absolute", left: Math.round(crop.x) + "px", top: Math.round(crop.y) + "px", width: Math.round(crop.w) + "px", height: Math.round(crop.h) + "px", overflow: "hidden" },
    },
    Zones({ format: s.format, o, cw: crop.w, ch: crop.h }),
    GuideLines({ o, cw: crop.w, ch: crop.h })));
    if (s.format === "thumb") out.push(h(CropHandle, { key: "handle", frame, crop }));
  }

  // Outside the 16:9 frame (screens that aren't 16:9): dimmed, since the clean shot leaves it out.
  const shade = { position: "absolute", backgroundColor: "rgba(0,0,0,0.55)" };
  return h("div", { style: { position: "absolute", left: 0, top: 0, width: size.w + "px", height: size.h + "px", pointerEvents: "none", overflow: "hidden" } },
    frame.x > 0 ? h("div", { style: { ...shade, left: 0, top: 0, bottom: 0, width: frame.x + "px" } }) : null,
    frame.x > 0 ? h("div", { style: { ...shade, right: 0, top: 0, bottom: 0, width: frame.x + "px" } }) : null,
    frame.y > 0 ? h("div", { style: { ...shade, left: 0, right: 0, top: 0, height: frame.y + "px" } }) : null,
    frame.y > 0 ? h("div", { style: { ...shade, left: 0, right: 0, bottom: 0, height: frame.y + "px" } }) : null,
    h("div", { style: { position: "absolute", left: frame.x + "px", top: frame.y + "px", width: frame.w + "px", height: frame.h + "px" } }, out));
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

function onKeyDown(e) {
  const s = store.s;
  if (!s.photoActive || !s.open || s.hotkeysInGame) return;
  // Fallback when the Options hotkeys couldn't be registered.
  const key = (e.key || "").toLowerCase();
  if (!(e.ctrlKey && e.shiftKey)) return;
  if (key === "s") { e.preventDefault(); capture(); }
  else if (key === "h") { e.preventDefault(); togglePanelHidden(); }
  else if (key === "g") { e.preventDefault(); toggleOverlays(); }
}

// ---------------------------------------------------------------- root + photo mode button

function Root() {
  const s = useStore();
  const server = useServerState();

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

  // Restore the Name (and keep the rest of the working layout for Phase 2) once.
  React.useEffect(() => {
    if (s.restored || server.version === undefined) return;
    shownMessageId = server.messageId;
    let working = {};
    try { working = server.working ? JSON.parse(server.working) || {} : {}; } catch (e) { /* start fresh */ }
    store.set({ working, mapName: typeof working.map_name === "string" ? working.map_name : "", restored: true });
  }, [server.version]);
  React.useEffect(scheduleWorkingSave, [s.mapName]);

  // Restore the panel state once.
  React.useEffect(() => {
    if (s.uiRestored || server.version === undefined) return;
    const patch = { uiRestored: true };
    try {
      const u = server.ui ? JSON.parse(server.ui) || {} : {};
      const { format_version, open, collapsed, format, thumbCropX, overlays, overlaysOn, dock, panel, modshotAsked, ...extra } = u;
      patch.uiExtra = extra; // e.g. 0.x's maxDetail and recentColours, kept for later phases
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
        o.crop_tint_opacity = clamp(o.crop_tint_opacity, 0, 1);
        o.margin_pct = clamp(o.margin_pct, 0, 25);
        patch.overlays = o;
      }
      if (typeof overlaysOn === "boolean") patch.overlaysOn = overlaysOn;
    } catch (e) { /* defaults */ }
    store.set(patch);
  }, [server.version]);

  // Options-menu hotkeys: only active while PMO is on in photo mode.
  const active = photoActive && s.open;
  React.useEffect(() => {
    api.trigger(G, "setActive", active ? "1" : "0");
    if (active) setTimeout(raisePhotoPanel, 0);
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
    } else if (stage === "done") {
      store.set({ capturing: false });
    }
  }, [shutter]);
  React.useEffect(() => {
    if (!server.busy && store.s.capturing) store.set({ capturing: false });
  }, [server.busy]);

  // Overlays stay while the game's UI is hidden; only PMO's own switch or leaving photo mode removes them.
  // Our panel and pill hide with the game's UI.
  if (!photoActive || !s.open || s.capturing) return null;
  // Overlays below, our panel and pill above them. With the game's UI hidden, both are drawn outside the
  // game's UI container (which the game makes invisible), so the overlays and the pill stay on screen.
  const full = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" };
  const content = [
    h(Overlays, { key: "overlays" }),
    s.panelHidden || s.hideAll ? null : h("div", { key: "panel", style: { ...full, zIndex: 100 } }, h(Panel, { server })),
  ];
  const outside = uiHidden && ReactDOM && typeof ReactDOM.createPortal === "function";
  return h("div", { ref: (el) => { rootEl = el; if (el) raisedPanel = null; }, style: full },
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
      raisedPanel = null;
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
