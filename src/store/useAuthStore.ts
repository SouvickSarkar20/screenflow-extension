import { create } from "zustand"
import { ApiClient, ApiError } from "~services/apiClient"
import { API_ENDPOINTS } from "~utils/apiConfig"
import type { AuthUser, AuthResponse } from "~types/auth"

interface AuthState {
  token: string | null
  user: AuthUser | null
  isAuthenticated: boolean
  isLoading: boolean
  error: string | null

  login: (email: string, password: string) => Promise<void>
  signup: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  checkAuth: () => Promise<void>
  clearError: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  user: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,

  login: async (email: string, password: string) => {
    set({ isLoading: true, error: null })
    try {
      const response = await ApiClient.post<AuthResponse>(
        API_ENDPOINTS.login,
        { email, password }
      )
      
      // Store token in chrome.storage.local
      await new Promise<void>((resolve) => {
        chrome.storage.local.set({ "auth-token": response.token }, () => {
          resolve()
        })
      })

      set({
        token: response.token,
        user: response.user,
        isAuthenticated: true,
        isLoading: false,
        error: null
      })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Login failed"
      set({ isLoading: false, error: message, isAuthenticated: false })
      throw err
    }
  },

  signup: async (email: string, password: string) => {
    set({ isLoading: true, error: null })
    try {
      const response = await ApiClient.post<AuthResponse>(
        API_ENDPOINTS.signup,
        { email, password }
      )
      
      // Store token in chrome.storage.local
      await new Promise<void>((resolve) => {
        chrome.storage.local.set({ "auth-token": response.token }, () => {
          resolve()
        })
      })

      set({
        token: response.token,
        user: response.user,
        isAuthenticated: true,
        isLoading: false,
        error: null
      })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Signup failed"
      set({ isLoading: false, error: message, isAuthenticated: false })
      throw err
    }
  },

  logout: async () => {
    await new Promise<void>((resolve) => {
      chrome.storage.local.remove("auth-token", () => {
        resolve()
      })
    })

    set({
      token: null,
      user: null,
      isAuthenticated: false,
      isLoading: false,
      error: null
    })
  },

  checkAuth: async () => {
    set({ isLoading: true })
    try {
      const token = await new Promise<string | null>((resolve) => {
        chrome.storage.local.get("auth-token", (result) => {
          resolve(result["auth-token"] || null)
        })
      })

      if (!token) {
        set({ token: null, user: null, isAuthenticated: false, isLoading: false })
        return
      }

      // Verify token is still valid by calling /auth/me
      try {
        const response = await ApiClient.get<{ user: AuthUser }>(API_ENDPOINTS.me)
        set({
          token,
          user: response.user,
          isAuthenticated: true,
          isLoading: false,
          error: null
        })
      } catch (err) {
        // Token is invalid or expired; clear it
        await new Promise<void>((resolve) => {
          chrome.storage.local.remove("auth-token", () => {
            resolve()
          })
        })
        set({ token: null, user: null, isAuthenticated: false, isLoading: false })
      }
    } catch (err) {
      set({ isLoading: false, error: "Failed to check auth" })
    }
  },

  clearError: () => set({ error: null })
}))
