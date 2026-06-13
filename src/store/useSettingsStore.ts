import { create } from "zustand"
import { persist } from "zustand/middleware"

interface SettingsState {
  microphoneEnabled: boolean
  microphoneDeviceId: string
  setMicrophoneEnabled: (enabled: boolean) => void
  setMicrophoneDeviceId: (id: string) => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      microphoneEnabled: true,
      microphoneDeviceId: "",
      setMicrophoneEnabled: (microphoneEnabled) => set({ microphoneEnabled }),
      setMicrophoneDeviceId: (microphoneDeviceId) => set({ microphoneDeviceId })
    }),
    { name: "screenflow-settings" }
  )
)
