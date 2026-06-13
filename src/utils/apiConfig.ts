// API configuration — centralized endpoint management
export const getApiBaseUrl = (): string => {
  // In development, defaults to production droplet IP
  // In production, reads from environment or chrome.storage.local
  const baseUrl = process.env.PLASMO_PUBLIC_API_URL || "http://168.144.117.195:4000"
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl
}

export const API_ENDPOINTS = {
  signup: "/auth/signup",
  login: "/auth/login",
  me: "/auth/me",
  presignUpload: "/recordings/presign",
  createRecording: "/recordings",
  listRecordings: "/recordings",
  deleteRecording: (id: string) => `/recordings/${id}`,
  updateRecording: (id: string) => `/recordings/${id}`
} as const
