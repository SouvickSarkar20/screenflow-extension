import React, { useRef, useEffect, useState } from "react"

import { fixWebMDuration } from "~utils/webm"

interface TrimEditorProps {
  videoUrl: string
  duration: number
  trimStart: number
  trimEnd: number
  onChange: (start: number, end: number) => void
  currentTime: number
  onSeek: (time: number) => void
}

export const TrimEditor: React.FC<TrimEditorProps> = ({
  videoUrl,
  duration,
  trimStart,
  trimEnd,
  onChange,
  currentTime,
  onSeek
}) => {
  const timelineRef = useRef<HTMLDivElement>(null)
  const [thumbnails, setThumbnails] = useState<string[]>([])
  const isDragging = useRef<"start" | "end" | "progress" | null>(null)

  // Generate 8 video thumbnails for the timeline background
  useEffect(() => {
    if (!videoUrl || duration <= 0) return

    const generateThumbnails = async () => {
      const urls: string[] = []
      const video = document.createElement("video")
      video.src = videoUrl
      video.muted = true
      video.playsInline = true
      
      const canvas = document.createElement("canvas")
      const ctx = canvas.getContext("2d")
      canvas.width = 120
      canvas.height = 70

      const steps = 8
      const stepDuration = duration / steps

      const captureFrame = (time: number): Promise<string> => {
        return new Promise((resolve) => {
          video.currentTime = time
          video.onseeked = () => {
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
              resolve(canvas.toDataURL("image/jpeg", 0.6))
            } else {
              resolve("")
            }
          }
        })
      }

      video.onloadedmetadata = async () => {
        await fixWebMDuration(video)

        for (let i = 0; i < steps; i++) {
          const t = i * stepDuration
          const dataUrl = await captureFrame(t)
          urls.push(dataUrl)
        }
        setThumbnails(urls)
      }
    }

    generateThumbnails()
  }, [videoUrl, duration])

  // Drag handles management
  const handleTimelineMouseDown = (e: React.MouseEvent, type: "start" | "end" | "progress") => {
    e.stopPropagation()
    isDragging.current = type
    document.addEventListener("mousemove", handleMouseMove)
    document.addEventListener("mouseup", handleMouseUp)
  }

  const handleMouseMove = (e: MouseEvent) => {
    if (!timelineRef.current || !isDragging.current) return

    const rect = timelineRef.current.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percentage = Math.max(0, Math.min(1, clickX / rect.width))
    const selectedTime = percentage * duration

    if (isDragging.current === "start") {
      const newStart = Math.min(selectedTime, trimEnd - 0.5)
      onChange(newStart, trimEnd)
      onSeek(newStart)
    } else if (isDragging.current === "end") {
      const newEnd = Math.max(selectedTime, trimStart + 0.5)
      onChange(trimStart, newEnd)
      onSeek(newEnd)
    } else if (isDragging.current === "progress") {
      onSeek(selectedTime)
    }
  }

  const handleMouseUp = () => {
    isDragging.current = null
    document.removeEventListener("mousemove", handleMouseMove)
    document.removeEventListener("mouseup", handleMouseUp)
  }

  const getPercent = (time: number) => {
    return duration > 0 ? (time / duration) * 100 : 0
  }

  return (
    <div className="w-full flex flex-col gap-3 font-sans select-none">
      <div className="flex items-center justify-between text-xs text-zinc-400 font-semibold px-1">
        <span>Trim Start: <strong className="text-violet-400">{trimStart.toFixed(1)}s</strong></span>
        <span>Trim End: <strong className="text-violet-400">{trimEnd.toFixed(1)}s</strong></span>
      </div>

      <div
        ref={timelineRef}
        className="h-[70px] bg-zinc-900 border border-white/5 rounded-2xl relative overflow-visible cursor-pointer flex items-center shadow-inner"
        onClick={(e) => {
          if (!timelineRef.current) return
          const rect = timelineRef.current.getBoundingClientRect()
          const clickX = e.clientX - rect.left
          const percentage = clickX / rect.width
          onSeek(percentage * duration)
        }}>
        
        {/* Thumbnails Background */}
        <div className="absolute inset-0 flex pointer-events-none opacity-40 rounded-2xl overflow-hidden">
          {thumbnails.map((src, i) => (
            <img key={i} src={src} className="flex-1 h-full object-cover border-r border-black/20" alt="" />
          ))}
        </div>

        {/* Selected Window Overlay Highlight */}
        <div
          className="absolute h-full bg-violet-500/10 border-y-2 border-violet-500/50 pointer-events-none"
          style={{
            left: `${getPercent(trimStart)}%`,
            width: `${getPercent(trimEnd - trimStart)}%`
          }}
        />

        {/* Start Drag Handle */}
        <div
          onMouseDown={(e) => handleTimelineMouseDown(e, "start")}
          style={{ left: `${getPercent(trimStart)}%` }}
          className="absolute top-0 bottom-0 w-3 -ml-1.5 bg-violet-500 rounded-l-lg cursor-ew-resize hover:bg-violet-400 transition-colors shadow-lg flex items-center justify-center border-y border-l border-white/20">
          <div className="w-[1.5px] h-4 bg-white/60" />
        </div>

        {/* End Drag Handle */}
        <div
          onMouseDown={(e) => handleTimelineMouseDown(e, "end")}
          style={{ left: `${getPercent(trimEnd)}%` }}
          className="absolute top-0 bottom-0 w-3 -ml-1.5 bg-violet-500 rounded-r-lg cursor-ew-resize hover:bg-violet-400 transition-colors shadow-lg flex items-center justify-center border-y border-r border-white/20">
          <div className="w-[1.5px] h-4 bg-white/60" />
        </div>

        {/* Current Time Seek Bar */}
        <div
          onMouseDown={(e) => handleTimelineMouseDown(e, "progress")}
          style={{ left: `${getPercent(currentTime)}%` }}
          className="absolute top-[-4px] bottom-[-4px] w-1 bg-white cursor-ew-resize shadow-2xl flex items-center justify-center">
          <div className="w-3 h-3 rounded-full bg-white border-2 border-violet-600 shadow" />
        </div>
      </div>
    </div>
  )
}
