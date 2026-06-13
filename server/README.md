# ScreenFlow Server

Express + TypeScript backend for the ScreenFlow Chrome extension. Handles authentication, recording metadata, and presigned upload URLs for Cloudflare R2.

## Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 18+ |
| Framework | Express 4 |
| Database | Neon (serverless Postgres) via Prisma |
| Storage | Cloudflare R2 via AWS SDK v3 |
| Auth | JWT (`jsonwebtoken`) + bcrypt (`bcryptjs`) |
| Validation | Zod |

## Quick Start

```bash
npm install
cp .env.example .env   # fill in your values
npm run db:push        # create tables in Neon
npm run dev            # start with hot-reload on :4000
```

## Scripts

| Script | Description |
|---|---|
| `npm run dev` | Start dev server with `tsx watch` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled build |
| `npm run typecheck` | Type-check without emitting |
| `npm run db:push` | Sync Prisma schema to the database |
| `npm run db:studio` | Open Prisma Studio on port 5555 |
| `npm run prisma:generate` | Regenerate the Prisma client after schema changes |

## Environment Variables

Copy `.env.example` to `.env` and fill in:

```env
# Neon Postgres
DATABASE_URL=postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require
DIRECT_URL=postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require

# Auth
JWT_SECRET=your-secret-here
JWT_EXPIRES_IN=7d              # optional, default: 7d

# Cloudflare R2
S3_BUCKET_NAME=screenflow-videos
S3_ACCESS_KEY_ID=your-r2-key-id
S3_SECRET_ACCESS_KEY=your-r2-secret
S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
S3_PUBLIC_URL_PREFIX=https://pub-xxx.r2.dev
S3_REGION=auto                 # optional, default: auto
PRESIGN_EXPIRES_SECONDS=900    # optional, default: 900 (15 min)

# Server
PORT=4000                      # optional, default: 4000
CORS_ORIGINS=*                 # optional, comma-separated origins or *
```

> **Neon note**: Use the pooled connection string for `DATABASE_URL` and the direct string for `DIRECT_URL`. Prisma uses the direct URL for migrations and the pooled URL for queries.

## Database Schema

```prisma
model User {
  id           String      @id @default(uuid()) @db.Uuid
  email        String      @unique
  passwordHash String
  createdAt    DateTime    @default(now())
  recordings   Recording[]
}

model Recording {
  id         String   @id @default(uuid()) @db.Uuid
  userId     String                              # owner
  title      String
  storageKey String?                             # R2 object key (null when hidden)
  url        String?                             # public URL (null when hidden)
  isPublic   Boolean  @default(true)
  duration   Int      @default(0)                # seconds
  sizeBytes  BigInt   @default(0)
  mimeType   String   @default("video/webm")
  createdAt  DateTime @default(now())
}
```

`storageKey` and `url` are nullable because they are cleared when a recording is made hidden — the R2 object is deleted at that point, so the previous link returns 404.

## Upload Flow

The server never proxies video bytes. It generates short-lived presigned URLs and the extension uploads directly to R2:

```
Extension                Server                    Cloudflare R2
    │                       │                            │
    │  POST /recordings/presign                          │
    │──────────────────────►│                            │
    │                       │  PutObjectCommand → presign│
    │◄──────────────────────│  { uploadUrl, key, publicUrl }
    │                       │                            │
    │  PUT <blob> directly to uploadUrl                  │
    │──────────────────────────────────────────────────►│
    │◄──────────────────────────────────────────────────│  200 OK
    │                       │                            │
    │  POST /recordings { title, storageKey, url, ... }  │
    │──────────────────────►│                            │
    │                       │  INSERT into Neon          │
    │◄──────────────────────│  { recording: { id, ... } }│
```

## Routes

### `GET /health`

Returns `{ ok: true, storageConfigured: boolean }`. Use for uptime monitoring.

---

### Auth — `/auth`

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/auth/signup` | None | Create account. Returns JWT + user. |
| `POST` | `/auth/login` | None | Sign in. Returns JWT + user. |
| `GET` | `/auth/me` | Bearer | Verify token, return current user. |

**Signup / Login body**
```json
{ "email": "you@example.com", "password": "min8chars" }
```

**Signup / Login response**
```json
{ "token": "<jwt>", "user": { "id": "uuid", "email": "you@example.com" } }
```

---

### Recordings — `/recordings`

All recording routes require `Authorization: Bearer <token>`.

#### `POST /recordings/presign`

Get a short-lived presigned URL to upload a video directly to R2.

**Body**
```json
{ "fileName": "rec_123.webm", "contentType": "video/webm" }
```

**Response**
```json
{
  "uploadUrl": "https://...",
  "key": "recordings/<userId>/<timestamp>_rec_123.webm",
  "publicUrl": "https://pub-xxx.r2.dev/recordings/...",
  "expiresIn": 900
}
```

Upload the video blob with `PUT <uploadUrl>` — no auth header needed on that request, the signature is embedded in the URL.

---

#### `POST /recordings`

Register metadata after a successful upload.

**Body**
```json
{
  "title": "My Recording",
  "storageKey": "recordings/<userId>/...",
  "url": "https://pub-xxx.r2.dev/recordings/...",
  "duration": 42,
  "sizeBytes": 374857,
  "mimeType": "video/webm"
}
```

**Response `201`**
```json
{ "recording": { "id": "uuid", "title": "...", "isPublic": true, ... } }
```

---

#### `GET /recordings`

List the caller's recordings, newest first.

**Response**
```json
{
  "recordings": [
    {
      "id": "uuid",
      "title": "My Recording",
      "url": "https://...",
      "storageKey": "recordings/...",
      "isPublic": true,
      "duration": 42,
      "sizeBytes": 374857,
      "mimeType": "video/webm",
      "createdAt": "2026-06-13T04:30:13.000Z"
    }
  ]
}
```

---

#### `PATCH /recordings/:id`

Update recording visibility.

**Make hidden** — deletes the R2 object, nulls `url` and `storageKey`:
```json
{ "isPublic": false }
```

**Make visible again** — after the client has re-uploaded via presign:
```json
{ "isPublic": true, "url": "https://...", "storageKey": "recordings/..." }
```

**Response**
```json
{ "success": true }
```

---

#### `DELETE /recordings/:id`

Delete a recording. Removes the Neon row and the R2 object.

**Response**
```json
{ "success": true }
```

---

## Deployment

The server is a standard Node.js HTTP process.

```bash
npm run build
NODE_ENV=production node dist/index.js
```

**Recommended platforms**: Railway, Render, Fly.io, or any VPS.

Set all environment variables in your platform's dashboard — never commit `.env` to version control.

After deploying, set `PLASMO_PUBLIC_API_URL` in the extension's `.env` to your server's public URL, then rebuild the extension with `npm run build`.
