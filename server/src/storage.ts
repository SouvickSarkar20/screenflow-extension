import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"

import { config, isStorageConfigured } from "./config.js"

let client: S3Client | null = null

function getClient(): S3Client {
  if (!client) {
    client = new S3Client({
      region: config.s3.region,
      endpoint: config.s3.endpoint || undefined,
      // Required for S3-compatible providers like Cloudflare R2.
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.s3.accessKeyId,
        secretAccessKey: config.s3.secretAccessKey
      }
    })
  }
  return client
}

/** Builds the publicly viewable URL for a stored object. */
export function publicUrlFor(key: string): string {
  if (config.s3.publicUrlPrefix) {
    return `${config.s3.publicUrlPrefix.replace(/\/$/, "")}/${key}`
  }
  return `${config.s3.endpoint.replace(/\/$/, "")}/${config.s3.bucket}/${key}`
}

export interface PresignResult {
  uploadUrl: string
  key: string
  publicUrl: string
  expiresIn: number
}

/**
 * Creates a short-lived presigned PUT URL the client uploads directly to. The
 * storage credentials never leave the server — this is what replaces the old
 * client-side AWS signing.
 */
export async function presignUpload(
  userId: string,
  fileName: string,
  contentType: string
): Promise<PresignResult> {
  if (!isStorageConfigured()) {
    throw Object.assign(new Error("Object storage is not configured"), {
      statusCode: 503
    })
  }

  const safeName = fileName.replace(/[^\w.-]+/g, "_") || "recording.webm"
  const key = `recordings/${userId}/${Date.now()}_${safeName}`

  const command = new PutObjectCommand({
    Bucket: config.s3.bucket,
    Key: key,
    ContentType: contentType
  })

  const uploadUrl = await getSignedUrl(getClient(), command, {
    expiresIn: config.s3.presignExpiresSeconds
  })

  return {
    uploadUrl,
    key,
    publicUrl: publicUrlFor(key),
    expiresIn: config.s3.presignExpiresSeconds
  }
}

/** Deletes an object from the bucket. Best-effort; missing objects are ignored. */
export async function deleteObject(key: string): Promise<void> {
  if (!isStorageConfigured()) return
  await getClient().send(
    new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: key })
  )
}
