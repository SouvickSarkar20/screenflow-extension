import type { PartInfo } from "~types/recording"

/**
 * Whether valid S3/R2 credentials are configured at build time. When false the
 * uploader runs in local-only mock mode and the UI should reflect that.
 */
export function isCloudConfigured(): boolean {
  return (
    !!process.env.PLASMO_PUBLIC_S3_BUCKET_NAME &&
    !!process.env.PLASMO_PUBLIC_S3_ACCESS_KEY_ID &&
    !!process.env.PLASMO_PUBLIC_S3_SECRET_ACCESS_KEY &&
    !!process.env.PLASMO_PUBLIC_S3_ENDPOINT
  )
}

export class MultipartUploadService {
  private bucketName: string
  private accessKeyId: string
  private secretAccessKey: string
  private endpoint: string
  private region: string
  private publicUrlPrefix: string

  private isRealS3: boolean = false
  private localChunks: Blob[] = []
  private uploadId: string = ""
  private key: string = ""
  private parts: PartInfo[] = []
  private partNumber: number = 0
  private pendingBuffer: Blob[] = []
  private pendingBufferSize: number = 0
  private activeUploads: Promise<void>[] = []

  constructor() {
    this.bucketName = process.env.PLASMO_PUBLIC_S3_BUCKET_NAME || ""
    this.accessKeyId = process.env.PLASMO_PUBLIC_S3_ACCESS_KEY_ID || ""
    this.secretAccessKey = process.env.PLASMO_PUBLIC_S3_SECRET_ACCESS_KEY || ""
    this.endpoint = process.env.PLASMO_PUBLIC_S3_ENDPOINT || ""
    this.region = process.env.PLASMO_PUBLIC_S3_REGION || "auto"
    this.publicUrlPrefix = process.env.PLASMO_PUBLIC_S3_PUBLIC_URL_PREFIX || ""

    // Verify if we have sufficient credentials for real S3/R2 upload
    this.isRealS3 =
      !!this.bucketName &&
      !!this.accessKeyId &&
      !!this.secretAccessKey &&
      !!this.endpoint
  }

  /**
   * Initializes a new upload session. The actual S3 multipart initiation is
   * deferred until finalize() — if the total blob is small enough a single PUT
   * is used instead, saving two extra round-trips.
   */
  public async createSession(fileName: string): Promise<string> {
    this.localChunks = []
    this.parts = []
    this.partNumber = 0
    this.pendingBuffer = []
    this.pendingBufferSize = 0
    this.activeUploads = []
    this.uploadId = ""
    this.key = `recordings/${Date.now()}_${fileName}`

    if (!this.isRealS3) {
      console.log("[S3 Service] Operating in LOCAL MOCK mode. No S3 config found.")
      this.uploadId = "local_mock_session"
    }

    return this.uploadId
  }

  private async initiateMultipart(): Promise<void> {
    const t0 = performance.now()
    const url = `${this.endpoint}/${this.bucketName}/${encodeURI(this.key)}?uploads`
    const headers = await this.getSignedHeaders("POST", url, "")
    console.log(`[Upload] initiateMultipart signing took ${(performance.now() - t0).toFixed(0)} ms`)
    const t1 = performance.now()
    const response = await fetch(url, { method: "POST", headers })
    console.log(`[Upload] initiateMultipart fetch took ${(performance.now() - t1).toFixed(0)} ms — status: ${response.status}`)
    if (!response.ok) {
      throw new Error(`Failed to initiate multipart upload: ${response.statusText}`)
    }
    const text = await response.text()
    const match = text.match(/<UploadId>([\s\S]*?)<\/UploadId>/)
    if (!match?.[1]) throw new Error("Invalid S3 XML response: Missing UploadId")
    this.uploadId = match[1]
    console.log(`[Upload] Multipart initiated. Upload ID: ${this.uploadId}`)
  }

  /**
   * Uploads a video chunk progressively. Multipart is only initiated when the
   * buffered data crosses the 5 MB S3 minimum-part-size threshold.
   */
  public async uploadChunk(blob: Blob): Promise<void> {
    this.localChunks.push(blob)

    if (!this.isRealS3) {
      this.partNumber++
      console.log(`[S3 Service] Mock uploading chunk #${this.partNumber} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`)
      return
    }

    this.pendingBuffer.push(blob)
    this.pendingBufferSize += blob.size

    // S3 requires parts to be at least 5 MB (except the last part).
    // Only start multipart and flush when we actually hit that threshold.
    if (this.pendingBufferSize >= 5 * 1024 * 1024) {
      if (!this.uploadId) {
        await this.initiateMultipart()
      }

      const partBlob = new Blob(this.pendingBuffer, { type: "video/webm" })
      this.pendingBuffer = []
      this.pendingBufferSize = 0
      this.partNumber++

      const uploadPromise = this.uploadPartToS3(partBlob, this.partNumber)
      this.activeUploads.push(uploadPromise)
      try {
        await uploadPromise
      } finally {
        this.activeUploads = this.activeUploads.filter(p => p !== uploadPromise)
      }
    }
  }

  private async uploadPartToS3(blob: Blob, currentPart: number): Promise<void> {
    try {
      console.log(`[S3 Service] Uploading part #${currentPart} (${(blob.size / 1024 / 1024).toFixed(2)} MB) to S3...`)
      const url = `${this.endpoint}/${this.bucketName}/${encodeURI(this.key)}?partNumber=${currentPart}&uploadId=${encodeURIComponent(this.uploadId)}`
      
      const buffer = await blob.arrayBuffer()
      const headers = await this.getSignedHeaders("PUT", url, buffer)

      const response = await fetch(url, {
        method: "PUT",
        headers,
        body: buffer
      })

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed S3 PUT request: ${response.statusText} - ${errorText}`)
      }

      const etag = response.headers.get("ETag") || ""
      if (!etag) {
        throw new Error("Missing ETag header from S3 upload. Make sure your bucket CORS configuration exposes the ETag header.")
      }

      this.parts.push({
        PartNumber: currentPart,
        ETag: etag.replace(/"/g, "") // S3 etags usually have quotes
      })

      console.log(`[S3 Service] Part #${currentPart} uploaded successfully. ETag: ${etag}`)
    } catch (err: any) {
      console.error(`[S3 Service] Error uploading part #${currentPart}.`, err)
      throw err // Propagate the error so finalization doesn't proceed with a broken upload
    }
  }

  /**
   * Completes the upload session and returns the shareable URL
   */
  public async finalize(): Promise<string> {
    if (!this.isRealS3) {
      console.log("[S3 Service] Finalizing local recording...")
      return URL.createObjectURL(new Blob(this.localChunks, { type: "video/webm" }))
    }

    const s3Url = this.publicUrlPrefix
      ? `${this.publicUrlPrefix}/${this.key}`
      : `${this.endpoint}/${this.bucketName}/${this.key}`

    try {
      // Small file: multipart was never initiated — use a single PUT (1 round-trip vs 3).
      if (!this.uploadId && this.pendingBuffer.length > 0) {
        const totalStart = performance.now()
        const body = new Blob(this.pendingBuffer, { type: "video/webm" })
        this.pendingBuffer = []
        console.log(`[Upload] START single PUT — size: ${(body.size / 1024).toFixed(1)} KB, key: ${this.key}`)

        const t0 = performance.now()
        const buffer = await body.arrayBuffer()
        console.log(`[Upload] arrayBuffer() took ${(performance.now() - t0).toFixed(0)} ms`)

        const t1 = performance.now()
        const url = `${this.endpoint}/${this.bucketName}/${encodeURI(this.key)}`
        const headers = await this.getSignedHeaders("PUT", url, buffer)
        console.log(`[Upload] SigV4 signing took ${(performance.now() - t1).toFixed(0)} ms`)

        const t2 = performance.now()
        const response = await fetch(url, { method: "PUT", headers, body: buffer })
        console.log(`[Upload] fetch PUT took ${(performance.now() - t2).toFixed(0)} ms — status: ${response.status}`)

        if (!response.ok) {
          const errorText = await response.text()
          throw new Error(`Failed S3 PUT: ${response.statusText} - ${errorText}`)
        }
        console.log(`[Upload] DONE — total: ${(performance.now() - totalStart).toFixed(0)} ms → ${s3Url}`)
        return s3Url
      }

      console.log("[S3 Service] Completing multipart upload on S3...")

      if (this.activeUploads.length > 0) {
        await Promise.all(this.activeUploads)
      }

      // Flush remaining buffer as the final part
      if (this.pendingBuffer.length > 0) {
        if (!this.uploadId) await this.initiateMultipart()
        const partBlob = new Blob(this.pendingBuffer, { type: "video/webm" })
        this.pendingBuffer = []
        this.pendingBufferSize = 0
        this.partNumber++
        await this.uploadPartToS3(partBlob, this.partNumber)
      }

      const url = `${this.endpoint}/${this.bucketName}/${encodeURI(this.key)}?uploadId=${encodeURIComponent(this.uploadId)}`
      let xml = '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
      for (const part of [...this.parts].sort((a, b) => a.PartNumber - b.PartNumber)) {
        xml += `<Part><PartNumber>${part.PartNumber}</PartNumber><ETag>&quot;${part.ETag}&quot;</ETag></Part>`
      }
      xml += "</CompleteMultipartUpload>"

      const headers = await this.getSignedHeaders("POST", url, xml)
      const response = await fetch(url, { method: "POST", headers, body: xml })
      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to complete multipart: ${response.statusText} - ${errorText}`)
      }

      console.log(`[S3 Service] Multipart upload complete: ${s3Url}`)
      return s3Url
    } catch (err) {
      console.error("[S3 Service] Upload failed, returning local blob.", err)
      return URL.createObjectURL(new Blob(this.localChunks, { type: "video/webm" }))
    }
  }

  public getKey(): string {
    return this.key
  }

  public async deleteObject(key: string): Promise<void> {
    if (!this.isRealS3) {
      console.log(`[Upload] Mock delete for key: ${key}`)
      return
    }
    const t0 = performance.now()
    const url = `${this.endpoint}/${this.bucketName}/${encodeURI(key)}`
    const headers = await this.getSignedHeaders("DELETE", url, "")
    const response = await fetch(url, { method: "DELETE", headers })
    // 404 is fine — object already gone
    if (!response.ok && response.status !== 404) {
      throw new Error(`Failed to delete R2 object: ${response.status} ${response.statusText}`)
    }
    console.log(`[Upload] Deleted R2 object "${key}" in ${(performance.now() - t0).toFixed(0)} ms`)
  }

  public getLocalBlob(): Blob {
    return new Blob(this.localChunks, { type: "video/webm" })
  }

  /**
   * AWS Signature V4 Generator using native Web Crypto APIs (No external dependencies)
   */
  private async getSignedHeaders(
    method: string,
    urlStr: string,
    body: ArrayBuffer | string
  ): Promise<Record<string, string>> {
    const url = new URL(urlStr)
    const host = url.host
    const path = url.pathname
    const query = url.search.substring(1)
    
    const datetime = new Date().toISOString().replace(/[:\-]|\.\d{3}/g, "")
    const date = datetime.substring(0, 8)
    const service = "s3"

    // SHA256 of payload
    let payloadHash = ""
    if (body === "") {
      payloadHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" // empty hash
    } else {
      const hashBuffer = await crypto.subtle.digest(
        "SHA-256", 
        typeof body === "string" ? new TextEncoder().encode(body) : body
      )
      payloadHash = this.bufferToHex(hashBuffer)
    }

    const headers: Record<string, string> = {
      "host": host,
      "x-amz-date": datetime,
      "x-amz-content-sha256": payloadHash
    }

    const sortedHeaderKeys = Object.keys(headers).sort()
    const canonicalHeaders = sortedHeaderKeys
      .map((k) => `${k}:${headers[k]}`)
      .join("\n") + "\n"
    const signedHeaders = sortedHeaderKeys.join(";")

    // RFC 3986 compliant URI encoding helper for AWS V4 signatures
    const uriEncode = (str: string) => 
      encodeURIComponent(str).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())

    // Canonical Query string sorted
    const canonicalQuery = query
      ? query
          .split("&")
          .map((p) => {
            const idx = p.indexOf("=")
            const k = idx !== -1 ? decodeURIComponent(p.substring(0, idx)) : decodeURIComponent(p)
            const v = idx !== -1 ? decodeURIComponent(p.substring(idx + 1)) : ""
            // AWS requires strict URI encoding. For empty parameters, append '='
            return v !== "" ? `${uriEncode(k)}=${uriEncode(v)}` : `${uriEncode(k)}=`
          })
          .sort()
          .join("&")
      : ""

    const canonicalRequest = [
      method,
      path,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash
    ].join("\n")

    const reqHash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(canonicalRequest)
    )
    const canonicalRequestHash = this.bufferToHex(reqHash)

    const credentialScope = `${date}/${this.region}/${service}/aws4_request`
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      datetime,
      credentialScope,
      canonicalRequestHash
    ].join("\n")

    // Cryptographic keys derivation
    const kDate = await this.hmacSha256(new TextEncoder().encode("AWS4" + this.secretAccessKey), date)
    const kRegion = await this.hmacSha256(kDate, this.region)
    const kService = await this.hmacSha256(kRegion, service)
    const kSigning = await this.hmacSha256(kService, "aws4_request")

    const signatureBytes = await this.hmacSha256(kSigning, stringToSign)
    const signature = this.bufferToHex(signatureBytes)

    headers["Authorization"] = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    
    return headers
  }

  private async hmacSha256(key: BufferSource, data: string): Promise<ArrayBuffer> {
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "HMAC", hash: { name: "SHA-256" } },
      false,
      ["sign"]
    )
    return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data))
  }

  private bufferToHex(buffer: ArrayBuffer): string {
    return Array.from(new Uint8Array(buffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  }
}
