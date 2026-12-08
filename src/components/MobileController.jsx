import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Eraser,
  Highlighter,
  Pause,
  PenTool,
  Play,
  Presentation,
  RotateCcw,
  Trash2,
  Undo2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useRoomSync } from "../hooks/useRoomSync";
import {
  clampSlideIndex,
  isFarEnough,
  normalizePoint,
} from "../utils/coordinates";
import { throttle } from "../utils/throttle";
import AnnotationCanvas from "./AnnotationCanvas";
import LaserOverlay from "./LaserOverlay";

const PEN_COLORS = [
  { label: "Red", hex: "#ef4444" },
  { label: "Gold", hex: "#f59e0b" },
  { label: "Cyan", hex: "#06b6d4" },
  { label: "Black", hex: "#0f172a" },
  { label: "White", hex: "#f8fafc" },
];

const STROKE_WIDTHS = [
  { label: "S", value: 2 },
  { label: "M", value: 4 },
  { label: "L", value: 7 },
];

function formatStopwatch(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function MobileController({ roomId, onSwitchRole }) {
  const { syncState, syncRef } = useRoomSync({
    roomId,
    role: "controller",
  });

  const [primaryTab, setPrimaryTab] = useState("laser"); // "laser" | "draw"
  const [drawTool, setDrawTool] = useState("pen"); // "pen" | "highlighter" | "eraser"
  const [penColor, setPenColor] = useState("#ef4444");
  const [penWidth, setPenWidth] = useState(4);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);

  const [localActiveStroke, setLocalActiveStroke] = useState(null);
  const [localLaser, setLocalLaser] = useState({ x: 0.5, y: 0.5, active: false });

  // Live presentation stopwatch
  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const accumulatedMsRef = useRef(0);
  const startedAtRef = useRef(Date.now());

  const padRef = useRef(null);
  const activePointerIdRef = useRef(null);
  const activePointsRef = useRef([]);
  const throttledLaserRef = useRef(null);
  const throttledLiveStrokeRef = useRef(null);

  const totalSlides = Math.max(1, syncState.totalSlides || 5);
  const clampedSlide = clampSlideIndex(syncState.currentSlide, totalSlides);
  const isWhiteboard = syncState.viewMode === "whiteboard";
  const activeBucket = isWhiteboard ? "whiteboard" : `slide_${clampedSlide}`;

  const bucketStrokes = syncState.annotations?.[activeBucket] || {};
  const bucketStrokeKeys = useMemo(
    () => Object.keys(bucketStrokes).sort(),
    [bucketStrokes]
  );
  const bucketLiveStrokes = syncState.liveStrokes?.[activeBucket] || {};
  const activeNote = syncState.speakerNotes?.[String(clampedSlide)] || "";

  // Setup ~30ms laser throttle and ~45ms live stroke throttle
  useEffect(() => {
    throttledLaserRef.current = throttle((pt) => {
      syncRef.current?.setLaser({ x: pt.x, y: pt.y, active: true });
    }, 30);

    throttledLiveStrokeRef.current = throttle((bucket, strokePayload) => {
      syncRef.current?.setLiveStroke(bucket, strokePayload);
    }, 45);

    return () => {
      throttledLaserRef.current?.cancel();
      throttledLiveStrokeRef.current?.cancel();
    };
  }, [syncRef]);

  // Prevent mobile browser scroll / pull-to-refresh on the interactive canvas
  useEffect(() => {
    const pad = padRef.current;
    if (!pad) return;
    const preventScroll = (e) => {
      e.preventDefault();
    };
    pad.addEventListener("touchmove", preventScroll, { passive: false });
    return () => pad.removeEventListener("touchmove", preventScroll);
  }, []);

  // Drift-free stopwatch
  useEffect(() => {
    if (!timerRunning) return;
    startedAtRef.current = Date.now();
    const tick = () => {
      const totalMs = accumulatedMsRef.current + (Date.now() - startedAtRef.current);
      setElapsedSeconds(Math.floor(totalMs / 1000));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => {
      accumulatedMsRef.current += Date.now() - startedAtRef.current;
      window.clearInterval(id);
    };
  }, [timerRunning]);

  useEffect(() => {
    if (!clearConfirm) return;
    const id = window.setTimeout(() => setClearConfirm(false), 3000);
    return () => clearTimeout(id);
  }, [clearConfirm]);

  const deactivateLaser = useCallback(() => {
    throttledLaserRef.current?.cancel();
    setLocalLaser({ x: 0.5, y: 0.5, active: false });
    syncRef.current?.setLaser({ x: 0.5, y: 0.5, active: false });
  }, [syncRef]);

  const finalizeStroke = useCallback(
    async (bucket, tool, color, width) => {
      throttledLiveStrokeRef.current?.cancel();

      const pts = activePointsRef.current;
      activePointsRef.current = [];
      setLocalActiveStroke(null);

      if (pts.length >= 2) {
        await syncRef.current?.pushStroke(bucket, {
          color,
          width,
          tool,
          points: pts,
        });
      }

      syncRef.current?.setLiveStroke(bucket, null);
    },
    [syncRef]
  );

  // Recover from phone lock / app switch / tab blur
  useEffect(() => {
    const abortGesture = () => {
      if (activePointerIdRef.current !== null) {
        activePointerIdRef.current = null;
        if (primaryTab === "laser") {
          deactivateLaser();
        } else {
          finalizeStroke(activeBucket, drawTool, penColor, penWidth);
        }
      } else {
        deactivateLaser();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        abortGesture();
      }
    };

    window.addEventListener("blur", abortGesture);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", abortGesture);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [primaryTab, activeBucket, drawTool, penColor, penWidth, deactivateLaser, finalizeStroke]);

  const selectPrimaryTab = (tab) => {
    if (primaryTab === "laser" && tab !== "laser") {
      deactivateLaser();
    }
    setPrimaryTab(tab);
  };

  const handlePadPointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (activePointerIdRef.current !== null) return;

    const rect = padRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (primaryTab === "laser") {
      setLocalLaser({ x: pt.x, y: pt.y, active: true });
      throttledLaserRef.current?.(pt);
    } else {
      const initPts = [pt];
      activePointsRef.current = initPts;
      setLocalActiveStroke({
        color: penColor,
        width: penWidth,
        tool: drawTool,
        points: initPts,
      });
    }
  };

  const handlePadPointerMove = (e) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const rect = padRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    if (primaryTab === "laser") {
      setLocalLaser({ x: pt.x, y: pt.y, active: true });
      throttledLaserRef.current?.(pt);
    } else {
      const pts = activePointsRef.current;
      const prev = pts[pts.length - 1];
      if (!isFarEnough(prev, pt, 0.004)) return;

      const nextPts = [...pts, pt];
      activePointsRef.current = nextPts;
      const payload = {
        color: penColor,
        width: penWidth,
        tool: drawTool,
        points: nextPts,
      };
      setLocalActiveStroke(payload);
      throttledLiveStrokeRef.current?.(activeBucket, payload);
    }
  };

  const handlePadPointerEnd = (e) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (primaryTab === "laser") {
      deactivateLaser();
    } else {
      finalizeStroke(activeBucket, drawTool, penColor, penWidth);
    }
  };

  const triggerHaptic = () => {
    try {
      navigator.vibrate?.(15);
    } catch {
      // ignore
    }
  };

  const goToSlide = (idx) => {
    const clamped = clampSlideIndex(idx, totalSlides);
    triggerHaptic();
    syncRef.current?.setSlide(clamped);
  };

  const handleUndo = () => {
    if (!bucketStrokeKeys.length) return;
    const lastKey = bucketStrokeKeys[bucketStrokeKeys.length - 1];
    syncRef.current?.undoStroke(activeBucket, lastKey);
  };

  const handleClear = () => {
    if (!bucketStrokeKeys.length) return;
    if (!clearConfirm) {
      setClearConfirm(true);
      return;
    }
    syncRef.current?.clearBucket(activeBucket);
    setClearConfirm(false);
  };

  const resetTimer = () => {
    setTimerRunning(false);
    accumulatedMsRef.current = 0;
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
  };

  const isFirebase = syncState.mode === "firebase";
  const isDevRelay = syncState.mode === "dev-relay";
  const isConnected = syncState.connectionStatus === "connected";

  return (
    <div
      className="flex min-h-[100dvh] flex-col bg-[#0B0D12] text-zinc-100"
      style={{
        overscrollBehavior: "none",
        paddingTop: "env(safe-area-inset-top, 0px)",
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
        paddingLeft: "env(safe-area-inset-left, 0px)",
        paddingRight: "env(safe-area-inset-right, 0px)",
      }}
    >
      {/* Top Status Bar */}
      <header className="flex items-center justify-between gap-2 border-b border-zinc-800/80 bg-[#161A23]/90 px-3 py-2 backdrop-blur-xl">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSwitchRole}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 font-mono text-xs font-semibold text-amber-400"
            aria-label={`Room ${roomId}`}
          >
            {roomId}
          </button>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              isConnected
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {isConnected ? (
              <Wifi className="h-3 w-3" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3 w-3" aria-hidden="true" />
            )}
            <span>
              {isFirebase ? (isConnected ? "Connected" : "Syncing") : isDevRelay ? "Relay" : "Local"}
            </span>
          </span>
        </div>

        <span className="text-xs font-medium text-zinc-300">
          Slide {clampedSlide + 1} of {totalSlides}
        </span>

        {/* Stopwatch */}
        <div className="flex items-center gap-1">
          <span
            aria-label="Presentation stopwatch"
            className="font-mono text-xs font-semibold tabular-nums text-zinc-100"
          >
            {formatStopwatch(elapsedSeconds)}
          </span>
          <button
            type="button"
            onClick={() => setTimerRunning((r) => !r)}
            aria-label={timerRunning ? "Pause stopwatch" : "Start stopwatch"}
            className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 p-1.5 text-zinc-200"
          >
            {timerRunning ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={resetTimer}
            aria-label="Reset stopwatch"
            className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 p-1.5 text-zinc-300"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 p-3">
        {syncState.connectionError && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs text-red-200"
          >
            {syncState.connectionError}
          </div>
        )}

        {/* Mode Switcher Tabs: Laser | Draw | Whiteboard */}
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Controller mode">
          <button
            type="button"
            aria-pressed={primaryTab === "laser"}
            onClick={() => selectPrimaryTab("laser")}
            className={`touch-target flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition ${
              primaryTab === "laser"
                ? "border-red-500/60 bg-red-500/20 text-red-200"
                : "border-zinc-800 bg-[#161A23] text-zinc-300"
            }`}
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
            <span>Laser</span>
          </button>

          <button
            type="button"
            aria-pressed={primaryTab === "draw"}
            onClick={() => selectPrimaryTab("draw")}
            className={`touch-target flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition ${
              primaryTab === "draw"
                ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                : "border-zinc-800 bg-[#161A23] text-zinc-300"
            }`}
          >
            <PenTool className="h-4 w-4" aria-hidden="true" />
            <span>Draw</span>
          </button>

          <button
            type="button"
            aria-pressed={isWhiteboard}
            onClick={() =>
              syncRef.current?.setViewMode(isWhiteboard ? "slides" : "whiteboard")
            }
            className={`touch-target flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition ${
              isWhiteboard
                ? "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                : "border-zinc-800 bg-[#161A23] text-zinc-300"
            }`}
          >
            <Presentation className="h-4 w-4" aria-hidden="true" />
            <span>{isWhiteboard ? "Slides" : "Whiteboard"}</span>
          </button>
        </div>

        {/* Aspect-Locked Live Slide Preview + Annotation / Laser Touchpad */}
        <div className="flex items-center justify-center">
          <div
            ref={padRef}
            role="application"
            aria-label={primaryTab === "laser" ? "Laser touchpad" : "Slide annotation canvas"}
            onPointerDown={handlePadPointerDown}
            onPointerMove={handlePadPointerMove}
            onPointerUp={handlePadPointerEnd}
            onPointerCancel={handlePadPointerEnd}
            onPointerLeave={(e) => {
              if (primaryTab === "laser" && activePointerIdRef.current === e.pointerId) {
                activePointerIdRef.current = null;
                deactivateLaser();
              }
            }}
            onLostPointerCapture={handlePadPointerEnd}
            style={{
              aspectRatio: String(isWhiteboard ? 16 / 9 : syncState.slideAspect || 16 / 9),
              touchAction: "none",
              overscrollBehavior: "none",
              userSelect: "none",
              WebkitUserSelect: "none",
              WebkitTouchCallout: "none",
            }}
            className={`relative max-h-[42dvh] w-full select-none overflow-hidden rounded-2xl border-2 shadow-inner transition-colors ${
              isWhiteboard
                ? "whiteboard-grid border-zinc-300"
                : "obsidian-grid border-zinc-700"
            }`}
          >
            {/* Locked Live Slide Preview Image */}
            {!isWhiteboard && syncState.activeSlidePreview && (
              <img
                src={syncState.activeSlidePreview}
                alt={`Preview of slide ${clampedSlide + 1}`}
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full select-none object-fill"
              />
            )}

            {!isWhiteboard && !syncState.activeSlidePreview && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="text-xs font-medium uppercase tracking-widest text-zinc-500">
                  {primaryTab}
                </span>
              </div>
            )}

            <div className="absolute inset-0 z-10">
              <AnnotationCanvas
                strokes={bucketStrokes}
                strokeKeys={bucketStrokeKeys}
                liveStrokes={bucketLiveStrokes}
                localStroke={localActiveStroke}
                ignoreClientId={syncState.clientId}
              />
            </div>

            <div className="absolute inset-0 z-20">
              <LaserOverlay laser={localLaser} size="sm" />
            </div>
          </div>
        </div>

        {/* Drawing Toolbar (colors, highlighter, thickness, undo, clear) */}
        {primaryTab === "draw" && (
          <div className="flex flex-col gap-2 rounded-2xl border border-zinc-800 bg-[#161A23] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5" role="group" aria-label="Pen colors">
                {PEN_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    aria-label={c.label}
                    aria-pressed={penColor === c.hex && drawTool !== "eraser"}
                    onClick={() => {
                      setPenColor(c.hex);
                      if (drawTool === "eraser") setDrawTool("pen");
                    }}
                    className={`h-7 w-7 rounded-full border-2 transition ${
                      penColor === c.hex && drawTool !== "eraser"
                        ? "scale-110 border-white ring-2 ring-amber-400/60"
                        : "border-zinc-700"
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={drawTool === "pen"}
                  onClick={() => setDrawTool("pen")}
                  aria-label="Pen tool"
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium ${
                    drawTool === "pen"
                      ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                      : "border-zinc-700 bg-zinc-800 text-zinc-300"
                  }`}
                >
                  <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-pressed={drawTool === "highlighter"}
                  onClick={() => setDrawTool("highlighter")}
                  aria-label="Highlighter tool"
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium ${
                    drawTool === "highlighter"
                      ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                      : "border-zinc-700 bg-zinc-800 text-zinc-300"
                  }`}
                >
                  <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-pressed={drawTool === "eraser"}
                  onClick={() => setDrawTool("eraser")}
                  aria-label="Eraser tool"
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium ${
                    drawTool === "eraser"
                      ? "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                      : "border-zinc-700 bg-zinc-800 text-zinc-300"
                  }`}
                >
                  <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-zinc-800 pt-2">
              <div className="flex items-center gap-1" role="group" aria-label="Stroke thickness">
                {STROKE_WIDTHS.map((w) => (
                  <button
                    key={w.label}
                    type="button"
                    aria-pressed={penWidth === w.value}
                    onClick={() => setPenWidth(w.value)}
                    className={`h-8 min-w-[2.25rem] rounded-lg border px-2 text-xs font-semibold ${
                      penWidth === w.value
                        ? "border-amber-500 bg-amber-500/20 text-amber-200"
                        : "border-zinc-700 bg-zinc-800 text-zinc-300"
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={bucketStrokeKeys.length === 0}
                  aria-label="Undo last stroke"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 text-xs font-medium text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Undo</span>
                </button>

                <button
                  type="button"
                  onClick={handleClear}
                  disabled={bucketStrokeKeys.length === 0}
                  aria-label="Clear slide annotations"
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
                    clearConfirm
                      ? "border-red-500 bg-red-600 text-white"
                      : "border-zinc-700 bg-zinc-800 text-zinc-200"
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{clearConfirm ? "Confirm" : "Clear"}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Expandable Speaker Notes Drawer (Phone only) */}
        <section
          aria-label="Speaker notes"
          className="rounded-2xl border border-zinc-800 bg-[#161A23]/90"
        >
          <button
            type="button"
            aria-expanded={notesExpanded}
            onClick={() => setNotesExpanded((v) => !v)}
            className="touch-target flex w-full items-center justify-between px-4 py-2.5 text-left"
          >
            <span className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Speaker Notes
            </span>
            {notesExpanded ? (
              <ChevronDown className="h-4 w-4 text-zinc-400" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-4 w-4 text-zinc-400" aria-hidden="true" />
            )}
          </button>

          {notesExpanded && (
            <div className="max-h-36 overflow-y-auto border-t border-zinc-800 px-4 py-3 text-sm leading-relaxed text-zinc-200">
              {activeNote.trim() ? activeNote : "No speaker notes for this slide."}
            </div>
          )}
        </section>

        {/* Bottom Thumb-Friendly Navigation Controls */}
        <div className="mt-auto grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => goToSlide(clampedSlide - 1)}
            disabled={clampedSlide <= 0}
            className="touch-target flex items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-[#161A23] py-4 text-sm font-semibold text-zinc-100 shadow transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            <span>Previous Slide</span>
          </button>

          <button
            type="button"
            onClick={() => goToSlide(clampedSlide + 1)}
            disabled={clampedSlide >= totalSlides - 1}
            className="touch-target flex items-center justify-center gap-2 rounded-2xl bg-amber-500 py-4 text-sm font-semibold text-zinc-950 shadow transition hover:bg-amber-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Next Slide</span>
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </main>
    </div>
  );
}
