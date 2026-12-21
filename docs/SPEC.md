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
| Guides | All | Dropdown: **Thirds** (default), Centre lines, Golden ratio, Diagonals. Stored as `guides`: `"thirds"`, `"centre"`, `"golden"`, `"diagonals"`, or `"none"` when the switch is off; readers treat an unknown value as `"thirds"`. |
| Margins | All | Safe margin, default 5% each side. |
| Crop tint | Thumb; Preview and YouTube on screens that aren't 16:9 | One grey tint (`rgb(40,40,40)`) over everything that isn't saved: the strips outside the 16:9 frame on screens that aren't 16:9 (left and right on wider screens, top and bottom on taller ones) and, for Thumb, the bands outside the 1:1 crop. One opacity slider for all of it, 0–90% (default 60%; capped at 90% so the scene stays faintly visible). Off, at 0% or with the overlays switched off: nothing is shaded anywhere. Its edges are rounded exactly as the capture crops, so the shading lines up with the saved image. On a 16:9 screen Preview and YouTube have no Crop tint row. The switch and slider are shared by all formats; the layout file records them for Thumb only, as before. |
| Text and images | All | Rough preview of branding, in a stand-in font (see Text and images). Stored as `logo_text` in the layout file. |
| Video timestamp | YouTube | Bottom-right, 12% × 12% of the image, where YouTube puts the video's length. Drawn as a see-through red rounded rectangle (YouTube red #FF0000 at about 60% opacity, so it reads as a zone; corners about 22% of its height) filling the zone, under the game's photo mode panel, with "00:00" in bold white, centred. Panel row label "Video timestamp", with a tiny copy of the badge at the right. On by default. Stored as `timestamp_zone` in the layout file. |
| PDX Mods badge | Thumb | Bottom-right, 20% × 20% of the crop. In the game's Select Map grid, maps installed from PDX Mods get a round PDX Mods badge in that corner of the thumbnail. On by default. |
| Loading screen | Preview | For maps. Off by default. Shows what covers the preview on the game's loading screen (see below). |
| Reference image | YouTube | For lining up the next shot of a split thumbnail made in ModShot (see Reference image). Off at the start of every session; opacity slider 10–100% (default 70%), remembered. |

**Where a map's main preview image shows in the game** (from screenshots at 1920 × 1080):

| Place | How it's shown |
| --- | --- |
| PDX Mods mod page | Whole 16:9 image, about 984 px wide. |
| Select Map, right-hand panel | Whole 16:9 image, about 684 px wide (the smallest place; about a third of full size). |
| Map Options, right-hand panel | Same as Select Map. |
| Loading screen | Whole screen, **heavily blurred**, with the game's own logo and a tip box on top. |

The Select Map grid tiles use the **Thumb** image, not the preview.

**Loading screen zones** (fractions of the crop, as in `docs/SHARED-FORMATS.md`; for Preview the crop is the full frame):

- Logo, "LOADING…" and spinner: x 41–59%, y 9–80%.
- Tip box: x 30–70%, y 82–96%. Its width changes with the tip's length; this is a long tip.
- Draw both as solid tinted boxes, with a small label ("Game logo", "Tips").
- Because the image is blurred there, only big shapes and colours read; small text and logos don't.

- **Moving the Thumb crop:** drag the clear (untinted) area left and right. Its position is saved in the layout file.
- Guides and margins are drawn inside the crop.

## Panel

PMO looks like an extension of the game's photo mode panel: same width, same header bar, same section headers, rows, checkboxes and dropdowns. By default it is **docked on top of the game's panel** and opens upward (see Docking).

Full panel, top to bottom:

1. **Header:** dark bar like the game's, mod icon and "PHOTO MODE OVERLAY" in the game's title blue. No close button (Esc may exit photo mode).
2. **Format:** three-way selector: Thumb 1:1 · Preview 16:9 · YouTube 16:9, styled like the game's tab buttons (selected = the game's blue).
3. **Name:** optional text field, remembered between shots. Goes into the file name and into text set to "Use name". Placeholder: "Optional: map, asset or video".
4. **Overlays:** one checkbox per row (see Overlays), like the game's rows. Rows change with the format; everything else stays in place. *(Phase 2:* the **Text and images** row with **+ Text** and **+ Image**.)
5. **Preset:** dropdown, **+** (save the current format's layers as a preset) and a button that opens the Images folder. *(Phase 2.)*
6. **Capture** *(Phase 3)*:
   - "Save rough preview": on by default.
7. **Bottom row:** the pill itself (see Pill). Collapsing removes everything above it, so the bottom row's buttons never move.

- **Phase 1 panel** shows only Header, Format, Name and the Overlays rows that exist in Phase 1 (Guides, Margins, Crop tint, Video timestamp, PDX Mods badge, Loading screen), plus the bottom row. Later phases add their rows; nothing is drawn greyed out ahead of time.
- **Height:** if the panel doesn't fit the space it opens into (small screens, large UI scale, later phases), its body scrolls like the game's panel, with a slim scrollbar at its right edge (only while there is more to see; Gameface draws none itself). The wheel scrolls it and the thumb can be dragged. It never covers the game's top-right buttons.
- **First run:** panel open, docked, YouTube 16:9 selected, Thirds and Margins on.

## Docking

- **Docked (default):** sits directly on top of the game's photo mode panel, same width and left edge, with a small gap. Opens upward. Follows the game panel.
- **Game panel hidden:** the docked pill drops to the bottom-right corner, right-aligned to the screen edge with the game panel's margin, where its bottom edge was, and still opens upward. On ultrawide screens that's inside the unsaved strip, so it doesn't cover the 16:9 frame (on 16:9 screens it can't avoid it).
- **Width:** the panel and pill always keep a fixed width: the game panel's width while it shows, otherwise the last width measured (400 px if it was never measured). Never a share of the screen. The last measured width and corner margins are kept when PMO is redrawn for Hide UI and saved in PMO's `ui_settings.json` (`gamePanel`), so they come back after a restart.
- **Dragged away (undocked):** the pill stays exactly where it was put. The panel opens toward the side with more room: upward in the bottom half of the screen, downward in the top half. When it opens downward the bottom row becomes the top row; its buttons still don't move. The chevron points the way the panel will open, and the opposite way to close it.
- **Re-dock:** drag the pill near the game panel's top edge and the dock spot lights up; let go to snap. Or double-click the grip.
- Docked/undocked, the undocked position and open/collapsed are remembered between sessions. Positions are kept as fractions of the screen and clamped on screen, so a resolution change never loses the pill.
- **Measure, don't hard-code:** the game panel stays the same pixel size at 1080p and 1440p (about 400 × 588 at 100% UI scale), so the dock position comes from the game panel's on-screen box each frame, not from fixed numbers.

## Pill (collapsed state)

The pill is the panel's bottom row on its own: identical in both states, same width as the panel. Left to right:

0. **Grip:** drag handle (six dots). Double-click to re-dock.
1. **Capture:** shows the game's own take-picture icon (the picture icon, first button in the game panel's bottom row, `Media/PhotoMode/TakePicture.svg`; not the round orbit-mode toggle at the end of that row) and triggers the game's own capture (same resolution, supersampling and save location). The pill and overlays are hidden for that frame.
2. **Hide all UI:** the game's own Hide UI icon (`Media/PhotoMode/HideUIOn.svg`), same look as the game's button. Hides the game's UI and the pill; the overlays stay. Bringing the game's UI back (or the PMO button, or the hide hotkey) brings the pill back.
3. **Format badge:** fills the space between, shows purpose and ratio ("THUMB 1:1"). Click to cycle formats.
4. **Overlay master toggle:** corners-and-thirds icon. On = the game's blue; off = plain button, icon at about 40%. Turning it back on restores the previous mix of individual switches.
5. **YouTube preview card** *(Phase 5, YouTube format only)*: opens or closes the card (see YouTube preview card).
6. **Expand / collapse:** chevron; points the way the panel will open, and the other way to close it (see Docking).

- Buttons are 40 × 40 squares like the game panel's bottom row.
- **Draggable** by the grip; see Docking for where it goes and which way it opens.
- **Fully hidden** with the mod's photo mode button or a hotkey.
- **Game UI hidden** (photo mode's Hide UI): the overlays and PMO stay; a docked pill drops to the bottom-right corner (see Docking). Only PMO's own switch, its hide hotkey or leaving photo mode removes them. Capture still works from the pill and the hotkey.
- **Cursor with the game's UI hidden:** the game hides the cursor then; PMO keeps it visible while the pill shows (so it can be clicked), and also when the pill is hidden too, unless Options → "Hide cursor when all UI is hidden" is on (off by default). With that on and the pill hidden, the game's hidden cursor comes back.
- **Layering:** the overlays (tints, guides, zones, text and images) are drawn under the game's UI, so the game's photo mode panel and the lists its dropdowns open stay on top and usable. PMO's panel, pill, floating toolbar, Images list, YouTube preview card and messages are drawn over the game's UI. With the game's UI hidden, everything of PMO's is drawn outside the game's UI container.

## Text and images

- **+ Text** adds a text layer ("Your text here"). **+ Image** lists the files in the shared `Images\` folder, with Open folder and Refresh.
- Editing happens **on screen**:
  - Click a layer to select it; click empty space to deselect.
  - Drag to move, drag a corner to resize, drag the round handle to rotate (5° steps, Shift = free).
  - Dragged layers snap their edges or centre to the crop's edges, centre and (when showing) margins, with a line showing the snap. Switch: "Snap to edges and centre" under Text and images (on by default). Shift drags freely.
  - Arrow keys nudge (Shift ×10). Delete removes the selected layer.
  - Double-click text to edit it in place.
- **Floating toolbar** above the selected layer:
  - Text: font, colour, outline, shadow, alignment (left / centre / right), Use name.
  - Image: change image, outline (drawn in the game around the image's visible shape).
  - Both: bring forward, send back, duplicate, delete.
- **Colour picker:** shade square, hue slider, hex box, swatches and the last 8 colours used (as in 0.3.0).
- **Fonts:** the game shows a stand-in font, but the layer records the real Windows font family and style so ModShot can use the real font.
- **Text anchor:** text is pinned at its alignment point (left edge, centre or right edge; vertically the middle of the block), so a wider or narrower real font grows from that point.
- **Use name:** a text layer can show the Name field instead of its own text (`follow_name`).
- **Empty text:** if you clear a text layer's text and click away, the layer is deleted and a small "Text removed · Undo" message shows for about 5 seconds. Clicking **Undo** brings the layer back with its text settings (font, colour, outline, shadow, position).
  - A new layer still showing "Your text here" is left alone; the rule only applies when the text has been cleared.
  - A Use name layer is never deleted. With the Name field empty it shows a faint "Name" in the game so it can still be selected.
  - Empty text layers are never written to the layout file.
- **No Ctrl+Z:** PMO doesn't use Ctrl+Z (or any undo hotkey), so it can't clash with undo mods. Undo exists only as the button in that message.

## Presets

- PMO saves and applies its own presets in the shared `Presets\` folder (works without ModShot).
- **One preset per format**, with `format` set. A preset holds that format's text and image layers (and their positions, fonts and colours).
- Presets without a `format` (older ones, or from ModShot) can be applied to any format.

## Output

All capture output follows `docs/SHARED-FORMATS.md` (format version 2). In short:

- Saves to the screenshots folder in `locations.json` (by default the game's Screenshots folder).
- **Always** saves the full clean 16:9 frame.
- **Layout file** (Options → "Save layout files (for ModShot)", off by default): a `.json` of the same name (format, crop, overlay settings, layers, name). Only useful with ModShot, so it's off unless the player says they use it (see Onboarding).
- **Rough preview** (optional, on by default): cropped to the format, overlays drawn in (but not guides, margins or the YouTube timestamp).
- **Cropped copy** (Settings, off by default): a clean image cropped to the format, for people not using ModShot. Only written for Thumb; Preview and YouTube clean shots are already the whole frame.
- **Names:** `Shot_<Format>_<Name>_<YYYY-MM-DD>_<HHMMSS>`, e.g. `Shot_Thumb_Riverbend_2026-12-03_143205.png`; the name part is dropped when the Name field is blank.
- The game's own copy of the picture (and its `.png.cid`) is removed after it's saved, unless "Keep the game's own copy" is on (as in 0.3.0).
- Optional **max detail** (as in 0.3.0): raise level of detail, wait, capture, restore. In Options, with the wait in seconds (1–10, default 3).
- The rough preview is a render of the screen with the game's UI, the panel and the pill hidden for that moment, so only the overlays show; at most 1920 × 1080.

## YouTube preview card

Shows the shot as it will look in YouTube's home feed, so you can check the text and images read at that size. *(Phase 5.)*

- **Only in the YouTube format.** Opened and closed by its own pill button; whether it's open is remembered.
- **Where:** outside the saved 16:9 frame when there's room: on wider screens in the side strip away from PMO's panel (at 3440 × 1440 the strips are 440 px, so the card fits), then the other strip; on taller screens in the bottom, then the top strip. Never over PMO's panel, the pill or the game's panel. When there's no room (16:9 screens), it sits beside the pill (or the open panel) on the side with more room, level with the pill, and can be dragged anywhere by its title; where it's put is remembered as fractions of the screen (PMO's `ui_settings.json`, `cardPos`), clamped on screen. Double-click the title to put it back beside the pill. It hides whenever the pill or panel does (hide hotkey, Hide all UI, capture).
- **Size:** YouTube's desktop home feed size, a fixed 360 × 202 real screen pixels at every resolution (not scaled with the screen). The mod tells the panel the screen's real width, and the panel divides by real pixels per CSS px, so UI scale doesn't change it. The grab is 360 × 202 too. One size only.
- **Contents:** the frame with the text and images layers, and YouTube's real badge in the bottom-right corner at feed size: solid #FF0000 with "00:00" in bold white (the main view's timestamp zone stays see-through, so what's under it shows). Nothing else: no title or channel line, no guides or margins.
- **Refresh button only:** the card shows the last grab until Refresh is pressed. A refresh hides the game's UI, the panel and the pill for a moment (like the rough preview) and grabs a small copy of the screen, so it flickers once. It never refreshes by itself.
- Before the first refresh in a session, the card says to press Refresh. Refresh is unavailable during a capture, and capture during a refresh.
- The grab is kept in `ModsData\Photo Mode Overlay\Card\` (PMO's own, overwritten each time, never shared with ModShot).

## Reference image

ModShot writes `<data_dir>\Reference\reference.png` (see `docs/SHARED-FORMATS.md` once the Reference image section is added there; until then the agreed proposal in the ModShot repo, `docs/PHASE-5-PROPOSAL.md`). PMO only reads it. *(Phase 5.)*

- **Row:** "Reference image" under Overlays, YouTube only, with an opacity slider (10–100%, default 70%, saved in `ui_settings.json` as `overlays.reference_opacity`). The row itself is never saved, so it's off at the start of every session. With no usable file the row is greyed out and its tooltip says how to make one in ModShot.
- **Drawing:** stretched over the whole 16:9 frame, under the text and images, zones and guides. Hidden by the pill's overlay switch like every overlay.
- **Checks:** usual image checks (really a PNG, 20 MB or less, not a link). The folder is registered for the UI as `coui://pmo-reference/`.
- **New files:** while PMO is on in photo mode, it looks at the file's date and size about once a second (also when the panel refreshes, and it reads it again when the row is switched on). A change loads it under a new address (`?r=<n>`). The new picture loads in a hidden copy and replaces the old one only once it has loaded. If the file is missing for a moment (being replaced), the last picture stays; after 3 checks in a row without it, the row is disabled.
- **Never in a saved picture:** not drawn for the clean shot (nothing of PMO's is), so not in the cropped copy either; left out of the rough preview and the YouTube preview card grab.
- Not an image layer: not under + Image, not in layout files, presets or backups.

## Folders and settings

- Folders follow `docs/SHARED-FORMATS.md`: `ModsData\Photo Mode Overlay\locations.json` and `Documents\Photo Mode Overlay\` (Presets, Images). They're created on first run if missing. PMO does not move or read the old Video Thumbnail Overlay folders (only one install ever had them, and it has already been moved).
- Folders are set on first run (defaults filled in) and can be changed in **Options → Photo Mode Overlay**, where paths are shown with `~` for the user folder.
- Options also holds the hotkeys, "Keep the game's own copy", "Also save cropped copy", "Save layout files (for ModShot)", max detail and "Hide cursor when all UI is hidden" (Photo mode group).
- **Back up / Restore** packs Presets, Images and PMO's own settings (`ui_settings.json`, `current_layout.json`; not `locations.json`, whose paths belong to one computer) into one file (see the shared formats doc), saved in the data folder and shown in File Explorer. Restore uses the newest `PMO_Backup_…` file in the data folder (there's no file picker in the game), replaces files with the same names and keeps the rest, then reloads the panel.

## File safety

PMO has no network code and never sends anything off the PC. These rules keep its file handling inside its own folders.

- **No network code.** No web requests, telemetry or update checks. Keep it that way.
- **Image names:** an image in a preset or layout file is a bare file name only (no `\`, `/`, `:` or `..`) with a .png, .jpg/.jpeg or .webp extension. Anything else is skipped with a note in the log, never loaded. Before loading, check the file really is an image (its first bytes match the format) and is under 20 MB.
- **Names that become file names** (the Name field, preset names): strip characters Windows doesn't allow in file names (`\ / : * ? " < > |`), control characters, leading/trailing dots and spaces, and `..`; cap at 60 characters. If nothing is left, leave the name out (or use "Preset" for a preset).
- **Containment check:** after building any path PMO reads, writes, moves or deletes, resolve it to a full path and confirm it is still inside the folder it belongs to (Screenshots, Presets, Images, ModsData\Photo Mode Overlay). If not, stop and log it.
- **Deleting the game's copy:** delete only the exact screenshot PMO matched for this capture (and its `.png.cid`) in the game's Screenshots folder, nothing found by a looser search. Never follow shortcuts or links when deleting.
- **Presets and layout files from others** (a friend, ModShot) are data only: unknown keys are kept on re-save but never acted on, and paths inside them follow the rules above.
- **No hidden code:** features for later phases stay out of the build rather than being hidden or switched off.

## Onboarding

- **"Do you use ModShot?"** (Yes / No), asked once, the first time the panel shows in photo mode (also after updating from 2.0.2 or earlier). Yes turns on "Save layout files (for ModShot)"; No leaves it off. Until it's answered, no layout files are saved. Not asked if the option is already on.
- Then one pointer the first time photo mode opens: "This is your overlay panel. Shrink it to a pill here." with a Got it button.

## Visual style

- An extension of CS2's photo mode panel: dark header bar with a title in the game's light blue, translucent blue-grey body, uppercase row labels, thin row dividers, square checkboxes, outlined dropdowns, 40 × 40 square buttons, the game's bright blue for selected or on.
- **Use the game's own styles where possible:** reuse the photo mode panel's CSS classes and `cs2/ui` components (checkbox, dropdown, slider, buttons) so it follows the game's look and UI scale. Find the class names in the game's UI at build time. The mockups set the layout, not exact colours.
- Font: the game's (Overpass).
- Mod icon: viewfinder corners with a faint thirds grid.
- The game panel's **VTO** button becomes **PMO** and shows or hides PMO.
- Mockups: `docs/mockups/` (pmo-panel.png = Phase 1 panel, pmo-pill.png, pmo-states.png, pmo-logo-text.png = Phase 2 text and images), drawn at 1920 × 1080; the source is the "Photo Mode Overlay – 2.0 design" row on the claude.ai mockup canvas.

## Build plan

1. **Phase 1 — Frame and capture:** panel and pill in the game's style (format selector, Name, overlay checkboxes, collapse, docking, drag, re-dock, remembered state, hide), the three formats, Thumb crop with tint, Thirds guides, margins, video timestamp badge, PDX Mods badge zone, loading screen zones, capture through the game's picture, `Shot_` names, clean shot and layout file (`format_version` 2), new folders, Options page (folders, hotkeys, keep game copy).
2. **Phase 2 — Text and images:** per-format layers, + Text / + Image, on-screen editing with the floating toolbar, colour picker, Use name, presets per format.
3. **Phase 3 — Extra outputs and backup:** rough preview, cropped copy, max detail, Back up / Restore, onboarding pointer, hotkeys in the pill's tooltips (Capture, Hide/show panel, Overlays on/off; showing the current bindings from Options).
4. **Phase 4 — Later:** leave the YouTube timestamp badge out of the rough preview (like guides and margins), more guide types, more hotkeys: Open / shrink panel (Ctrl+Shift+P) and Next format (Ctrl+Shift+F), both shown in the pill's tooltips (show overlay is the existing Overlays on / off).
5. **Phase 5 — YouTube preview card:** pill button, card beside the pill, Refresh, red 00:00 badge (see YouTube preview card).

Each phase ends with a build to try in the game before the next starts.

## Lessons from 0.x (keep these)

- **Capture:** press the game's own take-picture button from the UI and pick up the new file from the game's Screenshots folder. Rendering the camera directly also captures the game's UI.
- **UI module:** hand-written `.mjs` using the game's React and `cs2/*` modules; no UI build step. The photo mode button is added by extending `TutorialTarget` next to `Media/PhotoMode/TakePicture.svg`.
- **Triggers:** every UI → C# trigger takes a single string (JSON when it needs several values). Multi-argument triggers didn't arrive.
- **Gameface limits:** dashed borders don't draw (use solid bars); `-webkit-text-stroke` is ignored (draw outlines as a ring of offset copies); listen for keys in the capture phase.
- **Safe writes:** write `<name>.tmp`, delete the old file, then move. `File.Replace` fails in the game.
- **Layering:** never set z-index on the game's elements. 2.0.0–2.0.1 raised the photo mode panel's branch above the overlays, which also put it above the layer the game's dropdowns open their lists in (lists hidden behind the panel, not clickable). Since 2.0.2 the overlays are drawn in a layer of PMO's own inserted just before the game panel's branch, inside the game's main screen (whose layout containers have pointer-events: none, so layers stay clickable). In 0.x, pushing the overlay behind the game UI another way made layers unclickable: test clicking layers after any layering change.
- **Options page:** keep internal values as fields or methods, not public properties, or they show up as options. Default hotkeys use Ctrl+Shift to avoid clashes.

## Open questions

- [x] Guide types: Thirds, Centre lines, Golden ratio, Diagonals (see Overlays).
- [x] Hotkeys beyond capture, hide panel and guides: Open / shrink panel and Next format (Phase 4).
- [x] Default pill position on first run: docked on the game panel (see Docking).
- [x] Game panel collapsed with «: it doesn't collapse; « opens the cinematic tracking options. The only "panel gone" case is Hide UI, covered in Docking.
- [ ] *(Later)* Working alongside the game's cinematic tracking options (the « button), e.g. framing shots for cinematics.
- [x] YouTube preview card: built in PMO (Phase 5), refreshed only on demand, home feed size, no title placeholder (see YouTube preview card).
- [x] Menu and loading layout: screenshots in; see the Loading screen overlay and the table of where the preview shows.
- [x] Overlays with the game's UI hidden: possible, and always on (see Pill).
- [ ] *(Later, not in 2.0.2; needs a shared-format change)* **Also save full-screen copy** (Options, off by default). On screens that aren't 16:9, also save `Shot_<...>_full.png` next to the clean shot: the whole screen at its own resolution, no UI or overlays. The clean shot (always 16:9) and the layout file don't change. Written as `.tmp` then renamed, before the `.json`; with a taken name the number comes first (`Shot_..._2_full.png`). Deleting a shot also deletes its `_full.png`. Before building: agree with ModShot and add `_full.png` to `docs/SHARED-FORMATS.md` (the files table and the grouping suffixes, which today strip only `_preview` and `_crop`), and decide whether ModShot treats it as a hidden companion or as a wider source for re-cropping. Until then ModShot would show it as an ordinary, ungrouped image.

**Shelved:** tagging shots to an "active mod" while shooting.
