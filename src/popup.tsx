import React, { useEffect, useState } from "react"
import {
  Video, Mic, Play, Pause, Square, AlertCircle, LogOut
} from "lucide-react"

import { useMediaDevices } from "~hooks/useMediaDevices"
import { useRecordingStore } from "~store/useRecordingStore"
import { useSettingsStore } from "~store/useSettingsStore"
import { useAuthStore } from "~store/useAuthStore"
import { AudioWaveform } from "~components/AudioWaveform"
import { Button } from "~components/ui/Button"
import { Dropdown } from "~components/ui/Dropdown"
import { Toggle } from "~components/ui/Toggle"
import { LoginForm } from "~components/LoginForm"
import { SignupForm } from "~components/SignupForm"

import "~styles/globals.css"

// ─── helpers ──────────────────────────────────────────────────────────────────

function formatElapsed(s: number) {
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return `${h}:${(m % 60).toString().padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`
  return `${m.toString().padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`
}

// ─── root ─────────────────────────────────────────────────────────────────────

export default function Popup() {
  const { isAuthenticated, isLoading: authLoading, checkAuth } = useAuthStore()
  const [authView, setAuthView] = useState<"login" | "signup">("login")

  useEffect(() => { checkAuth() }, [checkAuth])

  if (authLoading) {
    return (
      <div className="w-[360px] h-[200px] bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center gap-3 font-sans select-none">
        <div className="w-6 h-6 border-2 border-white/20 border-t-white rounded-full animate-spin" />
        <p className="text-xs text-zinc-500">Loading…</p>
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <div className="w-[360px] bg-zinc-950 text-zinc-100 font-sans select-none overflow-hidden">
        <div className="flex items-center gap-2.5 px-5 py-4 border-b border-white/5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/30">
            <Video className="w-3.5 h-3.5 text-white" />
          </div>
          <span className="text-sm font-bold bg-clip-text text-transparent bg-gradient-to-r from-violet-200 to-indigo-200">
            ScreenFlow
          </span>
        </div>
        {authView === "login" ? (
          <LoginForm onToggleSignup={() => setAuthView("signup")} />
        ) : (
          <SignupForm onToggleLogin={() => setAuthView("login")} />
        )}
      </div>
    )
  }

  return <AuthenticatedPopup />
}

// ─── authenticated shell ───────────────────────────────────────────────────────

function AuthenticatedPopup() {
  const { user, logout } = useAuthStore()
  const { status, setStatus, setError } = useRecordingStore()

  const { microphones, selectedMicrophone, setSelectedMicrophone, hasMicPermission, error: deviceError, requestPermissions } = useMediaDevices()
  const { microphoneEnabled, setMicrophoneEnabled, setMicrophoneDeviceId } = useSettingsStore()

  const [isRecordingActive, setIsRecordingActive] = useState(false)
  const [recPaused, setRecPaused] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  // Sync microphone device ID into settings store
  useEffect(() => {
    if (selectedMicrophone) setMicrophoneDeviceId(selectedMicrophone)
  }, [selectedMicrophone, setMicrophoneDeviceId])

  // Check if a recording is already in progress when popup opens
  useEffect(() => {
    chrome.storage.local.get(
      ["recordingActive", "recordingStartTime", "recordingPaused"],
      (result) => {
        if (!result.recordingActive) return
        setIsRecordingActive(true)
        setRecPaused(!!result.recordingPaused)
        if (result.recordingStartTime) {
          setElapsed(Math.floor((Date.now() - result.recordingStartTime) / 1000))
        }
      }
    )

    const handleChange = (changes: Record<string, chrome.storage.StorageChange>) => {
      if ("recordingActive" in changes && !changes.recordingActive.newValue) {
        setIsRecordingActive(false)
      }
      if ("recordingPaused" in changes) {
        setRecPaused(!!changes.recordingPaused.newValue)
      }
    }
    chrome.storage.local.onChanged.addListener(handleChange)
    return () => chrome.storage.local.onChanged.removeListener(handleChange)
  }, [])

  // Drive elapsed timer from storage (avoids drift)
  useEffect(() => {
    if (!isRecordingActive || recPaused) return
    const id = window.setInterval(() => {
      chrome.storage.local.get("recordingStartTime", (r) => {
        if (r.recordingStartTime) {
          setElapsed(Math.floor((Date.now() - r.recordingStartTime) / 1000))
        }
      })
    }, 1000)
    return () => clearInterval(id)
  }, [isRecordingActive, recPaused])

  const handleStartRecording = async () => {
    try {
      setStatus("starting")
      const response = await chrome.runtime.sendMessage({
        type: "START_RECORDING",
        options: { microphoneEnabled, microphoneDeviceId: selectedMicrophone }
      })

      if (response?.success) {
        window.close()
      } else if (response?.error === "Capture cancelled") {
        setStatus("idle")
      } else {
        throw new Error(response?.error || "Failed to initiate screen capture")
      }
    } catch (err: any) {
      setError(err.message)
      setStatus("error")
    }
  }

  if (isRecordingActive) {
    return <RecordingControls elapsed={elapsed} paused={recPaused} />
  }

  const isStarting = status === "starting"

  return (
    <div className="w-[360px] bg-zinc-950 text-zinc-100 font-sans select-none overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/5">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/30">
            <Video className="w-3.5 h-3.5 text-white" />
          </div>
          <span className="text-sm font-bold bg-clip-text text-transparent bg-gradient-to-r from-violet-200 to-indigo-200">
            ScreenFlow
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-zinc-500 max-w-[120px] truncate">{user?.email}</span>
          <button
            onClick={() => logout()}
            disabled={isStarting}
            title="Sign out"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors disabled:opacity-30">
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-5 flex flex-col gap-5">
        {/* Microphone */}
        <div className="bg-white/5 rounded-2xl border border-white/5 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-zinc-300">
              <Mic className="w-4 h-4" />
              <span className="text-sm font-semibold">Microphone</span>
            </div>
            <Toggle checked={microphoneEnabled} onChange={setMicrophoneEnabled} disabled={isStarting} />
          </div>

          {microphoneEnabled && (
            <div className="flex flex-col gap-3 animate-in fade-in slide-in-from-top-1 duration-200">
              <Dropdown
                options={microphones.map((m) => ({ value: m.deviceId, label: m.label }))}
                value={selectedMicrophone}
                onChange={(v) => {
                  setSelectedMicrophone(v)
                  requestPermissions(false, true)
                }}
                disabled={isStarting}
                placeholder="Select microphone…"
              />
              <AudioWaveform deviceId={selectedMicrophone} isEnabled={microphoneEnabled} />
              {hasMicPermission === false && (
                <p className="text-[10px] text-rose-400 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  Microphone permission denied.
                </p>
              )}
            </div>
          )}

          {deviceError && !hasMicPermission && !microphoneEnabled && (
            <p className="text-[10px] text-amber-400 flex items-center gap-1">
              <AlertCircle className="w-3 h-3" />
              Grant microphone access to enable audio.
            </p>
          )}
        </div>

        {/* Picker hint */}
        {isStarting && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl border border-violet-500/20 bg-violet-500/5 text-violet-300 text-xs animate-in fade-in duration-200">
            <span className="w-3.5 h-3.5 border-2 border-violet-400/30 border-t-violet-400 rounded-full animate-spin shrink-0 mt-0.5" />
            Select a screen, window, or tab in the Chrome picker.
          </div>
        )}

        {/* Record button */}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={handleStartRecording}
          disabled={isStarting}>
          {isStarting ? (
            <><span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Waiting for picker…</>
          ) : (
            <><Play className="w-4 h-4 fill-current" /> Start Recording</>
          )}
        </Button>
      </div>
    </div>
  )
}

// ─── in-progress controls ──────────────────────────────────────────────────────

function RecordingControls({ elapsed, paused }: { elapsed: number; paused: boolean }) {
  return (
    <div className="w-[360px] bg-zinc-950 text-zinc-100 font-sans select-none">
      {/* Header */}
      <div className="flex items-center gap-2.5 px-5 py-4 border-b border-white/5">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/30">
          <Video className="w-3.5 h-3.5 text-white" />
        </div>
        <span className="text-sm font-bold bg-clip-text text-transparent bg-gradient-to-r from-violet-200 to-indigo-200">
          ScreenFlow
        </span>
      </div>

      <div className="p-5 flex flex-col items-center gap-5">
        {/* Live pulse + timer */}
        <div className="flex flex-col items-center gap-3">
          <div className="relative">
            <div className="w-16 h-16 rounded-full border border-red-500/20 bg-red-500/5 flex items-center justify-center">
              <span className={`w-6 h-6 rounded-full bg-red-500 ${paused ? "" : "animate-pulse"}`} />
            </div>
            <span className={`absolute -top-1 -right-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${
              paused
                ? "bg-amber-500/20 border-amber-500/30 text-amber-400"
                : "bg-red-500/20 border-red-500/30 text-red-400 animate-pulse"
            }`}>
              {paused ? "PAUSED" : "LIVE"}
            </span>
          </div>
          <div className="font-mono text-3xl font-bold text-violet-400 tracking-widest tabular-nums">
            {formatElapsed(elapsed)}
          </div>
        </div>

        {/* Controls */}
        <div className="flex gap-3 w-full">
          <Button
            variant="secondary"
            fullWidth
            onClick={() => chrome.runtime.sendMessage({ type: paused ? "RESUME_RECORDING" : "PAUSE_RECORDING" })}>
            {paused
              ? <><Play className="w-4 h-4 fill-current" /> Resume</>
              : <><Pause className="w-4 h-4 fill-current" /> Pause</>}
          </Button>
          <Button
            variant="danger"
            fullWidth
            onClick={() => { chrome.runtime.sendMessage({ type: "STOP_RECORDING" }); window.close() }}>
            <Square className="w-4 h-4 fill-current" /> Stop & Save
          </Button>
        </div>
      </div>
    </div>
  )
}
