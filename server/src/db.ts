import { PrismaClient } from "@prisma/client"

export const prisma = new PrismaClient()

/** Verifies the database connection at boot. Schema is managed via `prisma db push`. */
export async function connectDb(): Promise<void> {
  await prisma.$connect()
  console.log("[db] Connected via Prisma")
}
