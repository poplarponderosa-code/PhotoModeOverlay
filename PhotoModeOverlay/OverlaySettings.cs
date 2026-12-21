using System;
using System.Collections.Generic;
using System.Linq;
using Colossal;
using Colossal.IO.AssetDatabase;
using Game.Input;
using Game.Modding;
using Game.Settings;
using Game.UI;

namespace PhotoModeOverlay
{
    /// <summary>
    /// Options → Photo Mode Overlay: folders, capture options and rebindable hotkeys.
    /// Based on the keybinding example in the official mod template.
    /// The hotkeys only work while the Photo Mode Overlay panel is open in photo mode.
    /// </summary>
    [FileLocation(nameof(PhotoModeOverlay))]
    [SettingsUIGroupOrder(kFoldersGroup, kCaptureGroup, kPhotoModeGroup, kBackupGroup, kKeysGroup)]
    [SettingsUIShowGroupName(kFoldersGroup, kCaptureGroup, kPhotoModeGroup, kBackupGroup, kKeysGroup)]
    [SettingsUIKeyboardAction(kCapture, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    [SettingsUIKeyboardAction(kHidePanel, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    [SettingsUIKeyboardAction(kGuides, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    [SettingsUIKeyboardAction(kCollapse, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    [SettingsUIKeyboardAction(kFormat, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    public class OverlaySettings : ModSetting
    {
        public const string kSection = "Main";
        public const string kFoldersGroup = "Folders";
        public const string kCaptureGroup = "Capture";
        public const string kPhotoModeGroup = "PhotoMode";
        public const string kBackupGroup = "Backup";
        public const string kKeysGroup = "Hotkeys";
        public const string kUsage = "PhotoModeOverlay";

        public const string kCapture = "PMO_Capture";
        public const string kHidePanel = "PMO_HidePanel";
        public const string kGuides = "PMO_Guides";
        public const string kCollapse = "PMO_Collapse";
        public const string kFormat = "PMO_Format";

        /// <summary>Each action and the name the panel knows it by.</summary>
        public static readonly (string action, string name)[] kHotkeys =
        {
            (kCapture, "capture"), (kHidePanel, "hidePanel"), (kGuides, "guides"), (kCollapse, "collapse"), (kFormat, "format"),
        };

        // Plain fields (not properties) so they don't show up as options.
        private bool m_KeysRegistered;
        private bool m_Ready; // false while the saved settings are loading
        private string m_TypedShots, m_TypedData;
        private readonly Dictionary<string, ProxyAction> m_Actions = new Dictionary<string, ProxyAction>();

        // ModSetting doesn't call SetDefaults itself: without this, the defaults instance given to
        // LoadSettings has 0 for every value, and unchanged settings load as 0.
        public OverlaySettings(IMod mod) : base(mod) { SetDefaults(); }

        public bool AreKeysRegistered() => m_KeysRegistered;

        // ---------- Folders (stored in the shared locations.json, not in the game's settings) ----------

        [SettingsUITextInput]
        [SettingsUISection(kSection, kFoldersGroup)]
        public string ScreenshotsFolder
        {
            get => m_TypedShots ?? Storage.ToDisplayPath(Storage.CurrentScreenshotsDir());
            set
            {
                if (!m_Ready) return; // ignore the copy saved in the game's settings file
                m_TypedShots = value;
                if (Storage.TrySetFolder(true, value)) m_TypedShots = null;
            }
        }

        [SettingsUIButton]
        [SettingsUISection(kSection, kFoldersGroup)]
        public bool OpenScreenshotsFolder { set => Storage.OpenInExplorer(Storage.CurrentScreenshotsDir()); }

        [SettingsUITextInput]
        [SettingsUISection(kSection, kFoldersGroup)]
        public string DataFolder
        {
            get => m_TypedData ?? Storage.ToDisplayPath(Storage.CurrentDataDir());
            set
            {
                if (!m_Ready) return;
                m_TypedData = value;
                if (Storage.TrySetFolder(false, value)) m_TypedData = null;
            }
        }

        [SettingsUIButton]
        [SettingsUISection(kSection, kFoldersGroup)]
        public bool OpenDataFolder { set => Storage.OpenInExplorer(Storage.CurrentDataDir()); }

        [SettingsUIButton]
        [SettingsUIConfirmation]
        [SettingsUISection(kSection, kFoldersGroup)]
        public bool ResetFolders
        {
            set
            {
                m_TypedShots = m_TypedData = null;
                Storage.ResetFolders();
            }
        }

        // ---------- Capture ----------

        [SettingsUISection(kSection, kCaptureGroup)]
        public bool KeepGameCopy { get; set; }

        [SettingsUISection(kSection, kCaptureGroup)]
        public bool AlsoSaveCroppedCopy { get; set; }

        /// <summary>Off by default: the .json layout file is only useful to people who also use ModShot.</summary>
        [SettingsUISection(kSection, kCaptureGroup)]
        public bool SaveLayoutFiles { get; set; }

        /// <summary>The panel's "Do you use ModShot?" has been answered. Saved, but not shown as an option.</summary>
        [SettingsUIHidden]
        public bool ModShotAnswered { get; set; }

        /// <summary>Ask once, unless layout files were already turned on here in Options.</summary>
        public bool ShouldAskModShot() => !ModShotAnswered && !SaveLayoutFiles;

        public void AnswerModShot(bool usesModShot)
        {
            SaveLayoutFiles = usesModShot;
            ModShotAnswered = true;
            ApplyAndSave();
        }

        [SettingsUISection(kSection, kCaptureGroup)]
        public bool MaxDetail { get; set; }

        [SettingsUISlider(min = 1, max = 10, step = 1, unit = Unit.kInteger)]
        [SettingsUIHideByCondition(typeof(OverlaySettings), nameof(IsMaxDetailOff))]
        [SettingsUISection(kSection, kCaptureGroup)]
        public int MaxDetailWait { get; set; }

        public bool IsMaxDetailOff() => !MaxDetail;

        // ---------- Photo mode ----------

        [SettingsUISection(kSection, kPhotoModeGroup)]
        public bool HideCursorWhenAllHidden { get; set; }

        // ---------- Back up / Restore ----------

        [SettingsUIButton]
        [SettingsUISection(kSection, kBackupGroup)]
        public bool BackUp { set => Backup.CreateFromOptions(); }

        [SettingsUIButton]
        [SettingsUIConfirmation]
        [SettingsUISection(kSection, kBackupGroup)]
        public bool Restore { set => Backup.RestoreFromOptions(); }

        // ---------- Hotkeys ----------

        [SettingsUIKeyboardBinding(BindingKeyboard.S, kCapture, ctrl: true, shift: true)]
        [SettingsUISection(kSection, kKeysGroup)]
        public ProxyBinding CaptureBinding { get; set; }

        [SettingsUIKeyboardBinding(BindingKeyboard.H, kHidePanel, ctrl: true, shift: true)]
        [SettingsUISection(kSection, kKeysGroup)]
        public ProxyBinding HidePanelBinding { get; set; }

        [SettingsUIKeyboardBinding(BindingKeyboard.G, kGuides, ctrl: true, shift: true)]
        [SettingsUISection(kSection, kKeysGroup)]
        public ProxyBinding GuidesBinding { get; set; }

        [SettingsUIKeyboardBinding(BindingKeyboard.P, kCollapse, ctrl: true, shift: true)]
        [SettingsUISection(kSection, kKeysGroup)]
        public ProxyBinding CollapseBinding { get; set; }

        [SettingsUIKeyboardBinding(BindingKeyboard.F, kFormat, ctrl: true, shift: true)]
        [SettingsUISection(kSection, kKeysGroup)]
        public ProxyBinding FormatBinding { get; set; }

        [SettingsUIButton]
        [SettingsUISection(kSection, kKeysGroup)]
        public bool ResetBindings
        {
            set
            {
                Mod.log.Info("Hotkeys reset to defaults");
                ResetKeyBindings();
            }
        }

        public override void SetDefaults()
        {
            KeepGameCopy = false;
            AlsoSaveCroppedCopy = false;
            SaveLayoutFiles = false;
            ModShotAnswered = false;
            MaxDetail = false;
            MaxDetailWait = 3;
            HideCursorWhenAllHidden = false;
        }

        /// <summary>Call after the saved settings have loaded.</summary>
        public void MarkReady() => m_Ready = true;

        /// <summary>Looks up the actions once the bindings are registered.</summary>
        public void InitActions()
        {
            foreach (var (name, _) in kHotkeys)
            {
                var action = GetAction(name);
                action.shouldBeEnabled = false;
                m_Actions[name] = action;
            }
            m_KeysRegistered = true;
        }

        public void SetActionsEnabled(bool enabled)
        {
            foreach (var a in m_Actions.Values)
            {
                try { a.shouldBeEnabled = enabled; }
                catch (Exception e) { Mod.log.Warn("Couldn't change hotkey state: " + e.Message); }
            }
        }

        /// <summary>The key currently bound to an action, e.g. "Ctrl+Shift+S" ("" if none or unknown).</summary>
        public string KeyText(string action)
        {
            try
            {
                if (!m_Actions.TryGetValue(action, out var a)) return "";
                foreach (var b in a.bindings)
                    if (b.isKeyboard && !string.IsNullOrEmpty(b.path)) return Describe(b);
            }
            catch (Exception e) { Mod.log.Warn("Couldn't read a hotkey: " + e.Message); }
            return "";
        }

        private static readonly string[] kModifierOrder = { "Ctrl", "Shift", "Alt" };

        private static string Describe(ProxyBinding b)
        {
            var mods = (b.modifiers ?? new List<ProxyModifier>()).Select(m => KeyName(m.m_Path)).Where(n => n.Length > 0).Distinct()
                .OrderBy(n => Array.IndexOf(kModifierOrder, n) < 0 ? 99 : Array.IndexOf(kModifierOrder, n)).ToList();
            mods.Add(KeyName(b.path));
            return string.Join("+", mods.Where(n => n.Length > 0));
        }

        /// <summary>"&lt;Keyboard&gt;/leftCtrl" → "Ctrl", "&lt;Keyboard&gt;/s" → "S", "&lt;Keyboard&gt;/f5" → "F5".</summary>
        private static string KeyName(string path)
        {
            if (string.IsNullOrEmpty(path)) return "";
            string n = path.Substring(path.LastIndexOf('/') + 1);
            string lower = n.ToLowerInvariant();
            if (lower.EndsWith("ctrl")) return "Ctrl";
            if (lower.EndsWith("shift")) return "Shift";
            if (lower.EndsWith("alt")) return "Alt";
            if (n.Length == 0) return "";
            return char.ToUpperInvariant(n[0]) + n.Substring(1);
        }

        /// <summary>Returns the panel's name for the hotkey pressed this frame ("capture", "format", …), or null.</summary>
        public string PollPressed()
        {
            try
            {
                foreach (var (action, name) in kHotkeys)
                    if (m_Actions.TryGetValue(action, out var a) && a.WasPerformedThisFrame()) return name;
            }
            catch (Exception e)
            {
                Mod.log.Warn("Hotkey check failed, falling back to panel keys: " + e.Message);
                m_KeysRegistered = false;
            }
            return null;
        }
    }

    public class LocaleEN : IDictionarySource
    {
        private readonly OverlaySettings m_Settings;
        public LocaleEN(OverlaySettings settings) { m_Settings = settings; }

        public IEnumerable<KeyValuePair<string, string>> ReadEntries(IList<IDictionaryEntryError> errors, Dictionary<string, int> indexCounts)
        {
            var s = m_Settings;
            return new Dictionary<string, string>
            {
                { s.GetSettingsLocaleID(), "Photo Mode Overlay" },
                { s.GetOptionTabLocaleID(OverlaySettings.kSection), "Main" },

                { s.GetOptionGroupLocaleID(OverlaySettings.kFoldersGroup), "Folders" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.ScreenshotsFolder)), "Screenshots folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.ScreenshotsFolder)), "Where captures (Shot_… files) are saved. Paste a folder that exists; it's saved as soon as it's valid. ~ means your user folder. ModShot uses the same folder." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.OpenScreenshotsFolder)), "Open screenshots folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.OpenScreenshotsFolder)), "Open the screenshots folder in File Explorer." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.DataFolder)), "Data folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.DataFolder)), "Holds the Presets and Images folders. Paste a folder that exists; it's saved as soon as it's valid. ~ means your user folder. ModShot uses the same folder." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.OpenDataFolder)), "Open data folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.OpenDataFolder)), "Open the data folder (Presets and Images) in File Explorer." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.ResetFolders)), "Reset folders" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.ResetFolders)), "Go back to the game's Screenshots folder and Documents\\Photo Mode Overlay." },
                { s.GetOptionWarningLocaleID(nameof(OverlaySettings.ResetFolders)), "Reset both folders to the defaults?" },

                { s.GetOptionGroupLocaleID(OverlaySettings.kCaptureGroup), "Capture" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.KeepGameCopy)), "Keep the game's own copy" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.KeepGameCopy)), "Captures use the game's photo mode picture. When this is off, the game's file (and its .cid file) is removed after it's been saved as Shot_…, so there's no duplicate." },

                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.AlsoSaveCroppedCopy)), "Also save cropped copy" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.AlsoSaveCroppedCopy)), "For Thumb shots, also save the clean picture cropped to the square (…_crop.png), for use without ModShot. Preview and YouTube shots are already the whole frame." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.SaveLayoutFiles)), "Save layout files (for ModShot)" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.SaveLayoutFiles)), "Save a layout file (.json) next to each shot, with its crop, text and images, so you can finish it in ModShot. Leave this off if you don't use ModShot." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.MaxDetail)), "Max detail" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.MaxDetail)), "Like \"Disable LOD models\" in developer mode, for the capture only: before each capture, raise the level of detail so distant buildings and trees use their full models instead of their LOD models, wait for them to load, then put it back afterwards." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.MaxDetailWait)), "Max detail wait (seconds)" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.MaxDetailWait)), "How long to wait after raising the detail, so the detailed models can load." },

                { s.GetOptionGroupLocaleID(OverlaySettings.kPhotoModeGroup), "Photo mode" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.HideCursorWhenAllHidden)), "Hide cursor when all UI is hidden" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.HideCursorWhenAllHidden)), "When photo mode's UI and Photo Mode Overlay's pill are both hidden, the cursor stays visible unless this is on. While the pill shows, the cursor always stays visible so it can be clicked." },

                { s.GetOptionGroupLocaleID(OverlaySettings.kBackupGroup), "Back up / Restore" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.BackUp)), "Back up" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.BackUp)), "Pack the Presets and Images folders and Photo Mode Overlay's own settings into PMO_Backup_<date>.zip in the data folder, then show it in File Explorer." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.Restore)), "Restore" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.Restore)), "Restore from the newest PMO_Backup_… file in the data folder (copy a backup there first). Presets and images with the same names are replaced; others are kept." },
                { s.GetOptionWarningLocaleID(nameof(OverlaySettings.Restore)), "Restore from the newest backup in the data folder? Presets, images and panel settings with the same names are replaced." },

                { s.GetOptionGroupLocaleID(OverlaySettings.kKeysGroup), "Hotkeys (work in photo mode while Photo Mode Overlay is on)" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.CaptureBinding)), "Capture" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.CaptureBinding)), "Take a picture: saves the clean shot, and any extras that are turned on." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.HidePanelBinding)), "Hide / show panel" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.HidePanelBinding)), "Hide the panel and pill to see the whole frame. The overlays stay." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.GuidesBinding)), "Overlays on / off" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.GuidesBinding)), "Show or hide all overlays at once (the pill's overlay button). Each overlay's own switch is kept." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.CollapseBinding)), "Open / shrink panel" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.CollapseBinding)), "Open the full panel, or shrink it to the pill (the pill's arrow button)." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.FormatBinding)), "Next format" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.FormatBinding)), "Switch to the next format: Thumb 1:1, Preview 16:9, YouTube 16:9 (the pill's format button)." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.ResetBindings)), "Reset hotkeys" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.ResetBindings)), "Put the hotkeys back to Ctrl+Shift+S, H, G, P and F." },

                { s.GetBindingKeyLocaleID(OverlaySettings.kCapture), "Capture" },
                { s.GetBindingKeyLocaleID(OverlaySettings.kHidePanel), "Hide / show panel" },
                { s.GetBindingKeyLocaleID(OverlaySettings.kGuides), "Overlays on / off" },
                { s.GetBindingKeyLocaleID(OverlaySettings.kCollapse), "Open / shrink panel" },
                { s.GetBindingKeyLocaleID(OverlaySettings.kFormat), "Next format" },
                { s.GetBindingMapLocaleID(), "Photo Mode Overlay" },
            };
        }

        public void Unload() { }
    }
}
