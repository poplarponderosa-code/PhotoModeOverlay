using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEngine;

namespace PhotoModeOverlay
{
    /// <summary>
    /// Everything that touches the disk: the shared locations file, presets, images,
    /// capture names and numbers, and safe (.tmp then rename) writes.
    /// Follows docs/SHARED-FORMATS.md ("Photo Mode Overlay + ModShot: shared file formats").
    /// </summary>
    public static class Storage
    {
        /// <summary>format_version for locations.json and presets.</summary>
        public const int FormatVersion = 1;
        /// <summary>format_version for capture layout files (Shot_…json).</summary>
        public const int LayoutFormatVersion = 2;
        public const string FolderName = "Photo Mode Overlay"; // fixed, even if the display name changes
        public const string CapturePrefix = "Shot_";
        public const string OldCapturePrefix = "YTShot_";

        public static string AppVersion = "2.1.0";
        public static string CreatedBy => "Photo Mode Overlay " + AppVersion;

        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        // ---------- Fixed locations ----------

        /// <summary>...\LocalLow\Colossal Order\Cities Skylines II\ModsData\Photo Mode Overlay</summary>
        public static string ModsDataDir => Path.Combine(Application.persistentDataPath, "ModsData", FolderName);
        public static string LocationsFile => Path.Combine(ModsDataDir, "locations.json");
        public static string WorkingLayoutFile => Path.Combine(ModsDataDir, "current_layout.json");
        public static string UiSettingsFile => Path.Combine(ModsDataDir, "ui_settings.json");
        /// <summary>The YouTube preview card's last grab (PMO's own, overwritten each refresh).</summary>
        public static string CardDir => Path.Combine(ModsDataDir, "Card");
        public const string CardFile = "youtube_card.jpg";

        public static string DefaultScreenshotsDir => Path.Combine(Application.persistentDataPath, "Screenshots");

        /// <summary>Asks Windows for the real Documents folder (it may be redirected, e.g. to OneDrive).</summary>
        public static string DefaultDataDir =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), FolderName);

        // ---------- Locations file ----------

        public sealed class Locations
        {
            public string ScreenshotsDir;
            public string DataDir;
            public JsonObject Raw; // keeps unknown fields
            public string PresetsDir => Path.Combine(DataDir, "Presets");
            public string ImagesDir => Path.Combine(DataDir, "Images");
            /// <summary>ModShot writes reference.png here (shared formats doc, Reference image). PMO only reads it.</summary>
            public string ReferenceDir => Path.Combine(DataDir, "Reference");
        }

        /// <summary>Returns null when the file is missing or unreadable (first-run setup needed).</summary>
        public static Locations LoadLocations(out string problem)
        {
            problem = null;
            if (!File.Exists(LocationsFile)) return null;
            try
            {
                var obj = MiniJson.ParseObject(File.ReadAllText(LocationsFile, Encoding.UTF8));
                if (obj.GetNumber("format_version", 1) > FormatVersion)
                {
                    problem = "locations.json was saved by a newer version. Update the mod.";
                    return null;
                }
                var loc = new Locations
                {
                    ScreenshotsDir = obj.GetString("screenshots_dir"),
                    DataDir = obj.GetString("data_dir"),
                    Raw = obj,
                };
                if (string.IsNullOrWhiteSpace(loc.ScreenshotsDir) || string.IsNullOrWhiteSpace(loc.DataDir))
                {
                    problem = "locations.json is missing a folder.";
                    return null;
                }
                return loc;
            }
            catch (Exception e)
            {
                problem = "locations.json could not be read: " + e.Message;
                Mod.log.Warn(problem);
                return null;
            }
        }

        /// <summary>
        /// Saves both folders. Re-reads the file first and only changes our two fields,
        /// so fields ModShot added are kept. Creates Presets\ and Images\.
        /// </summary>
        public const string NewerLocationsMessage =
            "locations.json was saved by a newer version (of ModShot or this mod), so the folders weren't changed. Update the mod first.";

        public static Locations SaveLocations(string screenshotsDir, string dataDir)
        {
            screenshotsDir = NormalizeDir(screenshotsDir);
            dataDir = NormalizeDir(dataDir);

            JsonObject obj = null;
            if (File.Exists(LocationsFile))
            {
                try { obj = MiniJson.ParseObject(File.ReadAllText(LocationsFile, Encoding.UTF8)); }
                catch (Exception e) { Mod.log.Warn("Rewriting unreadable locations.json: " + e.Message); }
            }
            // Shared formats: a reader that sees a higher version leaves the file alone.
            if (obj != null && obj.GetNumber("format_version", 1) > FormatVersion)
                throw new InvalidOperationException(NewerLocationsMessage);
            obj ??= new JsonObject();
            obj["format_version"] = (double)FormatVersion;
            obj["screenshots_dir"] = screenshotsDir;
            obj["data_dir"] = dataDir;
            obj["updated_by"] = CreatedBy;

            Directory.CreateDirectory(screenshotsDir);
            var loc = new Locations { ScreenshotsDir = screenshotsDir, DataDir = dataDir, Raw = obj };
            Directory.CreateDirectory(loc.PresetsDir);
            EnsureImagesFolder(loc);
            WriteTextSafely(LocationsFile, MiniJson.Serialize(obj));
            return loc;
        }

        /// <summary>True for the game's own Screenshots folder (where photo mode saves its pictures).</summary>
        public static bool IsGameScreenshotsDir(string dir) => SamePath(dir, DefaultScreenshotsDir);

        private static bool SamePath(string a, string b)
        {
            try { return string.Equals(NormalizeDir(a), NormalizeDir(b), StringComparison.OrdinalIgnoreCase); }
            catch { return false; }
        }

        // ---------- Folder changes from the Options page ----------

        private static bool s_LocationsChanged;

        /// <summary>True once after the Options page changed a folder (the panel then refreshes).</summary>
        public static bool ConsumeLocationsChanged()
        {
            bool v = s_LocationsChanged;
            s_LocationsChanged = false;
            return v;
        }

        public static string CurrentScreenshotsDir() => LoadLocations(out _)?.ScreenshotsDir ?? DefaultScreenshotsDir;
        public static string CurrentDataDir() => LoadLocations(out _)?.DataDir ?? DefaultDataDir;

        /// <summary>
        /// Saves one folder typed in Options, but only once it exists (so half-typed paths
        /// don't create folders). Returns false if it wasn't saved.
        /// </summary>
        public static bool TrySetFolder(bool screenshots, string path)
        {
            try
            {
                path = (path ?? "").Trim().Trim('"');
                if (path.Length < 2) return false;
                path = NormalizeDir(path); // expands ~ and %VARIABLES%
                if (!Directory.Exists(path)) return false;
                string shots = screenshots ? path : CurrentScreenshotsDir();
                string data = screenshots ? CurrentDataDir() : path;
                var loc = SaveLocations(shots, data);
                s_LocationsChanged = true;
                Mod.log.Info("Folders changed in Options: " + loc.ScreenshotsDir + " | " + loc.DataDir);
                return true;
            }
            catch (Exception e)
            {
                Mod.log.Warn("Couldn't save folder from Options: " + e.Message);
                if (e is InvalidOperationException) OverlayUISystem.Instance?.ShowMessage(e.Message, "error");
                return false;
            }
        }

        public static void ResetFolders()
        {
            try
            {
                SaveLocations(DefaultScreenshotsDir, DefaultDataDir);
                s_LocationsChanged = true;
                Mod.log.Info("Folders reset to defaults");
            }
            catch (Exception e)
            {
                Mod.log.Warn("Couldn't reset the folders: " + e.Message);
                OverlayUISystem.Instance?.ShowMessage("Couldn't reset the folders: " + e.Message, "error");
            }
        }

        public static void OpenInExplorer(string dir)
        {
            try
            {
                if (!Directory.Exists(dir)) { Mod.log.Warn("Not opening a folder that no longer exists: " + dir); return; }
                System.Diagnostics.Process.Start("explorer.exe", "\"" + dir + "\"");
            }
            catch (Exception e) { Mod.log.Warn("Couldn't open " + dir + ": " + e.Message); }
        }

        /// <summary>Old drafts called the folder Logos\. Rename it to Images\ when only Logos\ exists.</summary>
        public static void EnsureImagesFolder(Locations loc)
        {
            string logos = Path.Combine(loc.DataDir, "Logos");
            if (!Directory.Exists(loc.ImagesDir) && Directory.Exists(logos))
            {
                try { Directory.Move(logos, loc.ImagesDir); }
                catch (Exception e) { Mod.log.Warn("Could not rename Logos to Images: " + e.Message); }
            }
            Directory.CreateDirectory(loc.ImagesDir);
        }

        private static string NormalizeDir(string dir)
        {
            dir = (dir ?? "").Trim().Trim('"');
            if (dir.StartsWith("~"))
                dir = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) + dir.Substring(1);
            dir = Environment.ExpandEnvironmentVariables(dir);
            return Path.GetFullPath(dir).TrimEnd('\\', '/');
        }

        // ---------- Safe writes ----------

        /// <summary>
        /// Write to name.tmp in the same folder, then rename it over the real file.
        /// (0.1.0 used File.Replace, which can fail inside the game the second time a file
        /// is saved — that's why changed folders weren't remembered.)
        /// </summary>
        public static void WriteBytesSafely(string path, byte[] bytes)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            string tmp = path + ".tmp";
            File.WriteAllBytes(tmp, bytes);
            if (File.Exists(path)) File.Delete(path);
            File.Move(tmp, path);
        }

        public static void WriteTextSafely(string path, string text) => WriteBytesSafely(path, Utf8NoBom.GetBytes(text));

        // ---------- Names ----------

        private static readonly char[] Illegal = { '<', '>', ':', '"', '/', '\\', '|', '?', '*' };
        public const int MaxNameLength = 60;

        /// <summary>
        /// File safety → Names that become file names: removes characters Windows doesn't allow, control
        /// characters and "..", trims dots and spaces at both ends, and caps it at 60 characters. Keeps
        /// inner spaces. May return "" (the caller leaves the name out, or uses "Preset").
        /// </summary>
        public static string CleanName(string name)
        {
            var sb = new StringBuilder();
            foreach (char c in name ?? "")
                if (!char.IsControl(c) && Array.IndexOf(Illegal, c) < 0) sb.Append(c);
            string s = sb.ToString();
            while (s.Contains("..")) s = s.Replace("..", ".");
            s = s.Trim(' ', '.');
            if (s.Length > MaxNameLength) s = s.Substring(0, MaxNameLength).Trim(' ', '.');
            return s;
        }

        /// <summary>The preset's file name (without .json): the cleaned name, or "Preset" if nothing is left.</summary>
        public static string PresetFileName(string name)
        {
            string clean = CleanName(name);
            if (clean.Length == 0) return "Preset";
            return IsReservedName(clean) ? clean + "_" : clean;
        }

        private static readonly string[] ReservedNames =
        {
            "CON", "PRN", "AUX", "NUL",
            "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
            "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
        };

        /// <summary>
        /// True for Windows device names (CON, NUL, COM1…), which can't be used as file names even with
        /// an extension: "CON.json" opens the console, not a file.
        /// </summary>
        public static bool IsReservedName(string fileName)
        {
            if (string.IsNullOrEmpty(fileName)) return false;
            int dot = fileName.IndexOf('.');
            string stem = (dot >= 0 ? fileName.Substring(0, dot) : fileName).TrimEnd(' ');
            return ReservedNames.Any(r => r.Equals(stem, StringComparison.OrdinalIgnoreCase));
        }

        // ---------- Containment (File safety → Containment check) ----------

        /// <summary>
        /// <paramref name="dir"/>\<paramref name="fileName"/> as a full path, after checking it is still directly
        /// inside <paramref name="dir"/>. Throws (and logs) if the name would lead anywhere else.
        /// </summary>
        public static string PathIn(string dir, string fileName)
        {
            string full = Path.GetFullPath(Path.Combine(dir, fileName ?? ""));
            if (!IsDirectlyIn(full, dir))
            {
                Mod.log.Error("Blocked a path outside its folder: " + full + " (folder: " + dir + ")");
                throw new IOException("A file name pointed outside its folder.");
            }
            return full;
        }

        /// <summary>True if <paramref name="path"/>, resolved, is a file directly inside <paramref name="dir"/>.</summary>
        public static bool IsDirectlyIn(string path, string dir)
        {
            try
            {
                string full = Path.GetFullPath(path);
                return Path.GetFileName(full).Length > 0 && SamePath(Path.GetDirectoryName(full), dir);
            }
            catch { return false; }
        }

        /// <summary>Shortcuts, symbolic links and junctions are never followed or deleted.</summary>
        public static bool IsLinkOrShortcut(string path)
        {
            try
            {
                return path.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase)
                    || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
            }
            catch { return true; } // can't tell: treat it as a link
        }

        // ---------- Deleting the game's copy ----------

        /// <summary>
        /// Deletes the game's own copy of this capture (the exact file matched) and its .png.cid, only if it is
        /// directly in the game's Screenshots folder and isn't a shortcut or link.
        /// </summary>
        public static void DeleteGameCopy(string shotPath)
        {
            foreach (var path in new[] { shotPath, shotPath + ".cid" })
            {
                try
                {
                    if (!File.Exists(path)) continue;
                    if (!IsDirectlyIn(path, DefaultScreenshotsDir)) { Mod.log.Error("Not deleting a file outside the game's Screenshots folder: " + path); continue; }
                    if (IsLinkOrShortcut(path)) { Mod.log.Warn("Not deleting a shortcut or link: " + path); continue; }
                    File.Delete(path);
                }
                catch (Exception e) { Mod.log.Warn("Couldn't remove " + Path.GetFileName(path) + ": " + e.Message); }
            }
        }

        // ---------- Image names and files (File safety → Image names) ----------

        public const long MaxImageBytes = 20L * 1024 * 1024;
        private static readonly string[] ImageExtensions = { ".png", ".jpg", ".jpeg", ".webp" };

        /// <summary>A bare file name (no \, /, : or ..) with a .png, .jpg/.jpeg or .webp extension.</summary>
        public static bool IsSafeImageName(string name)
        {
            if (string.IsNullOrEmpty(name) || name.Length > 255) return false;
            if (name.IndexOfAny(new[] { '\\', '/', ':' }) >= 0 || name.Contains("..")) return false;
            if (name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || IsReservedName(name)) return false;
            return Array.IndexOf(ImageExtensions, Path.GetExtension(name).ToLowerInvariant()) >= 0;
        }

        /// <summary>True if the first bytes match the format the extension promises (PNG, JPEG or WebP).</summary>
        public static bool LooksLikeImage(byte[] head, string fileName)
        {
            if (head == null) return false;
            bool Starts(params byte[] sig) => head.Length >= sig.Length && !sig.Where((b, i) => head[i] != b).Any();
            switch (Path.GetExtension(fileName ?? "").ToLowerInvariant())
            {
                case ".png": return Starts(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A);
                case ".jpg":
                case ".jpeg": return Starts(0xFF, 0xD8, 0xFF);
                case ".webp":
                    return Starts(0x52, 0x49, 0x46, 0x46) && head.Length >= 12
                        && head[8] == 0x57 && head[9] == 0x45 && head[10] == 0x42 && head[11] == 0x50; // RIFF….WEBP
                default: return false;
            }
        }

        /// <summary>Checks an image file before the panel may load it. Returns null if it's fine, else why not.</summary>
        public static string ImageFileProblem(string path)
        {
            try
            {
                string name = Path.GetFileName(path);
                if (!IsSafeImageName(name)) return "not a .png, .jpg or .webp name";
                if (IsLinkOrShortcut(path)) return "a shortcut or link";
                var info = new FileInfo(path);
                if (info.Length > MaxImageBytes) return "larger than 20 MB";
                var head = new byte[12];
                int read;
                using (var fs = File.OpenRead(path)) read = fs.Read(head, 0, head.Length);
                if (read < head.Length) Array.Resize(ref head, read);
                return LooksLikeImage(head, name) ? null : "its contents don't match its extension";
            }
            catch (Exception e) { return "unreadable (" + e.Message + ")"; }
        }

        /// <summary>
        /// Removes image layers whose file isn't a safe bare image name (File safety → Image names), with a note
        /// in the log. Returns how many were removed.
        /// </summary>
        public static int DropUnsafeImageLayers(List<object> layers, string source)
        {
            if (layers == null) return 0;
            int removed = layers.RemoveAll(l =>
            {
                if (!(l is JsonObject layer) || layer.GetString("type") != "image") return false;
                string file = layer.GetString("file");
                if (IsSafeImageName(file)) return false;
                Mod.log.Warn("Skipped an image layer in " + source + ": \"" + file + "\" isn't an allowed image file name.");
                return true;
            });
            return removed;
        }

        // ---------- Shot_ names (shared formats, format version 2 → Names) ----------

        /// <summary>The file-name part for a format: "thumb" → "Thumb", "preview" → "Preview", anything else → "YouTube".</summary>
        public static string FormatPart(string format)
        {
            switch ((format ?? "").ToLowerInvariant())
            {
                case "thumb": return "Thumb";
                case "preview": return "Preview";
                default: return "YouTube";
            }
        }

        /// <summary>The layout's format value for a file-name part ("Thumb" → "thumb").</summary>
        public static string FormatKey(string format)
        {
            switch ((format ?? "").ToLowerInvariant())
            {
                case "thumb": return "thumb";
                case "preview": return "preview";
                default: return "youtube";
            }
        }

        /// <summary>
        /// Shot_&lt;Format&gt;_&lt;Name&gt;_&lt;YYYY-MM-DD&gt;_&lt;HHMMSS&gt;, without an extension. The name part is
        /// dropped when blank. If any file of that capture already exists (clean shot, layout, rough preview
        /// or cropped copy), _2, _3, … is added.
        /// </summary>
        public static string ShotBaseName(string screenshotsDir, string format, string cleanName, DateTime localTime)
        {
            string name = $"{CapturePrefix}{FormatPart(format)}"
                + (string.IsNullOrEmpty(cleanName) ? "" : "_" + cleanName)
                + "_" + localTime.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)
                + "_" + localTime.ToString("HHmmss", System.Globalization.CultureInfo.InvariantCulture);
            string candidate = name;
            for (int n = 2; CaptureExists(screenshotsDir, candidate); n++) candidate = name + "_" + n;
            return candidate;
        }

        private static bool CaptureExists(string dir, string baseName)
        {
            foreach (var suffix in new[] { ".png", ".json", "_preview.jpg", "_crop.png" })
            {
                string p = Path.Combine(dir, baseName + suffix);
                if (File.Exists(p) || File.Exists(p + ".tmp")) return true;
            }
            return false;
        }

        /// <summary>Shows a path with the user's home folder as "~" (hides the Windows user name).</summary>
        public static string ToDisplayPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return path ?? "";
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile).TrimEnd('\\');
            return path.StartsWith(home, StringComparison.OrdinalIgnoreCase) ? "~" + path.Substring(home.Length) : path;
        }

        // ---------- Presets ----------

        /// <summary>Added to each loaded preset: the file it came from, which may not match its name.</summary>
        public const string PresetFileKey = "_file";

        public static List<JsonObject> LoadPresets(Locations loc)
        {
            var result = new List<JsonObject>();
            if (loc == null || !Directory.Exists(loc.PresetsDir)) return result;
            foreach (var found in Directory.GetFiles(loc.PresetsDir, "*.json").OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
            {
                try
                {
                    string path = PathIn(loc.PresetsDir, Path.GetFileName(found));
                    if (IsLinkOrShortcut(path)) { Mod.log.Warn("Skipped a preset that is a link: " + Path.GetFileName(path)); continue; }
                    var obj = MiniJson.ParseObject(File.ReadAllText(path, Encoding.UTF8));
                    if (obj.GetNumber("format_version", 1) > FormatVersion) continue;
                    if (string.IsNullOrWhiteSpace(obj.GetString("preset")))
                        obj["preset"] = Path.GetFileNameWithoutExtension(path);
                    DropUnsafeImageLayers(obj.GetArray("layers"), "preset " + Path.GetFileName(path));
                    // In memory only (the panel deletes by it); SavePreset builds its own object, so it's never written.
                    obj[PresetFileKey] = Path.GetFileName(path);
                    result.Add(obj);
                }
                catch (Exception e) { Mod.log.Warn("Skipped broken preset " + Path.GetFileName(found) + ": " + e.Message); }
            }
            return result;
        }

        /// <summary>Saves a layout as a preset: image null, map_name "", follow_name text emptied. Keeps a "format" if given.</summary>
        public static string SavePreset(Locations loc, string name, string layoutJson)
        {
            string fileName = PresetFileName(name);
            var obj = MiniJson.ParseObject(layoutJson);
            obj["format_version"] = (double)FormatVersion;
            obj["created_by"] = CreatedBy;
            obj["map_name"] = "";
            obj["image"] = null;
            obj["preset"] = string.IsNullOrWhiteSpace(name) ? fileName : name.Trim();
            if (obj.GetArray("layers") is List<object> layers)
            {
                DropUnsafeImageLayers(layers, "the preset being saved");
                foreach (var l in layers)
                    if (l is JsonObject layer && layer.GetBool("follow_name")) layer["text"] = "";
            }
            Directory.CreateDirectory(loc.PresetsDir);
            string path = PathIn(loc.PresetsDir, fileName + ".json");
            if (File.Exists(path) && IsLinkOrShortcut(path)) throw new IOException("A preset with that name is a link, so it wasn't replaced.");
            // Replacing a preset: keep the fields this version doesn't write (ModShot's, or newer ones).
            if (File.Exists(path))
            {
                JsonObject old = null;
                try { old = MiniJson.ParseObject(File.ReadAllText(path, Encoding.UTF8)); }
                catch (Exception e) { Mod.log.Warn("Couldn't read the old preset " + Path.GetFileName(path) + ": " + e.Message); }
                if (old != null)
                {
                    // One file per name (shared formats), so a preset for another format would be lost.
                    string oldFormat = old.GetString("format"), newFormat = obj.GetString("format");
                    if (oldFormat.Length > 0 && newFormat.Length > 0 && !oldFormat.Equals(newFormat, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("a " + FormatLabel(oldFormat) + " preset already has that name. Choose another name.");
                    foreach (var key in old.Keys)
                        if (!obj.Has(key)) obj[key] = old[key];
                }
            }
            WriteTextSafely(path, MiniJson.Serialize(obj));
            return path;
        }

        private static string FormatLabel(string format) =>
            format.Equals("thumb", StringComparison.OrdinalIgnoreCase) ? "Thumb 1:1"
            : format.Equals("preview", StringComparison.OrdinalIgnoreCase) ? "Preview 16:9"
            : format.Equals("youtube", StringComparison.OrdinalIgnoreCase) ? "YouTube 16:9"
            : format;

        /// <summary>Deletes a preset by the file it was loaded from (see <see cref="PresetFileKey"/>).</summary>
        public static void DeletePreset(Locations loc, string fileName)
        {
            if (string.IsNullOrEmpty(fileName) || !fileName.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("That isn't a preset file.");
            string path = PathIn(loc.PresetsDir, fileName);
            if (!File.Exists(path)) throw new FileNotFoundException("Its file is no longer in the Presets folder.");
            if (IsLinkOrShortcut(path)) throw new IOException("That preset is a link, so it wasn't deleted.");
            File.Delete(path); // presets are small; ModShot's Recycle Bin rule covers the screenshots folder
        }

        // ---------- Images ----------

        /// <summary>
        /// The images the panel may load: allowed names, real image contents, at most 20 MB. Other image-like
        /// files are left out with a note in the log; anything else in the folder is ignored.
        /// </summary>
        public static List<string> ListImages(Locations loc)
        {
            var result = new List<string>();
            if (loc == null || !Directory.Exists(loc.ImagesDir)) return result;
            foreach (var found in Directory.GetFiles(loc.ImagesDir))
            {
                string name = Path.GetFileName(found);
                if (Array.IndexOf(ImageExtensions, Path.GetExtension(name).ToLowerInvariant()) < 0) continue; // not an image
                string problem;
                try { problem = ImageFileProblem(PathIn(loc.ImagesDir, name)); }
                catch (Exception e) { problem = e.Message; }
                if (problem != null) { Mod.log.Warn("Skipped image " + name + ": " + problem); continue; }
                result.Add(name);
            }
            result.Sort(StringComparer.OrdinalIgnoreCase);
            return result;
        }

        // ---------- Working layout (remembered between sessions) ----------

        /// <summary>The working layout as saved, minus image layers with unsafe file names.</summary>
        public static string LoadWorkingLayout()
        {
            string text;
            try { text = File.Exists(WorkingLayoutFile) ? File.ReadAllText(WorkingLayoutFile, Encoding.UTF8) : ""; }
            catch (Exception e) { Mod.log.Warn("Could not read working layout: " + e.Message); return ""; }
            if (text.Length == 0) return text;
            try
            {
                var obj = MiniJson.ParseObject(text);
                int removed = DropUnsafeImageLayers(obj.GetArray("layers"), "the working layout");
                if (obj.GetObject("formats") is JsonObject formats)
                    foreach (var key in formats.Keys.ToList())
                        if (formats.GetObject(key) is JsonObject f)
                            removed += DropUnsafeImageLayers(f.GetArray("layers"), "the working layout (" + key + ")");
                return removed > 0 ? MiniJson.Serialize(obj, false) : text;
            }
            catch { return ""; } // unreadable: the panel starts fresh, as it would anyway
        }

        public static void SaveWorkingLayout(string json) => SaveJsonText(WorkingLayoutFile, json, "working layout");

        // ---------- Panel settings (position, capture options) ----------

        public static string LoadUiSettings()
        {
            try { return File.Exists(UiSettingsFile) ? File.ReadAllText(UiSettingsFile, Encoding.UTF8) : ""; }
            catch (Exception e) { Mod.log.Warn("Could not read panel settings: " + e.Message); return ""; }
        }

        public static void SaveUiSettings(string json) => SaveJsonText(UiSettingsFile, json, "panel settings");

        private static void SaveJsonText(string path, string json, string what)
        {
            try
            {
                MiniJson.ParseObject(json); // only save valid JSON
                WriteTextSafely(path, json);
            }
            catch (Exception e) { Mod.log.Warn($"Could not save {what}: {e.Message}"); }
        }
    }
}
