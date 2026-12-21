# Photo Mode Overlay

Cities: Skylines II mod that frames photo mode shots for PDX Mods thumbnails,
PDX Mods previews and YouTube thumbnails, and saves them for ModShot.
C# (.NET Framework 4.8, the official CS2 modding toolchain) plus a hand-written
UI module (`.mjs`, the game's React and `cs2/*` modules, no UI build step).
The project, assembly, namespace and UI module (`PhotoModeOverlay.mjs`) are all
named `PhotoModeOverlay`.
Git: `main` holds the latest release on PDX Mods, each tagged `v<version>`
(ModId 171230 in `Properties/PublishConfiguration.xml`). New work happens on
`v2`; merge it into `main` and tag it only when the user asks. There is no
remote; keep the repo private.

## Releasing an update

Raise the version in all four places (`<Version>` in `PhotoModeOverlay.csproj`,
`ModVersion` in `PublishConfiguration.xml`, `AppVersion` in `Storage.cs`, the
`.mjs` header), replace the `ChangeLog` text with the new version's notes (each
version keeps its own on PDX Mods), and tell the
user to publish with the **PublishNewVersion** profile (store text or images only:
**UpdatePublishedConfiguration**). Never publish yourself.

## Specs

- Follow `docs/SPEC.md` (Photo Mode Overlay 2.0). Phases 1–5 are built; start new work only when the user asks.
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
