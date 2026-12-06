export const SAMPLE_DECK = [
  {
    id: "intro",
    tag: "01 · System Architecture",
    title: "DeckSync: Zero-Install Dual-Screen Sync",
    bullets: [
      "Pairs any smartphone to a laptop display via a single QR scan — no desktop software or Bluetooth.",
      "Unifies TabCast (slide clicker, laser pointer, private speaker notes) and SyncBoard (live whiteboard).",
      "Dual-role stateless URL router (?room=id&role=controller) over port 443 WebSockets.",
    ],
    code: `// Stateless Role Router (App.jsx)
const params = new URLSearchParams(window.location.search);
if (params.get("role") === "controller") {
  return <PhoneController roomId={params.get("room")} />;
}
return <LaptopView roomId={roomId} />;`,
    notes:
      "Welcome everyone! Start by scanning the QR code on the top-right with your phone camera, or click 'Open Controller Tab' to test locally. Point out that both screens talk over standard HTTPS/WSS port 443 — bypassing strict campus Wi-Fi NATs.",
  },
  {
    id: "ndc",
    tag: "02 · Geometry & Projection",
    title: "Normalized Coordinate Projection [0, 1]",
    bullets: [
      "Phone viewports (390×844) and laptop displays (1280×720) never share raw pixel coordinates.",
      "Sender projects pointer coordinates into dimensionless Normalized Device Coordinates [0.0, 1.0].",
      "Both containers lock to 16:9 aspect-video so circles drawn on mobile stay circular on desktop.",
    ],
    code: `export function normalizePoint(clientX, clientY, rect) {
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
}`,
    notes:
      "Demonstrate this live: switch your phone to Draw Mode and sketch a circle or box right over this slide! Because both surfaces share a 16:9 ratio and [0, 1] NDC math, scaling the laptop window triggers a clean HiDPI redraw without distortion.",
  },
  {
    id: "throttling",
    tag: "03 · Telemetry & Write Control",
    title: "40ms Throttling & Stroke Batching",
    bullets: [
      "Touchscreens sample at 60–120 Hz; naive writes saturate free-tier WebSockets and cause lag.",
      "Laser telemetry uses a 40ms rate-limiter (25 Hz) + CSS transform interpolation for fluid 60 FPS motion.",
      "Whiteboard strokes apply Euclidean distance filtering (Δd ≥ 0.004) and stream live curves cleanly.",
    ],
    code: `// Minimum-distance filter in normalized space
export function isFarEnough(p1, p2, minDist = 0.004) {
  if (!p1) return true;
  return Math.hypot(p2.x - p1.x, p2.y - p1.y) >= minDist;
}`,
    notes:
      "Switch to Laser Mode on your phone and trace around the code block above. Mention how .cancel() on pointerup prevents a queued trailing throttle from leaving a ghost laser dot on screen!",
  },
  {
    id: "pubsub",
    tag: "04 · Distributed State",
    title: "Pub/Sub Tree & Concurrent Undo",
    bullets: [
      "Flat Firebase RTDB tree isolates high-frequency laser updates from slide and stroke listeners.",
      "Strokes append via chronologically ordered push() keys — enabling O(1) append and deterministic Undo.",
      "Multiple presenters scanning the same QR merge concurrently without array index collisions.",
    ],
    code: `rooms/{roomId}/
  ├── currentSlide: 3
  ├── viewMode: "slide" | "whiteboard"
  ├── laser: { x, y, active }
  ├── liveStrokes/{clientId}: { color, width, points }
  └── strokes/{pushId}: { color, width, tool, points }`,
    notes:
      "Try tapping Undo twice after drawing a few strokes. Notice that even if two phones join the same room, unique push IDs keep every stroke intact without race conditions.",
  },
  {
    id: "whiteboard-demo",
    tag: "05 · Live System Design Prompt",
    title: "Interactive Diagramming Canvas",
    bullets: [
      "Toggle Board Mode on your phone or laptop toolbar to switch to a clean grid whiteboard.",
      "Sketch a Load Balancer → API Gateway → Redis Pub/Sub → Worker topology directly from your phone.",
      "Enable Auto-Shape Snap on the controller to turn rough loops into crisp circles and boxes.",
    ],
    notes:
      "This is the climax of a live interview demo: tap 'Board' on the phone controller to switch the projector to the clean whiteboard, draw a quick architecture diagram, and show how currentSlide stays preserved when returning to Slide Mode.",
  },
  {
    id: "anomalies",
    tag: "06 · Resilience & Edge Cases",
    title: "Production Anomaly Handling",
    bullets: [
      "Touch-action: none + primary pointer tracking block mobile scroll, pull-to-refresh, and palm noise.",
      "Single-tap 1-point strokes are rejected before write; onDisconnect() clears stuck lasers automatically.",
      "Fallback BroadcastChannel mode keeps dual-tab local demos working even before Firebase keys are added.",
    ],
    code: `// Guaranteed cleanup on phone lock, pointer cancel, or disconnect
onDisconnect(laserRef).set({ x: 0, y: 0, active: false });`,
    notes:
      "Wrap up by highlighting the 7 QA boundary cases: scroll lock, boundary clamping, cross-network sync, HiDPI resize redraw, single-tap rejection, stuck-laser recovery, and empty-canvas undo safety. Thank the audience!",
  },
];
