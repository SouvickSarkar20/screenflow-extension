import React, { useEffect, useRef, useState } from "react"

interface AudioWaveformProps {
  deviceId: string
  isEnabled: boolean
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({ deviceId, isEnabled }) => {
  const [audioLevel, setAudioLevel] = useState<number[]>([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10])
  const animationRef = useRef<number | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)

  useEffect(() => {
    if (!isEnabled || !deviceId) {
      cleanup()
      // Reset to idle animation levels
      setAudioLevel([4, 6, 5, 8, 4, 6, 7, 5, 8, 6, 4, 5])
      return
    }

    const startMonitoring = async () => {
      try {
        cleanup()

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: deviceId } }
        })
        streamRef.current = stream

        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
        const audioContext = new AudioContextClass()
        audioContextRef.current = audioContext

        const source = audioContext.createMediaStreamSource(stream)
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 64
        analyserRef.current = analyser
        source.connect(analyser)

        const bufferLength = analyser.frequencyBinCount
        const dataArray = new Uint8Array(bufferLength)

        const updateLevel = () => {
          if (!analyserRef.current) return
          
          analyserRef.current.getByteFrequencyData(dataArray)
          
          // Downsample to 12 bars for our SVG widget
          const levels: number[] = []
          const step = Math.floor(dataArray.length / 12) || 1
          
          for (let i = 0; i < 12; i++) {
            const index = i * step
            const val = dataArray[index] || 0
            // Normalize level to a height range (4 to 28px)
            const height = Math.max(4, Math.min(28, (val / 255) * 28))
            levels.push(height)
          }
          
          setAudioLevel(levels)
          animationRef.current = requestAnimationFrame(updateLevel)
        }

        updateLevel()
      } catch (err) {
        console.error("Error starting microphone monitoring for waveform:", err)
      }
    }

    startMonitoring()

    return () => cleanup()
  }, [deviceId, isEnabled])

  const cleanup = () => {
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current)
      animationRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close()
      audioContextRef.current = null
    }
    analyserRef.current = null
  }

  return (
    <div className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-950/40 rounded-lg border border-white/5 h-10 w-full justify-center">
      {audioLevel.map((level, index) => (
        <span
          key={index}
          className="w-1 rounded-full bg-gradient-to-t from-violet-600 to-indigo-400 transition-all duration-75"
          style={{
            height: `${level}px`
          }}
        />
      ))}
    </div>
  )
}
