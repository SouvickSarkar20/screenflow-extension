# ScreenFlow Backend API Specification

This document details the REST API endpoints, JSON payload formats, headers, and workflows supported by the ScreenFlow Express backend.

---

## 1. Global Specifications

*   **API Base URL**: `http://168.144.117.195:4000` (droplet IP default)
*   **Default Headers**:
    *   `Content-Type: application/json` (Required for all `POST`, `PATCH`, and `PUT` request bodies, except direct binary uploads to Cloudflare R2).
*   **Authentication**:
    *   Auth is managed via JSON Web Tokens (JWT).
    *   Authenticated endpoints require the token to be passed in the `Authorization` header:
        ```http
        Authorization: Bearer <jwt_token>
        ```

---

## 2. Authentication Endpoints

### A. Create Account (`POST /auth/signup`)
Registers a new user and returns a signed JWT session token.

*   **Request Body**:
    ```json
    {
      "email": "developer@screenflow.io",
      "password": "strongpassword123"
    }
    ```
*   **Validation Rules**:
    *   `email`: Must be a valid email string.
    *   `password`: Minimum 8 characters.
*   **Success Response (`201 Created`)**:
    ```json
    {
      "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "user": {
        "id": "e67406a4-4f40-4ea1-bd0a-cfb36e88e89f",
        "email": "developer@screenflow.io"
      }
    }
    ```
*   **Error Responses**:
    *   `400 Bad Request`: Payload missing or invalid fields.
    *   `409 Conflict`: Email address already registered.

---

### B. Sign In (`POST /auth/login`)
Authenticates existing credentials and returns a session token.

*   **Request Body**:
    ```json
    {
      "email": "developer@screenflow.io",
      "password": "strongpassword123"
    }
    ```
*   **Success Response (`200 OK`)**:
    ```json
    {
      "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "user": {
        "id": "e67406a4-4f40-4ea1-bd0a-cfb36e88e89f",
        "email": "developer@screenflow.io"
      }
    }
    ```
*   **Error Responses**:
    *   `400 Bad Request`: Validation failure.
    *   `401 Unauthorized`: Invalid email or password.

---

### C. Verify Session (`GET /auth/me`)
Verifies active JWT token and returns the current user profile.

*   **Headers Required**: `Authorization: Bearer <jwt_token>`
*   **Success Response (`200 OK`)**:
    ```json
    {
      "user": {
        "id": "e67406a4-4f40-4ea1-bd0a-cfb36e88e89f",
        "email": "developer@screenflow.io"
      }
    }
    ```
*   **Error Response (`401 Unauthorized`)**: Token is missing, expired, or invalid.

---

## 3. Recordings Endpoints

### A. Request Upload URL (`POST /recordings/presign`)
Generates a short-lived S3/R2 presigned upload URL for direct client binary uploads.

*   **Headers Required**: `Authorization: Bearer <jwt_token>`
*   **Request Body**:
    ```json
    {
      "fileName": "rec_1718256345.webm",
      "contentType": "video/webm"
    }
    ```
*   **Success Response (`200 OK`)**:
    ```json
    {
      "uploadUrl": "https://account.r2.cloudflarestorage.com/screenflow-bucket/recordings/e67406a4..._rec_1718256345.webm?X-Amz-Algorithm=AWS4-HMAC-SHA256&...",
      "key": "recordings/e67406a4-4f40-4ea1-bd0a-cfb36e88e89f/1718256345_rec_1718256345.webm",
      "publicUrl": "https://pub-domain.r2.dev/recordings/e67406a4-4f40-4ea1-bd0a-cfb36e88e89f/1718256345_rec_1718256345.webm",
      "expiresIn": 900
    }
    ```
*   **Error Response (`503 Service Unavailable`)**: Object storage parameters are not configured on the backend.

---

### B. Register Recording Metadata (`POST /recordings`)
Saves recording details in the Neon Postgres database after a successful R2 upload.

*   **Headers Required**: `Authorization: Bearer <jwt_token>`
*   **Request Body**:
    ```json
    {
      "title": "Local Dev Demonstration",
      "storageKey": "recordings/e67406a4-4f40-4ea1-bd0a-cfb36e88e89f/1718256345_rec_1718256345.webm",
      "url": "https://pub-domain.r2.dev/recordings/e67406a4-4f40-4ea1-bd0a-cfb36e88e89f/1718256345_rec_1718256345.webm",
      "duration": 45,
      "sizeBytes": 3724800,
      "mimeType": "video/webm"
    }
    ```
*   **Success Response (`201 Created`)**:
    ```json
    {
      "recording": {
        "id": "b3ca8192-3c81-492c-ad33-be7600869a23",
        "title": "Local Dev Demonstration",
        "url": "https://pub-domain.r2.dev/recordings/e67406a4-4f40-4ea1-bd0a-cfb36e88e89f/1718256345_rec_1718256345.webm",
        "storageKey": "recordings/e67406a4-4f40-4ea1-bd0a-cfb36e88e89f/1718256345_rec_1718256345.webm",
        "isPublic": true,
        "duration": 45,
        "sizeBytes": 3724800,
        "mimeType": "video/webm",
        "createdAt": "2026-06-13T04:30:13.000Z"
      }
    }
    ```

---

### C. List User's Recordings (`GET /recordings`)
Lists all recording entries matching the authenticated user profile, ordered newest first.

*   **Headers Required**: `Authorization: Bearer <jwt_token>`
*   **Success Response (`200 OK`)**:
    ```json
    {
      "recordings": [
        {
          "id": "b3ca8192-3c81-492c-ad33-be7600869a23",
          "title": "Local Dev Demonstration",
          "url": "https://pub-domain.r2.dev/recordings/...",
          "storageKey": "recordings/...",
          "isPublic": true,
          "duration": 45,
          "sizeBytes": 3724800,
          "mimeType": "video/webm",
          "createdAt": "2026-06-13T04:30:13.000Z"
        }
      ]
    }
    ```

---

### D. Update Recording Visibility (`PATCH /recordings/:id`)
Toggles the public visibility status of a recording.

*   **Headers Required**: `Authorization: Bearer <jwt_token>`
*   **Scenario 1: Set to Private** (`{ "isPublic": false }`)
    *   The server immediately deletes the video file from Cloudflare R2 and clears the `url` and `storageKey` fields in the database row.
*   **Scenario 2: Set to Public** (`{ "isPublic": true, "url": "...", "storageKey": "..." }`)
    *   Requires the client to re-upload the local Cached Blob using a new presigned URL. The database record is then updated with the new cloud URLs.
*   **Request Body**:
    ```json
    {
      "isPublic": false
    }
    ```
*   **Success Response (`200 OK`)**:
    ```json
    {
      "success": true
    }
    ```

---

### E. Delete Recording (`DELETE /recordings/:id`)
Removes a recording record from the database and deletes the corresponding object in Cloudflare R2.

*   **Headers Required**: `Authorization: Bearer <jwt_token>`
*   **Success Response (`200 OK`)**:
    ```json
    {
      "success": true
    }
    ```

---

## 4. End-to-End Recording Upload Sequence

This sequence diagram illustrates how the client uploads a video directly to Cloudflare R2 after recording finishes, without sending the file through the backend server:

```
 Chrome Extension (Client)               Backend Server (Express)             Cloudflare R2
         │                                       │                                  │
         │ 1. POST /recordings/presign           │                                  │
         ├──────────────────────────────────────>│                                  │
         │                                       │                                  │
         │ 2. Return short-lived uploadUrl       │                                  │
         │<──────────────────────────────────────┤                                  │
         │                                       │                                  │
         │ 3. PUT video binary (Direct S3 PUT)   │                                  │
         ├───────────────────────────────────────┼─────────────────────────────────>│
         │                                       │                                  │
         │ 4. 200 OK (Upload Complete)           │                                  │
         │<──────────────────────────────────────┼──────────────────────────────────┤
         │                                       │                                  │
         │ 5. POST /recordings                   │                                  │
         │    (Register metadata & cloud URL)    │                                  │
         ├──────────────────────────────────────>│                                  │
         │                                       │                                  │
         │ 6. 201 Created (Database saved)       │                                  │
         │<──────────────────────────────────────┤                                  │
         │                                       │                                  │
```
