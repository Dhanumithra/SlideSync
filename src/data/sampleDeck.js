export const SAMPLE_DECK = [
  {
    id: "overview",
    tag: "01 · Overview",
    title: "Platform Architecture & Scale",
    bullets: [
      "Unified event-driven pipeline built for sub-100ms state delivery across devices.",
      "Stateless edge routing eliminates regional session bottlenecks and cold starts.",
      "Zero-install browser clients operate seamlessly behind enterprise firewalls.",
    ],
    notes:
      "Open with the core architecture goal: low-latency synchronization across any screen without client software.",
  },
  {
    id: "geometry",
    tag: "02 · Rendering",
    title: "Aspect-Locked Vector Projection",
    bullets: [
      "All pointer telemetry normalizes into device-independent [0, 1] coordinates.",
      "High-DPI canvas backing scales dynamically via ResizeObserver and devicePixelRatio.",
      "Quadratic midpoint smoothing turns discrete touch samples into crisp curves.",
    ],
    code: `export function normalizePoint(clientX, clientY, rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
}`,
    notes:
      "Highlight how normalized coordinates preserve exact circle proportions between mobile and widescreen displays.",
  },
  {
    id: "throughput",
    tag: "03 · Performance",
    title: "Telemetry Throttling & Isolation",
    bullets: [
      "High-frequency laser updates are rate-limited to 25 Hz with GPU-composited interpolation.",
      "Minimum Euclidean distance filtering rejects redundant micro-jitter during strokes.",
      "Granular topic subscriptions prevent pointer motion from re-rendering slide content.",
    ],
    notes:
      "Walk through how isolating pointer state keeps frame pacing smooth even on constrained mobile networks.",
  },
  {
    id: "topology",
    tag: "04 · System Design",
    title: "Interactive Whiteboard Canvas",
    bullets: [
      "Switch to Board mode to sketch architecture diagrams or system flows live.",
      "Chronological push keys guarantee deterministic multi-user undo and conflict-free merges.",
      "Export completed diagrams as crisp 1080p PNG assets directly from the stage.",
    ],
    notes:
      "Toggle Board mode here to sketch a quick flow diagram, then switch back to finish the closing slide.",
  },
  {
    id: "summary",
    tag: "05 · Summary",
    title: "Key Takeaways & Next Steps",
    bullets: [
      "Import custom Markdown slide decks anytime from the Slides menu.",
      "Connect Firebase Realtime Database for cross-network cellular pairing.",
      "Questions & live walkthrough.",
    ],
    notes:
      "Wrap up with key metrics and open the floor for questions.",
  },
];
