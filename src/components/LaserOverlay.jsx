/**
 * Renders the glowing red laser dot over the 16:9 stage.
 * Positioned in normalized [0, 1] percentage space with pointer-events: none
 * so it never intercepts clicks or drawing gestures.
 */
export default function LaserOverlay({ laser, size = "lg" }) {
  if (!laser || !laser.active) {
    return null;
  }

  const xPct = Math.min(100, Math.max(0, (laser.x ?? 0) * 100));
  const yPct = Math.min(100, Math.max(0, (laser.y ?? 0) * 100));
  const dotSize = size === "sm" ? "h-3 w-3" : "h-4 w-4";
  const haloSize = size === "sm" ? "h-6 w-6" : "h-9 w-9";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2"
        style={{
          left: `${xPct}%`,
          top: `${yPct}%`,
          transition: "left 45ms linear, top 45ms linear",
        }}
      >
        <span
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500/35 blur-[3px] ${haloSize}`}
        />
        <span
          className={`relative block rounded-full bg-red-500 ring-2 ring-red-200/90 shadow-[0_0_16px_4px_rgba(239,68,68,0.85)] ${dotSize}`}
        />
      </div>
    </div>
  );
}
