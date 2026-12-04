using System;
using System.Reflection;
using Unity.Entities;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// "Max detail" for a capture: raises the game's level-of-detail factor so distant objects
    /// use their full-detail models, then puts it back afterwards.
    /// Uses reflection (Game.Rendering.RenderingSystem.levelOfDetail) so a game update that renames
    /// it only turns this option off instead of stopping the mod loading.
    /// EXPERIMENTAL: the boost amount may need tuning once we see the values in the log.
    /// </summary>
    public static class DetailBoost
    {
        /// <summary>How far to raise the factor: max(current, 1) × this.</summary>
        public const float Multiplier = 2f;

        /// <summary>Raises detail. Returns an action that restores it, or null if not available.</summary>
        public static Action Apply(World world, out string info)
        {
            info = "";
            try
            {
                Type type = FindType("Game.Rendering.RenderingSystem");
                if (type == null || world == null) { info = "Max detail isn't available in this game version."; return null; }

                object system = world.GetExistingSystemManaged(type);
                if (system == null) { info = "Max detail isn't available right now."; return null; }

                const BindingFlags flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance;
                PropertyInfo prop = type.GetProperty("levelOfDetail", flags);
                FieldInfo field = prop == null ? type.GetField("levelOfDetail", flags) ?? type.GetField("m_LevelOfDetail", flags) : null;
                if ((prop == null || !prop.CanRead || !prop.CanWrite) && field == null)
                {
                    info = "Max detail isn't available in this game version.";
                    Mod.log.Warn("RenderingSystem.levelOfDetail not found");
                    return null;
                }

                float Get() => Convert.ToSingle(prop != null ? prop.GetValue(system) : field.GetValue(system));
                void Set(float v)
                {
                    if (prop != null) prop.SetValue(system, v);
                    else field.SetValue(system, v);
                }

                float original = Get();
                float boosted = Math.Max(original, 1f) * Multiplier;
                Set(boosted);
                Mod.log.Info($"Max detail: levelOfDetail {original} -> {boosted}");
                info = $"Detail raised ({original:0.##} → {boosted:0.##})";

                return () =>
                {
                    try
                    {
                        Set(original);
                        Mod.log.Info($"Max detail: levelOfDetail restored to {original}");
                    }
                    catch (Exception e) { Mod.log.Error("Restoring level of detail failed: " + e); }
                };
            }
            catch (Exception e)
            {
                Mod.log.Warn("Max detail failed: " + e.Message);
                info = "Max detail failed: " + e.Message;
                return null;
            }
        }

        private static Type FindType(string name)
        {
            foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
            {
                var t = asm.GetType(name, false);
                if (t != null) return t;
            }
            return null;
        }
    }
}
