using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// Capture uses the game's own photo mode picture, which already leaves out every bit of UI
    /// (0.1.x rendered the camera directly, and the game draws its UI as part of that camera).
    ///
    /// Sequence: optional max detail → wait → ask the panel to press the game's "take picture"
    /// button → watch the game's Screenshots folder for the new file → hand it back for cropping
    /// and saving → always restore detail.
    /// </summary>
    public sealed class CaptureRunner : MonoBehaviour
    {
        private static CaptureRunner s_Instance;
        private const float kTimeoutSeconds = 20f;

        public static CaptureRunner Instance
        {
            get
            {
                if (s_Instance == null)
                {
                    var go = new GameObject("VideoThumbnailOverlay.Capture");
                    DontDestroyOnLoad(go);
                    s_Instance = go.AddComponent<CaptureRunner>();
                }
                return s_Instance;
            }
        }

        public bool Busy { get; private set; }
        private string m_CancelReason;

        /// <summary>Stops a capture that is waiting for the game's file (e.g. the button wasn't found).</summary>
        public void Cancel(string reason) { if (Busy) m_CancelReason = reason; }

        /// <param name="finalPose">If not null: after the game's picture, ask the panel to show only the
        /// text and images (no guides or panels), then render the screen for the finished image.</param>
        /// <param name="endPose">Puts the panel back after the finished image.</param>
        public void Capture(string gameShotsDir, Func<Action> prepare, float waitSeconds, Action pressShutter,
            Action finalPose, Action endPose, Action<string, Texture2D> onFile, Action<string> onFailed)
        {
            if (Busy) { onFailed("A capture is already running."); return; }
            Busy = true;
            m_CancelReason = null;
            StartCoroutine(Run(gameShotsDir, prepare, waitSeconds, pressShutter, finalPose, endPose, onFile, onFailed));
        }

        private IEnumerator Run(string dir, Func<Action> prepare, float waitSeconds, Action pressShutter,
            Action finalPose, Action endPose, Action<string, Texture2D> onFile, Action<string> onFailed)
        {
            Action undo = null;
            string found = null;
            string error = null;
            Texture2D finalTex = null;
            try
            {
                try { undo = prepare?.Invoke(); }
                catch (Exception e) { Mod.log.Warn("Capture preparation failed: " + e.Message); }

                if (undo != null && waitSeconds > 0f)
                    yield return new WaitForSecondsRealtime(waitSeconds);

                HashSet<string> before = Snapshot(dir);
                pressShutter();
                Mod.log.Info("Waiting for the game's screenshot in " + dir);

                long lastSize = -1;
                string lastCandidate = null;
                float waited = 0f;
                while (waited < kTimeoutSeconds && m_CancelReason == null)
                {
                    yield return new WaitForSecondsRealtime(0.25f);
                    waited += 0.25f;
                    string candidate = NewestNewFile(dir, before);
                    if (candidate == null) continue;
                    long size = SizeOf(candidate);
                    // Wait until the file stops growing and the game has let go of it.
                    if (candidate == lastCandidate && size > 0 && size == lastSize && CanOpen(candidate))
                    {
                        found = candidate;
                        break;
                    }
                    lastCandidate = candidate;
                    lastSize = size;
                }

                if (found == null)
                    error = m_CancelReason ?? $"The game's screenshot didn't appear in {dir} within {kTimeoutSeconds:0} seconds.";

                // Finished image: the screen with only our text and images showing.
                if (found != null && finalPose != null)
                {
                    finalPose();
                    yield return new WaitForSecondsRealtime(0.4f); // let the panel redraw
                    yield return new WaitForEndOfFrame();
                    try { finalTex = RenderScreen(); }
                    catch (Exception e) { Mod.log.Error("Finished image failed: " + e); }
                    try { endPose?.Invoke(); } catch (Exception e) { Mod.log.Warn("Restoring the panel failed: " + e.Message); }
                }
            }
            finally
            {
                undo?.Invoke(); // always put detail back
                Busy = false;
            }

            if (found != null) onFile(found, finalTex);
            else
            {
                try { endPose?.Invoke(); } catch { /* best effort */ }
                onFailed(error);
            }
        }

        private static readonly string[] kExtensions = { ".png", ".jpg", ".jpeg" };

        private static IEnumerable<string> Images(string dir) =>
            Directory.Exists(dir)
                ? Directory.GetFiles(dir).Where(f => kExtensions.Contains(Path.GetExtension(f).ToLowerInvariant()))
                : Enumerable.Empty<string>();

        private static HashSet<string> Snapshot(string dir)
        {
            try { return new HashSet<string>(Images(dir), StringComparer.OrdinalIgnoreCase); }
            catch (Exception e) { Mod.log.Warn("Couldn't list " + dir + ": " + e.Message); return new HashSet<string>(StringComparer.OrdinalIgnoreCase); }
        }

        private static string NewestNewFile(string dir, HashSet<string> before)
        {
            try
            {
                return Images(dir)
                    .Where(f => !before.Contains(f) && !Path.GetFileName(f).StartsWith(Storage.CapturePrefix, StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(f => File.GetLastWriteTimeUtc(f))
                    .FirstOrDefault();
            }
            catch { return null; }
        }

        private static long SizeOf(string path)
        {
            try { return new FileInfo(path).Length; } catch { return -1; }
        }

        private static bool CanOpen(string path)
        {
            try { using (File.Open(path, FileMode.Open, FileAccess.Read, FileShare.None)) return true; }
            catch { return false; }
        }

        private static Camera FindGameCamera()
        {
            var cam = Camera.main;
            if (cam != null && cam.isActiveAndEnabled) return cam;
            Camera best = null;
            foreach (var c in Camera.allCameras)
            {
                if (!c.isActiveAndEnabled || c.targetTexture != null) continue;
                if (best == null || c.depth > best.depth) best = c;
            }
            return best;
        }

        /// <summary>
        /// Renders the game camera, which also draws the game's UI (and so our text and images),
        /// at screen size, cropped to the centred 16:9 frame. Used for the finished image.
        /// </summary>
        private static Texture2D RenderScreen()
        {
            var cam = FindGameCamera();
            if (cam == null) throw new InvalidOperationException("Couldn't find the game camera.");
            int sw = Screen.width, sh = Screen.height;
            RectInt frame = Frame16x9(sw, sh);
            var rt = RenderTexture.GetTemporary(sw, sh, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var previousTarget = cam.targetTexture;
            var previousActive = RenderTexture.active;
            try
            {
                cam.targetTexture = rt;
                cam.Render();
                RenderTexture.active = rt;
                var tex = new Texture2D(frame.width, frame.height, TextureFormat.RGB24, false);
                tex.ReadPixels(new Rect(frame.x, frame.y, frame.width, frame.height), 0, 0);
                tex.Apply();
                return tex;
            }
            finally
            {
                cam.targetTexture = previousTarget;
                RenderTexture.active = previousActive;
                RenderTexture.ReleaseTemporary(rt);
            }
        }

        /// <summary>The centred 16:9 rectangle inside an image of this size.</summary>
        public static RectInt Frame16x9(int w, int h)
        {
            int fw = w, fh = h;
            if (w * 9 > h * 16) fw = Mathf.RoundToInt(h * 16f / 9f);
            else if (w * 9 < h * 16) fh = Mathf.RoundToInt(w * 9f / 16f);
            return new RectInt((w - fw) / 2, (h - fh) / 2, fw, fh);
        }

        /// <summary>
        /// Reads the game's screenshot and returns PNG bytes cropped to the centred 16:9 frame.
        /// A PNG that is already 16:9 is used byte-for-byte.
        /// </summary>
        public static byte[] CropTo16x9Png(string path, out int width, out int height)
        {
            byte[] bytes = File.ReadAllBytes(path);
            var src = new Texture2D(2, 2, TextureFormat.RGBA32, false);
            try
            {
                if (!src.LoadImage(bytes)) throw new IOException("The game's screenshot couldn't be read.");
                RectInt f = Frame16x9(src.width, src.height);
                width = f.width;
                height = f.height;
                bool isPng = Path.GetExtension(path).Equals(".png", StringComparison.OrdinalIgnoreCase);
                if (isPng && f.width == src.width && f.height == src.height) return bytes;

                var cropped = new Texture2D(f.width, f.height, TextureFormat.RGB24, false);
                try
                {
                    cropped.SetPixels(src.GetPixels(f.x, f.y, f.width, f.height));
                    cropped.Apply();
                    return cropped.EncodeToPNG();
                }
                finally { Destroy(cropped); }
            }
            finally { Destroy(src); }
        }
    }
}
