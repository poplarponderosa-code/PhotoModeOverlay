using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEngine;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// Everything that touches the disk: the shared locations file, presets, images,
    /// capture names and numbers, and safe (.tmp then rename) writes.
    /// Follows "Video Thumbnail Overlay + ModShot: shared file formats", format version 1.
    /// </summary>
    public static class Storage
    {
        public const int FormatVersion = 1;
        public const string FolderName = "Video Thumbnail Overlay"; // fixed, even if the display name changes
        public const string CapturePrefix = "YTShot_";

        public static string AppVersion = "0.3.0";
        public static string CreatedBy => "Video Thumbnail Overlay " + AppVersion;

        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        // ---------- Fixed locations ----------

        /// <summary>...\LocalLow\Colossal Order\Cities Skylines II\ModsData\Video Thumbnail Overlay</summary>
        public static string ModsDataDir => Path.Combine(Application.persistentDataPath, "ModsData", FolderName);
        public static string LocationsFile => Path.Combine(ModsDataDir, "locations.json");
        public static string NumbersFile => Path.Combine(ModsDataDir, "capture_numbers.json");
        public static string WorkingLayoutFile => Path.Combine(ModsDataDir, "current_layout.json");
        public static string UiSettingsFile => Path.Combine(ModsDataDir, "ui_settings.json");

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
                return false;
            }
        }

        public static void ResetFolders()
        {
            SaveLocations(DefaultScreenshotsDir, DefaultDataDir);
            s_LocationsChanged = true;
            Mod.log.Info("Folders reset to defaults");
        }

        public static void OpenInExplorer(string dir)
        {
            try
            {
                Directory.CreateDirectory(dir);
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

        /// <summary>Removes characters Windows doesn't allow, keeps spaces.</summary>
        public static string CleanName(string name)
        {
            var sb = new StringBuilder();
            foreach (char c in name ?? "")
                if (c >= 32 && Array.IndexOf(Illegal, c) < 0) sb.Append(c);
            return sb.ToString().Trim().TrimEnd('.').Trim();
        }

        // ---------- Capture numbers (never reused) ----------

        /// <summary>
        /// Next number for this map name: one more than the highest of the remembered number
        /// and any YTShot_&lt;name&gt;_&lt;n&gt; file in the screenshots folder.
        /// </summary>
        public static int ReserveCaptureNumber(string screenshotsDir, string cleanName)
        {
            // Shared with ModShot ("Send to YouTube", "New shot from a screenshot"):
            // {"format_version": 1, "maps": {"Fernie": 3}} — highest number per name, names compared without case.
            // Re-read before writing, keep other maps and unknown fields, never write over a newer format.
            JsonObject file = null;
            bool canWrite = true;
            try
            {
                if (File.Exists(NumbersFile)) file = MiniJson.ParseObject(File.ReadAllText(NumbersFile, Encoding.UTF8));
            }
            catch (Exception e) { Mod.log.Warn("capture_numbers.json unreadable, rebuilding: " + e.Message); }
            file ??= new JsonObject();
            if (file.GetNumber("format_version", FormatVersion) > FormatVersion)
            {
                canWrite = false;
                Mod.log.Warn("capture_numbers.json is a newer format; numbering from the folder only and leaving the file alone.");
            }
            if (!file.Has("format_version")) file["format_version"] = (double)FormatVersion;
            var maps = file.GetObject("maps") ?? new JsonObject();
            file["maps"] = maps;

            // 0.1.x–0.2.x wrote {"numbers": {"lowercase name": n}}: fold those in once.
            if (canWrite && file.GetObject("numbers") is JsonObject old)
            {
                foreach (var k in old.Keys.ToList())
                {
                    string existing = maps.Keys.FirstOrDefault(m => string.Equals(m, k, StringComparison.OrdinalIgnoreCase));
                    double v = old.GetNumber(k, 0);
                    if (existing == null) maps[k] = v;
                    else if (maps.GetNumber(existing, 0) < v) maps[existing] = v;
                }
                file.Remove("numbers");
            }

            string key = maps.Keys.FirstOrDefault(m => string.Equals(m, cleanName, StringComparison.OrdinalIgnoreCase)) ?? cleanName;
            int highest = (int)maps.GetNumber(key, 0);

            var pattern = new Regex("^" + Regex.Escape(CapturePrefix + cleanName) + "_(\\d+)(_preview|_final)?\\.[^.]+$", RegexOptions.IgnoreCase);
            if (Directory.Exists(screenshotsDir))
            {
                foreach (var path in Directory.GetFiles(screenshotsDir, CapturePrefix + "*"))
                {
                    var m = pattern.Match(Path.GetFileName(path));
                    if (m.Success && int.TryParse(m.Groups[1].Value, out int n) && n > highest) highest = n;
                }
            }

            int next = highest + 1;
            if (canWrite)
            {
                maps[key] = (double)next;
                WriteTextSafely(NumbersFile, MiniJson.Serialize(file));
            }
            return next;
        }

        /// <summary>Shows a path with the user's home folder as "~" (hides the Windows user name).</summary>
        public static string ToDisplayPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return path ?? "";
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile).TrimEnd('\\');
            return path.StartsWith(home, StringComparison.OrdinalIgnoreCase) ? "~" + path.Substring(home.Length) : path;
        }

        // ---------- Presets ----------

        public static List<JsonObject> LoadPresets(Locations loc)
        {
            var result = new List<JsonObject>();
            if (loc == null || !Directory.Exists(loc.PresetsDir)) return result;
            foreach (var path in Directory.GetFiles(loc.PresetsDir, "*.json").OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
            {
                try
                {
                    var obj = MiniJson.ParseObject(File.ReadAllText(path, Encoding.UTF8));
                    if (obj.GetNumber("format_version", 1) > FormatVersion) continue;
                    if (string.IsNullOrWhiteSpace(obj.GetString("preset")))
                        obj["preset"] = Path.GetFileNameWithoutExtension(path);
                    result.Add(obj);
                }
                catch (Exception e) { Mod.log.Warn("Skipped broken preset " + Path.GetFileName(path) + ": " + e.Message); }
            }
            return result;
        }

        /// <summary>Saves a layout as a preset: image null, map_name "", follow_name text emptied.</summary>
        public static string SavePreset(Locations loc, string name, string layoutJson)
        {
            string clean = CleanName(name);
            if (clean.Length == 0) throw new ArgumentException("Give the preset a name.");
            var obj = MiniJson.ParseObject(layoutJson);
            obj["format_version"] = (double)FormatVersion;
            obj["created_by"] = CreatedBy;
            obj["map_name"] = "";
            obj["image"] = null;
            obj["preset"] = name.Trim();
            if (obj.GetArray("layers") is List<object> layers)
                foreach (var l in layers)
                    if (l is JsonObject layer && layer.GetBool("follow_name")) layer["text"] = "";
            Directory.CreateDirectory(loc.PresetsDir);
            string path = Path.Combine(loc.PresetsDir, clean + ".json");
            WriteTextSafely(path, MiniJson.Serialize(obj));
            return path;
        }

        public static void DeletePreset(Locations loc, string name)
        {
            string path = Path.Combine(loc.PresetsDir, CleanName(name) + ".json");
            if (File.Exists(path)) File.Delete(path); // presets are small; ModShot's Recycle Bin rule covers the screenshots folder
        }

        // ---------- Images ----------

        public static List<string> ListImages(Locations loc)
        {
            var result = new List<string>();
            if (loc == null || !Directory.Exists(loc.ImagesDir)) return result;
            foreach (var path in Directory.GetFiles(loc.ImagesDir))
            {
                string ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext == ".png" || ext == ".jpg" || ext == ".jpeg") result.Add(Path.GetFileName(path));
            }
            result.Sort(StringComparer.OrdinalIgnoreCase);
            return result;
        }

        // ---------- Working layout (remembered between sessions) ----------

        public static string LoadWorkingLayout()
        {
            try { return File.Exists(WorkingLayoutFile) ? File.ReadAllText(WorkingLayoutFile, Encoding.UTF8) : ""; }
            catch (Exception e) { Mod.log.Warn("Could not read working layout: " + e.Message); return ""; }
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

        // ---------- Folder browser ----------

        /// <summary>
        /// Lists the sub-folders of a folder for the in-game folder browser.
        /// An empty path lists drives and common places.
        /// </summary>
        public static JsonObject Browse(string path)
        {
            var result = new JsonObject();
            var dirs = new List<object>();
            result["dirs"] = dirs;
            result["error"] = "";
            path = (path ?? "").Trim().Trim('"');

            if (path.Length == 0)
            {
                result["path"] = "";
                result["parent"] = null;
                var places = new List<object>();
                void Place(string label, string p)
                {
                    if (string.IsNullOrEmpty(p) || !Directory.Exists(p)) return;
                    var o = new JsonObject();
                    o["name"] = label;
                    o["path"] = p;
                    places.Add(o);
                }
                Place("Documents", Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments));
                Place("Desktop", Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
                Place("Pictures", Environment.GetFolderPath(Environment.SpecialFolder.MyPictures));
                Place("CS2 Screenshots", DefaultScreenshotsDir);
                foreach (var drive in DriveInfo.GetDrives())
                {
                    try { if (drive.IsReady) Place(drive.Name, drive.RootDirectory.FullName); }
                    catch { /* drive not ready */ }
                }
                result["places"] = places;
                return result;
            }

            try
            {
                path = NormalizeDir(path);
                if (path.EndsWith(":")) path += "\\"; // "C:" → "C:\"
                result["path"] = path;
                var parent = Directory.GetParent(path);
                result["parent"] = parent != null ? parent.FullName : "";
                foreach (var d in Directory.GetDirectories(path).OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
                {
                    var name = Path.GetFileName(d);
                    try
                    {
                        if ((new DirectoryInfo(d).Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0) continue;
                    }
                    catch { continue; }
                    var o = new JsonObject();
                    o["name"] = name;
                    o["path"] = d;
                    dirs.Add(o);
                }
            }
            catch (Exception e)
            {
                result["error"] = e.Message;
            }
            return result;
        }

        public static string CreateSubfolder(string parent, string name)
        {
            string clean = CleanName(name);
            if (clean.Length == 0) throw new ArgumentException("Give the folder a name.");
            string path = Path.Combine(NormalizeDir(parent), clean);
            Directory.CreateDirectory(path);
            return path;
        }
    }
}
