import "dotenv/config"

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  corsOrigins: optional("CORS_ORIGINS", "*")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),

  databaseUrl: required("DATABASE_URL"),

  jwtSecret: required("JWT_SECRET"),
  jwtExpiresIn: optional("JWT_EXPIRES_IN", "7d"),

  s3: {
    bucket: optional("S3_BUCKET_NAME"),
    accessKeyId: optional("S3_ACCESS_KEY_ID"),
    secretAccessKey: optional("S3_SECRET_ACCESS_KEY"),
    endpoint: optional("S3_ENDPOINT"),
    region: optional("S3_REGION", "auto"),
    publicUrlPrefix: optional("S3_PUBLIC_URL_PREFIX"),
    presignExpiresSeconds: Number(process.env.PRESIGN_EXPIRES_SECONDS ?? 900)
  }
}

/** True when object storage is configured well enough to presign uploads. */
export function isStorageConfigured(): boolean {
  const { bucket, accessKeyId, secretAccessKey, endpoint } = config.s3
  return !!(bucket && accessKeyId && secretAccessKey && endpoint)
}
