/**
 * Chrome cannot determine the duration of a WebM produced by MediaRecorder
 * (the stream has no duration in its metadata) until the video is seeked past
 * the end. This helper performs the well-known "seek to 1e101" workaround so
 * that `video.duration` resolves to the real value.
 *
 * It is a no-op when the duration is already known. The video is left seeked
 * to the end (clamped to its real duration); callers that need a specific
 * position should set `currentTime` themselves afterward — doing so will be a
 * real position change and reliably fire a `seeked` event.
 */
export async function fixWebMDuration(video: HTMLVideoElement): Promise<void> {
  if (video.duration !== Infinity && !isNaN(video.duration)) return

  try {
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener("seeked", onSeeked)
        resolve()
      }
      video.addEventListener("seeked", onSeeked, { once: true })
      // Seek way past the end to force Chrome to parse the full stream duration.
      video.currentTime = 1e101
    })
  } catch (e) {
    console.warn("Failed to fix WebM duration metadata:", e)
  }
}
