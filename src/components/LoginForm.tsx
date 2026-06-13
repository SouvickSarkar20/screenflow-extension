import React, { useState } from "react"
import { Mail, Lock, Loader, AlertCircle } from "lucide-react"
import { useAuthStore } from "~store/useAuthStore"
import { Button } from "~components/ui/Button"

interface LoginFormProps {
  onToggleSignup: () => void
}

export function LoginForm({ onToggleSignup }: LoginFormProps) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const { isLoading, error, clearError, login } = useAuthStore()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearError()
    await login(email, password).catch(() => {})
  }

  return (
    <div className="p-6 flex flex-col gap-5">
      <div>
        <h2 className="text-base font-bold text-zinc-100">Welcome back</h2>
        <p className="text-xs text-zinc-500 mt-0.5">Sign in to your ScreenFlow account</p>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-email" className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
            Email
          </label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500 pointer-events-none" />
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              disabled={isLoading}
              autoComplete="email"
              required
              className="w-full pl-9 pr-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500/40 disabled:opacity-50 transition-colors"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-password" className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
            Password
          </label>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500 pointer-events-none" />
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              disabled={isLoading}
              autoComplete="current-password"
              required
              className="w-full pl-9 pr-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500/40 disabled:opacity-50 transition-colors"
            />
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          disabled={isLoading || !email || !password}>
          {isLoading ? (
            <><Loader className="w-4 h-4 animate-spin" /> Signing in…</>
          ) : (
            "Sign In"
          )}
        </Button>
      </form>

      <p className="text-xs text-zinc-500 text-center">
        No account?{" "}
        <button
          type="button"
          onClick={onToggleSignup}
          disabled={isLoading}
          className="text-violet-400 hover:text-violet-300 font-medium disabled:opacity-50 transition-colors">
          Create one
        </button>
      </p>
    </div>
  )
}
