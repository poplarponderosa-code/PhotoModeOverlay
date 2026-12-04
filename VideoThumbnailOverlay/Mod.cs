using System;
using Colossal.IO.AssetDatabase;
using Colossal.Logging;
using Game;
using Game.Modding;
using Game.SceneFlow;

namespace VideoThumbnailOverlay
{
    public class Mod : IMod
    {
        public static ILog log = LogManager.GetLogger($"{nameof(VideoThumbnailOverlay)}.{nameof(Mod)}").SetShowsErrorsInUI(false);

        /// <summary>Options page (folders, capture, hotkeys). Null if it couldn't be set up.</summary>
        public static OverlaySettings Settings { get; private set; }

        public void OnLoad(UpdateSystem updateSystem)
        {
            var v = typeof(Mod).Assembly.GetName().Version;
            if (v != null) Storage.AppVersion = $"{v.Major}.{v.Minor}.{v.Build}";
            log.Info($"Video Thumbnail Overlay {Storage.AppVersion} loading");

            // Options page (folders, capture, hotkeys). If this fails, the panel falls back to its own key handling.
            try
            {
                var settings = new OverlaySettings(this);
                settings.RegisterInOptionsUI();
                GameManager.instance.localizationManager.AddSource("en-US", new LocaleEN(settings));
                settings.RegisterKeyBindings();
                AssetDatabase.global.LoadSettings(nameof(VideoThumbnailOverlay), settings, new OverlaySettings(this));
                settings.MarkReady(); // folder boxes start working only after the saved settings have loaded (locations.json is the record)
                settings.InitActions();
                Settings = settings;
                log.Info("Hotkeys registered in Options");
            }
            catch (Exception e)
            {
                log.Error("Couldn't register hotkeys in Options; using panel keys instead: " + e);
            }

            updateSystem.UpdateAt<OverlayUISystem>(SystemUpdatePhase.UIUpdate);
        }

        public void OnDispose()
        {
            try { Settings?.UnregisterInOptionsUI(); } catch { /* shutting down */ }
            Settings = null;
            log.Info("Video Thumbnail Overlay unloaded");
        }
    }
}
