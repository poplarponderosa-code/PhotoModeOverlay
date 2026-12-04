# Photo Mode Overlay

Cities: Skylines II mod that frames photo mode shots for PDX Mods thumbnails,
PDX Mods previews and YouTube thumbnails, and saves them for ModShot.
C# (.NET Framework 4.8, the official CS2 modding toolchain) plus a hand-written
UI module (`.mjs`, the game's React and `cs2/*` modules, no UI build step).
The repo folder is `PhotoModeOverlay`, but the project, assembly, namespace and
`.mjs` inside it are still named `VideoThumbnailOverlay` (the 0.x name).
Git: `master` holds Video Thumbnail Overlay 0.3.0; all 2.0 work happens on `v2`.

## First task on v2

Before any Phase 1 work, rename the project to Photo Mode Overlay in one go:
project folder and `.csproj`, `.slnx` entry, assembly name, root namespace, the UI
module file (`PhotoModeOverlay.mjs`, matching the DLL name) and its binding group,
the Options page's `FileLocation`, and the photo mode button label.
Then tell the user, in plain steps, to:
- delete the old `VideoThumbnailOverlay` folder from the game's `Mods` folder
  (otherwise both mods load), and
- expect the Options page settings (hotkeys and so on) to reset once.

## Specs

- Follow `docs/SPEC.md` (Photo Mode Overlay 2.0). **Build Phase 1 only** until told otherwise.
- Follow `docs/SHARED-FORMATS.md` for everything ModShot also reads or writes:
  `Shot_` file names, folders, `locations.json`, layout files (`format_version` 2),
  presets, images. If the two docs disagree, `SHARED-FORMATS.md` wins.
- Never change a shared format alone. If a change seems needed, stop and say so:
  it must be agreed with ModShot and updated in both repos.
- `docs/SHARED-FORMATS.md` is exported from the claude.ai master copy and must stay
  identical to the copy in the ModShot repo. Don't edit it here.

## Rules

- No creator name or handle in the code, UI or any file the mod writes.
- Write files safely: `<name>.tmp`, delete the old file, then rename (`File.Replace` fails in the game).
  The `.json` is written last. Keep unknown JSON fields when re-saving.
- Guides, margins, tints, the panel and the pill must never appear in the clean shot.
- Capture through the game's own photo mode picture, not by rendering the camera (that includes the game's UI).
- UI → C# triggers take one string each (JSON for several values).
- Follow the "Lessons from 0.x" section of `docs/SPEC.md` (Gameface limits and other things that bit us).
- The game can't be run here: the user builds and tests in the game. Say what to test after each change.
