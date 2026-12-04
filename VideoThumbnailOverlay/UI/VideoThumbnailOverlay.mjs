/*!
 * Cities: Skylines II UI Module
 *
 * Id: VideoThumbnailOverlay
 * Version: 0.3.0
 * Dependencies:
 *
 * Hand-written (no build step). Uses the game's own React and cs2/* modules, like
 * Map Thumbnail Generator's compiled module does.
 */

const React = window.React;
const h = React.createElement;
const api = window["cs2/api"];
const modding = window["cs2/modding"];
const ui = window["cs2/ui"] || {};

const G = "VideoThumbnailOverlay";
const stateBinding = api.bindValue(G, "state", "{}");
const hotkeyBinding = api.bindValue(G, "hotkey", "");
const shutterBinding = api.bindValue(G, "shutter", "");

const photoPanelClasses = (modding.getModule("game-ui/game/components/photo-mode/photo-mode-panel.module.scss", "classes") || {});
const transparentButton = modding.getModule("game-ui/game/themes/transparent-button.module.scss", "classes");

// ---------------------------------------------------------------- shared store

const DEFAULT_GUIDES = { thirds: true, centre: false, safe_margin: false, safe_margin_pct: 5, timestamp_zone: true };

function emptyLayout() {
  return { format_version: 1, created_by: "", map_name: "", image: null, preset: "", guides: { ...DEFAULT_GUIDES }, layers: [] };
}

const store = {
  s: {
    inPhotoMode: false,
    open: false,
    panelHidden: false,
    showGuides: true,
    layout: emptyLayout(),
    mapName: "",
    selected: -1,
    restored: false,
    editFolders: false,
    rootMounted: false,
    panelPos: null,          // {x, y} in px once the panel has been dragged
    maxDetail: false,        // raise level of detail before capturing
    waitSeconds: 3,          // how long to wait after raising detail
    uiRestored: false,
    hotkeysInGame: false,
    capturing: false,        // true while the game takes its picture: our overlay and panel get out of the way
    finalPose: false,        // true while the finished image is drawn: only text and images show
    modshotAsked: false,     // the first-capture "Do you use ModShot?" question has been answered
    askModShot: false,       // the question is showing now
    recentColours: [],
    photoPanelHidden: false, // the game's own photo mode panel, hidden from our panel    // true when Options → Video Thumbnail Overlay handles the hotkeys
  },
  listeners: new Set(),
  set(patch) {
    Object.assign(this.s, typeof patch === "function" ? patch(this.s) : patch);
    this.listeners.forEach((f) => f());
  },
};

// Handy when debugging in the game's UI dev tools: window.__vtoStore.s
window.__vtoStore = store;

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

// ---------------------------------------------------------------- helpers

const clone = (o) => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n;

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

const faceOf = (l) => (l.font_style && l.font_style !== "Regular" ? `${l.font_family} ${l.font_style}` : l.font_family);

/** Same centred 16:9 frame the C# side crops to. */
function frameRect(W, H) {
  let w = W, hh = H;
  if (W * 9 > H * 16) w = Math.round((H * 16) / 9);
  else if (W * 9 < H * 16) hh = Math.round((W * 9) / 16);
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - hh) / 2), w, h: hh };
}

function hexToRgba(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = m ? parseInt(m[1], 16) : 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function newTextLayer() {
  return {
    type: "text", id: "t" + Date.now().toString(36), visible: true,
    text: "Your text here", follow_name: false,
    font_family: "Arial Black", font_style: "Regular", size: 0.12, color: "#FFFFFF",
    align: "center", line_spacing: 1.0, x: 0.5, y: 0.5, rotation: 0,
    outline: { enabled: true, color: "#000000", width: 0.006 },
    shadow: { enabled: false, color: "#000000", opacity: 0.6, offset_x: 0.004, offset_y: 0.006, blur: 0.008 },
  };
}

function newImageLayer(file) {
  return {
    type: "image", id: "i" + Date.now().toString(36), visible: true,
    file, x: 0.12, y: 0.18, width: 0.15, rotation: 0,
    outline: { enabled: true, color: "#FFFFFF", width: 0.006 },
  };
}

function setLayout(fn) {
  store.set((s) => ({ layout: fn(clone(s.layout)) }));
}

function updateLayer(i, fn) {
  setLayout((lay) => {
    if (lay.layers[i]) lay.layers[i] = fn(lay.layers[i]) || lay.layers[i];
    return lay;
  });
}

function layoutForSave() {
  const s = store.s;
  const lay = clone(s.layout);
  lay.map_name = s.mapName.trim();
  for (const l of lay.layers) if (l.type === "text" && l.follow_name) l.text = s.mapName.trim();
  return lay;
}

function capture() {
  const s = store.s;
  if (!s.modshotAsked) { store.set({ askModShot: true, panelHidden: false }); return; }
  api.trigger(G, "capture", JSON.stringify({ name: s.mapName, layout: layoutForSave(), options: { maxDetail: s.maxDetail, waitSeconds: s.waitSeconds } }));
}

// Save the working layout (debounced) so everything is remembered between sessions.
let saveTimer = null;
function scheduleWorkingSave() {
  if (!store.s.restored) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api.trigger(G, "saveWorking", JSON.stringify(layoutForSave())), 600);
}

// ---------------------------------------------------------------- the game's photo mode panel

// Our VTO button sits right after the game's "take picture" button, inside the photo mode panel.
let vtoButtonEl = null;

/** The game's "take picture" button: the element just before our VTO button. */
function findTakePictureButton() {
  let el = vtoButtonEl;
  // Walk up past any wrapper (e.g. a tooltip) until there's a previous sibling.
  for (let i = 0; el && i < 4 && !el.previousElementSibling; i++) el = el.parentElement;
  const prev = el && el.previousElementSibling;
  if (!prev) return null;
  if ((prev.tagName || "").toLowerCase() === "button") return prev;
  return prev.querySelector ? prev.querySelector("button") || prev : prev;
}

function pressGameShutter() {
  const btn = findTakePictureButton();
  if (!btn) return false;
  if (typeof btn.click === "function") btn.click();
  else btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  return true;
}

/** The photo mode panel itself: the highest ancestor of our button that uses the panel's CSS classes. */
function findPhotoPanel() {
  const names = Object.values(photoPanelClasses || {}).filter((v) => typeof v === "string" && v);
  let found = null;
  for (let el = vtoButtonEl && vtoButtonEl.parentElement; el && el !== document.body; el = el.parentElement) {
    const cls = typeof el.className === "string" ? el.className.split(/\s+/) : [];
    if (cls.some((c) => names.includes(c))) found = el;
  }
  return found;
}

/** Puts the game's photo mode panel above our overlay so it stays usable while the overlay shows. */
function raisePhotoPanel() {
  const panel = findPhotoPanel();
  if (!panel) return;
  try {
    const pos = window.getComputedStyle ? window.getComputedStyle(panel).position : panel.style.position;
    if (!pos || pos === "static") panel.style.position = "relative";
  } catch (e) { /* leave position alone */ }
  panel.style.zIndex = "1000";
}

function setPhotoPanelHidden(hidden) {
  const panel = findPhotoPanel();
  if (panel) panel.style.visibility = hidden ? "hidden" : "";
  store.set({ photoPanelHidden: hidden && !!panel });
  return !!panel;
}

let uiTimer = null;
function scheduleUiSave() {
  if (!store.s.uiRestored) return;
  if (uiTimer) clearTimeout(uiTimer);
  uiTimer = setTimeout(() => {
    const s = store.s;
    api.trigger(G, "saveUi", JSON.stringify({ format_version: 1, panel: s.panelPos, maxDetail: s.maxDetail, waitSeconds: s.waitSeconds, modshotAsked: s.modshotAsked, recentColours: s.recentColours }));
  }, 400);
}

// ---------------------------------------------------------------- styles

const C = {
  panel: "rgba(24,32,42,0.95)", line: "rgba(255,255,255,0.10)", text: "#E6ECF2", dim: "#9AA8B6",
  field: "rgba(10,15,20,0.85)", accent: "#4CB3E6", accentDark: "#0B1218", sel: "rgba(76,179,230,0.25)", bad: "#FF6B6B", ok: "#7BD88F",
};

const st = {
  panel: {
    position: "absolute", right: "16rem", top: "80rem", width: "380rem", maxHeight: "calc(100% - 120rem)",
    display: "flex", flexDirection: "column", background: C.panel, border: `1rem solid ${C.line}`, borderRadius: "8rem",
    color: C.text, padding: "12rem 14rem", pointerEvents: "auto", fontSize: "14rem",
  },
  row: { display: "flex", alignItems: "center", marginBottom: "6rem" },
  label: { width: "72rem", flexShrink: 0, color: C.dim, fontSize: "12rem" },
  sec: { color: C.text, fontSize: "12rem", fontWeight: "bold", letterSpacing: "1rem", textTransform: "uppercase", margin: "10rem 0 6rem", display: "flex", justifyContent: "space-between", alignItems: "center" },
  input: { flex: 1, minWidth: 0, height: "30rem", background: C.field, border: `1rem solid ${C.line}`, borderRadius: "4rem", color: C.text, padding: "0 8rem", fontSize: "13rem" },
  btn: { height: "30rem", padding: "0 10rem", background: "rgba(42,53,66,1)", border: `1rem solid ${C.line}`, borderRadius: "4rem", color: C.text, fontSize: "13rem", marginRight: "4rem", cursor: "pointer" },
  btnOn: { background: C.sel, border: `1rem solid ${C.accent}` },
  small: { color: C.dim, fontSize: "12rem" },
};

function Btn(props) {
  const { on, style, children, title, ...rest } = props;
  return h("button", { ...rest, title, style: { ...st.btn, ...(on ? st.btnOn : null), ...style } }, children);
}

function Toggle({ on, onClick, children }) {
  return h(Btn, { on, onClick, style: { marginBottom: "4rem" } }, (on ? "✓ " : "") + children);
}

function Stepper({ value, onChange, step, min, max, format, width }) {
  return h("div", { style: { display: "flex", alignItems: "center" } },
    h(Btn, { onClick: () => onChange(round(clamp(value - step, min, max))) }, "−"),
    h("div", { style: { width: width || "64rem", textAlign: "center", fontSize: "13rem" } }, format(value)),
    h(Btn, { onClick: () => onChange(round(clamp(value + step, min, max))) }, "+"));
}

const SWATCHES = ["#FFFFFF", "#000000", "#FFD23F", "#FF5A36", "#4CB3E6", "#7BD88F"];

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

/** Swatches, recent colours, a hex box, and (opened with the colour square) a shade square + hue slider. */
function ColourPicker({ value, onChange }) {
  const [draft, setDraft] = React.useState(value);
  const [open, setOpen] = React.useState(false);
  const [hsv, setHsv] = React.useState(() => hexToHsv(value));
  const squareEl = React.useRef(null);
  const hueEl = React.useRef(null);
  const recent = useStore().recentColours;
  React.useEffect(() => { setDraft(value); if ((value || "").toUpperCase() !== hsvToHex(hsv.h, hsv.s, hsv.v)) setHsv(hexToHsv(value)); }, [value]);

  const pick = (c, remember) => { store.s.lastPicked = c; onChange(c); if (remember) rememberColour(c); };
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
  const drag = (handler) => (e) => { handler(e); startDrag(e, (ev) => handler(ev), () => rememberColour(store.s.lastPicked || value)); };

  const sw = (c, key) => h("button", {
    key, title: c, onClick: () => pick(c, true),
    style: { width: "22rem", height: "22rem", marginRight: "4rem", marginBottom: "4rem", borderRadius: "3rem", background: c, cursor: "pointer",
      border: `2rem solid ${value && value.toUpperCase() === c ? C.accent : "rgba(255,255,255,0.25)"}` },
  });

  return h("div", { style: { flex: 1, minWidth: 0 } },
    h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap" } },
      h("button", {
        title: open ? "Close the colour picker" : "Open the colour picker",
        onClick: () => { setHsv(hexToHsv(value)); setOpen(!open); },
        style: { width: "30rem", height: "30rem", marginRight: "6rem", marginBottom: "4rem", borderRadius: "4rem", background: value, cursor: "pointer", border: `2rem solid ${open ? C.accent : "rgba(255,255,255,0.5)"}` },
      }),
      SWATCHES.map((c) => sw(c, "s" + c)),
      h("input", {
        style: { ...st.input, flex: "0 0 84rem", marginBottom: "4rem" }, value: draft,
        onChange: (e) => {
          const v = e.target.value;
          setDraft(v);
          if (/^#[0-9a-fA-F]{6}$/.test(v)) pick(v.toUpperCase(), true);
        },
      })),
    recent.length ? h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap" } },
      h("span", { style: { ...st.small, marginRight: "6rem", marginBottom: "4rem" } }, "Recent"),
      recent.map((c) => sw(c, "r" + c))) : null,
    open ? h("div", { style: { marginTop: "4rem" } },
      h("div", {
        ref: squareEl, onMouseDown: drag(fromSquare),
        style: { position: "relative", width: "100%", height: "120rem", borderRadius: "4rem", background: hsvToHex(hsv.h, 1, 1), cursor: "crosshair", overflow: "hidden" },
      },
        h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, background: "linear-gradient(to right, #FFFFFF, rgba(255,255,255,0))" } }),
        h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, background: "linear-gradient(to bottom, rgba(0,0,0,0), #000000)" } }),
        h("div", { style: { position: "absolute", left: `calc(${hsv.s * 100}% - 6rem)`, top: `calc(${(1 - hsv.v) * 100}% - 6rem)`, width: "12rem", height: "12rem", borderRadius: "50%", border: "2rem solid #fff", boxShadow: "0 0 2rem #000", pointerEvents: "none" } })),
      h("div", {
        ref: hueEl, onMouseDown: drag(fromHue),
        style: { position: "relative", width: "100%", height: "14rem", marginTop: "6rem", borderRadius: "7rem", cursor: "pointer",
          background: "linear-gradient(to right, #FF0000, #FFFF00, #00FF00, #00FFFF, #0000FF, #FF00FF, #FF0000)" },
      },
        h("div", { style: { position: "absolute", left: `calc(${(hsv.h / 360) * 100}% - 4rem)`, top: "-2rem", width: "8rem", height: "18rem", borderRadius: "3rem", border: "2rem solid #fff", boxShadow: "0 0 2rem #000", pointerEvents: "none" } }))) : null);
}

// ---------------------------------------------------------------- overlay (layers + guides)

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

function Handle({ style, onMouseDown, round: isRound }) {
  return h("div", {
    onMouseDown,
    style: {
      position: "absolute", width: "12px", height: "12px", background: "#fff", border: `2px solid ${C.accent}`,
      borderRadius: isRound ? "50%" : "0", pointerEvents: "auto", cursor: "pointer", ...style,
    },
  });
}

function LayerView({ layer, index, frame, frameEl, selected, interactive, imageHost, revision, mapName }) {
  const [broken, setBroken] = React.useState(false);
  React.useEffect(() => setBroken(false), [layer.file, revision]);
  if (layer.visible === false) return null;

  const ax = layer.x * frame.w, ay = layer.y * frame.h;

  const anchorOnScreen = () => {
    const r = frameEl.current ? frameEl.current.getBoundingClientRect() : { left: frame.x, top: frame.y };
    return { x: r.left + ax, y: r.top + ay };
  };

  const select = () => { if (store.s.selected !== index) store.set({ selected: index }); };

  const onBodyDown = (e) => {
    if (!interactive) return;
    select();
    const x0 = layer.x, y0 = layer.y;
    startDrag(e, (ev, dx, dy) => updateLayer(index, (l) => {
      l.x = round(clamp(x0 + dx / frame.w, -0.5, 1.5));
      l.y = round(clamp(y0 + dy / frame.h, -0.5, 1.5));
      return l;
    }));
  };

  const onResizeDown = (e) => {
    const a = anchorOnScreen();
    const d0 = Math.max(4, Math.hypot(e.clientX - a.x, e.clientY - a.y));
    const key = layer.type === "text" ? "size" : "width";
    const v0 = layer[key];
    startDrag(e, (ev) => updateLayer(index, (l) => {
      const d = Math.hypot(ev.clientX - a.x, ev.clientY - a.y);
      l[key] = round(clamp((v0 * d) / d0, 0.01, 2));
      return l;
    }));
  };

  const onRotateDown = (e) => {
    const a = anchorOnScreen();
    startDrag(e, (ev) => updateLayer(index, (l) => {
      let deg = (Math.atan2(ev.clientY - a.y, ev.clientX - a.x) * 180) / Math.PI + 90;
      if (!ev.shiftKey) deg = Math.round(deg / 5) * 5;
      l.rotation = normAngle(deg);
      return l;
    }));
  };

  let body;
  let shiftX = "-50%";
  if (layer.type === "text") {
    const px = layer.size * frame.h;
    const text = layer.follow_name ? (mapName || "Your text here") : (layer.text || " ");
    const o = layer.outline || {};
    const sh = layer.shadow || {};
    const shadow = sh.enabled
      ? `${(sh.offset_x || 0) * frame.h}px ${(sh.offset_y || 0) * frame.h}px ${(sh.blur || 0) * frame.h}px ${hexToRgba(sh.color, sh.opacity == null ? 0.6 : sh.opacity)}`
      : "none";
    shiftX = layer.align === "left" ? "0%" : layer.align === "right" ? "-100%" : "-50%";
    const textStyle = {
      fontSize: px + "px", lineHeight: px * 1.2 * (layer.line_spacing || 1) + "px",
      whiteSpace: "pre", textAlign: layer.align || "center", fontWeight: "bold",
    };
    // The game's UI doesn't draw text outlines, so draw copies of the text in the
    // outline colour around it (a ring of offsets), with the real text on top.
    const ow = o.enabled ? Math.max(1, (o.width || 0) * frame.h) : 0;
    const offsets = [];
    if (ow > 0) {
      const rings = ow > 5 ? [ow, ow / 2] : [ow];
      for (const r of rings) {
        const steps = r > 3 ? 16 : 8;
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2;
          offsets.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
      }
    }
    body = h("div", { style: { position: "relative" } },
      offsets.map(([dx, dy], k) => h("div", {
        key: k,
        style: { ...textStyle, position: "absolute", left: dx + "px", top: dy + "px", color: o.color || "#000000", textShadow: shadow },
      }, text)),
      h("div", { style: { ...textStyle, position: "relative", color: layer.color || "#FFFFFF", textShadow: ow > 0 ? "none" : shadow } }, text));
  } else {
    const w = layer.width * frame.w;
    const src = imageHost + encodeURIComponent(layer.file || "") + "?r=" + revision;
    body = broken
      ? h("div", { style: { width: w + "px", height: w * 0.6 + "px", border: "2px dashed #fff", background: "rgba(0,0,0,0.4)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", textAlign: "center" } }, "Missing image\n" + layer.file)
      : h("img", { src, onError: () => setBroken(true), style: { width: w + "px", display: "block" } });
  }

  return h("div", {
    style: { position: "absolute", left: ax + "px", top: ay + "px", transform: `rotate(${layer.rotation || 0}deg)`, transformOrigin: "0 0" },
  },
  h("div", {
    "data-vto-keep": "1",
    onMouseDown: onBodyDown,
    style: { position: "absolute", left: 0, top: 0, transform: `translate(${shiftX}, -50%)`, pointerEvents: interactive ? "auto" : "none", cursor: interactive ? "move" : "default" },
  },
  body,
  selected && interactive ? h("div", { style: { position: "absolute", left: "-4px", top: "-4px", right: "-4px", bottom: "-4px", border: `2px solid ${C.accent}`, pointerEvents: "none" } }) : null,
  selected && interactive ? h(Handle, { style: { right: "-10px", bottom: "-10px" }, onMouseDown: onResizeDown }) : null,
  selected && interactive ? h("div", { style: { position: "absolute", left: "50%", top: "-34px", width: "2px", height: "28px", background: C.accent, pointerEvents: "none" } }) : null,
  selected && interactive ? h(Handle, { round: true, style: { left: "calc(50% - 6px)", top: "-46px" }, onMouseDown: onRotateDown }) : null),
  selected && interactive ? h("div", { style: { position: "absolute", left: "-6px", top: "-6px", width: "12px", height: "12px", borderRadius: "50%", background: "#FFD23F", border: `2px solid ${C.accentDark}`, pointerEvents: "none" } }) : null);
}

function Guides({ guides, frame }) {
  const W = frame.w, H = frame.h;
  const bar = (key, x, y, w, hh, colour) => h("div", {
    key, style: { position: "absolute", left: Math.round(x) + "px", top: Math.round(y) + "px", width: Math.max(1, Math.round(w)) + "px", height: Math.max(1, Math.round(hh)) + "px", background: colour },
  });
  const white = "rgba(255,255,255,0.75)", yellow = "rgba(255,210,63,0.85)", green = "rgba(123,216,143,0.9)";
  const out = [];
  if (guides.thirds) {
    out.push(bar("v1", W / 3 - 1, 0, 2, H, white), bar("v2", (2 * W) / 3 - 1, 0, 2, H, white));
    out.push(bar("h1", 0, H / 3 - 1, W, 2, white), bar("h2", 0, (2 * H) / 3 - 1, W, 2, white));
  }
  if (guides.centre) {
    out.push(bar("cv", W / 2 - 1, 0, 2, H, yellow), bar("ch", 0, H / 2 - 1, W, 2, yellow));
  }
  if (guides.safe_margin) {
    const p = (guides.safe_margin_pct == null ? 5 : guides.safe_margin_pct) / 100;
    const mx = W * p, my = H * p;
    out.push(bar("s1", mx, my, W - 2 * mx, 2, green), bar("s2", mx, H - my - 2, W - 2 * mx, 2, green));
    out.push(bar("s3", mx, my, 2, H - 2 * my, green), bar("s4", W - mx - 2, my, 2, H - 2 * my, green));
  }
  if (guides.timestamp_zone) {
    // 12% × 12% bottom-right: covers YouTube's duration badge on desktop and phones.
    const zw = W * 0.12, zh = H * 0.12;
    out.push(h("div", {
      key: "ts",
      style: { position: "absolute", left: W - zw + "px", top: H - zh + "px", width: zw + "px", height: zh + "px", background: "rgba(255,80,80,0.30)", border: "2px solid rgba(255,255,255,0.85)", boxSizing: "border-box" },
    },
    h("div", { style: { position: "absolute", right: "8%", bottom: "18%", background: "rgba(0,0,0,0.8)", color: "#fff", fontSize: Math.max(10, H * 0.035) + "px", padding: "2px 6px", borderRadius: "4px" } }, "16:07")));
  }
  return h(React.Fragment, null, out);
}

function Overlay({ server, finalPose }) {
  const s = useStore();
  const [size, setSize] = React.useState({ w: window.innerWidth, h: window.innerHeight });
  const frameEl = React.useRef(null);
  React.useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const frame = frameRect(size.w, size.h);
  const interactive = s.open && !finalPose;
  const shade = { position: "absolute", background: "rgba(0,0,0,0.55)" };

  return h("div", { style: { position: "absolute", left: 0, top: 0, width: size.w + "px", height: size.h + "px", pointerEvents: "none", overflow: "hidden" } },
    frame.x > 0 ? h("div", { style: { ...shade, left: 0, top: 0, bottom: 0, width: frame.x + "px" } }) : null,
    frame.x > 0 ? h("div", { style: { ...shade, right: 0, top: 0, bottom: 0, width: frame.x + "px" } }) : null,
    frame.y > 0 ? h("div", { style: { ...shade, left: 0, right: 0, top: 0, height: frame.y + "px" } }) : null,
    frame.y > 0 ? h("div", { style: { ...shade, left: 0, right: 0, bottom: 0, height: frame.y + "px" } }) : null,
    h("div", {
      ref: frameEl,
      onMouseDown: (e) => { if (interactive && e.target === frameEl.current && store.s.selected !== -1) store.set({ selected: -1 }); },
      style: { position: "absolute", left: frame.x + "px", top: frame.y + "px", width: frame.w + "px", height: frame.h + "px", overflow: "hidden", pointerEvents: "none" },
    },
    s.layout.layers.map((layer, i) => h(LayerView, {
      key: layer.id || i, layer, index: i, frame, frameEl, selected: s.selected === i, interactive,
      imageHost: server.imageHost || "", revision: server.revision || 0, mapName: s.mapName,
    })),
    // Guides last, so they sit above images and text.
    s.showGuides && !finalPose ? h(Guides, { guides: s.layout.guides || DEFAULT_GUIDES, frame }) : null));
}

// ---------------------------------------------------------------- panel

function FolderBrowser({ server, onPick, onCancel }) {
  const b = server.browse;
  const [newName, setNewName] = React.useState("");
  if (!b) return h("div", { style: st.small }, "Loading…");
  const go = (path) => api.trigger(G, "browse", path);
  const rowStyle = { padding: "5rem 8rem", cursor: "pointer", fontSize: "13rem", borderRadius: "3rem" };
  const atPlaces = !b.path;
  return h("div", { style: { background: C.field, border: `1rem solid ${C.line}`, borderRadius: "4rem", padding: "8rem", marginBottom: "8rem" } },
    h("div", { style: { ...st.row } },
      h(Btn, { disabled: atPlaces, onClick: () => go(b.parent || "") }, "↑ Up"),
      h(Btn, { onClick: () => go("") }, "Places"),
      h("div", { style: { ...st.small, flex: 1, overflow: "hidden", whiteSpace: "nowrap" } }, atPlaces ? "Choose a starting place" : b.path)),
    b.error ? h("div", { style: { color: C.bad, fontSize: "12rem", marginBottom: "6rem" } }, b.error) : null,
    h("div", { style: { maxHeight: "260rem", overflowY: "auto", marginBottom: "6rem" } },
      (atPlaces ? b.places || [] : b.dirs || []).map((d) => h("div", { key: d.path, onClick: () => go(d.path), style: rowStyle }, d.name + "  ›")),
      !atPlaces && (b.dirs || []).length === 0 ? h("div", { style: st.small }, "No folders inside.") : null),
    !atPlaces ? h("div", { style: st.row },
      h("input", { style: st.input, placeholder: "New folder name", value: newName, onChange: (e) => setNewName(e.target.value) }),
      h(Btn, { style: { marginLeft: "4rem" }, onClick: () => { if (newName.trim()) { api.trigger(G, "createFolder", JSON.stringify({ parent: b.path, name: newName.trim() })); setNewName(""); } } }, "Create")) : null,
    h("div", { style: st.row },
      h(Btn, { onClick: onCancel }, "Cancel"),
      h(Btn, { disabled: atPlaces, style: { background: atPlaces ? "#2A3542" : C.accent, color: atPlaces ? C.dim : C.accentDark, fontWeight: "bold" }, onClick: () => { if (!atPlaces) onPick(b.path); } }, "Use this folder")));
}

function SetupView({ server, editing }) {
  const [shots, setShots] = React.useState(server.screenshotsDir || server.defaultScreenshotsDir || "");
  const [data, setData] = React.useState(server.dataDir || server.defaultDataDir || "");
  const [browsing, setBrowsing] = React.useState(null); // "shots" | "data" | null
  const [saving, setSaving] = React.useState(false);
  const startBrowse = (which) => {
    setBrowsing(which);
    api.trigger(G, "browse", which === "shots" ? shots : data);
  };
  const stopBrowse = () => { setBrowsing(null); api.trigger(G, "browse", "::close"); };
  // Esc closes the browser first, then this screen (see onKeyDown).
  React.useEffect(() => {
    store.escHandler = () => {
      if (browsing) { stopBrowse(); return true; }
      if (editing) { store.set({ editFolders: false }); return true; }
      return false;
    };
    return () => { store.escHandler = null; };
  });
  const back = editing ? h(Btn, { onClick: () => store.set({ editFolders: false }), style: { marginRight: "8rem" } }, "← Back") : null;
  const failed = saving && server.messageKind === "error";
  return h("div", null,
    h("div", { style: { display: "flex", alignItems: "center", marginBottom: "6rem" } },
      back, h("div", { style: { fontSize: "16rem", fontWeight: "bold" } }, editing ? "Change folders" : "Set up Video Thumbnail Overlay")),
    h("div", { style: { ...st.small, marginBottom: "10rem" } }, "Choose where captures, presets and images are kept. ModShot uses the same folders." + (editing ? " Esc goes back." : "")),
    server.setupProblem ? h("div", { style: { color: C.bad, fontSize: "12rem", marginBottom: "8rem" } }, server.setupProblem) : null,
    h("div", { style: st.small }, "Screenshots folder"),
    h("div", { style: st.row },
      h("input", { style: st.input, value: shots, onChange: (e) => setShots(e.target.value) }),
      h(Btn, { style: { marginLeft: "4rem", marginRight: 0 }, onClick: () => startBrowse("shots") }, "Browse…")),
    browsing === "shots" ? h(FolderBrowser, { server, onCancel: stopBrowse, onPick: (p) => { setShots(p); stopBrowse(); } }) : null,
    h("div", { style: st.small }, "Data folder (Presets and Images)"),
    h("div", { style: st.row },
      h("input", { style: st.input, value: data, onChange: (e) => setData(e.target.value) }),
      h(Btn, { style: { marginLeft: "4rem", marginRight: 0 }, onClick: () => startBrowse("data") }, "Browse…")),
    browsing === "data" ? h(FolderBrowser, { server, onCancel: stopBrowse, onPick: (p) => { setData(p); stopBrowse(); } }) : null,
    failed ? h("div", { style: { color: C.bad, fontSize: "12rem", margin: "6rem 0" } }, server.message) : null,
    h("div", { style: { ...st.row, marginTop: "8rem" } },
      h(Btn, { onClick: () => { setShots(server.defaultScreenshotsDir); setData(server.defaultDataDir); } }, "Use defaults"),
      h(Btn, {
        style: { background: C.accent, color: C.accentDark, fontWeight: "bold" },
        onClick: () => { setSaving(true); api.trigger(G, "saveSetup", JSON.stringify({ screenshotsDir: shots, dataDir: data })); },
      }, "Save")));
}

function FontPicker({ layer, onPick, fonts }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const matches = React.useMemo(() => {
    const t = q.trim().toLowerCase();
    return (fonts || []).filter((f) => !t || f.toLowerCase().includes(t)).slice(0, 8);
  }, [q, fonts]);
  return h("div", { style: { flex: 1, minWidth: 0 } },
    h("div", { style: { display: "flex" } },
      h("input", {
        style: st.input, placeholder: "Font", value: open ? q : faceOf(layer),
        onFocus: () => { setQ(""); setOpen(true); },
        onChange: (e) => setQ(e.target.value),
      }),
      open ? h(Btn, { style: { marginLeft: "4rem" }, onClick: () => setOpen(false) }, "Done") : null),
    open ? h("div", { style: { marginTop: "4rem", background: C.field, border: `1rem solid ${C.line}`, borderRadius: "4rem" } },
      q.trim() ? h("div", { onClick: () => { onPick(q.trim()); setOpen(false); }, style: { padding: "5rem 8rem", cursor: "pointer", color: C.accent, fontSize: "13rem" } }, `Use "${q.trim()}"`) : null,
      matches.map((f) => h("div", { key: f, onClick: () => { onPick(f); setOpen(false); }, style: { padding: "5rem 8rem", cursor: "pointer", fontSize: "13rem" } }, f))) : null,
    h("div", { style: { ...st.small, marginTop: "3rem" } }, "Shown in a stand-in font here; ModShot uses the real one."));
}

function TextProps({ layer, index, fonts }) {
  const set = (fn) => updateLayer(index, (l) => { fn(l); return l; });
  const o = layer.outline || { enabled: false, color: "#000000", width: 0.006 };
  const sh = layer.shadow || { enabled: false, color: "#000000", opacity: 0.6, offset_x: 0.004, offset_y: 0.006, blur: 0.008 };
  return h("div", null,
    h("div", { style: st.row },
      h("span", { style: st.label }, "Text"),
      h("textarea", {
        style: { ...st.input, height: "48rem", paddingTop: "4rem", opacity: layer.follow_name ? 0.5 : 1 },
        value: layer.follow_name ? (store.s.mapName || "") : (layer.text || ""),
        placeholder: "Your text here",
        disabled: !!layer.follow_name,
        onChange: (e) => set((l) => { l.text = e.target.value; }),
      })),
    h("div", { style: { ...st.row, paddingLeft: "72rem" } },
      h(Toggle, { on: !!layer.follow_name, onClick: () => set((l) => { if (!l.follow_name && !l.text) l.text = ""; l.follow_name = !l.follow_name; }) }, "Use capture name"),
      layer.follow_name ? h("span", { style: { ...st.small, marginLeft: "4rem" } }, "Edit the Name field") : null),
    h("div", { style: st.row }, h("span", { style: st.label }, "Font"),
      h(FontPicker, { layer, fonts, onPick: (face) => set((l) => { const f = splitFace(face); l.font_family = f.family; l.font_style = f.style; }) })),
    h("div", { style: st.row }, h("span", { style: st.label }, "Size"),
      h(Stepper, { value: layer.size, step: 0.005, min: 0.01, max: 1, format: (v) => (v * 100).toFixed(1) + "%", onChange: (v) => set((l) => { l.size = v; }) }),
      h("span", { style: { ...st.small, marginLeft: "6rem" } }, "of height")),
    h("div", { style: st.row }, h("span", { style: st.label }, "Colour"), h(ColourPicker, { value: layer.color, onChange: (c) => set((l) => { l.color = c; }) })),
    h("div", { style: st.row }, h("span", { style: st.label }, "Align"),
      ["left", "center", "right"].map((a) => h(Btn, { key: a, on: layer.align === a, onClick: () => set((l) => { l.align = a; }) }, a === "center" ? "Centre" : a[0].toUpperCase() + a.slice(1))),
      h("span", { style: { ...st.small, marginLeft: "4rem" } }, "Anchor follows")),
    h(RotationRow, { layer, index }),
    h("div", { style: st.row }, h("span", { style: st.label }, "Outline"),
      h(Toggle, { on: o.enabled, onClick: () => set((l) => { l.outline = { ...o, enabled: !o.enabled }; }) }, o.enabled ? "On" : "Off"),
      o.enabled ? h(Stepper, { value: o.width, step: 0.001, min: 0.001, max: 0.05, width: "52rem", format: (v) => (v * 100).toFixed(1) + "%", onChange: (v) => set((l) => { l.outline = { ...o, width: v }; }) }) : null),
    o.enabled ? h("div", { style: st.row }, h("span", { style: st.label }, ""), h(ColourPicker, { value: o.color, onChange: (c) => set((l) => { l.outline = { ...o, color: c }; }) })) : null,
    h("div", { style: st.row }, h("span", { style: st.label }, "Shadow"),
      h(Toggle, { on: sh.enabled, onClick: () => set((l) => { l.shadow = { ...sh, enabled: !sh.enabled }; }) }, sh.enabled ? "On" : "Off")));
}

function RotationRow({ layer, index }) {
  const set = (v) => updateLayer(index, (l) => { l.rotation = normAngle(v); return l; });
  const r = layer.rotation || 0;
  return h("div", { style: st.row }, h("span", { style: st.label }, "Rotate"),
    h(Btn, { onClick: () => set(r - 5) }, "−5°"),
    h("div", { style: { width: "52rem", textAlign: "center" } }, r + "°"),
    h(Btn, { onClick: () => set(r + 5) }, "+5°"),
    h(Btn, { onClick: () => set(0) }, "0°"));
}

function ImageProps({ layer, index, server }) {
  const set = (fn) => updateLayer(index, (l) => { fn(l); return l; });
  const o = layer.outline || { enabled: false, color: "#FFFFFF", width: 0.006 };
  const [picking, setPicking] = React.useState(false);
  return h("div", null,
    h("div", { style: st.row }, h("span", { style: st.label }, "Image"),
      h("div", { style: { flex: 1, fontSize: "13rem", overflow: "hidden" } }, layer.file),
      h(Btn, { onClick: () => setPicking(!picking) }, picking ? "Cancel" : "Change")),
    picking ? h(ImagePicker, { server, onPick: (f) => { set((l) => { l.file = f; }); setPicking(false); } }) : null,
    h("div", { style: st.row }, h("span", { style: st.label }, "Width"),
      h(Stepper, { value: layer.width, step: 0.01, min: 0.02, max: 1, format: (v) => Math.round(v * 100) + "%", onChange: (v) => set((l) => { l.width = v; }) }),
      h("span", { style: { ...st.small, marginLeft: "6rem" } }, "of width")),
    h(RotationRow, { layer, index }),
    h("div", { style: st.row }, h("span", { style: st.label }, "Outline"),
      h(Toggle, { on: o.enabled, onClick: () => set((l) => { l.outline = { ...o, enabled: !o.enabled }; }) }, o.enabled ? "On" : "Off"),
      o.enabled ? h(Stepper, { value: o.width, step: 0.001, min: 0.001, max: 0.05, width: "52rem", format: (v) => (v * 100).toFixed(1) + "%", onChange: (v) => set((l) => { l.outline = { ...o, width: v }; }) }) : null),
    o.enabled ? h("div", { style: st.row }, h("span", { style: st.label }, ""), h(ColourPicker, { value: o.color, onChange: (c) => set((l) => { l.outline = { ...o, color: c }; }) })) : null,
    h("div", { style: st.small }, "Image outlines are drawn by ModShot, not shown here."));
}

function ImagePicker({ server, onPick }) {
  const images = server.images || [];
  return h("div", { style: { background: C.field, border: `1rem solid ${C.line}`, borderRadius: "4rem", padding: "6rem", marginBottom: "6rem" } },
    images.length === 0 ? h("div", { style: st.small }, "No images yet. Put PNG or JPG files in the Images folder, then press Refresh.") : null,
    images.map((f) => h("div", { key: f, onClick: () => onPick(f), style: { padding: "4rem 6rem", cursor: "pointer", fontSize: "13rem" } }, f)),
    h("div", { style: { ...st.row, marginTop: "6rem", marginBottom: 0 } },
      h(Btn, { onClick: () => api.trigger(G, "openFolder", "images") }, "Open images folder"),
      h(Btn, { onClick: () => api.trigger(G, "refresh") }, "Refresh")));
}

function PresetsSection({ server }) {
  const s = useStore();
  const [name, setName] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState("");
  const presets = server.presets || [];
  const apply = (p) => {
    const lay = clone(p);
    store.set((st0) => ({
      selected: -1,
      layout: {
        ...st0.layout, ...lay,
        image: null, map_name: st0.mapName, preset: lay.preset || "",
        guides: { ...DEFAULT_GUIDES, ...(lay.guides || {}) },
        layers: (lay.layers || []).map((l, i) => ({ id: l.id || "p" + i, ...l })),
      },
    }));
  };
  return h("div", null,
    h("div", { style: st.sec }, h("span", null, "Presets"),
      h(Btn, { style: { height: "24rem", fontSize: "11rem" }, onClick: () => api.trigger(G, "openFolder", "presets") }, "Open folder")),
    presets.length === 0 ? h("div", { style: { ...st.small, marginBottom: "6rem" } }, "No presets yet.") : null,
    h("div", { style: { display: "flex", flexWrap: "wrap", marginBottom: "4rem" } },
      presets.map((p) => h("div", { key: p.preset, style: { display: "flex", marginBottom: "4rem" } },
        h(Btn, { on: s.layout.preset === p.preset, onClick: () => apply(p) }, p.preset),
        h(Btn, {
          title: "Delete preset",
          style: { padding: "0 6rem", color: confirmDelete === p.preset ? C.bad : C.dim },
          onClick: () => {
            if (confirmDelete === p.preset) { api.trigger(G, "deletePreset", p.preset); setConfirmDelete(""); }
            else setConfirmDelete(p.preset);
          },
        }, confirmDelete === p.preset ? "Delete?" : "×")))),
    h("div", { style: st.row },
      h("input", { style: st.input, placeholder: "New preset name", value: name, onChange: (e) => setName(e.target.value) }),
      h(Btn, {
        style: { marginLeft: "4rem" },
        onClick: () => {
          const n = name.trim() || s.layout.preset;
          if (!n) return;
          const lay = layoutForSave();
          lay.preset = n;
          api.trigger(G, "savePreset", JSON.stringify({ name: n, layout: lay }));
          setLayout((l) => { l.preset = n; return l; });
          setName("");
        },
      }, name.trim() ? "Save" : "Update")));
}

function LayersSection({ server }) {
  const s = useStore();
  const [picking, setPicking] = React.useState(false);
  const move = (i, d) => setLayout((lay) => {
    const j = i + d;
    if (j < 0 || j >= lay.layers.length) return lay;
    const t = lay.layers[i]; lay.layers[i] = lay.layers[j]; lay.layers[j] = t;
    store.s.selected = j;
    return lay;
  });
  // Shown front to back (top of the list = in front); stored back to front.
  const order = s.layout.layers.map((l, i) => i).reverse();
  return h("div", null,
    h("div", { style: st.sec }, h("span", null, "Layers")),
    order.length === 0 ? h("div", { style: { ...st.small, marginBottom: "6rem" } }, "Add text or an image to start.") : null,
    order.map((i) => {
      const l = s.layout.layers[i];
      const label = l.type === "text" ? (l.follow_name ? `[Name] ${s.mapName}` : (l.text || "").split("\n")[0] || "(empty)") : l.file;
      return h("div", {
        key: l.id || i, onClick: () => store.set({ selected: i }),
        style: { display: "flex", alignItems: "center", padding: "3rem 6rem", borderRadius: "4rem", cursor: "pointer", marginBottom: "2rem", background: s.selected === i ? C.sel : "transparent" },
      },
      h("span", { style: { width: "44rem", color: C.dim, fontSize: "11rem" } }, l.type === "text" ? "TEXT" : "IMAGE"),
      h("span", { style: { flex: 1, overflow: "hidden", whiteSpace: "nowrap", fontSize: "13rem", opacity: l.visible === false ? 0.45 : 1 } }, label),
      h(Btn, { title: "Bring forward", style: { padding: "0 6rem", height: "24rem" }, onClick: (e) => { e.stopPropagation(); move(i, 1); } }, "↑"),
      h(Btn, { title: "Send back", style: { padding: "0 6rem", height: "24rem" }, onClick: (e) => { e.stopPropagation(); move(i, -1); } }, "↓"),
      h(Btn, { title: "Show or hide", style: { padding: "0 6rem", height: "24rem" }, onClick: (e) => { e.stopPropagation(); updateLayer(i, (x) => { x.visible = x.visible === false; return x; }); } }, l.visible === false ? "Show" : "Hide"),
      h(Btn, { title: "Remove", style: { padding: "0 6rem", height: "24rem" }, onClick: (e) => { e.stopPropagation(); setLayout((lay) => { lay.layers.splice(i, 1); return lay; }); store.set({ selected: -1 }); } }, "×"));
    }),
    h("div", { style: { ...st.row, marginTop: "4rem" } },
      h(Btn, { onClick: () => { setLayout((lay) => { lay.layers.push(newTextLayer()); return lay; }); store.set({ selected: store.s.layout.layers.length - 1 }); } }, "+ Text"),
      h(Btn, { onClick: () => setPicking(!picking) }, picking ? "Cancel" : "+ Image")),
    picking ? h(ImagePicker, { server, onPick: (f) => { setLayout((lay) => { lay.layers.push(newImageLayer(f)); return lay; }); store.set({ selected: store.s.layout.layers.length - 1 }); setPicking(false); } }) : null);
}

// Fill in once ModShot has a public page (GitHub or website).
const MODSHOT_WHERE = "ModShot is coming soon.";

/** Asked once, on the first capture: what should a capture save? */
function ModShotQuestion() {
  const choose = (saveLayout, saveFinished) => {
    api.trigger(G, "setCaptureMode", JSON.stringify({ saveLayout, saveFinished }));
    store.set({ modshotAsked: true, askModShot: false });
    scheduleUiSave();
    setTimeout(capture, 50); // carry on with the capture that was asked for
  };
  const choice = (title, detail, onClick, primary) => h("button", {
    onClick,
    style: { display: "block", width: "100%", textAlign: "left", padding: "10rem 12rem", marginBottom: "8rem", borderRadius: "6rem", cursor: "pointer",
      background: primary ? C.sel : "rgba(42,53,66,1)", border: `1rem solid ${primary ? C.accent : C.line}`, color: C.text },
  }, h("div", { style: { fontWeight: "bold", fontSize: "14rem", marginBottom: "3rem" } }, title), h("div", { style: { ...st.small } }, detail));
  return h("div", null,
    h("div", { style: { fontSize: "16rem", fontWeight: "bold", marginBottom: "8rem" } }, "Do you use ModShot?"),
    h("div", { style: { fontSize: "13rem", color: C.text, marginBottom: "6rem", lineHeight: "1.4" } },
      "ModShot is a free Windows app that turns these captures into finished YouTube thumbnails, using your real Windows fonts. It reads a small layout file saved next to each shot."),
    h("div", { style: { ...st.small, marginBottom: "12rem" } }, MODSHOT_WHERE),
    choice("Yes, I use ModShot", "Save the clean shot and a layout file. Finish the thumbnail in ModShot.", () => choose(true, false), true),
    choice("No, just save images", "Save the clean shot and a finished image with your text and images drawn in (in the game's font).", () => choose(false, true)),
    choice("Both", "Save the clean shot, the layout file and a finished image.", () => choose(true, true)),
    h("div", { style: { ...st.small, marginTop: "4rem" } }, "You can change this any time in Options → Video Thumbnail Overlay → Capture."),
    h(Btn, { style: { marginTop: "8rem" }, onClick: () => store.set({ askModShot: false }) }, "Cancel"));
}

function GuidesSection() {
  const s = useStore();
  const g = s.layout.guides || DEFAULT_GUIDES;
  const flip = (k) => setLayout((lay) => { lay.guides = { ...DEFAULT_GUIDES, ...lay.guides, [k]: !g[k] }; return lay; });
  return h("div", null,
    h("div", { style: st.sec }, h("span", null, "Guides"), h("span", { style: { ...st.small, textTransform: "none", fontWeight: "normal" } }, s.showGuides ? "G hides" : "Hidden (G)")),
    h("div", { style: { display: "flex", flexWrap: "wrap" } },
      h(Toggle, { on: g.thirds, onClick: () => flip("thirds") }, "Thirds"),
      h(Toggle, { on: g.centre, onClick: () => flip("centre") }, "Centre lines"),
      h(Toggle, { on: g.timestamp_zone, onClick: () => flip("timestamp_zone") }, "Timestamp zone"),
      h(Toggle, { on: g.safe_margin, onClick: () => flip("safe_margin") }, "Safe margin")),
    g.safe_margin ? h("div", { style: st.row }, h("span", { style: st.label }, "Margin"),
      h(Stepper, { value: g.safe_margin_pct == null ? 5 : g.safe_margin_pct, step: 1, min: 1, max: 20, format: (v) => v + "%", onChange: (v) => setLayout((lay) => { lay.guides = { ...g, safe_margin_pct: v }; return lay; }) })) : null,
    h("div", { style: st.small }, "Guides are never in the saved image."));
}

function Panel({ server }) {
  const s = useStore();
  const nameRef = React.useRef(null);
  const [needName, setNeedName] = React.useState(false);
  const [shownMessageId, setShownMessageId] = React.useState(-1);

  React.useEffect(() => {
    if (server.messageKind === "foldersSaved" && server.messageId !== shownMessageId) store.set({ editFolders: false });
    if (server.messageKind === "needName" && server.messageId !== shownMessageId) {
      setNeedName(true);
      if (nameRef.current) nameRef.current.focus();
    }
    setShownMessageId(server.messageId);
  }, [server.messageId]);

  if (s.panelHidden) return null;
  const connected = server.version !== undefined;

  const onHeaderDown = (e) => {
    if ((e.target.tagName || "").toLowerCase() === "button") return;
    const panel = e.currentTarget.parentElement;
    const r = panel.getBoundingClientRect();
    const x0 = r.left, y0 = r.top;
    startDrag(e, (ev, dx, dy) => store.set({
      panelPos: { x: Math.round(clamp(x0 + dx, 0, window.innerWidth - 80)), y: Math.round(clamp(y0 + dy, 0, window.innerHeight - 40)) },
    }), scheduleUiSave);
  };
  const header = h("div", {
    onMouseDown: onHeaderDown,
    onDoubleClick: () => { store.set({ panelPos: null }); scheduleUiSave(); },
    title: "Drag to move · double-click to put back",
    style: { display: "flex", alignItems: "center", marginBottom: "8rem", cursor: "move" },
  },
    h("div", { style: { color: C.dim, marginRight: "8rem", fontSize: "14rem", letterSpacing: "-2rem" } }, "::"),
    h("div", { style: { flex: 1, fontWeight: "bold", fontSize: "15rem" } }, "Video Thumbnail"),
    h(Btn, {
      title: s.photoPanelHidden ? "Show the game's photo mode panel" : "Hide the game's photo mode panel (this panel keeps working)",
      on: s.photoPanelHidden,
      onClick: () => { if (!setPhotoPanelHidden(!s.photoPanelHidden)) console.log("[VideoThumbnailOverlay] Couldn't find the photo mode panel to hide."); },
    }, s.photoPanelHidden ? "Show photo UI" : "Hide photo UI"),
    h(Btn, { title: "Hide this panel (Ctrl+Shift+H)", onClick: () => store.set({ panelHidden: true }) }, "Hide"),
    h(Btn, { title: "Close", onClick: () => { if (s.photoPanelHidden) setPhotoPanelHidden(false); store.set({ open: false }); } }, "×"));

  // The header stays put; only the body scrolls, so the panel can always be dragged.
  const scrollStyle = { flex: 1, minHeight: 0, overflowY: "auto", paddingRight: "4rem" };
  const panelStyle = s.panelPos
    ? { ...st.panel, right: "auto", left: s.panelPos.x + "px", top: s.panelPos.y + "px", maxHeight: `calc(100% - ${s.panelPos.y + 20}px)` }
    : st.panel;

  const notConnected = connected ? null : h("div", {
    style: { background: "rgba(255,107,107,0.15)", border: `1rem solid ${C.bad}`, borderRadius: "4rem", padding: "8rem", marginBottom: "8rem", fontSize: "12rem", color: C.text },
  }, "Not connected to the mod's DLL. The panel loaded, but the C# part of the mod isn't running, so folders, presets and capture can't work. Check that VideoThumbnailOverlay.dll is in the mod's folder and look in Logs\\Modding.log for errors.");

  if (server.setupNeeded || s.editFolders) {
    return h("div", { "data-vto-keep": "1", style: panelStyle, onMouseDown: (e) => e.stopPropagation() }, header,
      h("div", { style: scrollStyle }, notConnected, h(SetupView, { server, editing: !server.setupNeeded })));
  }

  if (s.askModShot) {
    return h("div", { "data-vto-keep": "1", style: panelStyle, onMouseDown: (e) => e.stopPropagation() }, header,
      h("div", { style: scrollStyle }, notConnected, h(ModShotQuestion, null)));
  }

  const sel = s.selected >= 0 ? s.layout.layers[s.selected] : null;
  const msgColour = server.messageKind === "error" || server.messageKind === "needName" ? C.bad : server.messageKind === "ok" ? C.ok : C.dim;

  return h("div", { "data-vto-keep": "1", style: panelStyle, onMouseDown: (e) => e.stopPropagation() },
    header,
    h("div", { style: scrollStyle },
    notConnected,
    h("div", { style: st.row },
      h("span", { style: st.label }, "Name"),
      h("input", {
        ref: nameRef, placeholder: "Map or video name", value: s.mapName,
        style: { ...st.input, border: `1rem solid ${needName ? C.bad : C.line}` },
        onChange: (e) => { setNeedName(false); store.set({ mapName: e.target.value }); },
      })),
    h("div", { style: { ...st.small, marginBottom: "6rem", paddingLeft: "72rem" } }, "Used for the file name and any text set to “Use capture name”."),
    h(PresetsSection, { server }),
    h(LayersSection, { server }),
    sel ? h("div", { style: { borderTop: `1rem solid ${C.line}`, paddingTop: "8rem", marginTop: "4rem" } },
      h("div", { style: st.sec }, h("span", null, sel.type === "text" ? "Text" : "Image")),
      sel.type === "text" ? h(TextProps, { layer: sel, index: s.selected, fonts: server.fonts }) : h(ImageProps, { layer: sel, index: s.selected, server })) : null,
    h(GuidesSection, null),
    h("div", { style: st.sec }, h("span", null, "Capture")),
    h("div", { style: { ...st.small, marginBottom: "6rem" } },
      "Saves: clean shot" + (server.saveLayout ? " + layout file (ModShot)" : "") + (server.saveFinished ? " + finished image" : "") + ". Change in Options."),
    h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap" } },
      h(Toggle, { on: s.maxDetail, onClick: () => { store.set({ maxDetail: !s.maxDetail }); scheduleUiSave(); } }, "Max detail (LODs off)"),
      s.maxDetail ? h("span", { style: { ...st.small, margin: "0 4rem 4rem 4rem" } }, "wait") : null,
      s.maxDetail ? h(Stepper, { value: s.waitSeconds, step: 1, min: 1, max: 15, width: "40rem", format: (v) => v + " s", onChange: (v) => { store.set({ waitSeconds: v }); scheduleUiSave(); } }) : null),
    s.maxDetail ? h("div", { style: st.small }, "Raises detail, waits, captures, then puts detail back. Experimental.") : null,
    server.setupProblem ? h("div", { style: { color: C.bad, fontSize: "12rem", marginTop: "6rem" } }, server.setupProblem) : null,
    h("button", {
      disabled: !!server.busy,
      onClick: capture,
      style: { width: "100%", height: "44rem", marginTop: "12rem", border: 0, borderRadius: "6rem", background: server.busy ? "#2A3542" : C.accent, color: server.busy ? C.dim : C.accentDark, fontSize: "15rem", fontWeight: "bold", cursor: "pointer" },
    }, server.busy ? "Capturing…" : "Capture"),
    server.message ? h("div", { style: { color: msgColour, fontSize: "12rem", marginTop: "6rem", wordBreak: "break-all" } }, server.message) : null,
    h("div", { style: { ...st.small, marginTop: "8rem" } },
      "Folders and hotkeys: Options → Video Thumbnail Overlay. " +
      (server.hotkeysInGame ? "" : "Ctrl+Shift+S capture · H hide panel · G guides. ") +
      "Arrows nudge (Shift ×10) · Shift while rotating = free"),
    h("div", { style: { ...st.small, marginTop: "4rem", opacity: 0.7 } }, "Video Thumbnail Overlay " + (server.version || ""))));
}

// ---------------------------------------------------------------- hotkeys

function isTyping() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea";
}

function onKeyDown(e) {
  const s = store.s;
  if (!s.inPhotoMode || !s.open) return;
  const key = (e.key || "").toLowerCase();
  if (key === "escape" && store.escHandler && store.escHandler()) { e.preventDefault(); e.stopPropagation(); return; }
  if (!s.hotkeysInGame) {
    // Fallback when the Options hotkeys couldn't be registered.
    if (e.ctrlKey && e.shiftKey && key === "s") { e.preventDefault(); capture(); return; }
    if (!isTyping() && !e.ctrlKey && !e.altKey) {
      if (key === "h") { store.set({ panelHidden: !s.panelHidden }); return; }
      if (key === "g") { store.set({ showGuides: !s.showGuides }); return; }
    }
  }
  if (isTyping() || e.ctrlKey || e.altKey) return;
  const dirs = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
  if (dirs[key] && s.selected >= 0) {
    e.preventDefault();
    const f = frameRect(window.innerWidth, window.innerHeight);
    const step = e.shiftKey ? 10 : 1;
    updateLayer(s.selected, (l) => {
      l.x = round(l.x + (dirs[key][0] * step) / f.w);
      l.y = round(l.y + (dirs[key][1] * step) / f.h);
      return l;
    });
  }
}

// ---------------------------------------------------------------- root + photo mode button

function Root() {
  const s = useStore();
  const server = useServerState();

  React.useEffect(() => {
    store.set({ rootMounted: true });
  }, []);

  // Restore the remembered layout once.
  React.useEffect(() => {
    if (s.restored || server.version === undefined) return;
    let layout = emptyLayout();
    let mapName = "";
    if (server.working) {
      try {
        const w = JSON.parse(server.working);
        layout = { ...layout, ...w, guides: { ...DEFAULT_GUIDES, ...(w.guides || {}) }, layers: (w.layers || []).map((l, i) => ({ id: l.id || "w" + i, ...l })) };
        mapName = w.map_name || "";
      } catch (e) { /* start fresh */ }
    }
    store.set({ layout, mapName, restored: true });
  }, [server.version]);

  React.useEffect(scheduleWorkingSave, [s.layout, s.mapName]);

  // Options-menu hotkeys: only active while the panel is open in photo mode.
  const active = s.inPhotoMode && s.open;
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
    else if (isTyping()) return; // typing an H or G in a text box shouldn't toggle things
    else if (name === "hidePanel") store.set({ panelHidden: !store.s.panelHidden });
    else if (name === "guides") store.set({ showGuides: !store.s.showGuides });
  }, [hotkey]);

  // Restore panel position and capture options once.
  React.useEffect(() => {
    if (s.uiRestored || server.version === undefined) return;
    const patch = { uiRestored: true };
    try {
      const u = server.ui ? JSON.parse(server.ui) : {};
      if (u.panel && typeof u.panel.x === "number") patch.panelPos = u.panel;
      if (typeof u.maxDetail === "boolean") patch.maxDetail = u.maxDetail;
      if (typeof u.waitSeconds === "number") patch.waitSeconds = clamp(u.waitSeconds, 1, 15);
      if (typeof u.modshotAsked === "boolean") patch.modshotAsked = u.modshotAsked;
      if (Array.isArray(u.recentColours)) patch.recentColours = u.recentColours.filter((c) => /^#[0-9A-F]{6}$/i.test(c)).slice(0, 8);
    } catch (e) { /* defaults */ }
    store.set(patch);
  }, [server.version]);

  // The mod asks us to press the game's "take picture": hide our overlay first, then press it.
  const shutter = api.useValue(shutterBinding);
  React.useEffect(() => {
    if (!shutter) return;
    const stage = shutter.split(":")[0];
    if (stage === "shot") {
      // Hide everything of ours, then press the game's "take picture".
      store.set({ capturing: true, finalPose: false });
      setTimeout(() => {
        if (!pressGameShutter()) {
          store.set({ capturing: false });
          api.trigger(G, "shutterFailed", "Couldn't find the game's take-picture button.");
        }
      }, 150);
    } else if (stage === "final") {
      // Finished image: show only the text and images; hide the game's photo mode panel too.
      store.s.photoPanelWasHidden = store.s.photoPanelHidden;
      setPhotoPanelHidden(true);
      store.set({ capturing: false, finalPose: true });
    } else if (stage === "done") {
      if (store.s.finalPose && !store.s.photoPanelWasHidden) setPhotoPanelHidden(false);
      store.set({ capturing: false, finalPose: false });
    }
  }, [shutter]);
  React.useEffect(() => {
    if (!server.busy && (store.s.capturing || store.s.finalPose)) {
      if (store.s.finalPose && !store.s.photoPanelWasHidden) setPhotoPanelHidden(false);
      store.set({ capturing: false, finalPose: false });
    }
  }, [server.busy]);

  if (!s.inPhotoMode || !s.open || s.capturing) return null;
  if (s.finalPose) return h(Overlay, { server, finalPose: true });
  return h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" } },
    h(Overlay, { server }),
    h("div", { style: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 100, pointerEvents: "none" } }, h(Panel, { server })));
}

function PhotoModeButton() {
  const s = useStore();
  const [fallback, setFallback] = React.useState(false);
  React.useEffect(() => {
    store.set({ inPhotoMode: true });
    const t = setTimeout(() => setFallback(!store.s.rootMounted), 1000);
    return () => {
      clearTimeout(t);
      vtoButtonEl = null;
      store.set({ inPhotoMode: false, photoPanelHidden: false });
    };
  }, []);
  const button = h("button", {
    ref: (el) => { if (el) vtoButtonEl = el; },
    className: photoPanelClasses.footerButton,
    onClick: () => {
      const open = !store.s.open;
      if (!open && store.s.photoPanelHidden) setPhotoPanelHidden(false);
      store.set({ open, panelHidden: false });
    },
    style: {
      minWidth: "48rem", height: "40rem", padding: "0 8rem", fontWeight: "bold", fontSize: "13rem", borderRadius: "4rem",
      background: s.open ? C.accent : "rgba(255,255,255,0.12)", color: s.open ? C.accentDark : "#fff", border: 0, cursor: "pointer",
    },
  }, "VTO");
  const withTip = ui.Tooltip ? h(ui.Tooltip, { tooltip: s.open ? "Close Video Thumbnail Overlay" : "Video Thumbnail Overlay: text, images and guides" }, button) : button;
  // Fallback: if the Game slot didn't mount our root, draw it from here.
  return h(React.Fragment, null, withTip, fallback ? h(Root, null) : null);
}

function srcOf(node, depth = 0) {
  const p = node && node.props;
  if (!p || depth > 5) return undefined;
  return typeof p.src === "string" ? p.src : srcOf(p.children, depth + 1);
}

function onMouseDownAnywhere(e) {
  if (store.s.selected < 0) return;
  for (let el = e.target; el && el !== document; el = el.parentElement) {
    if (el.getAttribute && el.getAttribute("data-vto-keep")) return; // a layer, a handle or our panel
  }
  store.set({ selected: -1 });
}

const register = (moduleRegistry) => {
  document.addEventListener("keydown", onKeyDown, true); // capture phase, so Esc reaches us before the game
  document.addEventListener("mousedown", onMouseDownAnywhere, true); // click anywhere else to deselect

  // Same hook Map Thumbnail Generator uses: add our button next to the photo mode "take picture" button.
  moduleRegistry.extend("game-ui/game/components/tutorials/tutorial-target/tutorial-target.tsx", "TutorialTarget", (Original) =>
    React.forwardRef((props, ref) => {
      const original = h(Original, { ...props, ref });
      if (srcOf(props.children) !== "Media/PhotoMode/TakePicture.svg") return original;
      return h(React.Fragment, null, original, h(PhotoModeButton, null));
    }));

  try {
    moduleRegistry.append("Game", Root);
  } catch (e) {
    console.log("[VideoThumbnailOverlay] Could not append to Game; using the photo mode button fallback. " + e);
  }
};

const hasCSS = false;
export { hasCSS };
export default register;
