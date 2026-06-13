# Browser Extension Limitations & Sandbox Constraints

This document details the architectural boundaries and browser security constraints encountered during ScreenFlow's development, explaining why certain features (like desktop-style overlays) cannot run natively in an extension sandbox.

---

## 1. Context Isolation in Chrome Extension Runtimes

Chrome extensions run inside isolated execution contexts. The table below lists what each context can access:

| Execution Context | Can Access Camera/Mic | Can Render UI on Pages | Can Run Long Tasks |
|---|---|---|---|
| **Popup UI** | Yes (With User Permission) | No | No (Closes when clicked away) |
| **Background Worker** | No | No | Limited (MV3 suspends if idle) |
| **Content Script** | No (Permissions don't carry) | Yes | Yes (Page execution limits) |
| **Offscreen Document**| Yes (For media capture reasons)| No | Yes (Lives until closed) |

Because these contexts are isolated, they cannot directly share DOM objects, active audio/video feeds, or security permissions. All interaction must go through Chrome's message-passing API (`chrome.runtime.sendMessage`).

---

## 2. The Floating Control Overlay (Timer & Controls)

### The Objective
To render a floating overlay widget at the bottom of the screen during recording (providing play/pause and stop controls), similar to desktop recorders.

### Obstacles and Attempted Solutions

#### A. Shadow DOM Clipping inside Plasmo
Plasmo mounts content scripts inside a shadow DOM host (`<plasmo-csui>`).
*   **The Issue**: The custom host element is styled with `display: contents` and has no dimensions. When React components inside use `position: fixed` or `position: absolute`, they are often clipped to the zero-size bounding box of the shadow host, rendering them invisible.

#### B. Direct Insertion via `getRootContainer`
Plasmo supports a `getRootContainer` export to bypass the shadow DOM and mount components directly to `document.body`.
*   **The Issue**: During development, Plasmo's hot-reloading (HMR) script overrides the mount container, causing components to mount to the wrong root and fail to render.

#### C. Manual Script Injection (`chrome.scripting.executeScript`)
We attempted to inject content scripts manually when recording starts:
*   **The Issue**: This runs the raw JavaScript bundle but does not load the extension's stylesheets, leaving the UI components unstyled and broken. Additionally, the startup message is sent before the content script finish loading, causing timing issues.

### The Solution
Instead of a floating overlay on the webpage, ScreenFlow uses a **Popup control panel**. When the user clicks the extension icon during recording, the popup checks the active state in `chrome.storage.local` and displays a control panel with a live timer and pause/resume buttons. This works reliably across all tabs, including system pages (`chrome://`).

---

## 3. Celebration Confetti Animations

### The Objective
To fire a confetti animation on the webpage the moment recording stops, as a confirmation effect.

### The Obstacle
When recording stops, the background script immediately opens a new tab to show the dashboard. This switches browser focus to the dashboard tab.
*   **The Issue**: If the confetti script runs on the recorded tab, it fires in the background where the user cannot see it. If we open the dashboard tab in the background instead, the user remains on their current page but does not get visual confirmation that their recording was saved.

### The Solution
We removed the page-level confetti effect. Instead, the dashboard opens in the foreground, showing the recorded video with a "Upload Completed" toast notification.

---

## 4. Floating Webcam Overlay (Face Bubble)

### The Objective
To overlay a circular webcam preview in a corner of the screen during screen capture.

### Obstacles and Constraints

#### A. Security Origin and Permission Sharing
While the extension popup can request camera access, this permission is linked to the extension's security origin. Content scripts running on third-party websites run under the page's origin. 
*   **The Issue**: Chrome treats the content script as a different origin. To access the camera, a permission dialog would have to appear on every website the user records on, which is a poor user experience.

#### B. Iframe CSP Restrictions
To bypass origin limitations, we tried loading the webcam feed inside an `<iframe>` pointing to an extension page (which has camera access).
*   **The Issue**: Many websites enforce strict **Content-Security-Policy (CSP)** headers (e.g. `frame-src 'self'`) that block loading external extension frame pages entirely.

#### C. Cross-Context Capture Limits
Even if the webcam feed renders inside an iframe, the video capture runs inside the offscreen document. Browser sandbox rules prevent capturing video frames across these context boundaries, making it impossible to mix the webcam feed with the screen recording.
