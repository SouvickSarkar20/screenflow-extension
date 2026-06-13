import { create } from "zustand"

export type RecordingState = "idle" | "starting" | "recording" | "paused" | "stopping" | "finished" | "error"

interface RecordingStore {
  status: RecordingState
  duration: number
  error: string | null
  shareUrl: string | null
  
  setStatus: (status: RecordingState) => void
  setDuration: (duration: number) => void
  setError: (error: string | null) => void
  setShareUrl: (url: string | null) => void
  reset: () => void
}

export const useRecordingStore = create<RecordingStore>((set) => ({
  status: "idle",
  duration: 0,
  error: null,
  shareUrl: null,

  setStatus: (status) => set({ status }),
  setDuration: (duration) => set({ duration }),
  setError: (error) => set({ error }),
  setShareUrl: (shareUrl) => set({ shareUrl }),
  
  reset: () => set({
    status: "idle",
    duration: 0,
    error: null,
    shareUrl: null
  })
}))
