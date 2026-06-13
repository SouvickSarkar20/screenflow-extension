import { Router } from "express"
import { z } from "zod"

import { Prisma } from "@prisma/client"

import { asyncHandler } from "../asyncHandler.js"
import { authenticate, hashPassword, signToken, verifyPassword } from "../auth.js"
import { prisma } from "../db.js"

export const authRouter = Router()

const credentialsSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(200)
})

authRouter.post("/signup", asyncHandler(async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid email or password (min 8 chars)" })
    return
  }

  const email = parsed.data.email.toLowerCase()
  const passwordHash = await hashPassword(parsed.data.password)

  try {
    const created = await prisma.user.create({
      data: { email, passwordHash },
      select: { id: true, email: true }
    })
    res.status(201).json({ token: signToken(created), user: created })
  } catch (err) {
    // P2002 = unique constraint failed (email already registered).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      res.status(409).json({ error: "Email already registered" })
      return
    }
    throw err
  }
}))

authRouter.post("/login", asyncHandler(async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid email or password" })
    return
  }

  const email = parsed.data.email.toLowerCase()
  const row = await prisma.user.findUnique({ where: { email } })

  // Always run a comparison-shaped failure to avoid leaking which emails exist.
  if (!row || !(await verifyPassword(parsed.data.password, row.passwordHash))) {
    res.status(401).json({ error: "Invalid credentials" })
    return
  }

  const user = { id: row.id, email: row.email }
  res.json({ token: signToken(user), user })
}))

authRouter.get("/me", authenticate, (req, res) => {
  res.json({ user: req.user })
})
