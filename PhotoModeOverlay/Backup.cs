using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;

namespace PhotoModeOverlay
{
    /// <summary>
    /// Back up / Restore (docs/SHARED-FORMATS.md, Presets and backup): Presets\, Images\ and PMO's own
    /// settings packed into PMO_Backup_&lt;YYYY-MM-DD&gt;.zip in the data folder. If the game can't write zip
    /// files, one combined PMO_Backup_&lt;YYYY-MM-DD&gt;.json is written instead (files as base64).
    /// Inside either: Presets/&lt;file&gt;, Images/&lt;file&gt;, Settings/ui_settings.json, Settings/current_layout.json,
    /// and backup.json describing it. locations.json is left out: its paths belong to one computer.
    /// </summary>
    public static class Backup
    {
        private const string Prefix = "PMO_Backup_";

        // ---------- From the Options page ----------

        public static void CreateFromOptions()
        {
            try
            {
                string path = Create();
                Mod.log.Info("Backup written: " + path);
                Report("Backup saved: " + Path.GetFileName(path), "ok");
                try { Process.Start("explorer.exe", "/select,\"" + path + "\""); } catch { /* the message is enough */ }
            }
            catch (Exception e)
            {
                Mod.log.Error("Backup failed: " + e);
                Report("Couldn't back up: " + e.Message, "error");
            }
        }

        public static void RestoreFromOptions()
        {
            try
            {
                string summary = RestoreNewest();
                Mod.log.Info("Restored: " + summary);
                Report(summary, "ok");
                OverlayUISystem.Instance?.ReloadAfterRestore();
            }
            catch (Exception e)
            {
                Mod.log.Error("Restore failed: " + e);
                Report("Couldn't restore: " + e.Message, "error");
            }
        }

        private static void Report(string text, string kind) => OverlayUISystem.Instance?.ShowMessage(text, kind);

        // ---------- Back up ----------

        /// <summary>Writes the backup and returns its path.</summary>
        public static string Create()
        {
            var loc = Storage.LoadLocations(out string problem) ?? throw new InvalidOperationException(problem ?? "Folders aren't set.");
            if (!Directory.Exists(loc.DataDir)) throw new DirectoryNotFoundException("The data folder no longer exists: " + Storage.ToDisplayPath(loc.DataDir));

            var files = new List<KeyValuePair<string, byte[]>>();
            AddFolder(files, "Presets", loc.PresetsDir);
            AddFolder(files, "Images", loc.ImagesDir);
            AddFile(files, "Settings/ui_settings.json", Storage.UiSettingsFile);
            AddFile(files, "Settings/current_layout.json", Storage.WorkingLayoutFile);

            var manifest = new JsonObject();
            manifest["format_version"] = 1.0;
            manifest["created_by"] = Storage.CreatedBy;
            manifest["created"] = DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ss");
            manifest["files"] = files.Select(f => (object)f.Key).ToList();

            string date = DateTime.Now.ToString("yyyy-MM-dd");
            byte[] zip = null;
            try { zip = Zip(files, manifest); }
            catch (Exception e) { Mod.log.Warn("Couldn't write a zip file, writing one .json instead: " + e.Message); }

            string ext = zip != null ? ".zip" : ".json";
            string path = FreeName(loc.DataDir, Prefix + date, ext);
            if (zip != null) Storage.WriteBytesSafely(path, zip);
            else
            {
                var all = new JsonObject();
                foreach (var key in manifest.Keys) all[key] = manifest[key];
                var list = new List<object>();
                foreach (var f in files)
                {
                    var o = new JsonObject();
                    o["path"] = f.Key;
                    o["base64"] = Convert.ToBase64String(f.Value);
                    list.Add(o);
                }
                all["files"] = list;
                Storage.WriteTextSafely(path, MiniJson.Serialize(all, false));
            }
            return path;
        }

        private static byte[] Zip(List<KeyValuePair<string, byte[]>> files, JsonObject manifest)
        {
            using (var ms = new MemoryStream())
            {
                using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
                {
                    foreach (var f in files) Write(zip, f.Key, f.Value);
                    Write(zip, "backup.json", Encoding.UTF8.GetBytes(MiniJson.Serialize(manifest)));
                }
                return ms.ToArray();
            }
        }

        private static void Write(ZipArchive zip, string name, byte[] bytes)
        {
            var entry = zip.CreateEntry(name);
            using (var s = entry.Open()) s.Write(bytes, 0, bytes.Length);
        }

        private static void AddFolder(List<KeyValuePair<string, byte[]>> files, string zipFolder, string dir)
        {
            if (!Directory.Exists(dir)) return;
            foreach (var path in Directory.GetFiles(dir).OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
            {
                if (path.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)) continue;
                if (Storage.IsLinkOrShortcut(path)) { Mod.log.Warn("Left a link out of the backup: " + path); continue; }
                AddFile(files, zipFolder + "/" + Path.GetFileName(path), path);
            }
        }

        private static void AddFile(List<KeyValuePair<string, byte[]>> files, string name, string path)
        {
            try { if (File.Exists(path)) files.Add(new KeyValuePair<string, byte[]>(name, File.ReadAllBytes(path))); }
            catch (Exception e) { Mod.log.Warn("Left out of the backup: " + path + ": " + e.Message); }
        }

        private static string FreeName(string dir, string baseName, string ext)
        {
            string path = Storage.PathIn(dir, baseName + ext);
            for (int n = 2; File.Exists(path); n++) path = Storage.PathIn(dir, baseName + "_" + n + ext);
            return path;
        }

        // ---------- Restore ----------

        /// <summary>Restores the newest backup in the data folder. Returns a summary for the message.</summary>
        public static string RestoreNewest()
        {
            var loc = Storage.LoadLocations(out string problem) ?? throw new InvalidOperationException(problem ?? "Folders aren't set.");
            if (!Directory.Exists(loc.DataDir)) throw new DirectoryNotFoundException("The data folder no longer exists: " + Storage.ToDisplayPath(loc.DataDir));

            string newest = Directory.GetFiles(loc.DataDir, Prefix + "*")
                .Where(p => p.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) || p.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                .Where(p => !Storage.IsLinkOrShortcut(p))
                // A copied-in backup keeps its old modified time but gets a new creation time.
                .OrderByDescending(p => Max(File.GetCreationTimeUtc(p), File.GetLastWriteTimeUtc(p)))
                .FirstOrDefault();
            if (newest == null) throw new FileNotFoundException("No PMO_Backup_… file in the data folder (" + Storage.ToDisplayPath(loc.DataDir) + ").");

            var files = newest.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) ? ReadZip(newest) : ReadJson(newest);

            int presets = 0, images = 0, settings = 0;
            Directory.CreateDirectory(loc.PresetsDir);
            Directory.CreateDirectory(loc.ImagesDir);
            foreach (var f in files)
            {
                string name = f.Key.Replace('\\', '/');
                int slash = name.IndexOf('/');
                if (slash <= 0) continue; // backup.json and anything unexpected
                string folder = name.Substring(0, slash);
                // Plain file names only: nothing in a backup can write outside these folders.
                string file = Path.GetFileName(name.Substring(slash + 1));
                if (string.IsNullOrEmpty(file) || file.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) continue;
                if (Storage.IsReservedName(file)) { Mod.log.Warn("Skipped " + file + " from the backup: Windows doesn't allow that name."); continue; }

                if (folder.Equals("Presets", StringComparison.OrdinalIgnoreCase))
                {
                    if (!file.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) { Mod.log.Warn("Skipped " + file + " from the backup: not a preset."); continue; }
                    string target = Storage.PathIn(loc.PresetsDir, file);
                    if (File.Exists(target) && Storage.IsLinkOrShortcut(target)) { Mod.log.Warn("Skipped " + file + " from the backup: the preset there is a link."); continue; }
                    Storage.WriteBytesSafely(target, f.Value); presets++;
                }
                else if (folder.Equals("Images", StringComparison.OrdinalIgnoreCase))
                {
                    // Same checks as the Images folder itself: allowed name, real image contents, at most 20 MB.
                    if (!Storage.IsSafeImageName(file) || f.Value.Length > Storage.MaxImageBytes || !Storage.LooksLikeImage(f.Value, file))
                    { Mod.log.Warn("Skipped " + file + " from the backup: not an allowed image."); continue; }
                    string target = Storage.PathIn(loc.ImagesDir, file);
                    if (File.Exists(target) && Storage.IsLinkOrShortcut(target)) { Mod.log.Warn("Skipped " + file + " from the backup: the image there is a link."); continue; }
                    Storage.WriteBytesSafely(target, f.Value); images++;
                }
                else if (folder.Equals("Settings", StringComparison.OrdinalIgnoreCase))
                {
                    string target = file.Equals("ui_settings.json", StringComparison.OrdinalIgnoreCase) ? Storage.UiSettingsFile
                        : file.Equals("current_layout.json", StringComparison.OrdinalIgnoreCase) ? Storage.WorkingLayoutFile : null;
                    if (target == null) continue;
                    try { MiniJson.ParseObject(Encoding.UTF8.GetString(f.Value)); } // only valid JSON
                    catch (Exception e) { Mod.log.Warn("Skipped " + file + " from the backup: " + e.Message); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    Storage.WriteBytesSafely(target, f.Value); settings++;
                }
            }
            return $"Restored {Path.GetFileName(newest)}: {presets} preset{(presets == 1 ? "" : "s")}, {images} image{(images == 1 ? "" : "s")}"
                + (settings > 0 ? ", panel settings" : "") + ".";
        }

        private static DateTime Max(DateTime a, DateTime b) => a > b ? a : b;

        private static List<KeyValuePair<string, byte[]>> ReadZip(string path)
        {
            var list = new List<KeyValuePair<string, byte[]>>();
            using (var zip = ZipFile(path))
            {
                foreach (var entry in zip.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue; // a folder
                    using (var s = entry.Open())
                    using (var ms = new MemoryStream())
                    {
                        s.CopyTo(ms);
                        list.Add(new KeyValuePair<string, byte[]>(entry.FullName, ms.ToArray()));
                    }
                }
            }
            // Same rule as the .json backup: leave a newer version's backup alone.
            var manifest = list.FirstOrDefault(f => f.Key.Equals("backup.json", StringComparison.OrdinalIgnoreCase));
            if (manifest.Value != null && MiniJson.ParseObject(Encoding.UTF8.GetString(manifest.Value)).GetNumber("format_version", 1) > 1)
                throw new InvalidDataException("That backup was made by a newer version.");
            return list;
        }

        private static ZipArchive ZipFile(string path) =>
            new ZipArchive(new MemoryStream(File.ReadAllBytes(path)), ZipArchiveMode.Read, false);

        private static List<KeyValuePair<string, byte[]>> ReadJson(string path)
        {
            var o = MiniJson.ParseObject(File.ReadAllText(path, Encoding.UTF8));
            if (o.GetNumber("format_version", 1) > 1) throw new InvalidDataException("That backup was made by a newer version.");
            var list = new List<KeyValuePair<string, byte[]>>();
            foreach (var item in o.GetArray("files") ?? new List<object>())
                if (item is JsonObject f && f.GetString("path").Length > 0)
                    list.Add(new KeyValuePair<string, byte[]>(f.GetString("path"), Convert.FromBase64String(f.GetString("base64"))));
            return list;
        }
    }
}
