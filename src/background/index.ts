/// <reference types="chrome" />

import { getRecording, setCloudMeta, setVisibility, deleteRecording as dbDeleteRecording } from "~utils/recordingDb"
import { ApiClient } from "~services/apiClient"
import { API_ENDPOINTS } from "~utils/apiConfig"

interface WidgetMessage {
  type: string
  [key: string]: any
}

const OFFSCREEN_PATH = "tabs/offscreen.html"

/** Ensures the offscreen document that hosts the MediaRecorder exists. */
async function ensureOffscreenDocument(): Promise<void> {
  // @ts-ignore - hasDocument exists at runtime even if typings lag.
  const has = await chrome.offscreen.hasDocument?.()
  if (has) return

  await chrome.offscreen.createDocument({
    url: chrome.runtime.getURL(OFFSCREEN_PATH),
    reasons: [
      chrome.offscreen.Reason.USER_MEDIA,
      chrome.offscreen.Reason.DISPLAY_MEDIA
    ],
    justification: "Recording screen and microphone audio in the background."
  })
}

async function closeOffscreenDocument(): Promise<void> {
  // @ts-ignore
  const has = await chrome.offscreen.hasDocument?.()
  if (has) {
    await chrome.offscreen.closeDocument().catch(() => {})
  }
}

async function uploadRecording(localId: string) {
  const t0 = performance.now()
  console.log(`[Upload] Starting for ${localId}`)

  try {
    const record = await getRecording(localId)
    if (!record) {
      console.error(`[Upload] No recording found in IndexedDB: ${localId}`)
      return
    }
    console.log(`[Upload] Blob: ${(record.blob.size / 1024).toFixed(1)} KB`)

    // 1. Get presigned URL from server (credentials stay server-side)
    const t1 = performance.now()
    const presign = await ApiClient.post<{ uploadUrl: string; key: string; publicUrl: string }>(
      API_ENDPOINTS.presignUpload,
      { fileName: `${localId}.webm`, contentType: "video/webm" }
    )
    console.log(`[Upload] Presign took ${(performance.now() - t1).toFixed(0)} ms`)

    // 2. PUT blob directly to R2 using the presigned URL
    const t2 = performance.now()
    const uploadRes = await fetch(presign.uploadUrl, {
      method: "PUT",
      body: record.blob,
      headers: { "Content-Type": "video/webm" }
    })
    if (!uploadRes.ok) throw new Error(`R2 PUT failed: ${uploadRes.status} ${uploadRes.statusText}`)
    console.log(`[Upload] R2 PUT took ${(performance.now() - t2).toFixed(0)} ms`)

    // 3. Register metadata in Neon DB
    const t3 = performance.now()
    const result = await ApiClient.post<{ recording: { id: string } }>(
      API_ENDPOINTS.createRecording,
      {
        title: record.title,
        storageKey: presign.key,
        url: presign.publicUrl,
        duration: record.duration,
        sizeBytes: record.blob.size,
        mimeType: record.mimeType
      }
    )
    console.log(`[Upload] DB register took ${(performance.now() - t3).toFixed(0)} ms`)

    // 4. Persist cloud meta + server ID locally
    await setCloudMeta(localId, presign.publicUrl, presign.key, result.recording.id)
    broadcastToTabs({ type: "RECORDING_CLOUD_URL_READY", id: localId, cloudUrl: presign.publicUrl })
    console.log(`[Upload] Done — total: ${(performance.now() - t0).toFixed(0)} ms → ${presign.publicUrl}`)
  } catch (err) {
    console.error(`[Upload] Failed after ${(performance.now() - t0).toFixed(0)} ms:`, err)
  }
}

async function makePublic(localId: string) {
  const t0 = performance.now()
  console.log(`[Visibility] Making public: ${localId}`)

  try {
    const record = await getRecording(localId)
    if (!record) return

    // Presign + upload fresh copy to R2
    const presign = await ApiClient.post<{ uploadUrl: string; key: string; publicUrl: string }>(
      API_ENDPOINTS.presignUpload,
      { fileName: `${localId}.webm`, contentType: "video/webm" }
    )
    const uploadRes = await fetch(presign.uploadUrl, {
      method: "PUT",
      body: record.blob,
      headers: { "Content-Type": "video/webm" }
    })
    if (!uploadRes.ok) throw new Error(`R2 PUT failed: ${uploadRes.status}`)

    let serverId = record.serverId
    if (serverId) {
      // Update existing DB record with new URL + key
      await ApiClient.patch(API_ENDPOINTS.updateRecording(serverId), {
        isPublic: true,
        url: presign.publicUrl,
        storageKey: presign.key
      })
    } else {
      // First time in DB — create a new record
      const result = await ApiClient.post<{ recording: { id: string } }>(
        API_ENDPOINTS.createRecording,
        {
          title: record.title,
          storageKey: presign.key,
          url: presign.publicUrl,
          duration: record.duration,
          sizeBytes: record.blob.size,
          mimeType: record.mimeType
        }
      )
      serverId = result.recording.id
    }

    await setCloudMeta(localId, presign.publicUrl, presign.key, serverId!)
    broadcastToTabs({ type: "RECORDING_CLOUD_URL_READY", id: localId, cloudUrl: presign.publicUrl })
    console.log(`[Visibility] Public in ${(performance.now() - t0).toFixed(0)} ms`)
  } catch (err) {
    console.error(`[Visibility] makePublic failed for ${localId}:`, err)
  }
}

async function deleteRecordingFull(localId: string): Promise<void> {
  const record = await getRecording(localId)
  if (record?.serverId) {
    console.log(`[Delete] Calling server DELETE for serverId: ${record.serverId}`)
    await ApiClient.delete(API_ENDPOINTS.deleteRecording(record.serverId))
    console.log(`[Delete] Server handled DB + R2 cleanup`)
  } else {
    console.log(`[Delete] No serverId for ${localId} — skipping server delete`)
  }
  await dbDeleteRecording(localId)
  console.log(`[Delete] Local IndexedDB record removed: ${localId}`)
}

async function makePrivate(localId: string): Promise<void> {
  const record = await getRecording(localId)
  if (record?.serverId) {
    console.log(`[Visibility] Making private via server: ${record.serverId}`)
    await ApiClient.patch(API_ENDPOINTS.updateRecording(record.serverId), { isPublic: false })
  }
  await setVisibility(localId, false)
  broadcastToTabs({ type: "RECORDING_VISIBILITY_CHANGED", id: localId, isPublic: false })
  console.log(`[Visibility] Recording ${localId} is now private`)
}


function broadcastToTabs(message: object) {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {})
      }
    })
  })
}

function setBadge(status: "recording" | "paused" | "idle") {
  if (status === "recording") {
    chrome.action.setBadgeText({ text: "REC" })
    chrome.action.setBadgeBackgroundColor({ color: "#EF4444" })
  } else if (status === "paused") {
    chrome.action.setBadgeText({ text: "PAUS" })
    chrome.action.setBadgeBackgroundColor({ color: "#F59E0B" })
  } else {
    chrome.action.setBadgeText({ text: "" })
  }
}

/**
 * Holds the sendResponse callback from the most recent START_RECORDING message.
 * The response is intentionally deferred — we only reply once OFFSCREEN_STARTED
 * confirms the MediaRecorder is actually running. This keeps the popup alive
 * while Chrome's getDisplayMedia() picker is open so Chrome has a focused window
 * to attach the dialog to. Without this the picker has no window anchor and fails.
 */
let pendingStartResponse: ((r: object) => void) | null = null

function resolveStart(response: object) {
  if (pendingStartResponse) {
    pendingStartResponse(response)
    pendingStartResponse = null
  }
}

async function startRecording(options: WidgetMessage["options"]): Promise<void> {
  const token = await new Promise<string | null>((resolve) => {
    chrome.storage.local.get("auth-token", (result) => {
      resolve(result["auth-token"] || null)
    })
  })

  if (!token) {
    resolveStart({ success: false, error: "You must be logged in to record" })
    return
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })

  await chrome.storage.local.set({
    activeRecordingTabId: activeTab?.id ?? null,
    recordingOptions: options || null
  })

  // Pre-create the offscreen document before sending OFFSCREEN_START.
  // By the time this resolves the listener in the offscreen is registered.
  await ensureOffscreenDocument()

  // Tell the offscreen to call getDisplayMedia(). We do NOT call resolveStart
  // here — the popup stays alive as a focused window anchor for the picker.
  // resolveStart is called when OFFSCREEN_STARTED (success) or OFFSCREEN_ERROR
  // (cancelled/failed) arrives.
  chrome.runtime.sendMessage({
    target: "offscreen",
    type: "OFFSCREEN_START",
    options: options || null
  })
}

chrome.runtime.onMessage.addListener((message: WidgetMessage, _sender, sendResponse) => {
  switch (message.type) {
    case "START_RECORDING":
      // Park the response — popup stays open until recording confirms it started.
      pendingStartResponse = sendResponse
      startRecording(message.options).catch((err) => {
        resolveStart({ success: false, error: err?.message || "Failed to start recording" })
      })
      return true // Keep channel open

    case "OFFSCREEN_STARTED":
      setBadge("recording")
      chrome.storage.local.set({
        recordingActive: true,
        recordingStartTime: Date.now(),
        recordingPaused: false
      })
      broadcastToTabs({ type: "RECORDING_STATE_CHANGED", status: "recording" })
      resolveStart({ success: true })
      break

    case "STOP_RECORDING":
      chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_STOP" }).catch(() => {})
      sendResponse({ success: true })
      break

    case "PAUSE_RECORDING":
      chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_PAUSE" }).catch(() => {})
      setBadge("paused")
      broadcastToTabs({ type: "RECORDING_STATE_CHANGED", status: "paused" })
      chrome.storage.local.set({ recordingPaused: true })
      sendResponse({ success: true })
      break

    case "RESUME_RECORDING":
      chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_RESUME" }).catch(() => {})
      setBadge("recording")
      broadcastToTabs({ type: "RECORDING_STATE_CHANGED", status: "recording" })
      chrome.storage.local.set({ recordingPaused: false })
      sendResponse({ success: true })
      break

    case "OFFSCREEN_STOPPED":
      setBadge("idle")
      broadcastToTabs({ type: "RECORDING_STATE_CHANGED", status: "finished" })
      chrome.storage.local.remove(["activeRecordingTabId", "recordingActive", "recordingStartTime", "recordingPaused"])
      closeOffscreenDocument()
      chrome.tabs.create({
        url: chrome.runtime.getURL(`tabs/dashboard.html?id=${encodeURIComponent(message.id)}`),
        active: true
      })
      break

    case "OFFSCREEN_UPLOAD_READY":
      uploadRecording(message.id)
      break

    case "DELETE_RECORDING":
      deleteRecordingFull(message.id)
        .then(() => sendResponse({ success: true }))
        .catch((err) => {
          console.error(`[Upload] DELETE_RECORDING failed for ${message.id}:`, err)
          sendResponse({ success: false, error: err?.message })
        })
      return true

    case "MAKE_RECORDING_PRIVATE":
      makePrivate(message.id)
        .then(() => sendResponse({ success: true }))
        .catch((err) => {
          console.error(`[Upload] MAKE_RECORDING_PRIVATE failed for ${message.id}:`, err)
          sendResponse({ success: false })
        })
      return true

    case "MAKE_RECORDING_PUBLIC":
      makePublic(message.id)
      sendResponse({ success: true })
      break

    case "RECORDING_CLOUD_URL_READY":
      broadcastToTabs({ type: "RECORDING_CLOUD_URL_READY", id: message.id, cloudUrl: message.cloudUrl })
      break

    case "OFFSCREEN_ERROR":
      setBadge("idle")
      broadcastToTabs({ type: "RECORDING_ABORTED" })
      chrome.storage.local.remove(["activeRecordingTabId", "recordingActive", "recordingStartTime", "recordingPaused"])
      closeOffscreenDocument()
      resolveStart({ success: false, error: "Capture cancelled" })
      break

    case "TIMER_TICK": {
      const mins = Math.floor(message.elapsed / 60)
      const secs = message.elapsed % 60
      chrome.action.setBadgeText({ text: `${mins}:${secs.toString().padStart(2, "0")}` })
      chrome.action.setBadgeBackgroundColor({ color: "#EF4444" })
      broadcastToTabs(message)
      break
    }

    case "GET_ACTIVE_RECORDING_TAB":
      chrome.storage.local.get(["activeRecordingTabId"], (result) => {
        sendResponse({ tabId: result.activeRecordingTabId || null })
      })
      return true

    default:
      break
  }
  return false
})

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.get(["activeRecordingTabId"], (result) => {
    if (tabId === result.activeRecordingTabId) {
      chrome.storage.local.remove(["activeRecordingTabId"])
    }
  })
})

// Keyboard shortcut: Ctrl+Shift+X (Cmd+Shift+X on Mac) stops an active recording.
chrome.commands.onCommand.addListener((command) => {
  if (command === "stop-recording") {
    chrome.storage.local.get("recordingActive", (result) => {
      if (result.recordingActive) {
        chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_STOP" }).catch(() => {})
      }
    })
  }
})


export {}
