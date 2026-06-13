import { useState, useEffect, useCallback, useRef } from "react"

export interface DeviceInfo {
  deviceId: string
  label: string
}

export const useMediaDevices = () => {
  const [cameras, setCameras] = useState<DeviceInfo[]>([])
  const [microphones, setMicrophones] = useState<DeviceInfo[]>([])
  const [selectedCamera, setSelectedCamera] = useState<string>("")
  const [selectedMicrophone, setSelectedMicrophone] = useState<string>("")
  const [hasCameraPermission, setHasCameraPermission] = useState<boolean | null>(null)
  const [hasMicPermission, setHasMicPermission] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Track current selections via refs so updateDeviceList can read them without
  // listing them as deps. Otherwise selecting a default device would recreate
  // the callback, re-fire the mount effect, and risk a re-render loop.
  const selectedCameraRef = useRef(selectedCamera)
  selectedCameraRef.current = selectedCamera
  const selectedMicrophoneRef = useRef(selectedMicrophone)
  selectedMicrophoneRef.current = selectedMicrophone

  const updateDeviceList = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      
      const videoDevices = devices
        .filter((device) => device.kind === "videoinput")
        .map((d) => ({ deviceId: d.deviceId, label: d.label || `Camera ${d.deviceId.slice(0, 5)}` }))
      
      const audioDevices = devices
        .filter((device) => device.kind === "audioinput")
        .map((d) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${d.deviceId.slice(0, 5)}` }))

      setCameras(videoDevices)
      setMicrophones(audioDevices)

      // Auto-select first devices if nothing selected
      if (videoDevices.length > 0 && !selectedCameraRef.current) {
        setSelectedCamera(videoDevices[0].deviceId)
      }
      if (audioDevices.length > 0 && !selectedMicrophoneRef.current) {
        setSelectedMicrophone(audioDevices[0].deviceId)
      }
    } catch (err) {
      console.error("Failed to enumerate devices:", err)
      setError("Failed to fetch media devices")
    }
  }, [])

  const requestPermissions = useCallback(async (video: boolean, audio: boolean) => {
    if (!video && !audio) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video, audio })
      if (video) setHasCameraPermission(true)
      if (audio) setHasMicPermission(true)
      stream.getTracks().forEach((track) => track.stop())
      await updateDeviceList()
    } catch (err: any) {
      // Mark only the device(s) we actually requested as denied — a blocked
      // camera must not also mark the microphone as unavailable.
      if (video) setHasCameraPermission(false)
      if (audio) setHasMicPermission(false)
      // Only surface a visible error when neither device could be acquired.
      if (video && audio) setError(err.message || "Permissions denied")
    }
  }, [updateDeviceList])

  useEffect(() => {
    // Initial check
    navigator.mediaDevices.enumerateDevices().then((devices) => {
      const hasLabels = devices.some((d) => d.label !== "")
      
      const hasVideo = devices.some((d) => d.kind === "videoinput")
      const hasAudio = devices.some((d) => d.kind === "audioinput")

      if (hasLabels) {
        setHasCameraPermission(hasVideo)
        setHasMicPermission(hasAudio)
        updateDeviceList()
      } else {
        // Request permissions to get labels if we don't have them
        requestPermissions(hasVideo, hasAudio)
      }
    })

    // Listen for device changes (plugged/unplugged)
    navigator.mediaDevices.addEventListener("devicechange", updateDeviceList)
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", updateDeviceList)
    }
  }, [updateDeviceList, requestPermissions])

  return {
    cameras,
    microphones,
    selectedCamera,
    selectedMicrophone,
    setSelectedCamera,
    setSelectedMicrophone,
    hasCameraPermission,
    hasMicPermission,
    error,
    requestPermissions
  }
}
