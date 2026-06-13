import { Router } from "express"
import { z } from "zod"

import type { Recording } from "@prisma/client"

import { asyncHandler } from "../asyncHandler.js"
import { authenticate } from "../auth.js"
import { prisma } from "../db.js"
import { deleteObject, presignUpload } from "../storage.js"

export const recordingsRouter = Router()

recordingsRouter.use(authenticate)

function serialize(row: Recording) {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    storageKey: row.storageKey,
    isPublic: row.isPublic,
    duration: row.duration,
    sizeBytes: Number(row.sizeBytes),
    mimeType: row.mimeType,
    createdAt: row.createdAt
  }
}

const presignSchema = z.object({
  fileName: z.string().min(1).max(255),
  contentType: z.string().min(1).max(100).default("video/webm")
})

// POST /recordings/presign — get a short-lived upload URL.
recordingsRouter.post("/presign", asyncHandler(async (req, res) => {
  const parsed = presignSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "fileName is required" })
    return
  }

  try {
    const result = await presignUpload(
      req.user!.id,
      parsed.data.fileName,
      parsed.data.contentType
    )
    res.json(result)
  } catch (err: any) {
    if (err?.statusCode === 503) {
      res.status(503).json({ error: err.message })
      return
    }
    throw err
  }
}))

const createSchema = z.object({
  title: z.string().min(1).max(255),
  storageKey: z.string().min(1).max(500),
  url: z.string().url().max(1000),
  duration: z.number().int().nonnegative().default(0),
  sizeBytes: z.number().int().nonnegative().default(0),
  mimeType: z.string().max(100).default("video/webm")
})

// POST /recordings — register metadata for an uploaded recording.
recordingsRouter.post("/", asyncHandler(async (req, res) => {
  const parsed = createSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid recording payload" })
    return
  }

  const { title, storageKey, url, duration, sizeBytes, mimeType } = parsed.data
  const recording = await prisma.recording.create({
    data: {
      userId: req.user!.id,
      title,
      storageKey,
      url,
      duration,
      sizeBytes: BigInt(sizeBytes),
      mimeType
    }
  })
  res.status(201).json({ recording: serialize(recording) })
}))

// GET /recordings — list the current user's recordings, newest first.
recordingsRouter.get("/", asyncHandler(async (req, res) => {
  const recordings = await prisma.recording.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: "desc" }
  })
  res.json({ recordings: recordings.map(serialize) })
}))

const patchSchema = z.object({
  isPublic: z.boolean(),
  url: z.string().url().max(1000).optional(),
  storageKey: z.string().min(1).max(500).optional()
})

// PATCH /recordings/:id — toggle public/private visibility.
recordingsRouter.patch("/:id", asyncHandler(async (req, res) => {
  const parsed = patchSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "isPublic (boolean) is required" })
    return
  }

  const recording = await prisma.recording.findFirst({
    where: { id: req.params.id, userId: req.user!.id }
  })
  if (!recording) {
    res.status(404).json({ error: "Recording not found" })
    return
  }

  if (!parsed.data.isPublic) {
    // Making private: delete from R2 and clear storage fields.
    if (recording.storageKey) {
      try {
        await deleteObject(recording.storageKey)
        console.log(`[recordings] Deleted R2 object: ${recording.storageKey}`)
      } catch (err) {
        console.warn("[recordings] Failed to delete R2 object:", err)
      }
    }
    await prisma.recording.update({
      where: { id: recording.id },
      data: { isPublic: false, url: null, storageKey: null }
    })
  } else {
    // Making public: update with new upload details if provided.
    await prisma.recording.update({
      where: { id: recording.id },
      data: {
        isPublic: true,
        ...(parsed.data.url && { url: parsed.data.url }),
        ...(parsed.data.storageKey && { storageKey: parsed.data.storageKey })
      }
    })
  }

  res.json({ success: true })
}))

// DELETE /recordings/:id — remove a recording the caller owns.
recordingsRouter.delete("/:id", asyncHandler(async (req, res) => {
  const recording = await prisma.recording.findFirst({
    where: { id: req.params.id, userId: req.user!.id }
  })

  if (!recording) {
    res.status(404).json({ error: "Recording not found" })
    return
  }

  await prisma.recording.delete({ where: { id: recording.id } })

  if (recording.storageKey) {
    try {
      await deleteObject(recording.storageKey)
      console.log(`[recordings] Deleted R2 object: ${recording.storageKey}`)
    } catch (err) {
      console.warn("[recordings] Failed to delete stored object:", err)
    }
  }

  res.json({ success: true })
}))
