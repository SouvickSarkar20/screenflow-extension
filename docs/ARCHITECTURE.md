# ScreenFlow Architecture Guide

This guide details the internal architecture, cross-context execution, message routing, storage models, and backend design of the ScreenFlow screen recording platform.

---

## 1. System Overview & Context Diagram

ScreenFlow consists of two primary modules:
1. **Manifest V3 Chrome Extension**: Constructed using [Plasmo](https://www.plasmo.com/), React, TypeScript, and Tailwind CSS.
2. **Backend Server**: Built with Node.js, Express, TypeScript, Prisma ORM, Neon Postgres, and Cloudflare R2 storage.

### Security and Sandbox Isolation

Under Google Chrome's Manifest V3 security rules, execution is segmented into isolated contexts:

```
                               ┌──────────────────┐
                               │     Browser      │
                               └────────┬─────────┘
                                        │
             ┌──────────────────────────┼─────────────────────────┐
             │ CHROME EXTENSION SANDBOX │                         │
             │                          ▼                         │
             │                   ┌─────────────┐                  │
             │                   │  Popup UI   │                  │
             │                   │ (popup.tsx) │                  │
             │                   └──────┬──────┘                  │
             │             START_       │                         │
             │             RECORDING    ▼                         │
             │                  ┌─────────────┐                   │
             │                  │ Background  │                   │
             │                  │  Service    │                  │
             │                  │   Worker    │                   │
             │                  └──────┬──────┘                   │
             │          OFFSCREEN_START│                          │
             │                         ▼                          │
             │                  ┌─────────────┐                   │
             │                  │  Offscreen  │                   │
             │                  │  Document   │                   │
             │                  │ (MediaRec)  │                   │
             │                  └──────┬──────┘                   │
             │      OFFSCREEN_STOPPED  │                          │
             │      + Save IndexedDB   ▼                          │
             │                  ┌─────────────┐                   │
             │                  │  Dashboard  │                   │
             │                  │    Tab      │                   │
             │                  └─────────────┘                   │
             └──────────────────────────┬─────────────────────────┘
                                        │
                                        │ HTTPS APIs / R2 PUT
                                        ▼
             ┌────────────────────────────────────────────────────┐
             │                  BACKEND SERVER                    │
             │                                                    │
             │                 ┌──────────────┐                   │
             │                 │ Express API  │                   │
             │                 └──────┬───────┘                   │
             │                        │                           │
             │            ┌───────────┴───────────┐               │
             │            ▼                       ▼               │
             │    ┌──────────────┐        ┌──────────────┐        │
             │    │Neon Postgres │        │Cloudflare R2 │        │
             │    │ (Prisma DB)  │        │   Storage    │        │
             │    └──────────────┘        └──────────────┘        │
             └────────────────────────────────────────────────────┘
```

---

## 2. Chrome Extension Components

### A. Popup Context (`src/popup.tsx`)
*   **Purpose**: User configuration center (microphone toggles, audio level check).
*   **Permissions**: Requests user media list via `useMediaDevices` hook.
*   **State**: Uses `useRecordingStore` (recording status) and `useSettingsStore` (Zustand settings store, persisted in `chrome.storage.local`).
*   **Lifecycle**: Ephemeral. It closes automatically when the user clicks outside. To bypass immediate closure during screen selection dialog popup prompts, it delegates starting sequences to the background worker.

### B. Background Service Worker (`src/background/index.ts`)
*   **Purpose**: Orchestrator and communication router.
*   **Role**:
    1. Tracks active tabs and session state.
    2. Spawns and kills the **Offscreen Document** context.
    3. Handles long-lived tasks such as calling backend APIs and uploading video binaries.
*   **Lifecycle**: Suspends when idle. It is woken up by chrome events, alarms, or messaging loops.

### C. Offscreen Document (`src/offscreen/recordingController.ts`)
*   **Purpose**: Bypasses background script suspension. Media recording must capture uninterrupted streams, but MV3 background service workers are suspended. Chrome solves this by allowing extensions to launch an unseen "Offscreen Document" with DOM context.
*   **Role**:
    1. Calls `navigator.mediaDevices.getDisplayMedia` to trigger native Chrome source capture dialog.
    2. Captures microphone inputs via `getUserMedia` and overlays audio feeds using the Web Audio API (`AudioContext` mixer).
    3. Feeds combined media streams to `MediaRecorder`.
    4. Caches timesliced recordings into a global array buffer and dumps the completed `Blob` to IndexedDB (`recordingDb.ts`).
    5. Shuts down immediately upon stops to release system resources.

### D. Dashboard Tab (`src/tabs/dashboard.tsx`)
*   **Purpose**: User dashboard showing past recordings, configuration edits, public toggle widgets, and downloads.
*   **Media Streaming**: Reads completed video blobs directly from local IndexedDB first for instant playback without consuming bandwidth. If files are marked public, the dashboard presents shared Cloudflare R2 links.

### E. Post-Recording Editor (`src/tabs/editor.tsx`)
*   **Purpose**: Client-side video post-processing dashboard.
*   **Features**:
    1. Video Trimming: Double-speed Canvas-based stream captures.
    2. Teaser GIF creation: Dynamic color-palette quantized frame extracts.

---

## 3. Communication Protocols & Message Dictionary

Communication across contexts relies on `chrome.runtime.sendMessage` and `chrome.runtime.onMessage.addListener`.

| Message `type` | Sender | Receiver | Payload Details | Description |
|---|---|---|---|---|
| `START_RECORDING` | Popup | Background | `{ options: RecordingOptions }` | Request to initiate capture. The response is kept pending until Chrome's picker resolves. |
| `OFFSCREEN_START` | Background | Offscreen | `{ options: RecordingOptions }` | Command to open media capture feeds and launch recorder. |
| `OFFSCREEN_STARTED` | Offscreen | Background | None | Signals successful initialization. Triggers background to resolve pending popup response. |
| `TIMER_TICK` | Offscreen | Background | `{ elapsed: number }` | Sent every second to drive the badge duration timer. |
| `STOP_RECORDING` | Popup / Shortcut | Offscreen | None | Stops `MediaRecorder` and begins finalization processes. |
| `PAUSE_RECORDING` | Popup | Offscreen | None | Pauses the recording timeline. |
| `RESUME_RECORDING` | Popup | Offscreen | None | Resumes recording timeline. |
| `OFFSCREEN_STOPPED` | Offscreen | Background | `{ id: string, duration: number }` | Video file saved to IndexedDB. Trigger dashboard redirections. |
| `OFFSCREEN_UPLOAD_READY` | Offscreen | Background | `{ id: string }` | Signal that the local file is ready for backend upload synchronization. |
| `OFFSCREEN_ERROR` | Offscreen | Background | `{ error: string }` | Abort capture and clear badge statuses. |
| `RECORDING_CLOUD_URL_READY` | Background | All Tabs | `{ id: string, cloudUrl: string }` | Broadcast to dashboard that the cloud file upload finished. |
| `RECORDING_VISIBILITY_CHANGED` | Background | All Tabs | `{ id: string, isPublic: boolean }` | Broadcast update on visibility configuration options. |

---

## 4. Backend Architecture

Built using Node.js, Express, TypeScript, and Prisma ORM, the server operates stateless execution lines.

### A. Data Layer (`server/prisma/schema.prisma`)
The PostgreSQL schema (deployed on Neon) maintains two tables:
1. `User`: Handles accounts, unique emails, and bcrypt hashes.
2. `Recording`: Retains metadata. It uses a `BigInt` field for sizes and references the creator using a `userId` foreign key. Includes indexes on `[userId, createdAt(Desc)]` for fast listings.

### B. Storage Layer (`server/src/storage.ts`)
Interacts with S3-compatible endpoints (Cloudflare R2) using the `@aws-sdk/client-s3` client.
*   **Presigned URLs**: Avoids storing credentials in client packages. The server generates a signed `PutObjectCommand` URL valid for 15 minutes. The extension uploads binary video blobs directly to R2 using a `PUT` request with that URL, bypassing the server's bandwidth limits.
*   **Cascade Cleanups**: When records are deleted via `DELETE /recordings/:id`, the server handles database row removals and R2 file deletions in a single transaction sequence.

---

## 5. Storage & Sync Strategy

ScreenFlow applies a dual-layered local-first storage design:

```
  ┌────────────────────────────────────────────────────────────┐
  │                   LOCAL RECORDING EVENT                    │
  └─────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
  ┌────────────────────────────────────────────────────────────┐
  │           Write raw video Blob to IndexedDB                │
  └─────────────────────────────┬──────────────────────────────┘
                                │
                                ├──────────────────────────────┐
                                │ [Auth & Cloud Configured]    │ [Offline / Guest]
                                ▼                              ▼
  ┌────────────────────────────────────────────────────────────┐ ┌───────────────────────────┐
  │ 1. Request presigned PUT URL from Express server           │ │ Set local status to Ready │
  │ 2. Upload video file directly to Cloudflare R2             │ │ (no upload initiated)     │
  │ 3. Register recording metadata to Neon Database            │ └───────────────────────────┘
  │ 4. Update local IndexedDB with cloud keys and URLs         │
  └────────────────────────────────────────────────────────────┘
```

1.  **IndexedDB (Local)**:
    *   Maintains video blobs (`Blob`) and local metadata (`RecordingRecord`) on the user's machine.
    *   Avoids downloading videos repeatedly for local playback, ensuring instant playback.
2.  **Postgres + R2 (Cloud)**:
    *   Stores video files on Cloudflare R2 and indexes metadata on Neon Postgres.
    *   Enables instant link sharing.
3.  **Toggling Visibility (Public vs. Private)**:
    *   **Hide**: Deletes the video from Cloudflare R2 immediately and sets `url` and `storageKey` to null in Postgres. This breaks any shared links, preventing access.
    *   **Unhide / Make Public**: Fetches the video blob from the local IndexedDB cache, requests a new presigned URL from the server, uploads it again to R2, and updates the database row.
