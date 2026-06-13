# ScreenFlow

A screen recorder Chrome extension with a dedicated backend. Record your screen, get a shareable link automatically, and manage your recordings from a dashboard.

---

## Documentation Library

For in-depth guides, check the following resources:
*   [Architecture Details](docs/ARCHITECTURE.md): Chrome Extension contexts, message passing flows, and storage synchronizations.
*   [Development and Setup Guide](docs/DEVELOPMENT.md): Setup procedures, environment configuration files, database setup, and build scripts.
*   [API Specification Reference](docs/API_SPECIFICATION.md): Express server endpoints, request/response models, and presigned upload protocols.
*   [Technical Features Guide](docs/FEATURES.md): Web Crypto SigV4 signer, progressive uploads, canvas trimmer, and GIF encoding mechanisms.
*   [Limitations & Sandboxing Constraints](docs/LIMITATIONS.md): Chrome Extension sandbox boundaries, CSP issues, and permission-sharing challenges.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Extension Setup](#extension-setup)
  - [Server Setup](#server-setup)
- [Environment Variables](#environment-variables)
- [Development](#development)
- [How It Works](#how-it-works)
  - [Recording Flow](#recording-flow)
  - [Upload Flow](#upload-flow)
  - [Sharing & Visibility](#sharing--visibility)
- [API Reference](#api-reference)
- [Extension Permissions](#extension-permissions)
- [Keyboard Shortcuts](#keyboard-shortcuts)

---

## Overview

ScreenFlow is two things in one:

- **A Chrome extension** — click the toolbar icon, pick a microphone, and start recording. When you stop, a dashboard opens automatically with your video ready to watch and share.
- **A backend server** — handles authentication, stores recording metadata in a Postgres database (Neon), and manages video files on Cloudflare R2. The extension never touches storage credentials directly.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Chrome Extension                                               │
│                                                                 │
│  ┌─────────────┐   messages   ┌─────────────────────────────┐  │
│  │   Popup     │◄────────────►│   Background Service Worker  │  │
│  │  (React UI) │              │   - orchestrates recording   │  │
│  └─────────────┘              │   - calls backend API        │  │
│                               └──────────────┬──────────────┘  │
│  ┌─────────────┐                             │ messages         │
│  │  Dashboard  │◄────────────────────────────┘                  │
│  │  (React UI) │                             │                  │
│  └─────────────┘              ┌──────────────▼──────────────┐  │
│                               │   Offscreen Document         │  │
│                               │   - owns MediaRecorder       │  │
│                               │   - mixes audio tracks       │  │
│                               └─────────────────────────────┘  │
└────────────────────────────────────┬────────────────────────────┘
                                     │ HTTPS
                                     ▼
┌─────────────────────────────────────────────────────────────────┐
│  Backend Server (Express + TypeScript)                          │
│                                                                 │
│   /auth  ──► JWT authentication                                 │
│   /recordings ──► CRUD + presigned upload URLs                  │
│                                                                 │
│   ┌───────────────┐          ┌──────────────────────┐          │
│   │  Neon Postgres │          │   Cloudflare R2      │          │
│   │  (Prisma ORM)  │          │   (video storage)    │          │
│   └───────────────┘          └──────────────────────┘          │
└─────────────────────────────────────────────────────────────────┘
```

**Key design decisions:**

- The extension never holds storage credentials. The server issues short-lived presigned PUT URLs — the extension uploads the video blob directly to R2 using that URL, then registers the metadata with the server.
- The `MediaRecorder` lives in an **offscreen document** (Chrome MV3 requirement). Service workers get suspended, but offscreen documents persist for the duration of the recording.
- After recording stops, the offscreen document is closed immediately and the upload runs inside the **background service worker**, which stays alive for the duration of a `fetch` call.
- Video blobs are stored locally in **IndexedDB** alongside the recording metadata, so playback works immediately without re-downloading from R2.

---

## Project Structure

```
screenflow/
├── src/                          # Chrome extension source
│   ├── background/
│   │   └── index.ts              # Service worker — message router, upload orchestrator
│   ├── offscreen/
│   │   └── recordingController.ts # MediaRecorder owner, audio mixer
│   ├── tabs/
│   │   ├── dashboard.tsx         # Recordings dashboard (list, player, sharing)
│   │   ├── editor.tsx            # Post-recording editor (trim, GIF export)
│   │   └── offscreen.tsx         # Offscreen document host (minimal)
│   ├── components/
│   │   ├── ui/
│   │   │   ├── Button.tsx
│   │   │   ├── Dropdown.tsx
│   │   │   ├── Toast.tsx
│   │   │   └── Toggle.tsx
│   │   ├── AudioWaveform.tsx     # Real-time mic level visualiser
│   │   ├── LoginForm.tsx
│   │   └── SignupForm.tsx
│   ├── hooks/
│   │   ├── useDraggable.ts
│   │   └── useMediaDevices.ts
│   ├── services/
│   │   ├── apiClient.ts          # Authenticated HTTP client
│   │   ├── gifEncoder.ts         # In-browser GIF frame assembler
│   │   ├── multipartUploadService.ts  # Legacy — used by editor only
│   │   ├── recorder.ts           # MediaRecorder wrapper
│   │   └── videoTrimmer.ts       # Canvas-based video trimmer
│   ├── store/
│   │   ├── useAuthStore.ts       # Auth state (Zustand)
│   │   ├── useRecordingStore.ts  # Recording status state
│   │   └── useSettingsStore.ts   # Persisted user preferences
│   ├── types/
│   │   ├── auth.ts
│   │   └── recording.ts
│   ├── utils/
│   │   ├── apiConfig.ts          # API base URL + endpoint constants
│   │   ├── recordingDb.ts        # IndexedDB wrapper (blobs + metadata)
│   │   └── webm.ts               # WebM duration metadata fix
│   └── popup.tsx                 # Extension popup
│
└── server/                       # Backend server source
    ├── src/
    │   ├── routes/
    │   │   ├── auth.ts           # POST /auth/signup, POST /auth/login, GET /auth/me
    │   │   └── recordings.ts     # CRUD + presign for recordings
    │   ├── auth.ts               # JWT helpers, bcrypt, authenticate middleware
    │   ├── asyncHandler.ts       # Express async error wrapper
    │   ├── config.ts             # Environment variable validation
    │   ├── db.ts                 # Prisma client singleton
    │   ├── index.ts              # Express app entry point
    │   └── storage.ts            # S3/R2 client, presignUpload, deleteObject
    └── prisma/
        └── schema.prisma         # Database schema
```

---

## Getting Started

### Prerequisites

- Node.js 18+
- A Chromium-based browser (Chrome, Edge, Brave)
- A [Neon](https://neon.tech) Postgres database
- A [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket with public access enabled

---

### Extension Setup

```bash
# Install dependencies
npm install

# Start the development build (watches for changes)
npm run dev
```

Then load the extension in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**
4. Select `build/chrome-mv3-dev`

To produce a production build:

```bash
npm run build      # outputs to build/chrome-mv3-prod
npm run package    # creates a .zip ready for the Chrome Web Store
```

---

### Server Setup

```bash
cd server

# Install dependencies
npm install

# Copy the example env file and fill in your values
cp .env.example .env

# Push the schema to your Neon database
npm run db:push

# Start the dev server (hot-reload via tsx watch)
npm run dev
```

The server starts on `http://168.144.117.195:4000` (droplet IP) by default.

---

## Environment Variables

### Extension (`/.env`)

| Variable | Required | Description |
|---|---|---|
| `PLASMO_PUBLIC_API_URL` | Yes | Backend server URL, e.g. `https://api.yourapp.com` |

### Server (`/server/.env`)

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Neon Postgres connection string (pooled) |
| `DIRECT_URL` | Yes | Neon Postgres direct connection string (for migrations) |
| `JWT_SECRET` | Yes | Secret key for signing JWT tokens |
| `S3_BUCKET_NAME` | Yes | Cloudflare R2 bucket name |
| `S3_ACCESS_KEY_ID` | Yes | R2 API token key ID |
| `S3_SECRET_ACCESS_KEY` | Yes | R2 API token secret |
| `S3_ENDPOINT` | Yes | R2 endpoint, e.g. `https://<account>.r2.cloudflarestorage.com` |
| `S3_PUBLIC_URL_PREFIX` | Yes | Public base URL for serving files, e.g. `https://pub-xxx.r2.dev` |
| `PORT` | No | Server port (default: `4000`) |
| `CORS_ORIGINS` | No | Comma-separated allowed origins, or `*` (default: `*`) |
| `JWT_EXPIRES_IN` | No | Token expiry (default: `7d`) |
| `PRESIGN_EXPIRES_SECONDS` | No | Presigned URL TTL in seconds (default: `900`) |
| `S3_REGION` | No | Storage region (default: `auto`) |

---

## Development

### Running Both Together

Open two terminals:

```bash
# Terminal 1 — extension
npm run dev

# Terminal 2 — server
cd server && npm run dev
```

Reload the extension in `chrome://extensions` after the first build completes.

### Database

```bash
cd server

npm run db:push        # sync schema to database (no migration files)
npm run db:studio      # open Prisma Studio GUI at localhost:5555
npm run prisma:generate  # regenerate Prisma client after schema changes
```

### Type Checking

```bash
# Extension
npx tsc --noEmit

# Server
cd server && npm run typecheck
```

---

## How It Works

### Recording Flow

```
User clicks "Start Recording"
        │
        ▼
Popup sends START_RECORDING to background
        │
        ▼
Background creates offscreen document
        │
        ▼
Offscreen calls getDisplayMedia() → Chrome shows native source picker
        │
        ▼
User picks a screen/window/tab
        │
        ├── Microphone enabled? → getUserMedia() + mix audio via AudioContext
        │
        ▼
MediaRecorder starts (4s timeslices → chunks array)
        │
        ▼
Background sends OFFSCREEN_STARTED → popup closes
        │
        ▼
Recording in progress...
        │
        ▼
User stops (popup button / keyboard shortcut / "Stop sharing" button)
        │
        ▼
Offscreen assembles Blob, saves to IndexedDB, sends OFFSCREEN_STOPPED
        │
        ▼
Background closes offscreen document, opens dashboard tab
```

### Upload Flow

Once the recording is saved locally, the background service worker runs the upload:

```
Background receives OFFSCREEN_UPLOAD_READY
        │
        ▼
GET /recordings/presign  →  server generates a short-lived signed PUT URL
        │                    and an R2 object key (credentials never leave server)
        ▼
PUT blob directly to Cloudflare R2 using the presigned URL
        │
        ▼
POST /recordings  →  server stores metadata in Neon Postgres
        │             (title, storageKey, url, duration, sizeBytes, mimeType)
        ▼
Background saves serverId + cloudUrl + cloudKey to IndexedDB
        │
        ▼
Broadcasts RECORDING_CLOUD_URL_READY → dashboard updates in real time
```

### Sharing & Visibility

Each recording has a visibility state tracked in both Neon and local IndexedDB:

| State | Neon `is_public` | R2 object | Share link |
|---|---|---|---|
| **Ready** | `true` | exists | works |
| **Hidden** | `false` | deleted | broken (404) |
| **Processing** | `true` | being uploaded | not yet available |

Toggling to **Hidden** calls `PATCH /recordings/:id` with `{ isPublic: false }`. The server deletes the R2 object before updating the database row, so the link stops working immediately.

Toggling back to **Ready** triggers a fresh upload — a new presigned URL is issued, the blob is re-uploaded from local IndexedDB, and the server record is updated with the new URL and storage key.

**Deleting** a recording calls `DELETE /recordings/:id`, which removes both the Neon row and the R2 object in one server-side transaction, then removes the local IndexedDB record.

---

## API Reference

All endpoints except `/auth/signup` and `/auth/login` require:

```
Authorization: Bearer <jwt_token>
```

### Authentication

#### `POST /auth/signup`
Create a new account.

**Body**
```json
{ "email": "you@example.com", "password": "min8chars" }
```

**Response `201`**
```json
{ "token": "<jwt>", "user": { "id": "uuid", "email": "you@example.com" } }
```

---

#### `POST /auth/login`
Sign in to an existing account.

**Body**
```json
{ "email": "you@example.com", "password": "yourpassword" }
```

**Response `200`**
```json
{ "token": "<jwt>", "user": { "id": "uuid", "email": "you@example.com" } }
```

---

#### `GET /auth/me`
Verify the current token and return the authenticated user.

**Response `200`**
```json
{ "user": { "id": "uuid", "email": "you@example.com" } }
```

---

### Recordings

#### `POST /recordings/presign`
Get a short-lived presigned URL to upload a video file directly to R2.

**Body**
```json
{ "fileName": "rec_123.webm", "contentType": "video/webm" }
```

**Response `200`**
```json
{
  "uploadUrl": "https://...",
  "key": "recordings/<userId>/<timestamp>_rec_123.webm",
  "publicUrl": "https://pub-xxx.r2.dev/recordings/...",
  "expiresIn": 900
}
```

The client PUTs the video blob to `uploadUrl` directly — no auth header needed on that request.

---

#### `POST /recordings`
Register a recording's metadata after a successful upload.

**Body**
```json
{
  "title": "Recording 13/06/2026, 04:30:13",
  "storageKey": "recordings/<userId>/...",
  "url": "https://pub-xxx.r2.dev/recordings/...",
  "duration": 42,
  "sizeBytes": 374857,
  "mimeType": "video/webm"
}
```

**Response `201`**
```json
{ "recording": { "id": "uuid", "title": "...", "url": "...", "isPublic": true, ... } }
```

---

#### `GET /recordings`
List all recordings for the authenticated user, newest first.

**Response `200`**
```json
{
  "recordings": [
    {
      "id": "uuid",
      "title": "...",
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
Update a recording's visibility.

**Body — make hidden** (deletes the R2 object)
```json
{ "isPublic": false }
```

**Body — make visible again** (after re-uploading)
```json
{ "isPublic": true, "url": "https://...", "storageKey": "recordings/..." }
```

**Response `200`**
```json
{ "success": true }
```

---

#### `DELETE /recordings/:id`
Permanently delete a recording. Removes the Neon row and the R2 object.

**Response `200`**
```json
{ "success": true }
```

---

## Extension Permissions

| Permission | Reason |
|---|---|
| `storage` | Persist auth token and recording state across browser sessions |
| `tabs` | Open the dashboard tab when a recording finishes |
| `offscreen` | Create the offscreen document that owns the `MediaRecorder` |
| `activeTab` | Track which tab was active when recording started |
| `scripting` | Required by Plasmo for content script injection |

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+X` / `Cmd+Shift+X` | Stop the active recording |

Shortcuts can be customised at `chrome://extensions/shortcuts`.
