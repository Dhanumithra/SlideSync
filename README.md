# DeckSync — Presentation Studio, Wireless Controller & Live Annotator

DeckSync turns any laptop into a presentation stage and any smartphone into a wireless slide clicker, red laser pointer, live slide annotator, whiteboard pad, and private speaker-notes teleprompter via QR pairing.

## Key Capabilities

- **Client-Side Deck Rendering** ([src/lib/deckParser.js](file:///c:/Dhanu/PROJECTS/SlideSync/src/lib/deckParser.js)):
  - Pixel-perfect `.pdf` decks rendered locally via `pdfjs-dist`.
  - Client-side `.pptx` extraction via `jszip` (slides, embedded images, and speaker notes).
  - PNG/JPG/WebP image slide sequences and a 1-click **5-slide Sample Deck**.
  - Uploaded slide decks stay strictly inside the laptop browser's memory; only lightweight JSON state and a compressed `≤640px` active slide JPEG preview sync over Firebase.
- **Real-Time Dual-Role Sync** ([src/hooks/useRoomSync.js](file:///c:/Dhanu/PROJECTS/SlideSync/src/hooks/useRoomSync.js), [src/lib/firebase.js](file:///c:/Dhanu/PROJECTS/SlideSync/src/lib/firebase.js)):
  - Firebase Realtime Database (`rooms/{roomId}`) with per-slide annotation buckets (`annotations/slide_{index}` and `annotations/whiteboard`), isolated 30ms laser updates, live mid-stroke previews, and `onDisconnect()` cleanup.
  - Built-in local/dev fallback modes when Firebase env vars are not yet configured.
- **Host Stage & Mobile Controller** ([src/components/HostStage.jsx](file:///c:/Dhanu/PROJECTS/SlideSync/src/components/HostStage.jsx), [src/components/MobileController.jsx](file:///c:/Dhanu/PROJECTS/SlideSync/src/components/MobileController.jsx), [src/components/AnnotationCanvas.jsx](file:///c:/Dhanu/PROJECTS/SlideSync/src/components/AnnotationCanvas.jsx)):
  - Aspect-locked `[0, 1]` coordinate projection between mobile preview and laptop stage.
  - Pen, semi-transparent Highlighter, Eraser, Undo, Clear, Speaker Notes editor/teleprompter, Fullscreen auto-hiding dock, and high-resolution annotated PNG export.

## Setup

```bash
npm install
npm run dev
```

1. Copy [.env.example](file:///c:/Dhanu/PROJECTS/SlideSync/.env.example) to `.env.local` (or configure `VITE_FIREBASE_*` in Vercel Environment Variables).
2. Publish [database.rules.json](file:///c:/Dhanu/PROJECTS/SlideSync/database.rules.json) in **Firebase Console → Build → Realtime Database → Rules**.

## Verification

```bash
npm test
npm run build
```
