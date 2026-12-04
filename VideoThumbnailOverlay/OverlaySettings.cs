using System;
using System.Collections.Generic;
using Colossal;
using Colossal.IO.AssetDatabase;
using Game.Input;
using Game.Modding;
using Game.Settings;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// Options → Video Thumbnail Overlay: folders, capture options and rebindable hotkeys.
    /// Based on the keybinding example in the official mod template.
    /// The hotkeys only work while the Video Thumbnail panel is open in photo mode.
    /// </summary>
    [FileLocation(nameof(VideoThumbnailOverlay))]
    [SettingsUIGroupOrder(kFoldersGroup, kCaptureGroup, kKeysGroup)]
    [SettingsUIShowGroupName(kFoldersGroup, kCaptureGroup, kKeysGroup)]
    [SettingsUIKeyboardAction(kCapture, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    [SettingsUIKeyboardAction(kHidePanel, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    [SettingsUIKeyboardAction(kGuides, ActionType.Button, usages: new string[] { Usages.kDefaultUsage, kUsage })]
    public class OverlaySettings : ModSetting
    {
        public const string kSection = "Main";
        public const string kFoldersGroup = "Folders";
        public const string kCaptureGroup = "Capture";
        public const string kKeysGroup = "Hotkeys";
        public const string kUsage = "VideoThumbnailOverlay";

        public const string kCapture = "VTO_Capture";
        public const string kHidePanel = "VTO_HidePanel";
        public const string kGuides = "VTO_Guides";

        // Plain fields (not properties) so they don't show up as options.
        private bool m_KeysRegistered;
        private bool m_Ready; // false while the saved settings are loading
        private string m_TypedShots, m_TypedData;
        private readonly Dictionary<string, ProxyAction> m_Actions = new Dictionary<string, ProxyAction>();

        public OverlaySettings(IMod mod) : base(mod) { }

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
        public bool SaveLayoutFile { get; set; } = true;

        [SettingsUISection(kSection, kCaptureGroup)]
        public bool SaveFinishedImage { get; set; }

        [SettingsUISection(kSection, kCaptureGroup)]
        public bool KeepGameCopy { get; set; }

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
            SaveLayoutFile = true;
            SaveFinishedImage = false;
            KeepGameCopy = false;
        }

        /// <summary>Call after the saved settings have loaded.</summary>
        public void MarkReady() => m_Ready = true;

        /// <summary>Looks up the three actions once the bindings are registered.</summary>
        public void InitActions()
        {
            foreach (var name in new[] { kCapture, kHidePanel, kGuides })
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

        /// <summary>Returns "capture", "hidePanel" or "guides" if that key was pressed this frame.</summary>
        public string PollPressed()
        {
            try
            {
                if (m_Actions.TryGetValue(kCapture, out var c) && c.WasPerformedThisFrame()) return "capture";
                if (m_Actions.TryGetValue(kHidePanel, out var p) && p.WasPerformedThisFrame()) return "hidePanel";
                if (m_Actions.TryGetValue(kGuides, out var g) && g.WasPerformedThisFrame()) return "guides";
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
                { s.GetSettingsLocaleID(), "Video Thumbnail Overlay" },
                { s.GetOptionTabLocaleID(OverlaySettings.kSection), "Main" },

                { s.GetOptionGroupLocaleID(OverlaySettings.kFoldersGroup), "Folders" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.ScreenshotsFolder)), "Screenshots folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.ScreenshotsFolder)), "Where captures (YTShot_… files) are saved. Paste a folder that exists; it's saved as soon as it's valid. ~ means your user folder. ModShot uses the same folder." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.OpenScreenshotsFolder)), "Open screenshots folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.OpenScreenshotsFolder)), "Open the screenshots folder in File Explorer." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.DataFolder)), "Data folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.DataFolder)), "Holds the Presets and Images folders. Paste a folder that exists; it's saved as soon as it's valid. ~ means your user folder. ModShot uses the same folder." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.OpenDataFolder)), "Open data folder" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.OpenDataFolder)), "Open the data folder (Presets and Images) in File Explorer." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.ResetFolders)), "Reset folders" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.ResetFolders)), "Go back to the game's Screenshots folder and Documents\\Video Thumbnail Overlay." },
                { s.GetOptionWarningLocaleID(nameof(OverlaySettings.ResetFolders)), "Reset both folders to the defaults?" },

                { s.GetOptionGroupLocaleID(OverlaySettings.kCaptureGroup), "Capture" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.SaveLayoutFile)), "Save layout file for ModShot" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.SaveLayoutFile)), "Also save YTShot_….json describing your text and images. ModShot (a free Windows app) uses it to make the final thumbnail with real Windows fonts. Turn off if you don't use ModShot." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.SaveFinishedImage)), "Save a finished image" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.SaveFinishedImage)), "Also save YTShot_…_final.png with your text and images drawn in, as they look on screen (in the game's font). Useful if you don't use ModShot." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.KeepGameCopy)), "Keep the game's own copy" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.KeepGameCopy)), "Captures use the game's photo mode picture. When this is off, the game's file (and its .cid file) is removed after it's been saved as YTShot_…, so there's no duplicate." },

                { s.GetOptionGroupLocaleID(OverlaySettings.kKeysGroup), "Hotkeys (work while the Video Thumbnail panel is open in photo mode)" },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.CaptureBinding)), "Capture" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.CaptureBinding)), "Save the clean shot and layout file." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.HidePanelBinding)), "Hide / show panel" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.HidePanelBinding)), "Hide the panel to see the whole frame. Text, images and guides stay." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.GuidesBinding)), "Guides on / off" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.GuidesBinding)), "Show or hide the thirds, centre, margin and timestamp guides." },
                { s.GetOptionLabelLocaleID(nameof(OverlaySettings.ResetBindings)), "Reset hotkeys" },
                { s.GetOptionDescLocaleID(nameof(OverlaySettings.ResetBindings)), "Put the hotkeys back to Ctrl+Shift+S, Ctrl+Shift+H and Ctrl+Shift+G." },

                { s.GetBindingKeyLocaleID(OverlaySettings.kCapture), "Capture" },
                { s.GetBindingKeyLocaleID(OverlaySettings.kHidePanel), "Hide / show panel" },
                { s.GetBindingKeyLocaleID(OverlaySettings.kGuides), "Guides on / off" },
                { s.GetBindingMapLocaleID(), "Video Thumbnail Overlay" },
            };
        }

        public void Unload() { }
    }
}
