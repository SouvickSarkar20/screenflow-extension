import type { NextFunction, Request, Response } from "express"
import bcrypt from "bcryptjs"
import jwt from "jsonwebtoken"

import { config } from "./config.js"

export interface AuthUser {
  id: string
  email: string
}

// Augment Express Request so handlers can read req.user after authenticate().
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10)
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash)
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn
  } as jwt.SignOptions)
}

/**
 * Express middleware: requires a valid Bearer token. On success attaches
 * req.user; otherwise responds 401.
 */
export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or malformed Authorization header" })
    return
  }

  const token = header.slice("Bearer ".length)
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload & AuthUser
    req.user = { id: payload.id, email: payload.email }
    next()
  } catch {
    res.status(401).json({ error: "Invalid or expired token" })
  }
}
