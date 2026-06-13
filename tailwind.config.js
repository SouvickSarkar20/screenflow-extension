/** @type {import('tailwindcss').Config} */
module.exports = {
  mode: "jit",
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}", "./src/**/*.html", "./src/popup.tsx"],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: "hsl(250, 85%, 65%)",
          glow: "hsl(250, 90%, 72%)",
          accent: "hsl(160, 80%, 55%)",
          danger: "hsl(0, 75%, 60%)",
          dark: "hsl(230, 25%, 10%)",
          glass: "hsla(230, 25%, 18%, 0.85)",
          text: "hsl(0, 0%, 95%)",
          muted: "hsl(230, 15%, 60%)",
          border: "hsla(230, 20%, 40%, 0.3)"
        }
      }
    }
  },
  plugins: []
}
