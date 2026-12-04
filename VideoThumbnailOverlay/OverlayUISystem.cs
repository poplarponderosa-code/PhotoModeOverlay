using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using Colossal.UI.Binding;
using Game.UI;
using UnityEngine;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// Bridge between the in-game panel (VideoThumbnailOverlay.mjs) and the disk.
    /// One value binding ("state", a JSON string) plus a handful of triggers.
    /// </summary>
    public partial class OverlayUISystem : UISystemBase
    {
        public const string kGroup = "VideoThumbnailOverlay";
        private const string kImageHost = "vto-images";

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
            AddBinding(new TriggerBinding<string>(kGroup, "setCaptureMode", json => { Log("setCaptureMode", json); OnSetCaptureMode(json); }));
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
                    // and Documents\Video Thumbnail Overlay. They can be changed later.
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
            s["saveLayout"] = SaveLayoutFile;
            s["saveFinished"] = SaveFinishedImage;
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

            string displayName = Str(payload, "name").Trim();
            string clean = Storage.CleanName(displayName);
            if (clean.Length == 0) { SetMessage("Enter a name for this capture first.", "needName"); return; }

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

            bool saveLayout = SaveLayoutFile;
            bool saveFinished = SaveFinishedImage;
            string dir = m_Locations.ScreenshotsDir;
            string gameDir = Storage.DefaultScreenshotsDir; // where the game's own photo mode pictures go
            CaptureRunner.Instance.Capture(
                gameDir,
                prepare,
                wait,
                // The panel hides everything of ours, then presses the game's "take picture" button.
                pressShutter: () => SendShutter("shot"),
                // Finished image: the panel shows only the text and images, then the screen is rendered.
                finalPose: saveFinished ? () => SendShutter("final") : (Action)null,
                endPose: () => SendShutter("done"),
                onFile: (gamePath, finalTex) =>
                {
                    var saved = new List<string>();
                    try
                    {
                        Directory.CreateDirectory(dir);
                        byte[] png = CaptureRunner.CropTo16x9Png(gamePath, out int width, out int height);
                        int n = Storage.ReserveCaptureNumber(dir, clean);
                        string baseName = $"{Storage.CapturePrefix}{clean}_{n}";

                        // 1. Clean shot, written as .png.tmp then renamed: any YTShot_*.png is always complete.
                        Storage.WriteBytesSafely(Path.Combine(dir, baseName + ".png"), png);

                        // 2. Finished image (optional), same safe write.
                        if (finalTex != null)
                        {
                            Storage.WriteBytesSafely(Path.Combine(dir, baseName + "_final.png"), finalTex.EncodeToPNG());
                            saved.Add("finished image");
                        }
                        else if (saveFinished) Mod.log.Warn("Finished image was on but nothing was rendered.");

                        // 3. Layout file (optional), always last.
                        if (saveLayout)
                        {
                            layout["format_version"] = (double)Storage.FormatVersion;
                            layout["created_by"] = Storage.CreatedBy;
                            layout["map_name"] = displayName;
                            var image = new JsonObject();
                            image["file"] = baseName + ".png";
                            image["width"] = (double)width;
                            image["height"] = (double)height;
                            layout["image"] = image;
                            if (layout.GetArray("layers") is List<object> layers)
                                foreach (var l in layers)
                                    if (l is JsonObject layer && layer.GetBool("follow_name")) layer["text"] = displayName;
                            Storage.WriteTextSafely(Path.Combine(dir, baseName + ".json"), MiniJson.Serialize(layout));
                            saved.Add("layout");
                        }

                        // The game's own copy (and its .cid file) would be a duplicate of the clean shot.
                        if (!(Mod.Settings?.KeepGameCopy ?? false))
                        {
                            foreach (var path in new[] { gamePath, gamePath + ".cid" })
                            {
                                try { if (File.Exists(path)) File.Delete(path); }
                                catch (Exception e) { Mod.log.Warn("Couldn't remove " + Path.GetFileName(path) + ": " + e.Message); }
                            }
                        }

                        Mod.log.Info($"Captured {baseName} ({width}x{height}) from {Path.GetFileName(gamePath)}" + (saved.Count > 0 ? " + " + string.Join(", ", saved) : ""));
                        SetMessage($"Saved {baseName} ({width} × {height})" + (saved.Count > 0 ? " + " + string.Join(" + ", saved) : "") + (maxDetail ? " · " + detailInfo : ""), "ok", false);
                    }
                    catch (Exception e)
                    {
                        Mod.log.Error("Saving capture failed: " + e);
                        SetMessage("Couldn't save the capture: " + e.Message, "error", false);
                    }
                    finally
                    {
                        if (finalTex != null) UnityEngine.Object.Destroy(finalTex);
                        Publish();
                    }
                },
                onFailed: error => SetMessage("Capture failed: " + error, "error"));
            Publish(); // shows "Capturing…"
        }

        private void SendShutter(string stage)
        {
            m_ShutterCount++;
            m_Shutter.Update(stage + ":" + m_ShutterCount);
        }

        // ---------- What a capture saves (Options → Capture, or the panel's first-capture question) ----------

        private static bool s_FallbackSaveLayout = true, s_FallbackSaveFinished;

        private static bool SaveLayoutFile => Mod.Settings?.SaveLayoutFile ?? s_FallbackSaveLayout;
        private static bool SaveFinishedImage => Mod.Settings?.SaveFinishedImage ?? s_FallbackSaveFinished;

        private void OnSetCaptureMode(string json)
        {
            try
            {
                var o = MiniJson.ParseObject(json);
                bool layoutOn = o.GetBool("saveLayout", true), finishedOn = o.GetBool("saveFinished");
                if (Mod.Settings != null)
                {
                    Mod.Settings.SaveLayoutFile = layoutOn;
                    Mod.Settings.SaveFinishedImage = finishedOn;
                    Mod.Settings.ApplyAndSave();
                }
                else
                {
                    s_FallbackSaveLayout = layoutOn;
                    s_FallbackSaveFinished = finishedOn;
                }
            }
            catch (Exception e) { Mod.log.Warn("Couldn't set capture mode: " + e.Message); }
            Publish();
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

        protected override void OnUpdate()
        {
            base.OnUpdate();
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
        /// Lets the panel show files from the Images folder as coui://vto-images/&lt;file&gt;.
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
