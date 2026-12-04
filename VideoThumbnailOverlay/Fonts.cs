using System;
using System.Collections.Generic;
using Microsoft.Win32;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// Lists installed Windows fonts by name (from the registry) so the layout can record
    /// the real family and style. The mod never draws these fonts; ModShot does.
    /// </summary>
    public static class Fonts
    {
        private static List<string> s_Cache;

        public static List<string> InstalledFaces()
        {
            if (s_Cache != null) return s_Cache;
            var set = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
            Read(Registry.LocalMachine, set);
            Read(Registry.CurrentUser, set);
            s_Cache = new List<string>(set);
            return s_Cache;
        }

        private static void Read(RegistryKey root, SortedSet<string> set)
        {
            try
            {
                using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts");
                if (key == null) return;
                foreach (var raw in key.GetValueNames())
                {
                    // "Arial Black (TrueType)", "Cambria & Cambria Math (TrueType)"
                    string name = raw;
                    int paren = name.LastIndexOf(" (", StringComparison.Ordinal);
                    if (paren > 0) name = name.Substring(0, paren);
                    foreach (var part in name.Split('&'))
                    {
                        string face = part.Trim();
                        if (face.Length > 0) set.Add(face);
                    }
                }
            }
            catch (Exception e)
            {
                Mod.log.Warn("Could not list fonts: " + e.Message);
            }
        }
    }
}
