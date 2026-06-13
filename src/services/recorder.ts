export class ScreenRecorder {
  private mediaRecorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private onDataAvailable: ((blob: Blob) => void) | null = null
  private onStop: (() => void) | null = null

  constructor(
    stream: MediaStream,
    onDataAvailable: (blob: Blob) => void,
    onStop: () => void
  ) {
    this.stream = stream
    this.onDataAvailable = onDataAvailable
    this.onStop = onStop

    // Determine the best supported mimeType
    const mimeType = this.getSupportedMimeType()
    
    this.mediaRecorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 2500000 // 2.5 Mbps for HD quality
    })

    this.mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0 && this.onDataAvailable) {
        this.onDataAvailable(event.data)
      }
    }

    this.mediaRecorder.onstop = () => {
      if (this.onStop) {
        this.onStop()
      }
    }
  }

  public start(timesliceMs: number = 4000): void {
    if (this.mediaRecorder && this.mediaRecorder.state === "inactive") {
      this.mediaRecorder.start(timesliceMs)
    }
  }

  public pause(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
      this.mediaRecorder.pause()
    }
  }

  public resume(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
      this.mediaRecorder.resume()
    }
  }

  public stop(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      this.mediaRecorder.stop()
    }
    
    // Stop all tracks on the active stream
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop())
    }
  }

  private getSupportedMimeType(): string {
    const types = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm;codecs=h264,opus",
      "video/webm"
    ]
    
    for (const type of types) {
      if (MediaRecorder.isTypeSupported(type)) {
        return type
      }
    }
    return ""
  }
}
