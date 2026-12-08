using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

namespace PhotoModeOverlay
{
    /// <summary>
    /// Capture uses the game's own photo mode picture, which already leaves out every bit of UI
    /// (0.1.x rendered the camera directly, and the game draws its UI as part of that camera).
    ///
    /// Sequence: optional max detail → wait → ask the panel to press the game's "take picture"
    /// button → watch the game's Screenshots folder for the new file → hand it back for cropping
    /// and saving → always restore detail. Nothing here renders the camera: that would include
    /// the game's UI (and our overlays).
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
                    var go = new GameObject("PhotoModeOverlay.Capture");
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

        /// <param name="previewPose">If not null: after the game's picture, ask the panel to show only the
        /// overlays (the game's UI, our panel and pill hidden), then render the screen for the rough preview.</param>
        /// <param name="previewCrop">The format's crop, as fractions of the 16:9 frame.</param>
        /// <param name="endPose">Puts the panel back after the rough preview, or if the capture fails.</param>
        public void Capture(string gameShotsDir, Func<Action> prepare, float waitSeconds, Action pressShutter,
            Action previewPose, Rect previewCrop, Action endPose, Action<string, Texture2D> onFile, Action<string> onFailed)
        {
            if (Busy) { onFailed("A capture is already running."); return; }
            Busy = true;
            m_CancelReason = null;
            StartCoroutine(Run(gameShotsDir, prepare, waitSeconds, pressShutter, previewPose, previewCrop, endPose, onFile, onFailed));
        }

        private IEnumerator Run(string dir, Func<Action> prepare, float waitSeconds, Action pressShutter,
            Action previewPose, Rect previewCrop, Action endPose, Action<string, Texture2D> onFile, Action<string> onFailed)
        {
            Action undo = null;
            string found = null;
            string error = null;
            Texture2D preview = null;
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

                // Rough preview: the screen with only the overlays showing, cropped to the format.
                if (found != null && previewPose != null)
                {
                    previewPose();
                    yield return new WaitForSecondsRealtime(kPoseSeconds); // let the panel redraw and the game's UI fade out
                    yield return new WaitForEndOfFrame();
                    try { preview = RenderPreview(previewCrop, PreviewMaxWidth, PreviewMaxHeight); }
                    catch (Exception e) { Mod.log.Error("Rough preview failed: " + e); }
                    try { endPose?.Invoke(); } catch (Exception e) { Mod.log.Warn("Restoring the panel failed: " + e.Message); }
                }
            }
            finally
            {
                undo?.Invoke(); // always put detail back
                Busy = false;
            }

            if (found != null) onFile(found, preview);
            else
            {
                try { endPose?.Invoke(); } catch { /* best effort */ }
                onFailed(error);
            }
        }

        /// <summary>
        /// YouTube preview card: ask the panel to show only the overlays (the game's UI, our panel and pill
        /// hidden), render the screen at <paramref name="width"/> × <paramref name="height"/>, then put the panel back.
        /// Nothing is saved here; <paramref name="onDone"/> gets the texture (null if it failed) and owns it.
        /// </summary>
        public void Grab(Action pose, Action endPose, int width, int height, Action<Texture2D> onDone)
        {
            if (Busy) { onDone(null); return; }
            Busy = true;
            StartCoroutine(RunGrab(pose, endPose, width, height, onDone));
        }

        private IEnumerator RunGrab(Action pose, Action endPose, int width, int height, Action<Texture2D> onDone)
        {
            Texture2D tex = null;
            try
            {
                pose();
                yield return new WaitForSecondsRealtime(kPoseSeconds);
                yield return new WaitForEndOfFrame();
                try { tex = RenderPreview(new Rect(0, 0, 1, 1), width, height); }
                catch (Exception e) { Mod.log.Error("Preview card grab failed: " + e); }
            }
            finally
            {
                try { endPose?.Invoke(); } catch (Exception e) { Mod.log.Warn("Restoring the panel failed: " + e.Message); }
                Busy = false;
            }
            onDone(tex);
        }

        /// <summary>How long the panel gets to redraw and the game's UI to fade out before the screen is rendered.</summary>
        private const float kPoseSeconds = 0.6f;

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
                    .Where(f => !before.Contains(f) && !IsOurs(Path.GetFileName(f)))
                    .OrderByDescending(f => File.GetLastWriteTimeUtc(f))
                    .FirstOrDefault();
            }
            catch { return null; }
        }

        /// <summary>Our own captures (Shot_… and 0.x YTShot_…) are never the game's picture.</summary>
        private static bool IsOurs(string fileName) =>
            fileName.StartsWith(Storage.CapturePrefix, StringComparison.OrdinalIgnoreCase)
            || fileName.StartsWith(Storage.OldCapturePrefix, StringComparison.OrdinalIgnoreCase);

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

        public const int PreviewMaxWidth = 1920, PreviewMaxHeight = 1080;

        /// <summary>
        /// Renders the game camera, which also draws the game's UI (and so our overlays), crops it to the
        /// format's crop inside the centred 16:9 frame and scales it down to fit maxW × maxH. Rough preview and
        /// preview card only: the clean shot always comes from the game's own picture.
        /// </summary>
        private static Texture2D RenderPreview(Rect crop, int maxW, int maxH)
        {
            var cam = FindGameCamera();
            if (cam == null) throw new InvalidOperationException("Couldn't find the game camera.");
            int sw = Screen.width, sh = Screen.height;
            RectInt f = Frame16x9(sw, sh);
            int cx = f.x + Mathf.RoundToInt(crop.x * f.width), cw = Mathf.Max(1, Mathf.RoundToInt(crop.width * f.width));
            int top = f.y + Mathf.RoundToInt(crop.y * f.height), ch = Mathf.Max(1, Mathf.RoundToInt(crop.height * f.height));
            float scale = Mathf.Min(1f, Mathf.Min((float)maxW / cw, (float)maxH / ch));
            int ow = Mathf.Max(1, Mathf.RoundToInt(cw * scale)), oh = Mathf.Max(1, Mathf.RoundToInt(ch * scale));

            var rt = RenderTexture.GetTemporary(sw, sh, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var small = RenderTexture.GetTemporary(ow, oh, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var previousTarget = cam.targetTexture;
            var previousActive = RenderTexture.active;
            var steps = new List<RenderTexture>();
            try
            {
                cam.targetTexture = rt;
                cam.Render();
                // Texture coordinates start at the bottom-left. Shrink in halves first, so a big reduction
                // (the preview card is about a fifth of the screen) stays smooth instead of skipping pixels.
                RenderTexture from = rt;
                var size = new Vector2((float)cw / sw, (float)ch / sh);
                var offset = new Vector2((float)cx / sw, (float)(sh - top - ch) / sh);
                int w = cw, hgt = ch;
                while (w / 2 >= ow && hgt / 2 >= oh && w / 2 > 1 && hgt / 2 > 1)
                {
                    w /= 2; hgt /= 2;
                    var half = RenderTexture.GetTemporary(w, hgt, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
                    half.filterMode = FilterMode.Bilinear;
                    steps.Add(half);
                    Graphics.Blit(from, half, size, offset);
                    from = half; size = Vector2.one; offset = Vector2.zero;
                }
                Graphics.Blit(from, small, size, offset);
                RenderTexture.active = small;
                var tex = new Texture2D(ow, oh, TextureFormat.RGB24, false);
                tex.ReadPixels(new Rect(0, 0, ow, oh), 0, 0);
                tex.Apply();
                return tex;
            }
            finally
            {
                cam.targetTexture = previousTarget;
                RenderTexture.active = previousActive;
                foreach (var t in steps) RenderTexture.ReleaseTemporary(t);
                RenderTexture.ReleaseTemporary(small);
                RenderTexture.ReleaseTemporary(rt);
            }
        }

        /// <summary>The clean shot cropped to the format's crop (fractions of the image), as PNG bytes.</summary>
        public static byte[] CropPng(byte[] png, Rect crop)
        {
            var src = new Texture2D(2, 2, TextureFormat.RGBA32, false);
            try
            {
                if (!src.LoadImage(png)) throw new IOException("The clean shot couldn't be read.");
                int x = Mathf.Clamp(Mathf.RoundToInt(crop.x * src.width), 0, src.width - 1);
                int w = Mathf.Clamp(Mathf.RoundToInt(crop.width * src.width), 1, src.width - x);
                int top = Mathf.Clamp(Mathf.RoundToInt(crop.y * src.height), 0, src.height - 1);
                int h = Mathf.Clamp(Mathf.RoundToInt(crop.height * src.height), 1, src.height - top);
                var cropped = new Texture2D(w, h, TextureFormat.RGB24, false);
                try
                {
                    cropped.SetPixels(src.GetPixels(x, src.height - top - h, w, h)); // pixels start at the bottom-left
                    cropped.Apply();
                    return cropped.EncodeToPNG();
                }
                finally { Destroy(cropped); }
            }
            finally { Destroy(src); }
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
