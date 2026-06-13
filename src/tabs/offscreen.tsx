import { initRecordingController } from "~offscreen/recordingController"

// Initialize at module load time — before React renders — so the message
// listener is registered before the background sends OFFSCREEN_START.
initRecordingController()

/**
 * Offscreen document host. Renders nothing — it exists only to own the
 * MediaRecorder and audio mixing in a persistent context that survives the
 * popup closing.
 */
export default function Offscreen() {
  return null
}
