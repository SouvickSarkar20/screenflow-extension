export interface RecordingOptions {
  microphoneEnabled: boolean
  microphoneDeviceId?: string
}

export interface PartInfo {
  PartNumber: number
  ETag: string
}

export interface MultipartSession {
  uploadId: string
  key: string
  parts: PartInfo[]
}
