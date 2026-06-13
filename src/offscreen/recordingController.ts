import { ScreenRecorder } from "~services/recorder"
import type { RecordingOptions } from "~types/recording"
import { saveRecording } from "~utils/recordingDb"

/**
 * Owns the MediaRecorder inside the offscreen document. The service worker
 * cannot host a long-lived MediaRecorder under MV3 (it gets suspended), so
 * all capture happens here.
 *
 * Flow: background sends OFFSCREEN_START → this calls getDisplayMedia() which
 * shows Chrome's native source picker. The popup stays alive (waiting for the
 * START_RECORDING response) so Chrome has a focused extension window to attach
 * the picker dialog to. Once the user picks, recording begins and we send
 * OFFSCREEN_STARTED → background responds to the popup → popup closes.
 */

interface StartPayload {
  options: RecordingOptions | null
}

let recorder: ScreenRecorder | null = null
let activeStream: MediaStream | null = null
let audioContext: AudioContext | null = null
let timerInterval: number | null = null
let elapsedSeconds = 0
let chunks: Blob[] = []

function send(type: string, extra: Record<string, unknown> = {}) {
  chrome.runtime.sendMessage({ type, ...extra }).catch(() => {})
}

function startTimer() {
  stopTimer()
  timerInterval = self.setInterval(() => {
    elapsedSeconds += 1
    send("TIMER_TICK", { elapsed: elapsedSeconds })
  }, 1000)
}

function stopTimer() {
  if (timerInterval !== null) {
    clearInterval(timerInterval)
    timerInterval = null
  }
}

function closeAudioContext() {
  if (audioContext) {
    audioContext.close().catch(() => {})
    audioContext = null
  }
}

// Chrome's native picker already lets the user choose screen / window / tab.
async function getDesktopStream(): Promise<MediaStream> {
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      frameRate: { ideal: 30 },
      width: { ideal: 1920 },
      height: { ideal: 1080 }
    } as MediaTrackConstraints,
    audio: true
  })
}

/**
 * Requests a microphone stream. Returns null when disabled or denied —
 * recording proceeds without mic audio (proceed-degraded).
 *
 * Checks the Permissions API first so we don't prompt in the offscreen
 * context (which has no UI surface). If permission is already "granted"
 * by the popup's preflight, getUserMedia will succeed silently here.
 */
async function getMicStream(options: RecordingOptions | null): Promise<MediaStream | null> {
  if (options?.microphoneEnabled === false) return null

  // Skip if the user hasn't granted mic permission — no UI to prompt from here.
  try {
    const perm = await navigator.permissions.query({ name: "microphone" as PermissionName })
    if (perm.state === "denied") return null
  } catch {
    // Permissions API not available — fall through and try anyway.
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        ...(options?.microphoneDeviceId
          ? { deviceId: { exact: options.microphoneDeviceId } }
          : {})
      }
    })
  } catch {
    return null
  }
}

/**
 * Combines desktop video/audio with mic audio. When both system audio and
 * mic audio are present they are mixed via an AudioContext.
 */
function buildFinalStream(
  desktopStream: MediaStream,
  micStream: MediaStream | null
): MediaStream {
  const tracks: MediaStreamTrack[] = [...desktopStream.getVideoTracks()]
  const systemAudio = desktopStream.getAudioTracks()
  const micAudio = micStream?.getAudioTracks() ?? []

  if (systemAudio.length > 0 && micAudio.length > 0) {
    audioContext = new AudioContext()
    const dest = audioContext.createMediaStreamDestination()
    audioContext.createMediaStreamSource(desktopStream).connect(dest)
    audioContext.createMediaStreamSource(micStream!).connect(dest)
    tracks.push(...dest.stream.getAudioTracks())
  } else if (systemAudio.length > 0) {
    tracks.push(...systemAudio)
  } else if (micAudio.length > 0) {
    tracks.push(...micAudio)
  }

  return new MediaStream(tracks)
}

async function startRecording({ options }: StartPayload) {
  if (recorder) {
    console.warn("[Offscreen] Recording already in progress; ignoring start.")
    return
  }

  chunks = []
  elapsedSeconds = 0

  const desktopStream = await getDesktopStream()
  const micStream = await getMicStream(options)
  activeStream = buildFinalStream(desktopStream, micStream)

  // When the user clicks Chrome's native "Stop sharing" button, end cleanly.
  const screenTrack = desktopStream.getVideoTracks()[0]
  if (screenTrack) {
    screenTrack.addEventListener("ended", () => stopRecording())
  }

  recorder = new ScreenRecorder(
    activeStream,
    (chunk) => { chunks.push(chunk) },
    async () => { await finalize() }
  )

  recorder.start(4000)
  startTimer()

  // Tell the background recording has actually started → it closes the popup.
  send("OFFSCREEN_STARTED")
}

async function finalize() {
  stopTimer()
  closeAudioContext()

  const mimeType = "video/webm"
  const blob = new Blob(chunks, { type: mimeType })
  const id = `rec_${Date.now()}`
  const duration = elapsedSeconds
  const title = `Recording ${new Date().toLocaleString()}`

  try {
    await saveRecording({ id, title, blob, duration, createdAt: Date.now(), mimeType })
    send("OFFSCREEN_STOPPED", { id, duration })
  } catch (err) {
    console.error("[Offscreen] Failed to persist recording:", err)
    send("OFFSCREEN_ERROR", { error: "Failed to save recording" })
    recorder = null
    activeStream = null
    chunks = []
    return
  }

  // Signal the background to handle the upload — the offscreen document is about
  // to be closed and cannot reliably run async fetch calls after that point.
  send("OFFSCREEN_UPLOAD_READY", { id })

  recorder = null
  activeStream = null
  chunks = []
}

function stopRecording() {
  if (!recorder) return
  recorder.stop()
}

function pauseRecording() {
  if (!recorder) return
  recorder.pause()
  stopTimer()
}

function resumeRecording() {
  if (!recorder) return
  recorder.resume()
  startTimer()
}

export function initRecordingController() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.target !== "offscreen") return

    switch (message.type) {
      case "OFFSCREEN_START":
        startRecording({ options: message.options ?? null }).catch((err) => {
          console.error(
            "[Offscreen] Failed to start recording:",
            err?.name ?? "UnknownError",
            err?.message ?? String(err)
          )
          send("OFFSCREEN_ERROR", { error: err?.message || "Failed to start recording" })
        })
        break
      case "OFFSCREEN_STOP":
        stopRecording()
        break
      case "OFFSCREEN_PAUSE":
        pauseRecording()
        break
      case "OFFSCREEN_RESUME":
        resumeRecording()
        break
    }
  })
}
