import React, { useEffect, useRef, useState } from "react"
import {
  Video, Trash2, Download, Play, Clock,
  Link, Check, Loader, ChevronDown, AlertTriangle,
  Eye, EyeOff, AlertCircle
} from "lucide-react"

import { Button } from "~components/ui/Button"
import { useAuthStore } from "~store/useAuthStore"
import { getRecording, listRecordings, type RecordingMeta } from "~utils/recordingDb"

import "~styles/globals.css"

// ─── types ────────────────────────────────────────────────────────────────────

type ShareState = "ready" | "hidden" | "processing" | "failed"

// ─── helpers ──────────────────────────────────────────────────────────────────

function formatDuration(s: number) {
  const m = Math.floor(s / 60)
  return `${m}:${Math.floor(s % 60).toString().padStart(2, "0")}`
}

function formatDate(ms: number) {
  return new Date(ms).toLocaleString()
}

// Recordings without a share link after 3 minutes are treated as failed.
const SHARE_TIMEOUT_MS = 3 * 60 * 1000

function deriveShareState(
  rec: RecordingMeta,
  liveShareUrls: Record<string, string>,
  hiddenIds: Set<string>
): ShareState {
  if (hiddenIds.has(rec.id) || rec.isPublic === false) return "hidden"
  const url = liveShareUrls[rec.id] ?? rec.cloudUrl
  if (url) return "ready"
  if (Date.now() - rec.createdAt > SHARE_TIMEOUT_MS) return "failed"
  return "processing"
}

// ─── root ─────────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { isAuthenticated, isLoading: authLoading, checkAuth } = useAuthStore()

  useEffect(() => { checkAuth() }, [checkAuth])

  if (authLoading) {
    return (
      <div className="w-full h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
          <p className="text-xs text-zinc-500">Loading…</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <div className="w-full h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center gap-4 p-6 font-sans">
        <AlertCircle className="w-10 h-10 text-rose-400" />
        <div className="text-center">
          <h1 className="text-xl font-bold mb-1">Sign In Required</h1>
          <p className="text-zinc-400 text-sm">You need to be signed in to view your recordings.</p>
        </div>
        <Button onClick={() => window.close()}>Close</Button>
      </div>
    )
  }

  return <DashboardContent />
}

// ─── main content ─────────────────────────────────────────────────────────────

function DashboardContent() {
  const [recordings, setRecordings] = useState<RecordingMeta[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [videoUrl, setVideoUrl] = useState<string>("")
  const [videoLoading, setVideoLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [liveShareUrls, setLiveShareUrls] = useState<Record<string, string>>({})
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set())
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set())
  const [visMenuOpen, setVisMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const objectUrlRef = useRef<string | null>(null)

  const refresh = async () => {
    const list = await listRecordings()
    setRecordings(list)
    return list
  }

  // Initial load
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const list = await refresh()
      if (cancelled) return

      const urls: Record<string, string> = {}
      const hidden = new Set<string>()
      for (const meta of list) {
        if (meta.cloudUrl) urls[meta.id] = meta.cloudUrl
        if (meta.isPublic === false) hidden.add(meta.id)
      }
      setLiveShareUrls(urls)
      setHiddenIds(hidden)

      const params = new URLSearchParams(window.location.search)
      const requestedId = params.get("id")
      const initial = list.find((r) => r.id === requestedId) ?? list[0]
      if (initial) setSelectedId(initial.id)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [])

  // Live messages from background
  useEffect(() => {
    const handleMessage = (message: any) => {
      if (message.type === "RECORDING_CLOUD_URL_READY" && message.id && message.cloudUrl) {
        setLiveShareUrls((prev) => ({ ...prev, [message.id]: message.cloudUrl }))
        setHiddenIds((prev) => { const s = new Set(prev); s.delete(message.id); return s })
        refresh()
      }
      if (message.type === "RECORDING_VISIBILITY_CHANGED" && message.id) {
        if (!message.isPublic) {
          setLiveShareUrls((prev) => { const n = { ...prev }; delete n[message.id]; return n })
          setHiddenIds((prev) => new Set([...prev, message.id]))
          refresh()
        }
      }
    }
    chrome.runtime.onMessage.addListener(handleMessage)
    return () => chrome.runtime.onMessage.removeListener(handleMessage)
  }, [])

  // Load video blob — only when the recording is ready (not still processing)
  useEffect(() => {
    if (!selectedId) { setVideoUrl(""); return }

    const selectedRec = recordings.find((r) => r.id === selectedId)
    if (!selectedRec) return

    const state = deriveShareState(selectedRec, liveShareUrls, hiddenIds)
    if (state === "processing") {
      // Don't load the video yet — wait for it to finish processing
      setVideoUrl("")
      return
    }

    let cancelled = false
    setVideoLoading(true)
    ;(async () => {
      const record = await getRecording(selectedId)
      if (cancelled || !record) { setVideoLoading(false); return }
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      const url = URL.createObjectURL(record.blob)
      objectUrlRef.current = url
      if (!cancelled) { setVideoUrl(url); setVideoLoading(false) }
    })()
    return () => { cancelled = true }
  }, [selectedId, recordings, liveShareUrls, hiddenIds])

  useEffect(() => () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [])

  // ── handlers ────────────────────────────────────────────────────────────────

  const handleDelete = async (id: string) => {
    setDeletingIds((prev) => new Set([...prev, id]))
    await new Promise<void>((resolve) => {
      chrome.runtime.sendMessage({ type: "DELETE_RECORDING", id }, () => resolve())
    })
    setLiveShareUrls((prev) => { const n = { ...prev }; delete n[id]; return n })
    setHiddenIds((prev) => { const s = new Set(prev); s.delete(id); return s })
    setDeletingIds((prev) => { const s = new Set(prev); s.delete(id); return s })
    const list = await refresh()
    if (selectedId === id) setSelectedId(list[0]?.id ?? null)
  }

  const handleHide = (id: string) => {
    setVisMenuOpen(false)
    setLiveShareUrls((prev) => { const n = { ...prev }; delete n[id]; return n })
    setHiddenIds((prev) => new Set([...prev, id]))
    chrome.runtime.sendMessage({ type: "MAKE_RECORDING_PRIVATE", id })
  }

  const handleShare = (id: string) => {
    setVisMenuOpen(false)
    setHiddenIds((prev) => { const s = new Set(prev); s.delete(id); return s })
    chrome.runtime.sendMessage({ type: "MAKE_RECORDING_PUBLIC", id })
  }

  const handleDownload = async (id: string) => {
    const record = await getRecording(id)
    if (!record) return
    const url = URL.createObjectURL(record.blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${record.title.replace(/[^\w.-]+/g, "_")}.webm`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleCopy = (url: string) => {
    navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // ── derived ─────────────────────────────────────────────────────────────────

  const selected = recordings.find((r) => r.id === selectedId) ?? null
  const selectedShareState = selected
    ? deriveShareState(selected, liveShareUrls, hiddenIds)
    : null
  const selectedShareUrl = selectedId
    ? (liveShareUrls[selectedId] ?? selected?.cloudUrl ?? null)
    : null

  // ── render ───────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans relative overflow-hidden">
      <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] rounded-full bg-violet-600/8 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-20%] right-[-10%] w-[50%] h-[50%] rounded-full bg-indigo-600/8 blur-[120px] pointer-events-none" />

      <div className="relative max-w-6xl mx-auto px-6 py-8">
        {/* Header */}
        <div className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/30">
            <Video className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-zinc-100 to-zinc-400">
              My Recordings
            </h1>
            <p className="text-xs text-zinc-500 mt-0.5">
              {recordings.length} {recordings.length === 1 ? "recording" : "recordings"}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-4 py-32">
            <div className="w-10 h-10 border-2 border-violet-500/30 border-t-violet-500 rounded-full animate-spin" />
            <p className="text-zinc-500 text-sm">Loading your recordings…</p>
          </div>
        ) : recordings.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Player panel */}
            <div className="lg:col-span-2 flex flex-col gap-4">

              {/* Video area */}
              <div className="relative aspect-video rounded-2xl overflow-hidden border border-white/10 shadow-2xl bg-zinc-900">
                {selectedShareState === "processing" ? (
                  <ProcessingPlaceholder />
                ) : videoLoading ? (
                  <VideoLoadingPlaceholder />
                ) : videoUrl ? (
                  <video src={videoUrl} controls autoPlay className="w-full h-full" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-zinc-700">
                    <Play className="w-12 h-12" />
                  </div>
                )}
              </div>

              {/* Recording info + actions */}
              {selected && (
                <div className="flex flex-col gap-3 bg-white/[0.03] px-5 py-4 rounded-2xl border border-white/5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white truncate">{selected.title}</h3>
                      <div className="flex items-center gap-3 text-xs text-zinc-500 mt-1">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {formatDuration(selected.duration)}
                        </span>
                        <span>{formatDate(selected.createdAt)}</span>
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleDownload(selected.id)}
                        title="Save to your computer">
                        <Download className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => handleDelete(selected.id)}
                        disabled={deletingIds.has(selected.id)}
                        title="Delete recording">
                        {deletingIds.has(selected.id)
                          ? <Loader className="w-4 h-4 animate-spin" />
                          : <Trash2 className="w-4 h-4" />}
                      </Button>
                    </div>
                  </div>

                  <ShareRow
                    id={selected.id}
                    state={selectedShareState!}
                    shareUrl={selectedShareUrl}
                    copied={copied}
                    visMenuOpen={visMenuOpen}
                    setVisMenuOpen={setVisMenuOpen}
                    onCopy={handleCopy}
                    onHide={handleHide}
                    onShare={handleShare}
                  />
                </div>
              )}
            </div>

            {/* Sidebar */}
            <div className="flex flex-col gap-2">
              {recordings.map((rec) => {
                const state = deriveShareState(rec, liveShareUrls, hiddenIds)
                return (
                  <RecordingListItem
                    key={rec.id}
                    rec={rec}
                    isActive={rec.id === selectedId}
                    state={state}
                    isDeleting={deletingIds.has(rec.id)}
                    onSelect={() => setSelectedId(rec.id)}
                    onDelete={() => handleDelete(rec.id)}
                  />
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── processing placeholder ───────────────────────────────────────────────────

function ProcessingPlaceholder() {
  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-8 text-center">
      {/* Animated rings */}
      <div className="relative flex items-center justify-center">
        <div className="absolute w-20 h-20 rounded-full border-2 border-violet-500/20 animate-ping" />
        <div className="absolute w-14 h-14 rounded-full border-2 border-violet-500/30 animate-ping [animation-delay:300ms]" />
        <div className="w-12 h-12 rounded-full bg-violet-500/10 border-2 border-violet-500/40 flex items-center justify-center">
          <Video className="w-5 h-5 text-violet-400" />
        </div>
      </div>
      <div>
        <p className="text-sm font-semibold text-zinc-200">Finishing up your recording…</p>
        <p className="text-xs text-zinc-500 mt-1">Your video will appear here in a moment</p>
      </div>
      <div className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="w-1.5 h-1.5 rounded-full bg-violet-500/50 animate-bounce"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </div>
    </div>
  )
}

// ─── video loading skeleton ───────────────────────────────────────────────────

function VideoLoadingPlaceholder() {
  return (
    <div className="w-full h-full flex items-center justify-center bg-zinc-900">
      <div className="w-10 h-10 border-2 border-white/10 border-t-white/40 rounded-full animate-spin" />
    </div>
  )
}

// ─── share row ────────────────────────────────────────────────────────────────

interface ShareRowProps {
  id: string
  state: ShareState
  shareUrl: string | null | undefined
  copied: boolean
  visMenuOpen: boolean
  setVisMenuOpen: (v: boolean) => void
  onCopy: (url: string) => void
  onHide: (id: string) => void
  onShare: (id: string) => void
}

function ShareRow({
  id, state, shareUrl, copied,
  visMenuOpen, setVisMenuOpen,
  onCopy, onHide, onShare
}: ShareRowProps) {
  if (state === "ready" && shareUrl) {
    return (
      <div className="flex items-center gap-2 p-3 rounded-xl bg-violet-500/10 border border-violet-500/20">
        <Link className="w-3.5 h-3.5 text-violet-400 shrink-0" />
        <span className="flex-1 text-xs font-mono text-zinc-300 truncate">{shareUrl}</span>
        <button
          onClick={() => onCopy(shareUrl)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors shrink-0">
          {copied
            ? <><Check className="w-3.5 h-3.5" /> Copied!</>
            : <><Link className="w-3.5 h-3.5" /> Copy Link</>}
        </button>
        <VisibilityMenu
          open={visMenuOpen}
          setOpen={setVisMenuOpen}
          state="ready"
          id={id}
          onHide={onHide}
          onShare={onShare}
        />
      </div>
    )
  }

  if (state === "hidden") {
    return (
      <div className="flex items-center gap-2 p-3 rounded-xl bg-white/[0.03] border border-white/5">
        <EyeOff className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        <span className="flex-1 text-xs text-zinc-500">Only you can see this</span>
        <VisibilityMenu
          open={visMenuOpen}
          setOpen={setVisMenuOpen}
          state="hidden"
          id={id}
          onHide={onHide}
          onShare={onShare}
        />
      </div>
    )
  }

  if (state === "failed") {
    return (
      <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-500/5 border border-rose-500/15">
        <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
        <span className="flex-1 text-xs text-rose-300">Couldn't create a share link</span>
        <button
          onClick={() => onShare(id)}
          className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 text-xs font-semibold transition-colors shrink-0">
          Try Again
        </button>
      </div>
    )
  }

  // processing
  return (
    <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/5 text-xs text-zinc-500">
      <Loader className="w-3.5 h-3.5 animate-spin shrink-0 text-violet-400" />
      <span>Getting your share link ready…</span>
    </div>
  )
}

// ─── visibility menu ──────────────────────────────────────────────────────────

function VisibilityMenu({
  open, setOpen, state, id, onHide, onShare
}: {
  open: boolean
  setOpen: (v: boolean) => void
  state: "ready" | "hidden"
  id: string
  onHide: (id: string) => void
  onShare: (id: string) => void
}) {
  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-semibold transition-colors text-zinc-400 hover:text-zinc-200">
        {state === "ready"
          ? <><Eye className="w-3.5 h-3.5 text-violet-400" /> Anyone</>
          : <><EyeOff className="w-3.5 h-3.5" /> Only me</>}
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1.5 w-48 bg-zinc-900 border border-white/10 rounded-xl overflow-hidden shadow-xl z-20">
            {state === "ready" ? (
              <button
                onClick={() => onHide(id)}
                className="w-full flex items-center gap-2.5 px-4 py-3 text-xs text-zinc-300 hover:bg-white/5 transition-colors">
                <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
                Stop sharing with others
              </button>
            ) : (
              <button
                onClick={() => onShare(id)}
                className="w-full flex items-center gap-2.5 px-4 py-3 text-xs text-zinc-300 hover:bg-white/5 transition-colors">
                <Eye className="w-3.5 h-3.5 text-violet-400" />
                Share with anyone
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ─── recording list item ──────────────────────────────────────────────────────

function RecordingListItem({
  rec, isActive, state, isDeleting, onSelect, onDelete
}: {
  rec: RecordingMeta
  isActive: boolean
  state: ShareState
  isDeleting: boolean
  onSelect: () => void
  onDelete: () => void
}) {
  return (
    <div className={`group relative flex items-center gap-3 p-3 pr-11 rounded-2xl border transition-all ${
      isActive
        ? "bg-violet-600/15 border-violet-500/40"
        : "bg-white/[0.03] border-white/5 hover:bg-white/[0.06] hover:border-white/10"
    } ${isDeleting ? "opacity-50 pointer-events-none" : ""}`}>
      <button onClick={onSelect} className="flex items-center gap-3 flex-1 min-w-0 text-left">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
          isActive ? "bg-violet-600 text-white" : "bg-white/5 text-zinc-500"
        }`}>
          {isDeleting
            ? <Loader className="w-4 h-4 animate-spin" />
            : state === "processing"
              ? <Loader className="w-4 h-4 animate-spin text-violet-400" />
              : <Play className="w-4 h-4 fill-current" />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-zinc-200 truncate">{rec.title}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <p className="text-[10px] text-zinc-500">
              {formatDuration(rec.duration)} · {formatDate(rec.createdAt)}
            </p>
            {state === "ready" && (
              <span className="text-[10px] text-violet-400 flex items-center gap-0.5">
                <Eye className="w-2.5 h-2.5" /> Shared
              </span>
            )}
            {state === "hidden" && (
              <span className="text-[10px] text-zinc-500 flex items-center gap-0.5">
                <EyeOff className="w-2.5 h-2.5" /> Only me
              </span>
            )}
            {state === "processing" && (
              <span className="text-[10px] text-violet-400/70">Finishing up…</span>
            )}
            {state === "failed" && (
              <span className="text-[10px] text-rose-400 flex items-center gap-0.5">
                <AlertTriangle className="w-2.5 h-2.5" /> Try again
              </span>
            )}
          </div>
        </div>
      </button>
      <button
        onClick={onDelete}
        title="Delete"
        className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-zinc-600 hover:text-rose-400 hover:bg-rose-500/10 transition-colors opacity-0 group-hover:opacity-100">
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}

// ─── empty state ──────────────────────────────────────────────────────────────

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-32 text-center">
      <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
        <Video className="w-8 h-8 text-zinc-700" />
      </div>
      <div>
        <h2 className="text-base font-bold text-zinc-300">No recordings yet</h2>
        <p className="text-zinc-500 text-sm mt-1 max-w-xs">
          Click the ScreenFlow icon in your browser and hit record to get started.
        </p>
      </div>
    </div>
  )
}
