import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eraser,
  Pause,
  PenTool,
  Play,
  Presentation,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { SAMPLE_DECK } from "../data/sampleDeck";
import { createRoomSync } from "../services/syncEngine";
import {
  clampSlideIndex,
  isFarEnough,
  normalizePoint,
  trySnapShape,
} from "../utils/coordinates";
import { throttle } from "../utils/throttle";
import LaserOverlay from "./LaserOverlay";
import WhiteboardCanvas from "./WhiteboardCanvas";

const PEN_COLORS = [
  { label: "Coral Red", hex: "#ef4444" },
  { label: "Electric Blue", hex: "#3b82f6" },
  { label: "Emerald", hex: "#10b981" },
  { label: "Amber", hex: "#f59e0b" },
  { label: "Chalk White", hex: "#f8fafc" },
  { label: "Ink Slate", hex: "#1e293b" },
];

const STROKE_WIDTHS = [
  { label: "S", value: 2 },
  { label: "M", value: 4 },
  { label: "L", value: 7 },
];

function formatTimer(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function PhoneController({ roomId, onSwitchRole }) {
  const [syncState, setSyncState] = useState({
    mode: "local",
    connectionStatus: "connecting",
    connectionError: null,
    roomExists: false,
    currentSlide: 0,
    viewMode: "slide",
    laser: { x: 0, y: 0, active: false },
    strokes: {},
    strokeKeys: [],
    liveStrokes: {},
    deck: null,
  });

  const [toolMode, setToolMode] = useState("laser"); // "laser" | "draw" | "eraser"
  const [penColor, setPenColor] = useState("#ef4444");
  const [penWidth, setPenWidth] = useState(4);
  const [autoShape, setAutoShape] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);

  const [localActiveStroke, setLocalActiveStroke] = useState(null);
  const [localLaser, setLocalLaser] = useState({ x: 0, y: 0, active: false });

  // Drift-free presentation timer
  const [timerRunning, setTimerRunning] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const accumulatedMsRef = useRef(0);
  const startedAtRef = useRef(Date.now());

  const syncRef = useRef(null);
  const padRef = useRef(null);
  const activePointerIdRef = useRef(null);
  const activePointsRef = useRef([]);

  const throttledLaserRef = useRef(null);
  const throttledLiveStrokeRef = useRef(null);

  const activeDeck = useMemo(
    () => (Array.isArray(syncState.deck) && syncState.deck.length > 0 ? syncState.deck : SAMPLE_DECK),
    [syncState.deck]
  );

  const clampedSlide = clampSlideIndex(syncState.currentSlide, activeDeck.length);
  const currentSlideObj = activeDeck[clampedSlide] || activeDeck[0];
  const nextSlideObj = clampedSlide < activeDeck.length - 1 ? activeDeck[clampedSlide + 1] : null;

  // Initialize room sync client
  useEffect(() => {
    const client = createRoomSync({
      roomId,
      role: "controller",
      onStateChange: (next) => setSyncState(next),
    });
    syncRef.current = client;

    throttledLaserRef.current = throttle((pt) => {
      syncRef.current?.setLaser({ x: pt.x, y: pt.y, active: true });
    }, 40);

    throttledLiveStrokeRef.current = throttle((strokePayload) => {
      syncRef.current?.setLiveStroke(strokePayload);
    }, 50);

    return () => {
      throttledLaserRef.current?.cancel();
      throttledLiveStrokeRef.current?.cancel();
      client.destroy();
      syncRef.current = null;
    };
  }, [roomId]);

  // Prevent native touchmove scrolling / pull-to-refresh on the touchpad (TC-01)
  useEffect(() => {
    const pad = padRef.current;
    if (!pad) return;
    const preventScroll = (e) => {
      e.preventDefault();
    };
    pad.addEventListener("touchmove", preventScroll, { passive: false });
    return () => pad.removeEventListener("touchmove", preventScroll);
  }, []);

  // Drift-free presentation timer loop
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

  // Auto-reset 2-tap clear confirmation
  useEffect(() => {
    if (!clearConfirm) return;
    const id = window.setTimeout(() => setClearConfirm(false), 3000);
    return () => window.clearTimeout(id);
  }, [clearConfirm]);

  const deactivateLaser = useCallback(() => {
    throttledLaserRef.current?.cancel();
    setLocalLaser({ x: 0, y: 0, active: false });
    syncRef.current?.setLaser({ x: 0, y: 0, active: false });
  }, []);

  const finalizeStroke = useCallback(
    (pointerTool, color, width) => {
      throttledLiveStrokeRef.current?.cancel();
      syncRef.current?.setLiveStroke(null);

      const pts = activePointsRef.current;
      activePointsRef.current = [];
      setLocalActiveStroke(null);

      // TC-05: reject single-tap / 1-point strokes cleanly
      if (pts.length < 2) return;

      let finalPoints = pts;
      if (autoShape && pointerTool === "pen") {
        const snapped = trySnapShape(pts);
        finalPoints = snapped.points;
      }

      syncRef.current?.pushStroke({
        color,
        width,
        tool: pointerTool,
        points: finalPoints,
      });
    },
    [autoShape]
  );

  // Stuck laser & mid-stroke recovery if phone locks, blurs, or switches app (TC-06)
  useEffect(() => {
    const abortActiveGesture = () => {
      if (activePointerIdRef.current !== null) {
        activePointerIdRef.current = null;
        if (toolMode === "laser") {
          deactivateLaser();
        } else {
          finalizeStroke(toolMode === "eraser" ? "eraser" : "pen", penColor, penWidth);
        }
      } else {
        deactivateLaser();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        abortActiveGesture();
      }
    };

    window.addEventListener("blur", abortActiveGesture);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", abortActiveGesture);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [toolMode, penColor, penWidth, deactivateLaser, finalizeStroke]);

  // Switching out of laser mode immediately clears any active laser dot
  const switchToolMode = (nextMode) => {
    if (toolMode === "laser" && nextMode !== "laser") {
      deactivateLaser();
    }
    setToolMode(nextMode);
  };

  const handlePadPointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // Ignore secondary touches (palm / 2nd finger rejection)
    if (activePointerIdRef.current !== null) return;

    const rect = padRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    if (toolMode === "laser") {
      setLocalLaser({ x: pt.x, y: pt.y, active: true });
      throttledLaserRef.current?.(pt);
    } else {
      const strokeTool = toolMode === "eraser" ? "eraser" : "pen";
      const initPoints = [pt];
      activePointsRef.current = initPoints;
      setLocalActiveStroke({
        color: penColor,
        width: penWidth,
        tool: strokeTool,
        points: initPoints,
      });
    }
  };

  const handlePadPointerMove = (e) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const rect = padRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    if (toolMode === "laser") {
      setLocalLaser({ x: pt.x, y: pt.y, active: true });
      throttledLaserRef.current?.(pt);
    } else {
      const pts = activePointsRef.current;
      const prev = pts[pts.length - 1];
      if (!isFarEnough(prev, pt, 0.004)) return;

      const nextPts = [...pts, pt];
      activePointsRef.current = nextPts;
      const strokeTool = toolMode === "eraser" ? "eraser" : "pen";
      const payload = {
        color: penColor,
        width: penWidth,
        tool: strokeTool,
        points: nextPts,
      };
      setLocalActiveStroke(payload);
      throttledLiveStrokeRef.current?.(payload);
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

    if (toolMode === "laser") {
      deactivateLaser();
    } else {
      finalizeStroke(toolMode === "eraser" ? "eraser" : "pen", penColor, penWidth);
    }
  };

  const goToSlide = (idx) => {
    const clamped = clampSlideIndex(idx, activeDeck.length);
    syncRef.current?.setSlide(clamped);
  };

  const handleUndo = () => {
    if (!syncState.strokeKeys.length) return;
    const lastKey = syncState.strokeKeys[syncState.strokeKeys.length - 1];
    syncRef.current?.undoStroke(lastKey);
  };

  const handleClear = () => {
    if (!syncState.strokeKeys.length) return;
    if (!clearConfirm) {
      setClearConfirm(true);
      return;
    }
    syncRef.current?.clearStrokes();
    setClearConfirm(false);
  };

  const resetTimer = () => {
    accumulatedMsRef.current = 0;
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
  };

  const isFirebase = syncState.mode === "firebase";
  const isDevRelay = syncState.mode === "dev-relay";
  const isConnected = syncState.connectionStatus === "connected";

  return (
    <div
      className="flex min-h-[100dvh] flex-col bg-slate-950 text-slate-100"
      style={{
        paddingTop: "env(safe-area-inset-top, 0px)",
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
        paddingLeft: "env(safe-area-inset-left, 0px)",
        paddingRight: "env(safe-area-inset-right, 0px)",
      }}
    >
      {/* Top Compact Status & Timer Header */}
      <header className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900/90 px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSwitchRole}
            className="rounded-lg border border-slate-700/80 bg-slate-800 px-2 py-1 font-mono text-xs font-semibold text-emerald-300 hover:bg-slate-700"
            aria-label={`Connected to room ${roomId}. Tap to change room`}
          >
            #{roomId}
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
              {isFirebase
                ? isConnected
                  ? "Live"
                  : "Syncing"
                : isDevRelay
                  ? isConnected
                    ? "Relay Live"
                    : "Connecting"
                  : "Local Sync"}
            </span>
          </span>
        </div>

        {/* Presentation Timer */}
        <div className="flex items-center gap-1.5">
          <span
            aria-label="Presentation timer"
            className="font-mono text-sm font-semibold tabular-nums text-slate-100"
          >
            {formatTimer(elapsedSeconds)}
          </span>
          <button
            type="button"
            onClick={() => setTimerRunning((r) => !r)}
            aria-label={timerRunning ? "Pause presentation timer" : "Start presentation timer"}
            className="touch-target inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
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
            aria-label="Reset presentation timer"
            className="touch-target inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Controller Workspace */}
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 p-3">
        {/* Room existence hint when joined manually */}
        {!syncState.roomExists && (
          <div
            role="status"
            className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            Waiting for Laptop Stage in room <code className="font-mono font-bold">{roomId}</code>. Make sure the laptop is open to the same room and sync mode.
          </div>
        )}

        {/* Primary Mode Selector: Laser | Draw | Eraser | Board Toggle */}
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Controller tool mode">
          <button
            type="button"
            aria-pressed={toolMode === "laser"}
            onClick={() => switchToolMode("laser")}
            className={`touch-target flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium transition ${
              toolMode === "laser"
                ? "border-red-500/60 bg-red-500/20 text-red-200"
                : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
            <span>Laser</span>
          </button>

          <button
            type="button"
            aria-pressed={toolMode === "draw"}
            onClick={() => switchToolMode("draw")}
            className={`touch-target flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium transition ${
              toolMode === "draw"
                ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-200"
                : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <PenTool className="h-4 w-4" aria-hidden="true" />
            <span>Draw</span>
          </button>

          <button
            type="button"
            aria-pressed={toolMode === "eraser"}
            onClick={() => switchToolMode("eraser")}
            className={`touch-target flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium transition ${
              toolMode === "eraser"
                ? "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Eraser className="h-4 w-4" aria-hidden="true" />
            <span>Eraser</span>
          </button>

          <button
            type="button"
            aria-pressed={syncState.viewMode === "whiteboard"}
            onClick={() =>
              syncRef.current?.setViewMode(
                syncState.viewMode === "whiteboard" ? "slide" : "whiteboard"
              )
            }
            className={`touch-target flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium transition ${
              syncState.viewMode === "whiteboard"
                ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Presentation className="h-4 w-4" aria-hidden="true" />
            <span>{syncState.viewMode === "whiteboard" ? "Slide" : "Board"}</span>
          </button>
        </div>

        {/* 16:9 Aspect-Locked Touchpad with Mini-Canvas Mirror (FR-04, FR-05, TC-01) */}
        <div
          ref={padRef}
          role="application"
          aria-label={
            toolMode === "laser"
              ? "16 by 9 laser pointer touchpad"
              : "16 by 9 drawing canvas touchpad"
          }
          onPointerDown={handlePadPointerDown}
          onPointerMove={handlePadPointerMove}
          onPointerUp={handlePadPointerEnd}
          onPointerCancel={handlePadPointerEnd}
          onPointerLeave={(e) => {
            if (toolMode === "laser" && activePointerIdRef.current === e.pointerId) {
              activePointerIdRef.current = null;
              deactivateLaser();
            }
          }}
          onLostPointerCapture={handlePadPointerEnd}
          style={{
            touchAction: "none",
            userSelect: "none",
            WebkitUserSelect: "none",
            WebkitTouchCallout: "none",
          }}
          className={`relative aspect-video w-full select-none overflow-hidden rounded-2xl border-2 shadow-inner transition-colors ${
            syncState.viewMode === "whiteboard"
              ? "whiteboard-grid border-slate-300"
              : "controller-grid border-slate-700 bg-slate-900"
          }`}
        >
          {/* Hint watermark */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center">
            <p
              className={`text-xs font-medium ${
                syncState.viewMode === "whiteboard" ? "text-slate-400" : "text-slate-500"
              }`}
            >
              {toolMode === "laser"
                ? "Drag finger here to project live red laser"
                : toolMode === "eraser"
                  ? "Drag to erase strokes across both screens"
                  : "Sketch here — 16:9 locked for zero distortion"}
            </p>
          </div>

          {/* Live stroke mirror on the phone */}
          <div className="absolute inset-0 z-10">
            <WhiteboardCanvas
              strokes={syncState.strokes}
              strokeKeys={syncState.strokeKeys}
              liveStrokes={syncState.liveStrokes}
              localStroke={localActiveStroke}
              ignoreClientId={syncState.clientId}
            />
          </div>

          {/* Local laser feedback */}
          <div className="absolute inset-0 z-20">
            <LaserOverlay laser={localLaser} size="sm" />
          </div>
        </div>

        {/* Ink & Canvas Controls Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2">
          {/* Ink Colors */}
          <div className="flex items-center gap-2" role="group" aria-label="Ink colors">
            {PEN_COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                aria-label={c.label}
                aria-pressed={penColor === c.hex && toolMode === "draw"}
                onClick={() => {
                  setPenColor(c.hex);
                  if (toolMode !== "draw") switchToolMode("draw");
                }}
                className={`h-7 w-7 rounded-full border-2 transition ${
                  penColor === c.hex && toolMode === "draw"
                    ? "scale-110 border-white ring-2 ring-emerald-400/60"
                    : "border-slate-700"
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>

          {/* Stroke Width + Shape Snap + Undo/Clear */}
          <div className="flex items-center gap-1.5">
            {STROKE_WIDTHS.map((w) => (
              <button
                key={w.label}
                type="button"
                aria-pressed={penWidth === w.value}
                onClick={() => setPenWidth(w.value)}
                className={`h-8 min-w-[2rem] rounded-lg border px-2 text-xs font-semibold transition ${
                  penWidth === w.value
                    ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                    : "border-slate-700 bg-slate-800 text-slate-300"
                }`}
              >
                {w.label}
              </button>
            ))}

            <button
              type="button"
              aria-pressed={autoShape}
              onClick={() => setAutoShape((v) => !v)}
              aria-label="Toggle geometric auto-shape snapping"
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                autoShape
                  ? "border-violet-400/60 bg-violet-500/20 text-violet-200"
                  : "border-slate-700 bg-slate-800 text-slate-400"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xs:inline">Snap</span>
            </button>

            <button
              type="button"
              onClick={handleUndo}
              disabled={syncState.strokeKeys.length === 0}
              aria-label="Undo last stroke"
              className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleClear}
              disabled={syncState.strokeKeys.length === 0}
              aria-label={clearConfirm ? "Tap again to confirm clearing all strokes" : "Clear canvas"}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                clearConfirm
                  ? "border-red-500 bg-red-600 text-white"
                  : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {clearConfirm && <span>Sure?</span>}
            </button>
          </div>
        </div>

        {/* Thumb-Friendly Slide Clicker */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <button
            type="button"
            onClick={() => goToSlide(clampedSlide - 1)}
            disabled={clampedSlide <= 0}
            className="touch-target flex items-center justify-center gap-1.5 rounded-2xl border border-slate-700 bg-slate-900 py-3.5 text-sm font-semibold text-slate-100 shadow transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            <span>Previous</span>
          </button>

          <div className="px-2 text-center">
            <div className="font-mono text-sm font-bold text-white">
              {clampedSlide + 1} / {activeDeck.length}
            </div>
            <div className="text-[11px] text-slate-400">Slide</div>
          </div>

          <button
            type="button"
            onClick={() => goToSlide(clampedSlide + 1)}
            disabled={clampedSlide >= activeDeck.length - 1}
            className="touch-target flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-500 py-3.5 text-sm font-semibold text-slate-950 shadow transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Private Speaker Notes Card (Exclusively on Phone Controller - FR-03) */}
        <section
          aria-label="Private speaker notes"
          className="flex-1 rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h1 className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Private Speaker Notes
            </h1>
            <span className="truncate text-xs text-slate-400">
              {currentSlideObj?.title}
            </span>
          </div>

          <p className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
            {currentSlideObj?.notes?.trim()
              ? currentSlideObj.notes
              : "No speaker notes for this slide."}
          </p>

          {nextSlideObj && (
            <div className="mt-3 border-t border-slate-800 pt-2.5 text-xs text-slate-400">
              <span className="font-medium text-slate-500">Up next: </span>
              <span className="text-slate-300">{nextSlideObj.title}</span>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
