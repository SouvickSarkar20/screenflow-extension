# ScreenFlow Development and Setup Guide

This guide explains how to set up the local development environment, configure environment variables, run type checks, compile development builds, and package the extension for production.

---

## 1. Prerequisites

Before installing the dependencies, ensure you have set up:
*   **Runtime Environment**: Node.js v18 (or higher) and NPM.
*   **Database**: A Serverless PostgreSQL database (e.g. [Neon Postgres](https://neon.tech/)).
*   **Object Storage**: A bucket with public-read permissions enabled on an S3-compatible cloud storage service (e.g. [Cloudflare R2](https://developers.cloudflare.com/r2/)).

---

## 2. Directory Initialization & Dependency Installation

Install development dependencies in the extension and server workspaces:

```bash
# 1. Clone the repository and navigate to the root
cd screenflow

# 2. Install Chrome Extension dependencies (runs Plasmo setup)
npm install

# 3. Install Backend Server dependencies
cd server
npm install
```

*Note: Running `npm install` inside the `server/` directory triggers a `postinstall` script that automatically generates the Prisma Client package.*

---

## 3. Environment Variables Configuration

### A. Chrome Extension Settings (`/.env`)
Create a file named `.env` in the project root:

| Key Name | Required | Default Value | Description |
|---|---|---|---|
| `PLASMO_PUBLIC_API_URL` | **Yes** | `http://168.144.117.195:4000` | Address where the backend server is listening. |
| `PLASMO_PUBLIC_S3_BUCKET_NAME` | No | | Bucket name for client-side uploads (Legacy editor capture). |
| `PLASMO_PUBLIC_S3_ACCESS_KEY_ID` | No | | Access key for client-side uploads (Legacy editor capture). |
| `PLASMO_PUBLIC_S3_SECRET_ACCESS_KEY` | No | | Secret key for client-side uploads (Legacy editor capture). |
| `PLASMO_PUBLIC_S3_ENDPOINT` | No | | Endpoint URL for client-side uploads (Legacy editor capture). |
| `PLASMO_PUBLIC_S3_REGION` | No | `auto` | Region setting (defaults to `auto` for Cloudflare R2). |
| `PLASMO_PUBLIC_S3_PUBLIC_URL_PREFIX`| No | | Public base URL serving files (e.g. R2 public access domain). |

*If the client-side S3 parameters are empty, the editor captures default to **Local Mock Mode**, letting you record, trim, and preview offline.*

---

### B. Backend Server Settings (`/server/.env`)
Copy the template and edit variables:
```bash
cd server
cp .env.example .env
```

Ensure the configuration variables inside `/server/.env` are populated:

| Key Name | Required | Example | Description |
|---|---|---|---|
| `DATABASE_URL` | **Yes** | `postgresql://user:pass@pooler.neon.tech/db?sslmode=require` | Pooled connection string used for queries. |
| `DIRECT_URL` | **Yes** | `postgresql://user:pass@direct.neon.tech/db?sslmode=require` | Direct connection string for schema pushes. |
| `JWT_SECRET` | **Yes** | `super-secret-passphrase` | Secret key signing authentication tokens. |
| `S3_BUCKET_NAME` | **Yes** | `screenflow-bucket` | Name of Cloudflare R2 bucket. |
| `S3_ACCESS_KEY_ID` | **Yes** | `r2-api-token-key-id` | Cloudflare API token key. |
| `S3_SECRET_ACCESS_KEY` | **Yes** | `r2-api-secret` | Cloudflare API secret key. |
| `S3_ENDPOINT` | **Yes** | `https://account.r2.cloudflarestorage.com` | Account-specific storage endpoint URL. |
| `S3_PUBLIC_URL_PREFIX`| **Yes** | `https://pub-domain.r2.dev` | Public URL prefix resolving storage keys. |
| `PORT` | No | `4000` | Local backend listening port. |
| `CORS_ORIGINS` | No | `*` | Allowed origins (comma-separated or `*`). |
| `JWT_EXPIRES_IN` | No | `7d` | Valid timeframe duration for JWT credentials. |
| `PRESIGN_EXPIRES_SECONDS`| No | `900` | TTL duration for presigned uploads (in seconds). |
| `S3_REGION` | No | `auto` | S3 endpoint region. |

---

## 4. Database Schema Setup

Prisma manages the database schema. Push changes directly to Neon Postgres:

```bash
cd server

# 1. Sync the Prisma schema definition with your active database
npm run db:push

# 2. Open Prisma Studio (GUI dashboard on localhost:5555 to verify tables)
npm run db:studio
```

---

## 5. Development Server Workflow

To run both modules locally, launch both tasks in separate terminal windows:

### Terminal 1: Extension Compiler
Runs Plasmo in watch mode, compiling code into `build/chrome-mv3-dev/`:
```bash
npm run dev
```

### Terminal 2: Express Backend
Launches backend watch daemon with hot-reload support:
```bash
cd server
npm run dev
```

---

## 6. Installing the Unpacked Extension in Chrome

1.  Open Chrome and type `chrome://extensions` in the address bar.
2.  Enable **Developer mode** using the toggle in the top-right corner.
3.  Click the **Load unpacked** button in the top-left corner.
4.  Select the compilation output folder: `screenflow/build/chrome-mv3-dev`.
5.  Pin the **ScreenFlow** extension to your toolbar.
6.  *Reload*: Click the circular arrow icon in `chrome://extensions` to reload the extension when code updates.

---

## 7. Production Packaging and Build Checks

Before releasing changes, run type checks and compile production bundles:

### A. Checking Codebase Types
Validate TypeScript files without outputting compiled code:
```bash
# Validate extension files
npx tsc --noEmit

# Validate server files
cd server
npm run typecheck
```

### B. Building and Zipping the Extension
To package the extension for the Chrome Web Store:
```bash
# 1. Compile production files (output folder: build/chrome-mv3-prod)
npm run build

# 2. Package production build into a ZIP file (output: screenflow-extension.zip)
npm run package
```
