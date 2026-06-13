import React, { useCallback, useEffect, useRef, useState } from "react"
import { Share2, Scissors, Gift, Copy, Check, ChevronRight, Video, Download, RotateCcw, AlertCircle } from "lucide-react"

import { TrimEditor } from "~components/TrimEditor"
import { Button } from "~components/ui/Button"
import { Toast, type ToastType } from "~components/ui/Toast"
import { MultipartUploadService } from "~services/multipartUploadService"
import { ScreenRecorder } from "~services/recorder"
import { extractGifFrames } from "~services/gifEncoder"
import { trimVideo } from "~services/videoTrimmer"
import type { RecordingOptions } from "~types/recording"
import { fixWebMDuration } from "~utils/webm"
import { useAuthStore } from "~store/useAuthStore"

import "~styles/globals.css"

export default function EditorTab() {
  const { isAuthenticated, isLoading: authLoading, checkAuth } = useAuthStore()

  // Check auth on mount
  useEffect(() => {
    checkAuth()
  }, [checkAuth])

  // Show auth error if not authenticated
  if (!authLoading && !isAuthenticated) {
    return (
      <div className="w-full h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center p-6 font-sans">
        <AlertCircle className="w-12 h-12 text-red-400 mb-4" />
        <h1 className="text-2xl font-bold mb-2">Authentication Required</h1>
        <p className="text-zinc-400 text-center mb-6">You must be logged in to access the editor.</p>
        <Button onClick={() => window.close()}>Close</Button>
      </div>
    )
  }

  if (authLoading) {
    return (
      <div className="w-full h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          <p className="text-xs text-zinc-400">Loading...</p>
        </div>
      </div>
    )
  }

  return (
    <EditorContent />
  )
}

function EditorContent() {
  // Navigation & State
  const [editorState, setEditorState] = useState<
    "welcome" | "countdown" | "recording" | "finalizing" | "editor" | "trimming" | "gif"
  >("welcome")
  const [countdown, setCountdown] = useState(3)
  const [duration, setDuration] = useState(0)

  // Video and share state
  const [videoUrl, setVideoUrl] = useState<string>("")
  const [shareUrl, setShareUrl] = useState<string>("")
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(10)
  const [videoDuration, setVideoDuration] = useState(0)
  const [currentPlayTime, setCurrentPlayTime] = useState(0)
  const [isCopied, setIsCopied] = useState(false)
  const [actionProgress, setActionProgress] = useState(0)

  // Toast notifications
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [toastType, setToastType] = useState<ToastType>("info")

  // Refs for recording pipeline
  const recorderRef = useRef<ScreenRecorder | null>(null)
  const uploadServiceRef = useRef<MultipartUploadService | null>(null)
  const videoPlayerRef = useRef<HTMLVideoElement>(null)
  const timerIntervalRef = useRef<number | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const recordingOptionsRef = useRef<RecordingOptions | null>(null)

  // Assign a new object URL for the video player, revoking the previous one
  // first so blob URLs don't accumulate across multiple trims (memory leak).
  const setVideoObjectUrl = useCallback((url: string) => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = url
    setVideoUrl(url)
  }, [])

  // Tear down the AudioContext used to mix screen + mic audio so it doesn't leak.
  const closeAudioContext = useCallback(() => {
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
  }, [])

  // Show toast notification helper. Stable identity so passing it / the close
  // handler to <Toast> doesn't reset its auto-dismiss timer on every re-render.
  const showToast = useCallback((message: string, type: ToastType = "info") => {
    setToastMessage(message)
    setToastType(type)
  }, [])

  const hideToast = useCallback(() => setToastMessage(null), [])

  // 1. One-time initialization on tab mount
  useEffect(() => {
    // Load the capture options chosen by the user in the popup
    chrome.storage.local.get(["recordingOptions"], (result) => {
      if (result.recordingOptions) {
        recordingOptionsRef.current = result.recordingOptions as RecordingOptions
      }
    })

    // Check start query param and clear it from history to prevent infinite loop/re-triggers
    const params = new URLSearchParams(window.location.search)
    if (params.get("start") === "true") {
      setEditorState("countdown")
      const newUrl = window.location.pathname
      window.history.replaceState({}, document.title, newUrl)
    }

    // Listen for messages from widgets/background scripts
    const handleRuntimeMessage = (message: any, sender: any, sendResponse: any) => {
      if (message.type === "STOP_RECORDING") {
        handleStopRecording()
        sendResponse({ success: true })
      } else if (message.type === "PAUSE_RECORDING") {
        handlePauseRecording()
        sendResponse({ success: true })
      } else if (message.type === "RESUME_RECORDING") {
        handleResumeRecording()
        sendResponse({ success: true })
      }
    }
    chrome.runtime.onMessage.addListener(handleRuntimeMessage)

    return () => {
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage)
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current)
      closeAudioContext()
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    }
  }, [closeAudioContext])

  // 2. Keyboard shortcut handler (depends on editorState)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.code === "KeyR") {
        if (editorState === "recording") {
          handleStopRecording()
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [editorState])

  // Countdown timer effect
  useEffect(() => {
    if (editorState !== "countdown") return
    if (countdown <= 0) {
      initiateRecordingPipeline()
      return
    }

    const timer = setTimeout(() => {
      setCountdown((prev) => prev - 1)
    }, 1000)

    return () => clearTimeout(timer)
  }, [countdown, editorState])

  // Main recording pipeline initiator
  const initiateRecordingPipeline = async () => {
    try {
      showToast("Requesting capture permissions...", "info")

      const options = recordingOptionsRef.current

      // Map the user's chosen source to the browser's displaySurface hint so
      // the picker defaults to Entire Screen / Window / Tab accordingly.
      const surfaceMap = {
        screen: "monitor",
        window: "window",
        tab: "browser"
      } as const
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 }
      }
      if (options?.sourceType) {
        videoConstraints.displaySurface = surfaceMap[options.sourceType]
      }

      // 1. Prompt for Screen Share stream
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints,
        audio: true // Include system audio if supported
      })

      // 2. Prompt for Microphone stream if enabled
      let finalStream = screenStream
      const micEnabled = !options || options.microphoneEnabled !== false
      if (micEnabled) try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            ...(options?.microphoneDeviceId
              ? { deviceId: { exact: options.microphoneDeviceId } }
              : {})
          }
        })

        // Merge screen video track with microphone audio track
        const tracks = [...screenStream.getVideoTracks()]
        const micTrack = audioStream.getAudioTracks()[0]

        // If screen share has native audio, merge both audio tracks using AudioContext or overlay them
        const screenAudioTracks = screenStream.getAudioTracks()
        if (screenAudioTracks.length > 0) {
          const audioCtx = new AudioContext()
          audioCtxRef.current = audioCtx
          const dest = audioCtx.createMediaStreamDestination()

          const source1 = audioCtx.createMediaStreamSource(screenStream)
          const source2 = audioCtx.createMediaStreamSource(audioStream)

          source1.connect(dest)
          source2.connect(dest)

          tracks.push(...dest.stream.getAudioTracks())
        } else {
          tracks.push(micTrack)
        }

        finalStream = new MediaStream(tracks)
      } catch (err) {
        console.warn("Microphone access declined or unavailable, recording system/screen only.")
      }

      // 3. Initiate progressive S3 multipart upload session
      const uploadService = new MultipartUploadService()
      uploadServiceRef.current = uploadService
      await uploadService.createSession(`recording_${Date.now()}.webm`)

      // 4. Setup ScreenRecorder wrap
      recorderRef.current = new ScreenRecorder(
        finalStream,
        async (chunk) => {
          // Upload chunk progressively (ondataavailable every 4s)
          await uploadService.uploadChunk(chunk)
          showToast("Streaming chunk to cloud storage...", "info")
        },
        async () => {
          // On MediaRecorder stop — mixing context is no longer needed.
          closeAudioContext()
          setEditorState("finalizing")
          try {
            const finalUrl = await uploadService.finalize()

            // Generate clean local play url from cached chunks
            const localBlob = uploadService.getLocalBlob()
            const localPlayUrl = URL.createObjectURL(localBlob)

            setVideoObjectUrl(localPlayUrl)
            setShareUrl(finalUrl)

            // Reset editor trim values
            const video = document.createElement("video")
            video.src = localPlayUrl
            video.onloadedmetadata = async () => {
              await fixWebMDuration(video)
              const actualDuration = video.duration === Infinity || isNaN(video.duration) ? duration : video.duration
              setVideoDuration(actualDuration)
              setTrimEnd(actualDuration)
              setEditorState("editor")
              showToast("Upload completed! Share link is ready.", "success")
            }
          } catch (err: any) {
            console.error("Failed to complete recording upload:", err)
            showToast("Failed to upload recording.", "error")
            setEditorState("editor")
          }
        }
      )

      // 5. Start recording and durations
      recorderRef.current.start(4000) // 4s timeslice
      setEditorState("recording")
      setDuration(0)

      timerIntervalRef.current = window.setInterval(() => {
        setDuration((prev) => {
          const next = prev + 1
          // Send tick message to content scripts (timer widget)
          chrome.runtime.sendMessage({ type: "TIMER_TICK", elapsed: next }).catch(() => { })
          return next
        })
      }, 1000)

      // Notify content scripts of state changes to toggle widgets
      chrome.runtime.sendMessage({
        type: "RECORDING_STATE_CHANGED",
        status: "recording",
        options: { cameraEnabled: true }
      })

    } catch (err: any) {
      console.error("Recording setup aborted or failed:", err)
      showToast(err.message || "Failed to start capture", "error")
      setEditorState("welcome")
    }
  }

  const handleStopRecording = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current)
      timerIntervalRef.current = null
    }

    if (recorderRef.current) {
      recorderRef.current.stop()
    }

    chrome.runtime.sendMessage({
      type: "RECORDING_STATE_CHANGED",
      status: "finished"
    })
  }

  const handlePauseRecording = () => {
    if (recorderRef.current) recorderRef.current.pause()
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current)
      timerIntervalRef.current = null
    }
    chrome.runtime.sendMessage({
      type: "RECORDING_STATE_CHANGED",
      status: "paused"
    })
  }

  const handleResumeRecording = () => {
    if (recorderRef.current) recorderRef.current.resume()
    timerIntervalRef.current = window.setInterval(() => {
      setDuration((prev) => {
        const next = prev + 1
        chrome.runtime.sendMessage({ type: "TIMER_TICK", elapsed: next }).catch(() => { })
        return next
      })
    }, 1000)
    chrome.runtime.sendMessage({
      type: "RECORDING_STATE_CHANGED",
      status: "recording"
    })
  }

  // Copy share URL to clipboard
  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareUrl)
    setIsCopied(true)
    showToast("Shareable link copied to clipboard!", "success")
    setTimeout(() => setIsCopied(false), 2000)
  }

  // Client-side video trimming flow
  const handleTrimVideo = async () => {
    if (!uploadServiceRef.current) return

    setEditorState("trimming")
    setActionProgress(0)

    try {
      const originalBlob = uploadServiceRef.current.getLocalBlob()
      const trimmedBlob = await trimVideo(
        originalBlob,
        trimStart,
        trimEnd,
        (progress) => setActionProgress(progress)
      )

      setActionProgress(90)
      showToast("Uploading trimmed video to cloud...", "info")

      // Re-upload the trimmed video to replace the existing shareable link
      const uploadService = new MultipartUploadService()
      await uploadService.createSession(`trimmed_${Date.now()}.webm`)
      await uploadService.uploadChunk(trimmedBlob)
      const newShareUrl = await uploadService.finalize()

      // Point subsequent operations (GIF export, download) at the trimmed
      // recording rather than the original.
      uploadServiceRef.current = uploadService

      const newLocalPlayUrl = URL.createObjectURL(trimmedBlob)
      setVideoObjectUrl(newLocalPlayUrl)
      setShareUrl(newShareUrl)

      // Update duration states
      setVideoDuration(trimEnd - trimStart)
      setTrimStart(0)
      setTrimEnd(trimEnd - trimStart)

      setEditorState("editor")
      showToast("Video trimmed and re-uploaded successfully!", "success")
    } catch (err: any) {
      console.error("Trimming failed:", err)
      showToast("Failed to trim video.", "error")
      setEditorState("editor")
    }
  }

  // 5-second teaser GIF export flow
  const handleExportGif = async () => {
    if (!uploadServiceRef.current) return

    setEditorState("gif")
    setActionProgress(0)

    try {
      const blob = uploadServiceRef.current.getLocalBlob()
      const gifBlob = await extractGifFrames(
        blob,
        trimStart, // extract starting from the selected trim window
        Math.min(5, trimEnd - trimStart), // max 5 seconds teaser
        (progress) => setActionProgress(progress)
      )

      setActionProgress(100)

      // Trigger browser download dialog, then release the temporary URL.
      const gifUrl = URL.createObjectURL(gifBlob)
      const link = document.createElement("a")
      link.href = gifUrl
      link.download = `screenflow_teaser_${Date.now()}.gif`
      link.click()
      setTimeout(() => URL.revokeObjectURL(gifUrl), 1000)

      setEditorState("editor")
      showToast("GIF exported and downloaded successfully!", "success")
    } catch (err: any) {
      console.error("GIF export failed:", err)
      showToast("Failed to compile GIF.", "error")
      setEditorState("editor")
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center font-sans p-6 select-none relative overflow-hidden">

      {/* Toast popup */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-50 animate-in fade-in slide-in-from-top-3 duration-300">
          <Toast message={toastMessage} type={toastType} onClose={hideToast} />
        </div>
      )}

      {/* Background radial glow */}
      <div className="absolute top-[-20%] left-[-20%] w-[60%] h-[60%] rounded-full bg-violet-600/10 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-20%] right-[-20%] w-[60%] h-[60%] rounded-full bg-indigo-600/10 blur-[120px] pointer-events-none" />

      {/* 1. Welcome state */}
      {editorState === "welcome" && (
        <div className="w-full max-w-md p-8 rounded-3xl border border-white/5 glass-panel shadow-2xl flex flex-col items-center text-center gap-6 animate-in zoom-in-95 duration-300">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center shadow-2xl shadow-indigo-600/20">
            <Video className="w-8 h-8 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-zinc-100 to-zinc-400">
              Launch ScreenFlow
            </h1>
            <p className="text-zinc-500 text-sm mt-2 leading-relaxed">
              Use the extension popup widget to configure sources and start recording screens in real-time.
            </p>
          </div>
          <Button
            variant="primary"
            size="lg"
            onClick={() => {
              setCountdown(3)
              setEditorState("countdown")
            }}
            fullWidth>
            Initiate Screen Capture
          </Button>
        </div>
      )}

      {/* 2. Countdown State */}
      {editorState === "countdown" && (
        <div className="flex flex-col items-center justify-center gap-4">
          <div className="w-32 h-32 rounded-full border border-violet-500/20 flex items-center justify-center bg-violet-500/5 backdrop-blur-xl animate-ping absolute duration-1000" />
          <div className="w-32 h-32 rounded-full border-2 border-violet-500/40 flex items-center justify-center bg-zinc-950/80 backdrop-blur-2xl shadow-2xl">
            <span className="text-6xl font-extrabold text-white animate-in scale-in duration-500">{countdown}</span>
          </div>
          <p className="text-zinc-400 text-sm font-semibold uppercase tracking-widest mt-4">
            Get Ready to Record...
          </p>
        </div>
      )}

      {/* 3. Recording state */}
      {editorState === "recording" && (
        <div className="w-full max-w-md p-8 rounded-3xl border border-white/5 glass-panel shadow-2xl flex flex-col items-center text-center gap-6 animate-in fade-in duration-300">
          <div className="relative">
            <div className="w-20 h-20 rounded-full border border-red-500/20 flex items-center justify-center bg-red-500/5">
              <span className="w-8 h-8 rounded-full bg-red-600 animate-pulse" />
            </div>
            <span className="absolute top-0 right-0 px-2 py-0.5 rounded-full bg-red-500/20 text-red-400 text-[10px] font-bold border border-red-500/30 animate-pulse">
              LIVE
            </span>
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">Recording Active</h2>
            <p className="text-zinc-400 text-sm mt-1">
              Your browser window is currently being captured.
            </p>
          </div>

          <div className="px-6 py-3 bg-white/5 rounded-2xl border border-white/5 font-mono text-2xl font-bold text-violet-400 tracking-wider">
            {Math.floor(duration / 60).toString().padStart(2, "0")}:{(duration % 60).toString().padStart(2, "0")}
          </div>

          <div className="flex gap-3 w-full">
            <Button variant="secondary" onClick={handlePauseRecording} fullWidth>
              Pause
            </Button>
            <Button variant="danger" onClick={handleStopRecording} fullWidth>
              Stop & Save
            </Button>
          </div>

          <p className="text-[10px] text-zinc-500 flex items-center gap-1.5 justify-center">
            <AlertCircle className="w-3.5 h-3.5" /> Press <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 font-mono">Alt + Shift + R</kbd> to stop.
          </p>
        </div>
      )}

      {/* 4. Finalizing / Uploading remaining chunks */}
      {editorState === "finalizing" && (
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="w-12 h-12 border-4 border-violet-500/30 border-t-violet-500 rounded-full animate-spin" />
          <h2 className="text-lg font-bold text-white mt-2">Processing Video</h2>
          <p className="text-zinc-400 text-sm max-w-xs leading-relaxed">
            Uploading remaining progressive chunks and assembling files on cloud storage...
          </p>
        </div>
      )}

      {/* 5. Trimming & GIF progress indicators */}
      {(editorState === "trimming" || editorState === "gif") && (
        <div className="w-full max-w-sm p-8 rounded-3xl border border-white/5 glass-panel shadow-2xl flex flex-col items-center gap-5">
          <div className="w-12 h-12 border-4 border-violet-500/30 border-t-violet-500 rounded-full animate-spin" />
          <div className="text-center">
            <h2 className="text-lg font-bold text-white">
              {editorState === "trimming" ? "Applying Cuts & Re-uploading" : "Compiling GIF Teaser"}
            </h2>
            <p className="text-zinc-500 text-xs mt-1">This might take a few seconds...</p>
          </div>
          <div className="w-full bg-zinc-900 rounded-full h-2 overflow-hidden border border-white/5">
            <div
              className="bg-gradient-to-r from-violet-600 to-indigo-500 h-full rounded-full transition-all duration-300"
              style={{ width: `${actionProgress}%` }}
            />
          </div>
          <span className="text-sm font-semibold text-violet-400 font-mono">{actionProgress}%</span>
        </div>
      )}

      {/* 6. Editor state (Full trim timeline + player + sharing widgets) */}
      {editorState === "editor" && (
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-3 gap-6 animate-in fade-in duration-500">
          {/* Main Video View */}
          <div className="lg:col-span-2 flex flex-col gap-5">
            <div className="relative aspect-video rounded-3xl overflow-hidden border border-white/10 shadow-2xl bg-black">
              <video
                ref={videoPlayerRef}
                src={videoUrl}
                controls
                className="w-full h-full"
                onTimeUpdate={() => {
                  if (videoPlayerRef.current) {
                    const time = videoPlayerRef.current.currentTime
                    setCurrentPlayTime(time)

                    // Keep play loop inside the trim bounds
                    if (time < trimStart) {
                      videoPlayerRef.current.currentTime = trimStart
                    } else if (time > trimEnd) {
                      videoPlayerRef.current.currentTime = trimStart
                    }
                  }
                }}
              />
            </div>

            {/* Interactive Timeline Trimmer */}
            <div className="bg-white/5 p-5 rounded-3xl border border-white/5 backdrop-blur-xl">
              <TrimEditor
                videoUrl={videoUrl}
                duration={videoDuration}
                trimStart={trimStart}
                trimEnd={trimEnd}
                onChange={(start, end) => {
                  setTrimStart(start)
                  setTrimEnd(end)
                }}
                currentTime={currentPlayTime}
                onSeek={(time) => {
                  if (videoPlayerRef.current) {
                    videoPlayerRef.current.currentTime = time
                    setCurrentPlayTime(time)
                  }
                }}
              />
            </div>
          </div>

          {/* Right Action panel */}
          <div className="flex flex-col gap-6">
            {/* Share Widget */}
            <div className="bg-white/5 p-6 rounded-3xl border border-white/5 flex flex-col gap-4">
              <div className="flex items-center gap-2">
                <Share2 className="w-5 h-5 text-violet-400" />
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">Share Link</h3>
              </div>
              <p className="text-zinc-500 text-xs leading-relaxed">
                Video is stored in cloud and instantly viewable via the link below:
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  className="flex-1 bg-zinc-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs font-mono text-zinc-400 focus:outline-none select-all truncate"
                />
                <Button variant={isCopied ? "outline" : "primary"} size="sm" onClick={handleCopyLink}>
                  {isCopied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
            </div>

            {/* Editor Actions */}
            <div className="bg-white/5 p-6 rounded-3xl border border-white/5 flex flex-col gap-4 flex-1">
              <div className="flex items-center gap-2">
                <Scissors className="w-5 h-5 text-violet-400" />
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">Editor Panel</h3>
              </div>
              <p className="text-zinc-500 text-xs leading-relaxed">
                Refine details by selecting starting and ending parameters, or export dynamic thumbnail loops.
              </p>

              <div className="flex flex-col gap-3 mt-2">
                <Button variant="primary" onClick={handleTrimVideo} className="flex gap-2 items-center">
                  <Scissors className="w-4 h-4" />
                  Cut & Overwrite Video
                </Button>
                <Button variant="secondary" onClick={handleExportGif} className="flex gap-2 items-center">
                  <Gift className="w-4 h-4" />
                  Export Teaser GIF
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    const link = document.createElement("a")
                    link.href = videoUrl
                    link.download = `recording_${Date.now()}.webm`
                    link.click()
                  }}
                  className="flex gap-2 items-center">
                  <Download className="w-4 h-4" />
                  Download Local Video
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
