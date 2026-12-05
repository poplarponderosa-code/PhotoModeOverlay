using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using Colossal.UI.Binding;
using Game.Input;
using Game.UI;
using UnityEngine;

namespace PhotoModeOverlay
{
    /// <summary>
    /// Bridge between the in-game panel (PhotoModeOverlay.mjs) and the disk.
    /// One value binding ("state", a JSON string) plus a handful of triggers.
    /// </summary>
    public partial class OverlayUISystem : UISystemBase
    {
        public const string kGroup = "PhotoModeOverlay";
        private const string kImageHost = "pmo-images";

        private ValueBinding<string> m_State;
        private Storage.Locations m_Locations;
        private string m_LocationsProblem;
        private List<JsonObject> m_Presets = new List<JsonObject>();
        private List<string> m_Images = new List<string>();
        private string m_RegisteredImagesDir;
        private string m_Message = "";
        private string m_MessageKind = "info";
        private int m_MessageId;
        private int m_Revision; // bumps whenever images change, so the UI can reload them
        private JsonObject m_Browse; // folder browser listing, null when closed
        private ValueBinding<string> m_Hotkey; // "<action>:<count>", changes each time a game hotkey fires
        private int m_HotkeyCount;
        private ValueBinding<string> m_Shutter; // changes when the panel should press the game's "take picture"
        private int m_ShutterCount;

        private static void Log(string trigger, string detail = null) =>
            Mod.log.Info("UI → " + trigger + (string.IsNullOrEmpty(detail) ? "" : ": " + (detail.Length > 300 ? detail.Substring(0, 300) + "…" : detail)));

        private static string Str(JsonObject o, string key) => o?.GetString(key) ?? "";

        /// <summary>The running system, so the Options page can read and change the folders.</summary>
        public static OverlayUISystem Instance { get; private set; }
        public string ScreenshotsDir => m_Locations?.ScreenshotsDir;
        public string DataDir => m_Locations?.DataDir;

        protected override void OnDestroy()
        {
            if (Instance == this) Instance = null;
            base.OnDestroy();
        }

        protected override void OnCreate()
        {
            base.OnCreate();
            Instance = this;
            AddBinding(m_State = new ValueBinding<string>(kGroup, "state", "{}"));
            AddBinding(m_Hotkey = new ValueBinding<string>(kGroup, "hotkey", ""));
            AddBinding(m_Shutter = new ValueBinding<string>(kGroup, "shutter", ""));
            AddBinding(new TriggerBinding<string>(kGroup, "shutterFailed", reason => { Log("shutterFailed", reason); CaptureRunner.Instance.Cancel(reason); }));
            // Every trigger takes one string (JSON when it needs several values): the simplest
            // binding shape, and each call is written to the log so problems can be traced.
            AddBinding(new TriggerBinding(kGroup, "refresh", () => { Log("refresh"); Refresh(); }));
            AddBinding(new TriggerBinding<string>(kGroup, "saveSetup", json => { Log("saveSetup", json); OnSaveSetup(json); }));
            AddBinding(new TriggerBinding<string>(kGroup, "openFolder", which => { Log("openFolder", which); OpenFolder(which); }));
            AddBinding(new TriggerBinding<string>(kGroup, "capture", json => { Log("capture"); OnCapture(json); }));
            AddBinding(new TriggerBinding<string>(kGroup, "savePreset", json => { Log("savePreset"); OnSavePreset(json); }));
            AddBinding(new TriggerBinding<string>(kGroup, "deletePreset", name => { Log("deletePreset", name); OnDeletePreset(name); }));
            AddBinding(new TriggerBinding<string>(kGroup, "saveWorking", Storage.SaveWorkingLayout));
            AddBinding(new TriggerBinding<string>(kGroup, "saveUi", Storage.SaveUiSettings));
            AddBinding(new TriggerBinding<string>(kGroup, "browse", path => { Log("browse", path); OnBrowse(path); }));
            AddBinding(new TriggerBinding<string>(kGroup, "createFolder", json => { Log("createFolder", json); OnCreateFolder(json); }));
            AddBinding(new TriggerBinding<string>(kGroup, "setActive", v => SetHotkeysActive(v == "1")));
            AddBinding(new TriggerBinding<string>(kGroup, "cursor", v => { Log("cursor", v); OnCursor(v); }));
            Refresh();
        }

        // ---------- State ----------

        private void Refresh()
        {
            try
            {
                m_Locations = Storage.LoadLocations(out m_LocationsProblem);
                if (m_Locations == null && !File.Exists(Storage.LocationsFile))
                {
                    // First run: use the game's own Screenshots folder (where photo mode saves)
                    // and Documents\Photo Mode Overlay. They can be changed later.
                    Storage.SaveLocations(Storage.DefaultScreenshotsDir, Storage.DefaultDataDir);
                    m_Locations = Storage.LoadLocations(out m_LocationsProblem);
                    Mod.log.Info(m_Locations != null
                        ? "First run: folders set to " + m_Locations.ScreenshotsDir + " and " + m_Locations.DataDir
                        : "First run: couldn't create locations.json: " + m_LocationsProblem);
                }
                if (m_Locations != null)
                {
                    Storage.EnsureImagesFolder(m_Locations);
                    Directory.CreateDirectory(m_Locations.PresetsDir);
                    RegisterImageHost(m_Locations.ImagesDir);
                }
                m_Presets = Storage.LoadPresets(m_Locations);
                m_Images = Storage.ListImages(m_Locations);
                m_Revision++;
            }
            catch (Exception e)
            {
                Mod.log.Error("Refresh failed: " + e);
                SetMessage("Couldn't read the folders: " + e.Message, "error", false);
            }
            Publish();
        }

        private void SetMessage(string text, string kind, bool publish = true)
        {
            m_Message = text;
            m_MessageKind = kind;
            m_MessageId++;
            if (publish) Publish();
        }

        private void Publish()
        {
            var s = new JsonObject();
            s["setupNeeded"] = m_Locations == null;
            s["setupProblem"] = m_LocationsProblem ?? "";
            s["defaultScreenshotsDir"] = Storage.DefaultScreenshotsDir;
            s["defaultDataDir"] = Storage.DefaultDataDir;
            s["screenshotsDir"] = m_Locations?.ScreenshotsDir ?? "";
            s["dataDir"] = m_Locations?.DataDir ?? "";
            s["presets"] = m_Presets.Cast<object>().ToList();
            s["images"] = m_Images.Cast<object>().ToList();
            s["imageHost"] = "coui://" + kImageHost + "/";
            s["revision"] = (double)m_Revision;
            s["fonts"] = Fonts.InstalledFaces().Cast<object>().ToList();
            s["working"] = Storage.LoadWorkingLayout();
            s["ui"] = Storage.LoadUiSettings();
            s["browse"] = m_Browse;
            s["busy"] = CaptureRunner.Instance.Busy;
            s["message"] = m_Message;
            s["messageKind"] = m_MessageKind;
            s["messageId"] = (double)m_MessageId;
            s["version"] = Storage.AppVersion;
            s["locationsFile"] = Storage.LocationsFile;
            s["hotkeysInGame"] = Mod.Settings != null && Mod.Settings.AreKeysRegistered();
            m_State.Update(MiniJson.Serialize(s, false));
        }

        // ---------- Setup ----------

        private void OnSaveSetup(string json)
        {
            try
            {
                var o = MiniJson.ParseObject(json);
                ChangeFolders(Str(o, "screenshotsDir"), Str(o, "dataDir"));
            }
            catch (Exception e)
            {
                SetMessage("Couldn't read the folders: " + e.Message, "error");
            }
        }

        /// <summary>
        /// Saves new folders to locations.json. Pass null to keep a folder as it is.
        /// Used by the Options page (folder pickers) and the panel.
        /// </summary>
        public void ChangeFolders(string screenshotsDir, string dataDir)
        {
            Log("changeFolders", (screenshotsDir ?? "(same)") + " | " + (dataDir ?? "(same)"));
            try
            {
                if (screenshotsDir == null) screenshotsDir = m_Locations?.ScreenshotsDir;
                if (dataDir == null) dataDir = m_Locations?.DataDir;
                if (string.IsNullOrWhiteSpace(screenshotsDir)) screenshotsDir = Storage.DefaultScreenshotsDir;
                if (string.IsNullOrWhiteSpace(dataDir)) dataDir = Storage.DefaultDataDir;
                Storage.SaveLocations(screenshotsDir, dataDir);
                // Read the file back so we only say "saved" when it really was.
                var check = Storage.LoadLocations(out string problem);
                if (check == null) throw new IOException(problem ?? "locations.json wasn't written.");
                m_Locations = check;
                m_Browse = null;
                Mod.log.Info("Folders saved: " + m_Locations.ScreenshotsDir + " | " + m_Locations.DataDir);
                SetMessage("Folders saved.", "foldersSaved", false);
            }
            catch (Exception e)
            {
                Mod.log.Error("Saving folders failed: " + e);
                SetMessage("Couldn't save the folders: " + e.Message, "error", false);
            }
            Refresh();
        }

        public void OpenFolder(string which)
        {
            if (m_Locations == null) { SetMessage("Set up the folders first.", "error"); return; }
            string dir = which switch
            {
                "screenshots" => m_Locations.ScreenshotsDir,
                "presets" => m_Locations.PresetsDir,
                "images" => m_Locations.ImagesDir,
                _ => m_Locations.DataDir,
            };
            try
            {
                Directory.CreateDirectory(dir);
                Process.Start("explorer.exe", "\"" + dir + "\"");
            }
            catch (Exception e)
            {
                SetMessage("Couldn't open the folder: " + e.Message, "error");
            }
        }

        // ---------- Capture ----------

        private void OnCapture(string json)
        {
            if (CaptureRunner.Instance.Busy) return;
            if (m_Locations == null) { SetMessage("Folders aren't set: " + (m_LocationsProblem ?? "locations.json is missing."), "error"); return; }

            JsonObject payload, layout;
            try
            {
                payload = MiniJson.ParseObject(json);
                layout = payload.GetObject("layout") ?? throw new FormatException("no layout");
            }
            catch (Exception e) { SetMessage("The layout couldn't be read: " + e.Message, "error"); return; }

            // The Name field is optional: left blank, it's dropped from the file name.
            string displayName = Str(payload, "name").Trim();
            string clean = Storage.CleanName(displayName);
            string format = Storage.FormatKey(layout.GetString("format"));

            bool maxDetail = false;
            float wait = 3f;
            try
            {
                var options = payload.GetObject("options") ?? new JsonObject();
                maxDetail = options.GetBool("maxDetail");
                wait = (float)Math.Max(0, Math.Min(30, options.GetNumber("waitSeconds", 3)));
            }
            catch (Exception e) { Mod.log.Warn("Capture options unreadable: " + e.Message); }

            string detailInfo = "";
            Func<Action> prepare = null;
            if (maxDetail)
            {
                prepare = () =>
                {
                    var undo = DetailBoost.Apply(World, out detailInfo);
                    SetMessage(undo != null ? $"{detailInfo}. Capturing in {wait:0} s…" : detailInfo + " Capturing anyway.", "info");
                    return undo;
                };
            }

            string dir = m_Locations.ScreenshotsDir;
            string gameDir = Storage.DefaultScreenshotsDir; // where the game's own photo mode pictures go
            CaptureRunner.Instance.Capture(
                gameDir,
                prepare,
                wait,
                // The panel hides everything of ours, then presses the game's "take picture" button.
                pressShutter: () => SendShutter("shot"),
                endPose: () => SendShutter("done"),
                onFile: gamePath =>
                {
                    try
                    {
                        Directory.CreateDirectory(dir);
                        // The clean shot is always the full 16:9 frame, even for Thumb: the crop lives in the layout.
                        byte[] png = CaptureRunner.CropTo16x9Png(gamePath, out int width, out int height);
                        string baseName = Storage.ShotBaseName(dir, format, clean, DateTime.Now);

                        // 1. Clean shot, written as .png.tmp then renamed: any Shot_*.png is always complete.
                        Storage.WriteBytesSafely(Path.Combine(dir, baseName + ".png"), png);

                        // 2. Layout file (format_version 2), always saved, always last.
                        //    Starts from what the panel sent, so fields we don't know are kept.
                        Storage.WriteTextSafely(Path.Combine(dir, baseName + ".json"),
                            MiniJson.Serialize(BuildLayoutFile(layout, format, displayName, baseName + ".png", width, height)));

                        // The game's own copy (and its .cid file) would be a duplicate of the clean shot.
                        if (!(Mod.Settings?.KeepGameCopy ?? false))
                        {
                            foreach (var path in new[] { gamePath, gamePath + ".cid" })
                            {
                                try { if (File.Exists(path)) File.Delete(path); }
                                catch (Exception e) { Mod.log.Warn("Couldn't remove " + Path.GetFileName(path) + ": " + e.Message); }
                            }
                        }

                        Mod.log.Info($"Captured {baseName} ({width}x{height}) from {Path.GetFileName(gamePath)}");
                        SetMessage($"Saved {baseName} ({width} × {height})" + (maxDetail ? " · " + detailInfo : ""), "ok", false);
                    }
                    catch (Exception e)
                    {
                        Mod.log.Error("Saving capture failed: " + e);
                        SetMessage("Couldn't save the capture: " + e.Message, "error", false);
                    }
                    finally
                    {
                        Publish();
                    }
                },
                onFailed: error => SetMessage("Capture failed: " + error, "error"));
            Publish(); // shows "Capturing…"
        }

        /// <summary>
        /// The layout file, format_version 2 (docs/SHARED-FORMATS.md). Fixed fields first, in the order of
        /// the examples, then format, crop, overlays and layers, then anything else the panel sent.
        /// </summary>
        private static JsonObject BuildLayoutFile(JsonObject fromPanel, string format, string displayName, string imageFile, int width, int height)
        {
            var o = new JsonObject();
            o["format_version"] = (double)Storage.LayoutFormatVersion;
            o["created_by"] = Storage.CreatedBy;
            o["map_name"] = displayName; // the Name field; may be ""
            var image = new JsonObject();
            image["file"] = imageFile;
            image["width"] = (double)width;
            image["height"] = (double)height;
            o["image"] = image;
            o["preset"] = fromPanel.GetString("preset");
            o["format"] = format;
            o["crop"] = CleanCrop(fromPanel.GetObject("crop"), format);
            o["overlays"] = fromPanel.GetObject("overlays") ?? new JsonObject();
            var layers = fromPanel.GetArray("layers") ?? new List<object>();
            foreach (var l in layers)
                if (l is JsonObject layer && layer.GetBool("follow_name")) layer["text"] = displayName;
            o["layers"] = layers;

            // Keep anything else (unknown fields), but never a format-1 "guides" object: "overlays" replaces it.
            foreach (var key in fromPanel.Keys)
                if (!o.Has(key) && key != "guides") o[key] = fromPanel[key];
            return o;
        }

        /// <summary>Preview and YouTube are always the whole frame; Thumb is 0.5625 wide (a square in 16:9), full height.</summary>
        private static JsonObject CleanCrop(JsonObject crop, string format)
        {
            var c = new JsonObject();
            if (format == "thumb")
            {
                const double w = 9.0 / 16.0;
                double x = crop?.GetNumber("x", (1 - w) / 2) ?? (1 - w) / 2;
                if (double.IsNaN(x)) x = (1 - w) / 2;
                c["x"] = Math.Round(Math.Max(0, Math.Min(1 - w, x)), 5);
                c["y"] = 0.0;
                c["w"] = w;
                c["h"] = 1.0;
            }
            else
            {
                c["x"] = 0.0; c["y"] = 0.0; c["w"] = 1.0; c["h"] = 1.0;
            }
            return c;
        }

        private void SendShutter(string stage)
        {
            m_ShutterCount++;
            m_Shutter.Update(stage + ":" + m_ShutterCount);
        }

        // ---------- Folder browser ----------

        private void OnBrowse(string path)
        {
            m_Browse = path == "::close" ? null : Storage.Browse(path);
            Publish();
        }

        private void OnCreateFolder(string json)
        {
            string parent = "";
            try
            {
                var o = MiniJson.ParseObject(json);
                parent = Str(o, "parent");
                string name = Str(o, "name");
                string created = Storage.CreateSubfolder(parent, name);
                m_Browse = Storage.Browse(created);
            }
            catch (Exception e)
            {
                m_Browse = Storage.Browse(parent);
                m_Browse["error"] = "Couldn't create the folder: " + e.Message;
            }
            Publish();
        }

        // ---------- Presets ----------

        private void OnSavePreset(string json)
        {
            if (m_Locations == null) { SetMessage("Folders aren't set.", "error"); return; }
            string name = "";
            try
            {
                var o = MiniJson.ParseObject(json);
                name = Str(o, "name");
                var layout = o.GetObject("layout") ?? throw new FormatException("no layout");
                Storage.SavePreset(m_Locations, name, MiniJson.Serialize(layout));
                m_Presets = Storage.LoadPresets(m_Locations);
                SetMessage($"Preset \"{name.Trim()}\" saved.", "ok");
            }
            catch (Exception e)
            {
                SetMessage("Couldn't save the preset: " + e.Message, "error");
            }
        }

        private void OnDeletePreset(string name)
        {
            if (m_Locations == null) return;
            try
            {
                Storage.DeletePreset(m_Locations, name);
                m_Presets = Storage.LoadPresets(m_Locations);
                SetMessage($"Preset \"{name}\" deleted.", "ok");
            }
            catch (Exception e)
            {
                SetMessage("Couldn't delete the preset: " + e.Message, "error");
            }
        }

        // ---------- Hotkeys from the game's Options menu ----------

        private bool m_HotkeysActive;

        /// <summary>The panel says when it's open in photo mode; keys only work then.</summary>
        private void SetHotkeysActive(bool active)
        {
            m_HotkeysActive = active;
            Mod.Settings?.SetActionsEnabled(active);
        }

        // ---------- Cursor while the game's UI is hidden ----------

        // The game hides (and may lock) the cursor while its UI is hidden. When PMO's pill is showing
        // then, keep the cursor usable so the pill can be clicked.
        private bool m_ForceCursor;
        private bool m_SavedHideCursor;
        private CursorLockMode m_SavedLockMode;
        private bool m_CursorFailed;

        /// <summary>"show": keep the cursor visible; "restore": give back the game's hidden cursor
        /// (the pill was hidden while the UI is still hidden); "release": stop (the game's UI is back).</summary>
        private void OnCursor(string mode)
        {
            try
            {
                var input = InputManager.instance;
                if (input == null) return;
                if (mode == "show")
                {
                    if (!m_ForceCursor)
                    {
                        m_SavedHideCursor = input.hideCursor;
                        m_SavedLockMode = input.cursorLockMode;
                    }
                    m_ForceCursor = true;
                    ApplyCursor();
                }
                else
                {
                    if (m_ForceCursor && mode == "restore")
                    {
                        input.hideCursor = m_SavedHideCursor;
                        input.cursorLockMode = m_SavedLockMode;
                    }
                    m_ForceCursor = false;
                }
            }
            catch (Exception e) { Mod.log.Warn("Couldn't change the cursor: " + e.Message); }
        }

        private void ApplyCursor()
        {
            if (!m_ForceCursor || m_CursorFailed) return;
            try
            {
                var input = InputManager.instance;
                if (input == null) return;
                if (input.hideCursor) input.hideCursor = false;
                if (input.cursorLockMode == CursorLockMode.Locked) input.cursorLockMode = CursorLockMode.None;
            }
            catch (Exception e)
            {
                m_CursorFailed = true; // don't spam the log every frame
                Mod.log.Warn("Couldn't keep the cursor visible: " + e.Message);
            }
        }

        protected override void OnUpdate()
        {
            base.OnUpdate();
            ApplyCursor(); // every frame, in case the game hides it again
            if (Storage.ConsumeLocationsChanged()) Refresh(); // folders changed in Options
            if (!m_HotkeysActive || Mod.Settings == null) return;
            string fired = Mod.Settings.PollPressed();
            if (fired != null)
            {
                m_HotkeyCount++;
                m_Hotkey.Update(fired + ":" + m_HotkeyCount);
            }
        }

        // ---------- Images in the UI ----------

        /// <summary>
        /// Lets the panel show files from the Images folder as coui://pmo-images/&lt;file&gt;.
        /// Called through reflection so a change to the game's UI API can't stop the mod loading;
        /// if it fails, images show as named placeholders instead.
        /// </summary>
        private void RegisterImageHost(string imagesDir)
        {
            if (string.Equals(m_RegisteredImagesDir, imagesDir, StringComparison.OrdinalIgnoreCase)) return;
            try
            {
                var managerType = AppDomain.CurrentDomain.GetAssemblies()
                    .Select(a => a.GetType("Colossal.UI.UIManager", false))
                    .FirstOrDefault(t => t != null);
                var uiSystem = managerType?.GetProperty("defaultUISystem", BindingFlags.Public | BindingFlags.Static)?.GetValue(null);
                if (uiSystem == null) { Mod.log.Warn("UI system not found; images will show as placeholders."); return; }

                var methods = uiSystem.GetType().GetMethods(BindingFlags.Public | BindingFlags.Instance);
                if (m_RegisteredImagesDir != null)
                {
                    var remove = methods.FirstOrDefault(m => m.Name == "RemoveHostLocation" && m.GetParameters().Length == 1);
                    remove?.Invoke(uiSystem, new object[] { kImageHost });
                }
                var add = methods.FirstOrDefault(m =>
                {
                    var p = m.GetParameters();
                    return m.Name == "AddHostLocation" && p.Length >= 2 && p[0].ParameterType == typeof(string) && p[1].ParameterType == typeof(string);
                });
                if (add == null) { Mod.log.Warn("AddHostLocation not found; images will show as placeholders."); return; }

                var ps = add.GetParameters();
                var args = new object[ps.Length];
                args[0] = kImageHost;
                args[1] = imagesDir;
                for (int i = 2; i < ps.Length; i++)
                    args[i] = ps[i].HasDefaultValue ? ps[i].DefaultValue
                        : ps[i].ParameterType.IsValueType ? Activator.CreateInstance(ps[i].ParameterType) : null;
                add.Invoke(uiSystem, args);
                m_RegisteredImagesDir = imagesDir;
                Mod.log.Info("Images folder registered for the UI: " + imagesDir);
            }
            catch (Exception e)
            {
                Mod.log.Warn("Couldn't register the images folder for the UI: " + e.Message);
            }
        }
    }
}
