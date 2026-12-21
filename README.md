# Photo Mode Overlay

**A Cities: Skylines II mod that frames photo mode shots for PDX Mods thumbnails, PDX Mods preview images and YouTube thumbnails.**

Compose with guides and safe margins, see which parts of the picture get covered, place your own text and images, then capture a clean shot through the game's own photo mode. It works fully on its own, and works with the free [ModShot](https://github.com/poplarponderosa-code/ModShot/releases/latest) app for finishing thumbnails on your PC.

## What it does

- **Three formats.** Thumb 1:1 (the PDX Mods thumbnail and the Select Map grid, with a movable square crop), Preview 16:9 (PDX Mods preview images, with the map loading screen's zones) and YouTube 16:9 (with the video length badge's zone and a preview card at YouTube's home feed size).
- **Overlays.** Guides (thirds, centre lines, golden ratio, diagonals), safe margins, crop tint and the zones that get covered. None of them, nor the panel, ever appear in the saved shot.
- **Text and images.** Add text and your own PNG, JPG or WebP images right on the screen. Move, resize and rotate them, add outlines and shadows, and save them as presets. Each format keeps its own.
- **Capture.** Uses the game's own Take picture, so photo mode's resolution and supersampling still apply. Saves a clean 16:9 shot named after the format, the Name field, the date and the time. Optional: a rough preview with the text and images drawn in, a cropped copy of Thumb shots, a layout file for ModShot, and maximum detail for the moment of capture.
- **Reference image (with ModShot).** For split YouTube thumbnails: ModShot writes a picture of the slots filled so far, and the game shows it over the frame so you can line up the next shot through the open slot.
- **Panel and hotkeys.** The panel sits on the game's photo mode panel and shrinks to a small pill. Ctrl+Shift+S capture, H hide the panel, G overlays on or off, P open or shrink, F next format; change them in Options.

No network access. Files are only written to your screenshots folder, `Documents\Photo Mode Overlay` and the game's `ModsData` folder.

## Install

Subscribe to **Photo Mode Overlay** on PDX Mods, in the game's mod manager. In photo mode, press the **PMO** button in the photo mode panel to show it.

## Build from source

Needs the official Cities: Skylines II modding toolchain (set up from the game's Options → Modding), which sets `CSII_TOOLPATH`, and the .NET SDK.

```powershell
cd PhotoModeOverlay
dotnet build PhotoModeOverlay.csproj
```

The build copies the mod to `%USERPROFILE%\AppData\LocalLow\Colossal Order\Cities Skylines II\Mods\PhotoModeOverlay`. Restart the game to load it. The UI is a hand-written module (`UI/PhotoModeOverlay.mjs`) with no UI build step.

## Docs

- [docs/SPEC.md](docs/SPEC.md): how the mod works.
- [docs/SHARED-FORMATS.md](docs/SHARED-FORMATS.md): the files Photo Mode Overlay and ModShot both read and write.

## License

[MIT](LICENSE)
