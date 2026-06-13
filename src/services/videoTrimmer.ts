import { fixWebMDuration } from "~utils/webm"

/**
 * Pure client-side video trimming service
 * Plays the video from startTime to endTime, captures the canvas stream,
 * and records it into a new trimmed Blob.
 */
export const trimVideo = (
  videoBlob: Blob,
  startTime: number,
  endTime: number,
  onProgress: (progress: number) => void
): Promise<Blob> => {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video")
    video.src = URL.createObjectURL(videoBlob)
    video.muted = true
    video.playsInline = true
    video.playbackRate = 2.0 // Trim at 2x speed for faster UX!

    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d")

    video.onloadedmetadata = async () => {
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight

      await fixWebMDuration(video)

      video.currentTime = startTime
      video.addEventListener("seeked", startTrimmingRecording, { once: true })
    }

    const startTrimmingRecording = () => {
      // Setup capture stream once we reach the start time
      const canvasStream = canvas.captureStream(30) // 30 fps
      
      // Attempt to extract and append audio track from original video if present
      let audioTrack: MediaStreamTrack | null = null
      try {
        const videoStream = (video as any).captureStream || (video as any).mozCaptureStream
        if (videoStream) {
          const originalStream = videoStream.call(video)
          const audioTracks = originalStream.getAudioTracks()
          if (audioTracks.length > 0) {
            audioTrack = audioTracks[0]
            canvasStream.addTrack(audioTrack)
          }
        }
      } catch (e) {
        console.warn("Could not capture original audio track for trimming:", e)
      }

      const recorder = new MediaRecorder(canvasStream, {
        mimeType: "video/webm;codecs=vp9"
      })

      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data)
        }
      }

      recorder.onstop = () => {
        const trimmedBlob = new Blob(chunks, { type: "video/webm" })
        resolve(trimmedBlob)
        
        // Clean up
        video.pause()
        URL.revokeObjectURL(video.src)
      }

      // Start recording
      recorder.start()
      video.play()

      const drawFrame = () => {
        if (video.paused || video.ended) return

        if (video.currentTime >= endTime) {
          recorder.stop()
          return
        }

        // Draw video frame to canvas
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        }

        // Report progress percentage
        const currentElapsed = video.currentTime - startTime
        const totalDuration = endTime - startTime
        const percent = Math.min(99, Math.round((currentElapsed / totalDuration) * 100))
        onProgress(percent)

        requestAnimationFrame(drawFrame)
      }

      requestAnimationFrame(drawFrame)
    }

    video.onerror = (err) => {
      reject(new Error("Failed to load video for trimming"))
    }
  })
}
