# DeckSync — Cross-Device Whiteboard & Presentation Controller

DeckSync unifies **TabCast** (wireless slide clicker, laser pointer, and private speaker notes) and **SyncBoard** (live QR phone-to-laptop diagram canvas) into a zero-install dual-screen web application.

## Architecture Overview

- **Dual-Role Stateless URL Router** ([src/App.jsx](file:///c:/Dhanu/PROJECTS/SlideSync/src/App.jsx)): Root URL launches the 16:9 **Laptop Presenter Stage** with a 5-character room ID (`k9m4x`) and scannable QR code (`/?room=k9m4x&role=controller`). Scanning opens the touch-locked **Phone Controller**.
- **Resilient Multi-Mode Sync Engine** ([src/services/syncEngine.js](file:///c:/Dhanu/PROJECTS/SlideSync/src/services/syncEngine.js)):
  - **Firebase Realtime Database Mode**: Sub-100ms WebSocket Pub/Sub over port 443 (`wss://`), bypassing campus/corporate symmetric NATs. Uses `.info/connected` heartbeats and `onDisconnect()` cleanup hooks for controller presence, active laser pointers, and mid-stroke streams.
  - **Local BroadcastChannel Fallback Mode**: When `.env.local` is not yet configured, DeckSync automatically runs via `BroadcastChannel` + `localStorage` so you can immediately test dual-screen workflows across two browser tabs.
- **Normalized Coordinate Projection [0, 1]** ([src/utils/coordinates.js](file:///c:/Dhanu/PROJECTS/SlideSync/src/utils/coordinates.js)): Maps pointer inputs into dimensionless NDC space across `aspect-video` (16:9) containers so circles stay circular across heterogeneous phone and laptop screens.
- **Event Throttling & High-DPI Canvas** ([src/utils/throttle.js](file:///c:/Dhanu/PROJECTS/SlideSync/src/utils/throttle.js), [src/components/WhiteboardCanvas.jsx](file:///c:/Dhanu/PROJECTS/SlideSync/src/components/WhiteboardCanvas.jsx)): 40ms laser rate-limiting with `.cancel()` on pointer release, 50ms live mid-stroke streaming, `Δd ≥ 0.004` Euclidean distance filtering, and `ResizeObserver` + `devicePixelRatio` redraws.

## Quick Start

```bash
npm install
npm run dev
```

To enable cross-network phone-to-laptop sync over 4G/5G:
1. Copy `.env.example` to `.env.local` and add your Firebase Web App credentials (or click the **Local Tab Sync / Firebase Live** badge in the top bar to enter credentials in-app).
2. Apply [database.rules.json](file:///c:/Dhanu/PROJECTS/SlideSync/database.rules.json) in the Firebase Console under **Realtime Database → Rules**.
3. Run `npm run dev -- --host` (or deploy to Vercel over HTTPS) so your physical phone can reach the URL encoded in the QR code.

## Verification

```bash
npm test
npm run build
```
