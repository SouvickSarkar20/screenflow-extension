import React, { useState } from "react"
import { Mail, Lock, Loader, AlertCircle, CheckCircle } from "lucide-react"
import { useAuthStore } from "~store/useAuthStore"
import { Button } from "~components/ui/Button"

interface SignupFormProps {
  onToggleLogin: () => void
}

export function SignupForm({ onToggleLogin }: SignupFormProps) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const { isLoading, error, clearError, signup } = useAuthStore()

  const passwordsMatch = password.length > 0 && password === confirmPassword
  const strength = getPasswordStrength(password)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!passwordsMatch) return
    clearError()
    await signup(email, password).catch(() => {})
  }

  return (
    <div className="p-6 flex flex-col gap-5">
      <div>
        <h2 className="text-base font-bold text-zinc-100">Create account</h2>
        <p className="text-xs text-zinc-500 mt-0.5">Join ScreenFlow to start recording</p>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="signup-email" className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
            Email
          </label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500 pointer-events-none" />
            <input
              id="signup-email"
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
          <label htmlFor="signup-password" className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
            Password
          </label>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500 pointer-events-none" />
            <input
              id="signup-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min. 8 characters"
              disabled={isLoading}
              autoComplete="new-password"
              required
              minLength={8}
              className="w-full pl-9 pr-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500/40 disabled:opacity-50 transition-colors"
            />
          </div>
          {password && <StrengthBar strength={strength} />}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="signup-confirm" className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
            Confirm Password
          </label>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500 pointer-events-none" />
            <input
              id="signup-confirm"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              disabled={isLoading}
              autoComplete="new-password"
              required
              className={`w-full pl-9 pr-3 py-2.5 bg-white/5 border rounded-xl text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-2 disabled:opacity-50 transition-colors ${
                confirmPassword && !passwordsMatch
                  ? "border-rose-500/40 focus:ring-rose-500/30"
                  : "border-white/10 focus:ring-violet-500/40 focus:border-violet-500/40"
              }`}
            />
          </div>
          {confirmPassword && !passwordsMatch && (
            <p className="text-[11px] text-rose-400">Passwords do not match</p>
          )}
          {passwordsMatch && (
            <p className="text-[11px] text-emerald-400 flex items-center gap-1">
              <CheckCircle className="w-3 h-3" /> Passwords match
            </p>
          )}
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          disabled={isLoading || !email || !password || !passwordsMatch}>
          {isLoading ? (
            <><Loader className="w-4 h-4 animate-spin" /> Creating account…</>
          ) : (
            "Create Account"
          )}
        </Button>
      </form>

      <p className="text-xs text-zinc-500 text-center">
        Already have an account?{" "}
        <button
          type="button"
          onClick={onToggleLogin}
          disabled={isLoading}
          className="text-violet-400 hover:text-violet-300 font-medium disabled:opacity-50 transition-colors">
          Sign in
        </button>
      </p>
    </div>
  )
}

type Strength = "weak" | "fair" | "good" | "strong"

function getPasswordStrength(password: string): Strength {
  let score = 0
  if (password.length >= 8) score++
  if (password.length >= 12) score++
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++
  if (/[0-9]/.test(password)) score++
  if (/[!@#$%^&*]/.test(password)) score++
  if (score <= 1) return "weak"
  if (score <= 2) return "fair"
  if (score <= 3) return "good"
  return "strong"
}

function StrengthBar({ strength }: { strength: Strength }) {
  const filled = { weak: 1, fair: 2, good: 3, strong: 4 }[strength]
  const color = {
    weak: "bg-rose-500",
    fair: "bg-orange-500",
    good: "bg-yellow-500",
    strong: "bg-emerald-500"
  }[strength]
  const label = { weak: "Weak", fair: "Fair", good: "Good", strong: "Strong" }[strength]
  const labelColor = {
    weak: "text-rose-400",
    fair: "text-orange-400",
    good: "text-yellow-400",
    strong: "text-emerald-400"
  }[strength]

  return (
    <div className="flex items-center gap-2 mt-0.5">
      <div className="flex gap-1 flex-1">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`h-1 flex-1 rounded-full transition-colors ${i < filled ? color : "bg-white/10"}`} />
        ))}
      </div>
      <span className={`text-[10px] font-semibold ${labelColor}`}>{label}</span>
    </div>
  )
}
