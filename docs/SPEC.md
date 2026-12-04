# Photo Mode Overlay 2.0 — Spec

Dec 4, 2026

## Overview

Photo Mode Overlay (PMO) is a Cities: Skylines II mod that frames photo mode shots for three formats: **PDX Mods thumbnails**, **PDX Mods preview images** and **YouTube thumbnails**. It was called Video Thumbnail Overlay (0.1–0.3); 2.0 is a redesign.

Principles:

- **Standalone first.** PMO is fully useful on its own; the guides are the main draw for other creators. Working with ModShot is a bonus, through the shared file formats.
- **The format decides** the crop, which overlay rows appear and the file name.
- **Never in the shot.** Guides, margins, tints, the panel and the pill never appear in the clean shot.
- **No name or handle** in the code, UI or any file the mod writes.
- **Local only for now.** Shared with friends as a local mod; PDX Mods later.
- **Released together with ModShot 2.0.**

## Formats

| Format | Ratio | Shown as | Crop | File name part |
| --- | --- | --- | --- | --- |
| PDX Mods thumbnail | 1:1 | Thumb 1:1 | Square inside the 16:9 frame, movable | `Thumb` |
| PDX Mods preview | 16:9 | Preview 16:9 | Whole frame | `Preview` |
| YouTube thumbnail | 16:9 | YouTube 16:9 | Whole frame | `YouTube` |

- "YouTube", not "Video", so it doesn't read as recording a video.
- The format decides the crop, which overlay rows appear and the file name.
- **Each format keeps its own text and image layers.** Switching format swaps in that format's layers; switching back restores them.

## Overlays

None of these are ever saved in the clean shot. Each has its own switch in the panel; rows that don't apply to the current format are hidden.

| Overlay | Formats | Notes |
| --- | --- | --- |
| Guides | All | Dropdown; **Thirds** by default. More guide types later. |
| Margins | All | Safe margin, default 5% each side. |
| Crop tint | Thumb | Grey tint outside the 1:1 crop, with an opacity slider (default 60%). Only shown when the crop differs from the screen's shape. |
| Logo and text | All | Rough preview of branding, in a stand-in font (see Logo and text). |
| Timestamp zone | YouTube | Bottom-right, 12% × 12% of the image (YouTube's duration badge). |
| Menu and loading layout | Preview (maps only) | Where the hero preview appears in the new-game menu and first loading screen. **Waiting on example screenshots.** |

- **Moving the Thumb crop:** drag the clear (untinted) area left and right. Its position is saved in the layout file.
- Guides and margins are drawn inside the crop.

## Panel

Full panel, top to bottom:

1. **Header:** mod icon and "Photo Mode Overlay". No close button (Esc may exit photo mode).
2. **Format:** three-way selector: Thumb 1:1 · Preview 16:9 · YouTube 16:9.
3. **Name:** optional text field, remembered between shots. Goes into the file name and into text set to "Use name". Placeholder: "Optional: map, asset or video".
4. **Overlays:** one switch per row (see Overlays). Rows change with the format; everything else stays in place. The **Logo and text** row has **+ Text** and **+ Image** buttons.
5. **Preset:** dropdown, **+** (save the current format's layers as a preset) and a button that opens the Images folder.
6. **Capture:**
   - "Overlays with UI hidden": off by default.
   - "Save rough preview": on by default.
7. **Footer:** the pill itself, set in as a darker rounded pill. The panel collapses **down** into it, so the capture button never moves.

## Pill (collapsed state)

Left to right:

1. **Capture:** shows the game's own capture icon and triggers the game's own capture (same resolution, supersampling and save location). The pill and overlays are hidden for that frame.
2. **Format badge:** fixed width, shows purpose and ratio ("Thumb 1:1"). Tap to cycle formats.
3. **Overlay master toggle:** corners-and-thirds icon. On = highlighted tile; off = no tile, icon at about 40%. Turning it back on restores the previous mix of individual switches.
4. **Expand:** chevron pointing up. In the full panel the same button points down (collapse).

- **Draggable.** Remembers its position and whether it's a pill or the full panel.
- **Fully hidden** with the mod's photo mode button or a hotkey.
- The pill sits on top of the overlays; the game's photo mode panel is kept above the overlays too, so it stays usable.

## Logo and text

- **+ Text** adds a text layer ("Your text here"). **+ Image** lists the files in the shared `Images\` folder, with Open folder and Refresh.
- Editing happens **on screen**:
  - Click a layer to select it; click empty space to deselect.
  - Drag to move, drag a corner to resize, drag the round handle to rotate (5° steps, Shift = free).
  - Arrow keys nudge (Shift ×10). Delete removes the selected layer.
  - Double-click text to edit it in place.
- **Floating toolbar** above the selected layer:
  - Text: font, colour, outline, shadow, alignment (left / centre / right), Use name.
  - Image: change image, outline.
  - Both: bring forward, send back, duplicate, delete.
- **Colour picker:** shade square, hue slider, hex box, swatches and the last 8 colours used (as in 0.3.0).
- **Fonts:** the game shows a stand-in font, but the layer records the real Windows font family and style so ModShot can use the real font.
- **Text anchor:** text is pinned at its alignment point (left edge, centre or right edge; vertically the middle of the block), so a wider or narrower real font grows from that point.
- **Use name:** a text layer can show the Name field instead of its own text (`follow_name`).

## Presets

- PMO saves and applies its own presets in the shared `Presets\` folder (works without ModShot).
- **One preset per format**, with `format` set. A preset holds that format's logo and text layers (and their positions, fonts and colours).
- Presets without a `format` (older ones, or from ModShot) can be applied to any format.

## Output

All capture output follows `docs/SHARED-FORMATS.md` (format version 2). In short:

- Saves to the screenshots folder in `locations.json` (by default the game's Screenshots folder).
- **Always** saves the full clean 16:9 frame and a layout file of the same name (format, crop, overlay settings, layers, name).
- **Rough preview** (optional, on by default): cropped to the format, overlays drawn in.
- **Cropped copy** (Settings, off by default): a clean image cropped to the format, for people not using ModShot.
- **Names:** `Shot_<Format>_<Name>_<YYYY-MM-DD>_<HHMMSS>`, e.g. `Shot_Thumb_Riverbend_2026-12-03_143205.png`; the name part is dropped when the Name field is blank.
- The game's own copy of the picture (and its `.png.cid`) is removed after it's saved, unless "Keep the game's own copy" is on (as in 0.3.0).
- Optional **max detail** (as in 0.3.0): raise level of detail, wait, capture, restore.

## Folders and settings

- Folders follow `docs/SHARED-FORMATS.md`: `ModsData\Photo Mode Overlay\locations.json` and `Documents\Photo Mode Overlay\` (Presets, Images), with the one-time move from the old Video Thumbnail Overlay folders. A first-time user simply gets the new folders.
- Folders are set on first run (defaults filled in) and can be changed in **Options → Photo Mode Overlay**, where paths are shown with `~` for the user folder.
- Options also holds the hotkeys, "Keep the game's own copy", "Also save cropped copy" and max detail.
- **Back up / Restore** packs Presets, Images and PMO's own settings into one file (see the shared formats doc).

## Onboarding

- One pointer the first time photo mode opens: "This is your overlay panel. Shrink it to a pill here." with a Got it button.

## Visual style

- Matches CS2 photo mode: dark teal panels, rounded-square buttons, light blue-grey glyphs.
- Mod icon: viewfinder corners with a faint thirds grid.
- Mockups: the "Photo Mode Overlay – 2.0 design" row on the claude.ai mockup canvas (full panel, pill, states sheet).

## Build plan

1. **Phase 1 — Frame and capture:** panel and pill (format selector, Name, overlay switches, collapse, drag, remembered state, hide), the three formats, Thumb crop with tint, Thirds guides, margins, timestamp zone, capture through the game's picture, `Shot_` names, clean shot and layout file (`format_version` 2), new folders with the one-time move, Options page (folders, hotkeys, keep game copy).
2. **Phase 2 — Logo and text:** per-format layers, + Text / + Image, on-screen editing with the floating toolbar, colour picker, Use name, presets per format.
3. **Phase 3 — Extra outputs and backup:** rough preview, cropped copy, "Overlays with UI hidden", max detail, Back up / Restore, onboarding pointer.
4. **Phase 4 — Later:** menu and loading layout (after example screenshots), more guide types, more hotkeys (show overlay, pill/panel, cycle format), default pill position.

Each phase ends with a build to try in the game before the next starts.

## Lessons from 0.x (keep these)

- **Capture:** press the game's own take-picture button from the UI and pick up the new file from the game's Screenshots folder. Rendering the camera directly also captures the game's UI.
- **UI module:** hand-written `.mjs` using the game's React and `cs2/*` modules; no UI build step. The photo mode button is added by extending `TutorialTarget` next to `Media/PhotoMode/TakePicture.svg`.
- **Triggers:** every UI → C# trigger takes a single string (JSON when it needs several values). Multi-argument triggers didn't arrive.
- **Gameface limits:** dashed borders don't draw (use solid bars); `-webkit-text-stroke` is ignored (draw outlines as a ring of offset copies); listen for keys in the capture phase.
- **Safe writes:** write `<name>.tmp`, delete the old file, then move. `File.Replace` fails in the game.
- **Layering:** raise the photo mode panel above the overlay rather than pushing the overlay behind the game UI (that made layers unclickable).
- **Options page:** keep internal values as fields or methods, not public properties, or they show up as options. Default hotkeys use Ctrl+Shift to avoid clashes.

## Open questions

- [ ] Guide types beyond Thirds.
- [ ] Hotkeys beyond capture, hide panel and guides: show overlay, pill/panel, cycle format.
- [ ] Default pill position on first run.
- [ ] Menu and loading layout: waiting on example screenshots of the new-game menu and first loading screen.
- [ ] Whether "Overlays with UI hidden" is possible (the game may hide mod UI along with its own).

**Shelved:** tagging shots to an "active mod" while shooting.
