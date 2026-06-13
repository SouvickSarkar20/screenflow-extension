import cors from "cors"
import express, { type NextFunction, type Request, type Response } from "express"

import { config, isStorageConfigured } from "./config.js"
import { connectDb } from "./db.js"
import { authRouter } from "./routes/auth.js"
import { recordingsRouter } from "./routes/recordings.js"

const app = express()

// CORS: allow the configured origins, or any origin when "*" is set.
const allowAll = config.corsOrigins.includes("*")
app.use(
  cors({
    origin: allowAll ? true : config.corsOrigins,
    credentials: true
  })
)

app.use(express.json({ limit: "1mb" }))

app.get("/health", (_req, res) => {
  res.json({ ok: true, storageConfigured: isStorageConfigured() })
})

app.use("/auth", authRouter)
app.use("/recordings", recordingsRouter)

// 404 fallback.
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" })
})

// Central error handler so thrown async errors return JSON, not HTML.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[error]", err)
  res.status(500).json({ error: "Internal server error" })
})

async function start() {
  await connectDb()
  app.listen(config.port, () => {
    console.log(`[server] Listening on http://localhost:${config.port}`)
    if (!isStorageConfigured()) {
      console.warn(
        "[server] Object storage not configured — /recordings/presign will return 503."
      )
    }
  })
}

start().catch((err) => {
  console.error("[server] Failed to start:", err)
  process.exit(1)
})
