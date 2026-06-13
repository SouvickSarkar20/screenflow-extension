import React, { useEffect } from "react"
import { AlertCircle, CheckCircle, Info, X } from "lucide-react"

export type ToastType = "success" | "error" | "info"

interface ToastProps {
  message: string
  type?: ToastType
  onClose: () => void
  duration?: number
}

export const Toast: React.FC<ToastProps> = ({
  message,
  type = "info",
  onClose,
  duration = 4000
}) => {
  useEffect(() => {
    const timer = setTimeout(() => {
      onClose()
    }, duration)
    return () => clearTimeout(timer)
  }, [duration, onClose])

  const icons = {
    success: <CheckCircle className="w-5 h-5 text-emerald-400" />,
    error: <AlertCircle className="w-5 h-5 text-rose-400" />,
    info: <Info className="w-5 h-5 text-violet-400" />
  }

  const styles = {
    success: "border-emerald-500/20 bg-emerald-950/20 text-emerald-200",
    error: "border-rose-500/20 bg-rose-950/20 text-rose-200",
    info: "border-violet-500/20 bg-violet-950/20 text-violet-200"
  }

  return (
    <div className={`flex items-center gap-3 p-4 border rounded-xl backdrop-blur-xl shadow-2xl transition-all duration-300 transform translate-y-0 opacity-100 ${styles[type]}`}>
      {icons[type]}
      <p className="text-sm font-medium flex-1">{message}</p>
      <button
        onClick={onClose}
        className="p-1 hover:bg-white/5 rounded-lg transition-colors text-zinc-400 hover:text-white">
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}
