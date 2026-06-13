import { getApiBaseUrl, API_ENDPOINTS } from "~utils/apiConfig"

interface RequestOptions extends RequestInit {
  body?: any
}

/**
 * HTTP client that automatically injects JWT auth header.
 * Used for all API calls to the backend.
 */
export class ApiClient {
  private static async getToken(): Promise<string | null> {
    return new Promise((resolve) => {
      chrome.storage.local.get("auth-token", (result) => {
        resolve(result["auth-token"] || null)
      })
    })
  }

  static async request<T>(
    endpoint: string,
    options: RequestOptions = {}
  ): Promise<T> {
    const url = `${getApiBaseUrl()}${endpoint}`
    const token = await this.getToken()

    const headers: HeadersInit = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }

    if (token) {
      headers["Authorization"] = `Bearer ${token}`
    }

    const response = await fetch(url, {
      ...options,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new ApiError(errorData.error || "API request failed", response.status)
    }

    return response.json() as Promise<T>
  }

  static async post<T>(endpoint: string, body: any): Promise<T> {
    return this.request(endpoint, { method: "POST", body })
  }

  static async get<T>(endpoint: string): Promise<T> {
    return this.request(endpoint, { method: "GET" })
  }

  static async patch<T>(endpoint: string, body: any): Promise<T> {
    return this.request(endpoint, { method: "PATCH", body })
  }

  static async delete<T>(endpoint: string): Promise<T> {
    return this.request(endpoint, { method: "DELETE" })
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message)
    this.name = "ApiError"
  }
}
