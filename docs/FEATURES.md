# ScreenFlow Technical Features & Highlights

This document provides deep technical explanations of the core features and architectural decisions in ScreenFlow, detailing why they were chosen and how they are implemented.

---

## 1. Zero-Dependency S3/R2 Multipart Upload

Standard AWS S3 SDK packages (`@aws-sdk/client-s3`) are heavy (several megabytes), which would significantly increase the extension bundle size and slow down browser performance. 

ScreenFlow implements a custom AWS Signature V4 signer from scratch using only browser-native **Web Crypto APIs** (`window.crypto.subtle`). It supports progressive multipart chunk uploads directly to Cloudflare R2 or AWS S3 without any external dependencies.

### Key Signer Highlights
*   **Cryptographic Functions**: Derived key signatures are calculated using native HMAC-SHA256 importations:
    ```typescript
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "HMAC", hash: { name: "SHA-256" } },
      false,
      ["sign"]
    )
    return crypto.subtle.sign("HMAC", cryptoKey, dataBuffer)
    ```
*   **Progressive Upload Logic**: Video streams are uploaded in chunks. If the total recording size is small (under 5MB), the system uses a single HTTP `PUT` request instead of a multipart upload, saving three network round-trips.

---

## 2. Local-Offline Fallback Mode

If no S3 credentials (`PLASMO_PUBLIC_S3_*`) are configured, ScreenFlow falls back to **local offline mode**. This allows the application to run fully without cloud services:

*   **In-Memory Buffering**: Captured video chunks are buffered locally in the browser's IndexedDB.
*   **Instant Playback**: Generates local playback blob URLs (`blob:chrome-extension://...`) to enable immediate playback.
*   **Cloud Sync Toggle**: Users can choose to publish local recordings. The extension will fetch the cached blob from IndexedDB, obtain a presigned URL, and upload it to the cloud, making the video shareable.

---

## 3. In-Browser Canvas-Based Trimmer

Trimming video in the browser typically requires native binaries like WebAssembly FFmpeg (`ffmpeg.wasm`), which is a heavy 30MB download and demands significant CPU resources.

ScreenFlow implements a lightweight, browser-native trimmer that processes video within milliseconds using the Canvas API:

```
  Original WebM Blob
         │
         ▼
  Seek Video to TrimStart (Set playbackRate = 2.0)
         │
         ▼
  Capture Canvas stream at 30 FPS ──► Add original audio track
         │
         ▼
  Feed tracks into MediaRecorder ──► Capture frames in real time
         │
         ▼
  Compile new WebM Blob (Release memory)
```

1.  **Speed**: Plays the video at double speed (`playbackRate = 2.0`) to complete the trim twice as fast.
2.  **Visual Capture**: Captures the canvas stream at 30 FPS (`canvas.captureStream(30)`) and draws video frames to the canvas in real time.
3.  **Audio Sync**: Extracts the audio track from the original video using browser-native APIs and merges it with the canvas video stream.
4.  **Save**: Feeds the combined stream into a new `MediaRecorder` instance to generate a trimmed WebM blob, which is then uploaded to R2 to overwrite the original video.

---

## 4. Canvas-Based GIF Teaser Encoder

ScreenFlow includes a utility to generate a 5-second animated GIF teaser from any part of the recording, useful for email previews and sharing. It uses a lightweight palette mapper to generate high-quality GIFs with small file sizes:

*   **Resolution Downscaling**: Automatically downscales video frames to a maximum width of 320px to keep the final GIF file size small and speed up processing.
*   **Frame Extraction**: Seeks the video at 10 frames per second over the selected segment, extracting RGBA `ImageData` from the canvas.
*   **Color Quantization**: Uses the `gifenc` library to generate a custom 256-color palette for each frame using color quantization:
    ```typescript
    const palette = quantize(rgbaData, 256, { format: "rgba8888" })
    const index = applyPalette(rgbaData, palette, "rgba8888")
    gif.writeFrame(index, width, height, { palette, delay: 100 })
    ```
*   **Trigger Download**: Packages the compiled bytes into an `image/gif` Blob and triggers a browser download dialog.

---

## 5. Web Audio API Mixing

During recording, combining system audio (tabs/windows) with the microphone requires audio track mixing to prevent feeds from overriding each other. ScreenFlow uses the **Web Audio API** to mix these signals:

```typescript
// Initialize mixing context
const audioCtx = new AudioContext()
const dest = audioCtx.createMediaStreamDestination()

// Route system audio and microphone sources to the destination mixer
const source1 = audioCtx.createMediaStreamSource(screenStream)
const source2 = audioCtx.createMediaStreamSource(micStream)

source1.connect(dest)
source2.connect(dest)

// Add mixed audio track to final recording stream
tracks.push(...dest.stream.getAudioTracks())
```

This ensures that system sound and voice recordings are mixed into a single audio track, creating a synchronized video.
