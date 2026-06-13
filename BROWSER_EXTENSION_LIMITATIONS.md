# Why Some Features Can't Work in a Browser Extension

A plain webpage and a browser extension are very different environments. Some things that feel simple — like a floating button overlay, confetti on the current page, or a camera bubble — run into hard walls that Chrome enforces. This document explains each one in plain terms.

---

## 1. The Floating Control Bar (Loom-style)

### What we wanted
A floating pill at the bottom of the screen while recording — with a timer, pause, stop, and discard button — just like Loom's overlay.

### Everything we tried and why each failed

---

**Attempt 1 — Basic content script with Plasmo shadow DOM**

Plasmo (the framework used to build this extension) wraps every content script component inside a `<plasmo-csui>` custom element that uses a shadow DOM. The React component renders inside that shadow host.

The problem: the shadow host element has `display: contents` and no dimensions of its own. When the widget inside uses `position: fixed`, the browser is supposed to position it relative to the viewport — but the shadow host creates a stacking context issue where the element either renders at (0,0) off-screen, gets clipped to the shadow host's zero bounding box, or simply never becomes visible.

**Result: widget built, never visible on any page.**

---

**Attempt 2 — `getRootContainer` to bypass shadow DOM**

Plasmo supports a `getRootContainer` export that lets you take control of where the component mounts. We used this to append a plain `<div>` directly to `document.body`, completely bypassing Plasmo's shadow DOM.

```ts
export const getRootContainer = () =>
  new Promise<HTMLElement>((resolve) => {
    const root = document.createElement("div")
    document.body.appendChild(root)
    resolve(root)
  })
```

This should have worked. However, Plasmo's build pipeline still wraps the bundle in its content script loader which has its own lifecycle — the `getRootContainer` promise resolves, but Plasmo then re-renders into its own host element for reasons internal to its HMR (hot module reload) system in dev mode. The div gets created but the React tree mounts into the wrong container.

**Result: still not visible.**

---

**Attempt 3 — Programmatic injection via `chrome.scripting.executeScript`**

The theory: Chrome doesn't auto-inject content scripts into tabs that were already open before the extension loaded (a known limitation in dev mode). So when recording starts, the background script tries to inject the content script file into all open `http/https` tabs manually:

```ts
chrome.scripting.executeScript({
  target: { tabId: tab.id },
  files: ["contents/timerWidget.js"]
})
```

Two problems:
1. This injects the raw JS bundle but not Plasmo's CSS or host element setup, so the component still has no rendering context.
2. Even if the script executes, it re-registers the message listener but the `RECORDING_STATE_CHANGED` message was already sent 300ms earlier, so the widget starts with the wrong state.

**Result: script runs, component never mounts visibly.**

---

**Attempt 4 — Read from `chrome.storage.local` on mount**

Since the message-based approach had a timing race (message fires before script loads), we switched to reading `recordingActive` directly from `chrome.storage.local` on mount. The idea was: even if the widget loads late, it checks storage and shows itself if a recording is active.

This logic was correct and would work — but it still depended on the component actually mounting and rendering, which was blocked by the shadow DOM / container issues above.

**Result: correct logic, but never reached because rendering itself was broken.**

---

### Why this is fundamentally hard

Plasmo is designed for content scripts that render small UI elements (tooltips, buttons) in the normal document flow. A `position: fixed` overlay that needs to sit above everything on any website is an edge case that fights against how Plasmo's shadow DOM host works.

To do this properly without Plasmo would require:
1. Writing a raw content script (no framework) that manually creates a DOM node, injects its own styles, and renders vanilla JS — a significant amount of work.
2. Or building the extension with a different framework that supports unmounted injection natively.

Neither is worth the effort given that the popup's recording control panel solves the same problem.

### What works instead

**Popup control panel** — click the extension icon at any point during recording. The popup detects the active recording via `chrome.storage.local` and shows a live timer with pause/resume and stop controls. Works on every page including `chrome://` pages.

---

## 2. Confetti on the Current Page

### What we wanted
When a recording finishes, fire confetti on whatever tab the user was on — a celebration moment, like Loom does.

### Why it doesn't work

Same reason as above. Confetti was implemented as a content script that listened for a "recording finished" message and drew a canvas animation on the page.

**The problem:** When recording ends, the browser opens the dashboard tab and switches focus to it. The confetti was firing on the *previous* tab — which the user could no longer see. We switched the dashboard to open in the background (`active: false`) so the user stayed on their page, but then the dashboard was hidden and they didn't know the recording had saved.

There's no clean way to win here with the current architecture:
- Open dashboard in foreground → user misses confetti on their page
- Keep user on their page → they don't see the dashboard, don't know recording saved
- Show confetti on dashboard tab → it's a plain extension page, not their actual browsing context

We removed it to avoid the confusion.

---

## 3. Camera Bubble (Webcam Overlay)

### What we wanted
A circular webcam preview floating on the page while recording — like Loom's face bubble.

### Why it doesn't work

This one has two separate problems:

**Problem 1 — Camera permission doesn't transfer**

The extension popup can ask for camera permission. But that permission lives in the popup's context. When we try to show the webcam feed in a content script injected into a webpage, Chrome treats it as a *different* security origin and the permission doesn't carry over. The page would need to ask for camera access itself, which means a browser permission dialog appearing on every website the user visits during recording — a terrible experience.

**Problem 2 — iframe approach also fails**

We tried loading the camera feed inside an `<iframe>` (pointing to an extension page that had camera access). This worked in some cases but:

- The iframe had `pointer-events: none` to allow dragging the outer wrapper, meaning the camera stream itself couldn't be interacted with.
- Some websites use `Content-Security-Policy` headers that block iframes from loading extension URLs entirely.
- The recording itself happens in an offscreen document — the camera feed would need to be *captured* from the iframe and mixed into the recording stream, which Chrome does not allow across these context boundaries.

---

## The Root Cause (for all three)

All three features hit the same fundamental wall: **Chrome extensions run in multiple isolated contexts** — the popup, the background service worker, content scripts on pages, and offscreen documents. These contexts cannot freely share media streams, DOM access, or permissions with each other.

| Context | Can access camera/mic | Can draw on the page | Can run long tasks |
|---|---|---|---|
| Popup | Yes (with permission) | No | No (closes when clicked away) |
| Background service worker | No | No | Limited (MV3 suspends it) |
| Content script (on webpage) | No (permission doesn't transfer) | Yes | Yes |
| Offscreen document | Yes (with DISPLAY_MEDIA reason) | No | Yes |

Loom is a **native desktop app** wrapped in a web interface. It can draw on the screen at the OS level, access the camera freely, and run persistent background processes. A Chrome extension cannot do any of those things natively — it works within Chrome's sandbox.

---

## What Actually Works Instead

| Feature | Alternative |
|---|---|
| Floating stop button | **Popup control panel** — click the extension icon while recording to see stop/pause controls with a live timer |
| Confetti | **Dashboard opens automatically** when recording ends, showing the saved video |
| Camera overlay | Not supported in the current architecture — would require a separate native companion app |
