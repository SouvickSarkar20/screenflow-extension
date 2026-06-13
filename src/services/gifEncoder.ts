import { GIFEncoder, quantize, applyPalette } from "gifenc"

import { fixWebMDuration } from "~utils/webm"

/**
 * A compact helper.
 * Renders canvas frames extracted from a video segment at 10fps for 5s
 * and assembles them into an animated GIF.
 */
export const extractGifFrames = (
  videoBlob: Blob,
  startTime: number,
  duration: number = 5,
  onProgress: (progress: number) => void
): Promise<Blob> => {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video")
    video.src = URL.createObjectURL(videoBlob)
    video.muted = true
    video.playsInline = true
    
    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d")
    const frames: ImageData[] = []
    
    // We want 10 frames per second
    const fps = 10
    const totalFrames = duration * fps
    const interval = 1 / fps
    let frameCount = 0

    video.onloadedmetadata = async () => {
      // Keep GIF dimensions relatively small (e.g. max 320px width) to keep file size low and encoding fast!
      const scale = Math.min(320 / video.videoWidth, 1)
      canvas.width = video.videoWidth * scale
      canvas.height = video.videoHeight * scale

      await fixWebMDuration(video)

      // Capture a frame each time a seek settles. Setting onseeked before the
      // first seek means the initial frame at startTime is captured by the
      // same handler as every subsequent frame — no duplicated first frame.
      video.onseeked = () => {
        captureFrame()
      }
      video.currentTime = startTime
    }

    const captureFrame = () => {
      if (frameCount >= totalFrames) {
        compileGif(frames, canvas.width, canvas.height, onProgress)
          .then(resolve)
          .catch(reject)
        
        // Cleanup
        video.pause()
        URL.revokeObjectURL(video.src)
        return
      }

      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height))
      }

      frameCount++
      onProgress(Math.round((frameCount / totalFrames) * 40)) // First 40% of progress is frame extraction

      video.currentTime = startTime + frameCount * interval
    }

    video.onerror = (err) => {
      reject(new Error("Failed to load video for GIF extraction"))
    }
  })
}

/**
 * Encodes extracted canvas frames into an animated GIF using the gifenc library.
 */
async function compileGif(
  frames: ImageData[],
  width: number,
  height: number,
  onProgress: (progress: number) => void
): Promise<Blob> {
  const gif = GIFEncoder()
  const totalFrames = frames.length

  for (let f = 0; f < totalFrames; f++) {
    const frame = frames[f]
    const data = frame.data

    // 1. Quantize the pixels to get a 256-color palette
    const palette = quantize(data, 256, { format: "rgba8888" })

    // 2. Map the RGBA pixels to color indexes in the palette
    const index = applyPalette(data, palette, "rgba8888")

    // 3. Write frame to the encoder (GIF frame delay is in centiseconds, 10fps -> 100ms -> 10cs)
    gif.writeFrame(index, width, height, {
      palette,
      delay: 100
    })

    onProgress(40 + Math.round(((f + 1) / totalFrames) * 60))
  }

  gif.finish()
  return new Blob([gif.bytes()], { type: "image/gif" })
}

