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
        private const string kCardHost = "pmo-card";
        private const string kReferenceHost = "pmo-reference";
        private const string kReferenceFile = "reference.png";
        private const int kReferenceGoneChecks = 3; // checks in a row without the file before the row is disabled

        private ValueBinding<string> m_State;
        private Storage.Locations m_Locations;
        private string m_LocationsProblem;
        private List<JsonObject> m_Presets = new List<JsonObject>();
        private List<string> m_Images = new List<string>();
        private readonly Dictionary<string, string> m_RegisteredHosts = new Dictionary<string, string>(); // host → folder
        private int m_CardRevision; // 0 until the preview card is first refreshed this session
        private bool m_CardBusy;
        private int m_PublishedScreenW; // Screen.width as last published (re-published when it changes)
        private string m_Message = "";
        private string m_MessageKind = "info";
        private int m_MessageId;
        private int m_Revision; // bumps whenever images change, so the UI can reload them
        private string m_FolderProblem; // a folder in locations.json no longer exists
        private ValueBinding<string> m_Hotkey; // "<action>:<count>", changes each time a game hotkey fires
        private int m_HotkeyCount;
        private ValueBinding<string> m_Shutter; // changes when the panel should press the game's "take picture"
        private int m_ShutterCount;
        private int m_LoadId; // bumps after a restore, so the panel reloads its settings and layers
        private string m_KeysText = ""; // the hotkeys as last published
        private float m_NextKeysCheck;
        private bool m_PublishedAskModShot; // as last published (Options can change it)

        // ModShot's reference image (Reference\reference.png), checked about once a second while PMO is on.
        private string m_RefKey;      // date and size of the file last shown
        private int m_RefRevision;    // 0 until a good file has been seen; bumps on each new file
        private int m_RefGone;        // checks in a row with no file (a replace in progress shows the last picture)
        private string m_RefProblem;  // why the current file can't be shown, or null
        private float m_NextRefCheck;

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
            AddBinding(new TriggerBinding<string>(kGroup, "openFolder", which => { Log("openFolder", which); OpenFolder(which); }));
            AddBinding(new TriggerBinding<string>(kGroup, "capture", json => { Log("capture"); OnCapture(json); }));
            AddBinding(new TriggerBinding<string>(kGroup, "savePreset", json => { Log("savePreset"); OnSavePreset(json); }));
            AddBinding(new TriggerBinding<string>(kGroup, "deletePreset", file => { Log("deletePreset", file); OnDeletePreset(file); }));
            AddBinding(new TriggerBinding<string>(kGroup, "saveWorking", Storage.SaveWorkingLayout));
            AddBinding(new TriggerBinding<string>(kGroup, "saveUi", Storage.SaveUiSettings));
            AddBinding(new TriggerBinding<string>(kGroup, "setActive", v => SetHotkeysActive(v == "1")));
            AddBinding(new TriggerBinding<string>(kGroup, "cursor", v => { Log("cursor", v); OnCursor(v); }));
            AddBinding(new TriggerBinding<string>(kGroup, "cardRefresh", w => { Log("cardRefresh", w); OnCardRefresh(w); }));
            AddBinding(new TriggerBinding<string>(kGroup, "modshotAnswer", v => { Log("modshotAnswer", v); OnModShotAnswer(v == "yes"); }));
            // The Reference image row was switched on: read the file again, even if its date is unchanged.
            AddBinding(new TriggerBinding<string>(kGroup, "referenceOn", v => { Log("referenceOn"); if (CheckReference(true)) Publish(); }));
            Refresh();
        }

        // ---------- Reference image (ModShot writes it, PMO only shows it) ----------

        /// <summary>
        /// Looks at Reference\reference.png. Returns true if what the panel should show changed.
        /// A new date or size (or <paramref name="force"/>) loads it again under a new address, so the old
        /// copy is never reused. While the file is missing for a moment (being replaced), the last picture stays.
        /// </summary>
        private bool CheckReference(bool force)
        {
            string path = null;
            FileInfo info = null;
            try
            {
                if (m_Locations != null && m_FolderProblem == null)
                {
                    path = Storage.PathIn(m_Locations.ReferenceDir, kReferenceFile);
                    info = new FileInfo(path);
                    if (!info.Exists) info = null;
                }
            }
            catch (Exception e) { Mod.log.Warn("Couldn't look for the reference image: " + e.Message); info = null; }

            if (info == null)
            {
                if (m_RefGone >= kReferenceGoneChecks) return false;
                m_RefGone++;
                return m_RefGone == kReferenceGoneChecks && m_RefRevision > 0; // gone for good: disable the row
            }

            string key = info.LastWriteTimeUtc.Ticks + "|" + info.Length;
            bool wasGone = m_RefGone >= kReferenceGoneChecks;
            m_RefGone = 0;
            if (!force && key == m_RefKey) return wasGone; // unchanged (back after being gone counts as a change)
            m_RefKey = key;

            // Usual image checks: really a PNG, 20 MB or less, not a link.
            string problem = Storage.ImageFileProblem(path);
            if (problem != null)
            {
                if (problem != m_RefProblem) Mod.log.Warn("Reference image not shown: " + problem);
                m_RefProblem = problem;
                return true;
            }
            m_RefProblem = null;
            RegisterHost(kReferenceHost, m_Locations.ReferenceDir);
            m_RefRevision++;
            return true;
        }

        private string ReferenceSrc() =>
            m_RefRevision > 0 && m_RefProblem == null && m_RefGone < kReferenceGoneChecks
                ? "coui://" + kReferenceHost + "/" + kReferenceFile + "?r=" + m_RefRevision : "";

        private static bool AskModShot() => Mod.Settings?.ShouldAskModShot() ?? false;

        /// <summary>"Do you use ModShot?" in the panel: yes turns layout files on.</summary>
        private void OnModShotAnswer(bool yes)
        {
            try { Mod.Settings?.AnswerModShot(yes); }
            catch (Exception e) { Mod.log.Error("Couldn't save the ModShot answer: " + e); }
            Publish();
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
                // A folder that no longer exists is reported, not silently recreated (shared formats →
                // Locations file → Reading). The game's own Screenshots folder is the game's, so it's recreated.
                m_FolderProblem = null;
                if (m_Locations != null)
                {
                    if (!Directory.Exists(m_Locations.ScreenshotsDir) && Storage.IsGameScreenshotsDir(m_Locations.ScreenshotsDir))
                        Directory.CreateDirectory(m_Locations.ScreenshotsDir);
                    var missing = new List<string>();
                    if (!Directory.Exists(m_Locations.ScreenshotsDir)) missing.Add("screenshots folder (" + Storage.ToDisplayPath(m_Locations.ScreenshotsDir) + ")");
                    if (!Directory.Exists(m_Locations.DataDir)) missing.Add("data folder (" + Storage.ToDisplayPath(m_Locations.DataDir) + ")");
                    if (missing.Count > 0)
                    {
                        m_FolderProblem = "The " + string.Join(" and the ", missing) + (missing.Count > 1 ? " no longer exist." : " no longer exists.")
                            + " Choose a folder in Options → Photo Mode Overlay → Folders, or press Reset folders.";
                        Mod.log.Warn(m_FolderProblem);
                    }
                    else
                    {
                        // Inside an existing data folder, Presets\ and Images\ are ours to create.
                        Storage.EnsureImagesFolder(m_Locations);
                        Directory.CreateDirectory(m_Locations.PresetsDir);
                        RegisterHost(kImageHost, m_Locations.ImagesDir);
                    }
                }
                m_Presets = Storage.LoadPresets(m_Locations);
                m_Images = Storage.ListImages(m_Locations);
                m_Revision++;
                CheckReference(false); // published just below
            }
            catch (Exception e)
            {
                Mod.log.Error("Refresh failed: " + e);
                SetMessage("Couldn't read the folders: " + e.Message, "error", false);
            }
            Publish();
        }

        /// <summary>A message in the panel (also used by Back up / Restore on the Options page).</summary>
        public void ShowMessage(string text, string kind) => SetMessage(text, kind);

        /// <summary>After a restore: re-read the folders, and have the panel reload its settings and layers.</summary>
        public void ReloadAfterRestore()
        {
            m_LoadId++;
            Refresh();
        }

        private string KeysText()
        {
            var st = Mod.Settings;
            if (st == null || !st.AreKeysRegistered()) return "";
            return string.Join("|", OverlaySettings.kHotkeys.Select(k => st.KeyText(k.action)));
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
            s["setupNeeded"] = m_Locations == null || m_FolderProblem != null;
            s["setupProblem"] = m_LocationsProblem ?? m_FolderProblem ?? "";
            s["presets"] = m_Presets.Cast<object>().ToList();
            s["images"] = m_Images.Cast<object>().ToList();
            s["fonts"] = Fonts.InstalledFaces().Cast<object>().ToList(); // read once, then cached
            s["imageHost"] = "coui://" + kImageHost + "/";
            s["revision"] = (double)m_Revision;
            s["working"] = Storage.LoadWorkingLayout();
            s["ui"] = Storage.LoadUiSettings();
            s["busy"] = CaptureRunner.Instance.Busy;
            s["cardBusy"] = m_CardBusy;
            s["cardSrc"] = m_CardRevision > 0 ? "coui://" + kCardHost + "/" + Storage.CardFile + "?r=" + m_CardRevision : "";
            s["message"] = m_Message;
            s["messageKind"] = m_MessageKind;
            s["messageId"] = (double)m_MessageId;
            s["version"] = Storage.AppVersion;
            // The screen's real width, so the panel can size the preview card in real pixels whatever the UI scale.
            m_PublishedScreenW = Screen.width;
            s["screenW"] = (double)m_PublishedScreenW;
            s["hotkeysInGame"] = Mod.Settings != null && Mod.Settings.AreKeysRegistered();
            // The hotkeys as bound in Options, for the pill's tooltips ("" = not bound).
            m_KeysText = KeysText();
            var keys = new JsonObject();
            var parts = m_KeysText.Split('|');
            var hk = OverlaySettings.kHotkeys;
            for (int i = 0; i < hk.Length; i++)
                keys[hk[i].name] = parts.Length == hk.Length ? parts[i] : "";
            s["keys"] = keys;
            s["loadId"] = (double)m_LoadId;
            m_PublishedAskModShot = AskModShot();
            s["askModShot"] = m_PublishedAskModShot;
            s["reference"] = ReferenceSrc(); // "" = no usable file: the row is disabled
            m_State.Update(MiniJson.Serialize(s, false));
        }

        // ---------- Setup ----------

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
            if (!Directory.Exists(dir)) { SetMessage("That folder no longer exists: " + Storage.ToDisplayPath(dir), "error"); return; }
            try
            {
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
            if (CaptureRunner.Instance.Busy)
            {
                if (m_CardBusy) SetMessage("Wait for the preview card to finish, then capture.", "info");
                return; // a capture already running says so itself
            }
            if (m_Locations == null) { SetMessage("Folders aren't set: " + (m_LocationsProblem ?? "locations.json is missing."), "error"); return; }
            Refresh(); // the folder may have been removed since the last check
            if (m_FolderProblem != null) { SetMessage(m_FolderProblem, "error"); return; }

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

            // Max detail and the cropped copy are on the Options page; the rough preview is the panel's switch.
            bool maxDetail = Mod.Settings?.MaxDetail ?? false;
            float wait = Math.Max(0, Math.Min(30, Mod.Settings?.MaxDetailWait ?? 3));
            bool cropCopy = Mod.Settings?.AlsoSaveCroppedCopy ?? false;
            bool layoutFile = Mod.Settings?.SaveLayoutFiles ?? false;
            bool roughPreview = true;
            try { roughPreview = (payload.GetObject("options") ?? new JsonObject()).GetBool("roughPreview", true); }
            catch (Exception e) { Mod.log.Warn("Capture options unreadable: " + e.Message); }
            var cropObj = CleanCrop(layout.GetObject("crop"), format);
            var crop = new Rect((float)cropObj.GetNumber("x"), (float)cropObj.GetNumber("y"), (float)cropObj.GetNumber("w", 1), (float)cropObj.GetNumber("h", 1));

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
                // Rough preview: the panel shows only the overlays (the game's UI hidden), then the screen is rendered.
                previewPose: roughPreview ? () => SendShutter("preview") : (Action)null,
                previewCrop: crop,
                endPose: () => SendShutter("done"),
                onFile: (gamePath, previewTex) =>
                {
                    var saved = new List<string>();
                    try
                    {
                        // The clean shot is always the full 16:9 frame, even for Thumb: the crop lives in the layout.
                        byte[] png = CaptureRunner.CropTo16x9Png(gamePath, out int width, out int height);
                        string baseName = Storage.ShotBaseName(dir, format, clean, DateTime.Now);

                        // 1. Clean shot, written as .png.tmp then renamed: any Shot_*.png is always complete.
                        Storage.WriteBytesSafely(Storage.PathIn(dir, baseName + ".png"), png);

                        // 2. Rough preview (panel switch, on by default): cropped to the format, overlays drawn.
                        if (previewTex != null)
                        {
                            Storage.WriteBytesSafely(Storage.PathIn(dir, baseName + "_preview.jpg"), previewTex.EncodeToJPG(90));
                            saved.Add("rough preview");
                        }
                        else if (roughPreview) Mod.log.Warn("Rough preview was on but nothing was rendered.");

                        // 3. Cropped copy (Options, off by default): only Thumb differs from the clean shot.
                        if (cropCopy && format == "thumb")
                        {
                            Storage.WriteBytesSafely(Storage.PathIn(dir, baseName + "_crop.png"), CaptureRunner.CropPng(png, crop));
                            saved.Add("cropped copy");
                        }

                        // 4. Layout file (format_version 2; Options, off by default), always last.
                        //    Starts from what the panel sent, so fields we don't know are kept.
                        if (layoutFile)
                        {
                            Storage.WriteTextSafely(Storage.PathIn(dir, baseName + ".json"),
                                MiniJson.Serialize(BuildLayoutFile(layout, format, displayName, baseName + ".png", width, height)));
                            saved.Add("layout file");
                        }

                        // The game's own copy (and its .cid file) would be a duplicate of the clean shot.
                        // Only the exact file matched for this capture, in the game's Screenshots folder.
                        if (!(Mod.Settings?.KeepGameCopy ?? false)) Storage.DeleteGameCopy(gamePath);

                        Mod.log.Info($"Captured {baseName} ({width}x{height}) from {Path.GetFileName(gamePath)}");
                        Mod.log.Info("Also saved: " + (saved.Count > 0 ? string.Join(", ", saved) : "nothing else"));
                        SetMessage($"Saved {baseName} ({width} × {height})" + (saved.Count > 0 ? " + " + string.Join(" + ", saved) : "") + (maxDetail ? " · " + detailInfo : ""), "ok", false);
                    }
                    catch (Exception e)
                    {
                        Mod.log.Error("Saving capture failed: " + e);
                        SetMessage("Couldn't save the capture: " + e.Message, "error", false);
                    }
                    finally
                    {
                        if (previewTex != null) UnityEngine.Object.Destroy(previewTex);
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
            Storage.DropUnsafeImageLayers(layers, "the capture's layout");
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

        // ---------- YouTube preview card ----------

        /// <summary>
        /// Grabs the screen with only the overlays showing (like the rough preview) at the card's size, saves it
        /// as ModsData\Photo Mode Overlay\Card\youtube_card.jpg and tells the panel to show it.
        /// <paramref name="widthText"/> is the card's width in screen pixels, as the panel draws it.
        /// </summary>
        private void OnCardRefresh(string widthText)
        {
            if (CaptureRunner.Instance.Busy) { SetMessage("Wait for the capture to finish, then refresh the card.", "info"); return; }
            if (!int.TryParse(widthText, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out int width) || width <= 0)
                width = 360; // YouTube's home feed size, in real screen pixels
            width = Mathf.Clamp(width, 64, 1280);
            int height = Mathf.Max(1, Mathf.RoundToInt(width * 9f / 16f));

            m_CardBusy = true;
            CaptureRunner.Instance.Grab(
                pose: () => SendShutter("preview"),
                endPose: () => SendShutter("done"),
                width, height,
                onDone: tex =>
                {
                    try
                    {
                        if (tex == null) { SetMessage("Couldn't refresh the preview card. See the log for details.", "error", false); return; }
                        Directory.CreateDirectory(Storage.CardDir);
                        Storage.WriteBytesSafely(Storage.PathIn(Storage.CardDir, Storage.CardFile), tex.EncodeToJPG(92));
                        RegisterHost(kCardHost, Storage.CardDir);
                        m_CardRevision++;
                    }
                    catch (Exception e)
                    {
                        Mod.log.Error("Saving the preview card failed: " + e);
                        SetMessage("Couldn't refresh the preview card: " + e.Message, "error", false);
                    }
                    finally
                    {
                        if (tex != null) UnityEngine.Object.Destroy(tex);
                        m_CardBusy = false;
                        Publish();
                    }
                });
            Publish(); // shows "Refreshing…"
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

        /// <summary><paramref name="file"/>: the preset's file name, as loaded (its name may differ).</summary>
        private void OnDeletePreset(string file)
        {
            if (m_Locations == null) return;
            var preset = m_Presets.FirstOrDefault(p => string.Equals(p.GetString(Storage.PresetFileKey), file, StringComparison.OrdinalIgnoreCase));
            string name = preset?.GetString("preset") ?? Path.GetFileNameWithoutExtension(file ?? "");
            try
            {
                Storage.DeletePreset(m_Locations, file);
                m_Presets = Storage.LoadPresets(m_Locations);
                SetMessage($"Preset \"{name}\" deleted.", "ok");
            }
            catch (Exception e)
            {
                m_Presets = Storage.LoadPresets(m_Locations);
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

        // The game hides (and may lock) the cursor while its UI is hidden. Keep it visible then:
        // always while PMO's pill shows (so it can be clicked), and with the pill hidden too unless
        // "Hide cursor when all UI is hidden" is on in Options.
        private string m_CursorRequest = "release";
        private bool m_ForceCursor;
        private bool m_SavedHideCursor;
        private CursorLockMode m_SavedLockMode;
        private bool m_CursorFailed;

        /// <summary>"show": the pill shows while the game's UI is hidden; "restore": the pill is hidden
        /// too; "release": the game's UI is back (or photo mode was left), so stop.</summary>
        private void OnCursor(string mode)
        {
            m_CursorRequest = mode;
            UpdateCursor();
        }

        /// <summary>Runs every frame too, so the option takes effect at once and the cursor stays
        /// visible if the game hides it again.</summary>
        private void UpdateCursor()
        {
            bool hideWhenAllHidden = Mod.Settings?.HideCursorWhenAllHidden ?? false;
            bool want = m_CursorRequest == "show" || (m_CursorRequest == "restore" && !hideWhenAllHidden);
            try
            {
                var input = InputManager.instance;
                if (input == null) return;
                if (want && !m_ForceCursor)
                {
                    m_SavedHideCursor = input.hideCursor;
                    m_SavedLockMode = input.cursorLockMode;
                    m_ForceCursor = true;
                }
                else if (!want && m_ForceCursor)
                {
                    // Give back the game's hidden cursor while its UI is still hidden; once the UI is
                    // back ("release") the game manages the cursor itself.
                    if (m_CursorRequest == "restore")
                    {
                        input.hideCursor = m_SavedHideCursor;
                        input.cursorLockMode = m_SavedLockMode;
                    }
                    m_ForceCursor = false;
                }
            }
            catch (Exception e) { Mod.log.Warn("Couldn't change the cursor: " + e.Message); }
            ApplyCursor();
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
            UpdateCursor(); // every frame: the option may change, and the game may hide the cursor again
            if (Storage.ConsumeLocationsChanged()) Refresh(); // folders changed in Options
            if (UnityEngine.Time.realtimeSinceStartup >= m_NextKeysCheck)
            {
                // A hotkey rebound in Options: update the pill's tooltips.
                m_NextKeysCheck = UnityEngine.Time.realtimeSinceStartup + 1f;
                // Same for a change of resolution (the preview card's size depends on it).
                if (KeysText() != m_KeysText || Screen.width != m_PublishedScreenW || AskModShot() != m_PublishedAskModShot) Publish();
            }
            // While PMO is on in photo mode: a new reference image from ModShot shows without leaving the game.
            if (m_HotkeysActive && !CaptureRunner.Instance.Busy && UnityEngine.Time.realtimeSinceStartup >= m_NextRefCheck)
            {
                m_NextRefCheck = UnityEngine.Time.realtimeSinceStartup + 1f;
                if (CheckReference(false)) Publish();
            }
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
        /// Lets the panel show files from a folder as coui://&lt;host&gt;/&lt;file&gt; (the Images folder, the preview card).
        /// Called through reflection so a change to the game's UI API can't stop the mod loading;
        /// if it fails, images show as named placeholders instead.
        /// </summary>
        private void RegisterHost(string host, string dir)
        {
            m_RegisteredHosts.TryGetValue(host, out string registered);
            if (string.Equals(registered, dir, StringComparison.OrdinalIgnoreCase)) return;
            try
            {
                var managerType = AppDomain.CurrentDomain.GetAssemblies()
                    .Select(a => a.GetType("Colossal.UI.UIManager", false))
                    .FirstOrDefault(t => t != null);
                var uiSystem = managerType?.GetProperty("defaultUISystem", BindingFlags.Public | BindingFlags.Static)?.GetValue(null);
                if (uiSystem == null) { Mod.log.Warn("UI system not found; images will show as placeholders."); return; }

                var methods = uiSystem.GetType().GetMethods(BindingFlags.Public | BindingFlags.Instance);
                if (registered != null)
                {
                    var remove = methods.FirstOrDefault(m => m.Name == "RemoveHostLocation" && m.GetParameters().Length == 1);
                    remove?.Invoke(uiSystem, new object[] { host });
                }
                var add = methods.FirstOrDefault(m =>
                {
                    var p = m.GetParameters();
                    return m.Name == "AddHostLocation" && p.Length >= 2 && p[0].ParameterType == typeof(string) && p[1].ParameterType == typeof(string);
                });
                if (add == null) { Mod.log.Warn("AddHostLocation not found; images will show as placeholders."); return; }

                var ps = add.GetParameters();
                var args = new object[ps.Length];
                args[0] = host;
                args[1] = dir;
                for (int i = 2; i < ps.Length; i++)
                    args[i] = ps[i].HasDefaultValue ? ps[i].DefaultValue
                        : ps[i].ParameterType.IsValueType ? Activator.CreateInstance(ps[i].ParameterType) : null;
                add.Invoke(uiSystem, args);
                m_RegisteredHosts[host] = dir;
                Mod.log.Info("Folder registered for the UI as " + host + ": " + dir);
            }
            catch (Exception e)
            {
                Mod.log.Warn("Couldn't register " + dir + " for the UI: " + e.Message);
            }
        }
    }
}
