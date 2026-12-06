import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "react-qr-code";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Maximize2,
  Minimize2,
  PenTool,
  Presentation,
  QrCode,
  RefreshCw,
  RotateCcw,
  Smartphone,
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
} from "../utils/coordinates";
import { deckToMarkdown, parseMarkdownDeck } from "../utils/markdownDeck";
import {
  getStoredFirebaseConfig,
  resetFirebaseClient,
  saveStoredFirebaseConfig,
  validateFirebaseConfig,
} from "../firebase";
import LaserOverlay from "./LaserOverlay";
import ModalDialog from "./ModalDialog";
import SlideDeckStage from "./SlideDeckStage";
import WhiteboardCanvas from "./WhiteboardCanvas";

const LAPTOP_PEN_COLORS = ["#ef4444", "#3b82f6", "#10b981", "#f59e0b", "#f8fafc", "#0f172a"];

export default function LaptopView({ roomId, onSwitchToJoin, onNewRoom }) {
  const [syncState, setSyncState] = useState({
    mode: "local",
    configSource: "none",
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
    controllerCount: 0,
  });

  const [syncVersion, setSyncVersion] = useState(0);
  const syncRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);

  // Modals & UI states
  const [qrOpen, setQrOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [firebaseOpen, setFirebaseOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  // Optional local host pen so solo presenters can also draw directly on laptop
  const [laptopDrawEnabled, setLaptopDrawEnabled] = useState(false);
  const [laptopPenColor, setLaptopPenColor] = useState("#ef4444");
  const [localActiveStroke, setLocalActiveStroke] = useState(null);
  const activePointerIdRef = useRef(null);
  const activePointsRef = useRef([]);

  // Custom LAN origin override for QR when running on localhost
  const [customOrigin, setCustomOrigin] = useState(() => window.location.origin);
  const isLocalhost =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";

  // Markdown importer state
  const [markdownDraft, setMarkdownDraft] = useState(() =>
    deckToMarkdown(SAMPLE_DECK)
  );
  const [importError, setImportError] = useState("");

  // Firebase runtime config form state
  const [fbForm, setFbForm] = useState(() => {
    const stored = getStoredFirebaseConfig();
    return {
      apiKey: stored?.apiKey || "",
      authDomain: stored?.authDomain || "",
      databaseURL: stored?.databaseURL || "",
      projectId: stored?.projectId || "",
      appId: stored?.appId || "",
    };
  });
  const [fbError, setFbError] = useState("");

  const activeDeck = useMemo(
    () => (Array.isArray(syncState.deck) && syncState.deck.length > 0 ? syncState.deck : SAMPLE_DECK),
    [syncState.deck]
  );

  const clampedSlide = clampSlideIndex(syncState.currentSlide, activeDeck.length);
  const currentSlideObj = activeDeck[clampedSlide] || activeDeck[0];

  const announce = useCallback((msg) => {
    setAnnouncement(msg);
  }, []);

  // Initialize room sync engine
  useEffect(() => {
    const client = createRoomSync({
      roomId,
      role: "laptop",
      onStateChange: (next) => setSyncState(next),
    });
    syncRef.current = client;
    return () => {
      client.destroy();
      syncRef.current = null;
    };
  }, [roomId, syncVersion]);

  // Auto-reset clear confirmation after 3 seconds
  useEffect(() => {
    if (!clearConfirm) return;
    const t = window.setTimeout(() => setClearConfirm(false), 3000);
    return () => clearTimeout(t);
  }, [clearConfirm]);

  // Track fullscreen changes cleanly
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const controllerUrl = useMemo(() => {
    const base = (customOrigin || window.location.origin).replace(/\/+$/, "");
    return `${base}/?room=${encodeURIComponent(roomId)}&role=controller`;
  }, [customOrigin, roomId]);

  const goToSlide = useCallback(
    (nextIndex) => {
      const clamped = clampSlideIndex(nextIndex, activeDeck.length);
      syncRef.current?.setSlide(clamped);
      announce(`Slide ${clamped + 1} of ${activeDeck.length}`);
    },
    [activeDeck.length, announce]
  );

  const handleToggleViewMode = useCallback(() => {
    const next = syncState.viewMode === "slide" ? "whiteboard" : "slide";
    syncRef.current?.setViewMode(next);
    announce(next === "whiteboard" ? "Switched to Whiteboard mode" : "Switched to Slide Overlay mode");
  }, [syncState.viewMode, announce]);

  const handleUndo = useCallback(() => {
    if (!syncState.strokeKeys.length) return;
    const lastKey = syncState.strokeKeys[syncState.strokeKeys.length - 1];
    syncRef.current?.undoStroke(lastKey);
    announce("Undid last stroke");
  }, [syncState.strokeKeys, announce]);

  const handleClear = useCallback(() => {
    if (!syncState.strokeKeys.length) return;
    if (!clearConfirm) {
      setClearConfirm(true);
      return;
    }
    syncRef.current?.clearStrokes();
    setClearConfirm(false);
    announce("Cleared all strokes");
  }, [syncState.strokeKeys.length, clearConfirm, announce]);

  const handleExportPng = useCallback(() => {
    const ok = canvasRef.current?.exportPng(`decksync-${roomId}.png`);
    if (ok) {
      announce("Downloaded diagram PNG");
    }
  }, [roomId, announce]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if browser blocks fullscreen without gesture
    }
  }, []);

  // Keyboard shortcuts for presenter convenience (safely ignored inside modals/inputs)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (qrOpen || importOpen || firebaseOpen) return;
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;

      if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && tag !== "button" && tag !== "a")) {
        e.preventDefault();
        goToSlide(clampedSlide + 1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goToSlide(clampedSlide - 1);
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        handleToggleViewMode();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [qrOpen, importOpen, firebaseOpen, clampedSlide, goToSlide, handleToggleViewMode, handleUndo]);

  // Direct laptop drawing handlers (when laptopDrawEnabled is toggled on)
  const onStagePointerDown = (e) => {
    if (!laptopDrawEnabled) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (activePointerIdRef.current !== null) return;

    const rect = stageRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    activePointsRef.current = [pt];
    setLocalActiveStroke({
      color: laptopPenColor,
      width: 3,
      tool: "pen",
      points: [pt],
    });
  };

  const onStagePointerMove = (e) => {
    if (!laptopDrawEnabled || activePointerIdRef.current !== e.pointerId) return;
    const rect = stageRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    const pts = activePointsRef.current;
    const prev = pts[pts.length - 1];
    if (!isFarEnough(prev, pt)) return;

    const nextPts = [...pts, pt];
    activePointsRef.current = nextPts;
    setLocalActiveStroke({
      color: laptopPenColor,
      width: 3,
      tool: "pen",
      points: nextPts,
    });
  };

  const finishStageStroke = (e) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const pts = activePointsRef.current;
    activePointerIdRef.current = null;
    activePointsRef.current = [];
    setLocalActiveStroke(null);

    // TC-05: reject single-tap 1-point strokes
    if (pts.length >= 2) {
      syncRef.current?.pushStroke({
        color: laptopPenColor,
        width: 3,
        tool: "pen",
        points: pts,
      });
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(controllerUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Fallback select not needed if user can copy manually
    }
  };

  const handleImportMarkdown = (e) => {
    e.preventDefault();
    const parsed = parseMarkdownDeck(markdownDraft);
    if (parsed.length === 0) {
      setImportError("Please enter at least one slide with a heading or bullet text.");
      return;
    }
    setImportError("");
    syncRef.current?.setDeck(parsed);
    syncRef.current?.setSlide(0);
    setImportOpen(false);
    announce(`Imported ${parsed.length} slides`);
  };

  const handleResetDeck = () => {
    setMarkdownDraft(deckToMarkdown(SAMPLE_DECK));
    syncRef.current?.setDeck(null);
    syncRef.current?.setSlide(0);
    setImportError("");
    setImportOpen(false);
    announce("Restored built-in DeckSync sample deck");
  };

  const handleSaveFirebase = (e) => {
    e.preventDefault();
    if (!validateFirebaseConfig(fbForm)) {
      setFbError("Please provide a valid Firebase API Key and Realtime Database URL (https://...).");
      return;
    }
    saveStoredFirebaseConfig(fbForm);
    resetFirebaseClient();
    setFbError("");
    setFirebaseOpen(false);
    setSyncVersion((v) => v + 1);
    announce("Updated Firebase configuration and reconnected");
  };

  const handleClearFirebase = () => {
    saveStoredFirebaseConfig(null);
    resetFirebaseClient();
    setFbForm({ apiKey: "", authDomain: "", databaseURL: "", projectId: "", appId: "" });
    setFbError("");
    setFirebaseOpen(false);
    setSyncVersion((v) => v + 1);
    announce("Switched to Local BroadcastChannel Sync Mode");
  };

  const isFirebase = syncState.mode === "firebase";
  const isDevRelay = syncState.mode === "dev-relay";
  const isConnected = syncState.connectionStatus === "connected";

  return (
    <div className="flex min-h-[100dvh] flex-col bg-slate-950 text-slate-100">
      {/* Screen-reader live status region */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Studio Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/75 px-4 py-2.5 backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Presentation className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-white">
                DeckSync <span className="text-xs font-normal text-slate-400">Presenter Stage</span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 text-xs">
            <span className="text-slate-400">Room</span>
            <code className="font-mono font-semibold tracking-wider text-emerald-300">
              {roomId}
            </code>
            {onNewRoom && (
              <button
                type="button"
                onClick={onNewRoom}
                aria-label="Generate a new room code"
                className="ml-1 inline-flex items-center justify-center rounded p-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Connection status badge */}
          <button
            type="button"
            onClick={() => setFirebaseOpen(true)}
            className={`touch-target inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
              isFirebase
                ? isConnected
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                : "border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20"
            }`}
          >
            {isFirebase ? (
              isConnected ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )
            ) : (
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {isFirebase
                ? isConnected
                  ? "Firebase Live"
                  : "Reconnecting..."
                : isDevRelay
                  ? isConnected
                    ? "Live Device Relay"
                    : "Connecting Relay..."
                  : "Local Tab Sync"}
            </span>
          </button>

          {/* Controller Presence */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
              syncState.controllerCount > 0
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-slate-700/80 bg-slate-900 text-slate-400"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {syncState.controllerCount > 0
                ? `${syncState.controllerCount} Controller${syncState.controllerCount > 1 ? "s" : ""} Paired`
                : "Waiting for Phone"}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setQrOpen(true)}
            className="touch-target inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            <span>Pair Phone</span>
          </button>

          <a
            href={controllerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open Controller Tab</span>
          </a>

          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import Markdown</span>
          </button>

          <button
            type="button"
            onClick={onSwitchToJoin}
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Use as Phone</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="touch-target inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 transition hover:bg-slate-700 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Error banner if Firebase throws permission or network error */}
      {syncState.connectionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-red-500/30 bg-red-950/60 px-4 py-2 text-xs text-red-200"
        >
          <span>Sync warning: {syncState.connectionError}</span>
          <button
            type="button"
            onClick={() => setFirebaseOpen(true)}
            className="rounded border border-red-400/40 px-2 py-0.5 text-xs font-medium text-red-100 hover:bg-red-900/50"
          >
            Check Config
          </button>
        </div>
      )}

      {/* Main 16:9 Stage Viewport */}
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-3 sm:p-5">
        <div className="relative w-full max-w-[1140px]">
          <div
            ref={stageRef}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={finishStageStroke}
            onPointerCancel={finishStageStroke}
            style={laptopDrawEnabled ? { touchAction: "none" } : undefined}
            className={`relative aspect-video w-full overflow-hidden rounded-2xl border shadow-2xl transition-colors ${
              syncState.viewMode === "whiteboard"
                ? "whiteboard-grid border-slate-300"
                : "border-slate-700/80 bg-slate-950"
            } ${laptopDrawEnabled ? "cursor-crosshair select-none" : ""}`}
          >
            {syncState.viewMode === "slide" ? (
              <SlideDeckStage
                slide={currentSlideObj}
                slideIndex={clampedSlide}
                totalSlides={activeDeck.length}
              />
            ) : (
              <div className="pointer-events-none absolute left-4 top-3 z-10 flex items-center gap-2 rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-xs font-medium text-slate-600 shadow-sm">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Whiteboard Mode · Slide {clampedSlide + 1} preserved</span>
              </div>
            )}

            {/* Synchronized High-DPI Whiteboard Canvas Layer */}
            <div className="absolute inset-0 z-20">
              <WhiteboardCanvas
                ref={canvasRef}
                strokes={syncState.strokes}
                strokeKeys={syncState.strokeKeys}
                liveStrokes={syncState.liveStrokes}
                localStroke={localActiveStroke}
                ignoreClientId={syncState.clientId}
              />
            </div>

            {/* Isolated Laser Pointer Overlay */}
            <div className="absolute inset-0 z-30">
              <LaserOverlay laser={syncState.laser} />
            </div>

            {/* Subtle corner QR quick-trigger when no phone is connected */}
            {syncState.controllerCount === 0 && (
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                aria-label="Show pairing QR code"
                className="group absolute bottom-4 right-4 z-40 hidden items-center gap-2.5 rounded-xl border border-slate-700/80 bg-slate-900/90 p-2 pr-3 text-left shadow-xl backdrop-blur transition hover:border-emerald-500/60 hover:bg-slate-900 sm:flex"
              >
                <div className="rounded-lg bg-white p-1.5">
                  <QRCode value={controllerUrl} size={52} />
                </div>
                <div className="text-xs">
                  <p className="font-semibold text-white group-hover:text-emerald-300">
                    Scan to Control
                  </p>
                  <p className="font-mono text-[11px] text-slate-400">
                    Room: {roomId}
                  </p>
                </div>
              </button>
            )}
          </div>
        </div>

        {/* Presenter Control Dock */}
        <nav
          aria-label="Presenter controls"
          className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/90 px-3 py-2 shadow-xl backdrop-blur"
        >
          {/* Slide Navigation */}
          <div className="flex items-center gap-1 pr-1">
            <button
              type="button"
              onClick={() => goToSlide(clampedSlide - 1)}
              disabled={clampedSlide <= 0}
              aria-label="Previous slide"
              className="touch-target inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Prev</span>
            </button>
            <span className="min-w-[4.5rem] text-center font-mono text-xs text-slate-300">
              {clampedSlide + 1} / {activeDeck.length}
            </span>
            <button
              type="button"
              onClick={() => goToSlide(clampedSlide + 1)}
              disabled={clampedSlide >= activeDeck.length - 1}
              aria-label="Next slide"
              className="touch-target inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="h-5 w-px bg-slate-800" aria-hidden="true" />

          {/* Slide vs Whiteboard Mode Toggle */}
          <button
            type="button"
            aria-pressed={syncState.viewMode === "whiteboard"}
            onClick={handleToggleViewMode}
            className={`touch-target inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              syncState.viewMode === "whiteboard"
                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                : "border-slate-700/80 bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            <Presentation className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{syncState.viewMode === "whiteboard" ? "Whiteboard On" : "Blank Board"}</span>
          </button>

          {/* Optional Direct Laptop Pen */}
          <button
            type="button"
            aria-pressed={laptopDrawEnabled}
            onClick={() => setLaptopDrawEnabled((v) => !v)}
            className={`touch-target inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              laptopDrawEnabled
                ? "border-cyan-500/50 bg-cyan-500/20 text-cyan-200"
                : "border-slate-700/80 bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Laptop Pen</span>
          </button>

          {laptopDrawEnabled && (
            <div className="flex items-center gap-1 px-1" role="group" aria-label="Laptop pen color">
              {LAPTOP_PEN_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Select color ${c}`}
                  aria-pressed={laptopPenColor === c}
                  onClick={() => setLaptopPenColor(c)}
                  className={`h-5 w-5 rounded-full border-2 transition ${
                    laptopPenColor === c ? "scale-110 border-white" : "border-slate-600"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          )}

          <div className="h-5 w-px bg-slate-800" aria-hidden="true" />

          {/* Undo, Clear, Export */}
          <button
            type="button"
            onClick={handleUndo}
            disabled={syncState.strokeKeys.length === 0}
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={syncState.strokeKeys.length === 0}
            className={`touch-target inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
              clearConfirm
                ? "border-red-500 bg-red-600 text-white hover:bg-red-500"
                : "border-slate-700/80 bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{clearConfirm ? "Confirm Clear?" : "Clear"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPng}
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export PNG</span>
          </button>
        </nav>
      </main>

      {/* 1. QR Code Pairing Modal */}
      <ModalDialog open={qrOpen} onClose={() => setQrOpen(false)} title="Pair Smartphone Controller">
        <div className="flex flex-col items-center gap-4">
          <div className="rounded-2xl bg-white p-4 shadow-lg">
            <QRCode value={controllerUrl} size={184} />
          </div>

          <div className="text-center">
            <p className="text-sm text-slate-300">
              Scan with your phone camera or enter room code{" "}
              <code className="rounded bg-slate-800 px-2 py-0.5 font-mono text-sm font-bold text-emerald-300">
                {roomId}
              </code>
            </p>
          </div>

          {isLocalhost && (
            <div className="w-full rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <p className="font-semibold">Localhost detected</p>
              <p className="mt-1 text-amber-200/90">
                A physical phone cannot reach <code>localhost</code>. To scan from your phone on local Wi-Fi, replace the URL origin below with your laptop&apos;s LAN IP (e.g. <code>http://192.168.1.25:5173</code>) or deploy to HTTPS.
              </p>
              <div className="mt-2">
                <label htmlFor="qr-origin-input" className="mb-1 block text-[11px] font-medium text-amber-100">
                  QR Base URL
                </label>
                <input
                  id="qr-origin-input"
                  type="url"
                  value={customOrigin}
                  onChange={(e) => setCustomOrigin(e.target.value)}
                  className="w-full rounded-lg border border-amber-500/40 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex w-full items-center gap-2">
            <input
              type="text"
              readOnly
              aria-label="Controller pairing URL"
              value={controllerUrl}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300"
            />
            <button
              type="button"
              onClick={handleCopyUrl}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          <div className="flex w-full justify-between gap-2 pt-1">
            <a
              href={controllerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Controller in New Tab</span>
            </a>
            <button
              type="button"
              autoFocus
              onClick={() => setQrOpen(false)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Done
            </button>
          </div>
        </div>
      </ModalDialog>

      {/* 2. Markdown Slide Importer Modal (Section 9 v2 Feature) */}
      <ModalDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Markdown Slide Deck"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleImportMarkdown} className="space-y-4">
          <div>
            <label htmlFor="markdown-deck-input" className="mb-1.5 block text-xs font-medium text-slate-300">
              Separate slides with <code>---</code> on its own line. Use <code>Notes:</code> for private phone speaker notes.
            </label>
            <textarea
              id="markdown-deck-input"
              rows={12}
              value={markdownDraft}
              onChange={(e) => setMarkdownDraft(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-emerald-400 focus:outline-none"
            />
          </div>

          {importError && (
            <p role="alert" className="text-xs text-red-400">
              {importError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleResetDeck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset to Sample Deck</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Apply Slides &amp; Sync
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>

      {/* 3. Firebase Realtime Database Setup Modal */}
      <ModalDialog
        open={firebaseOpen}
        onClose={() => setFirebaseOpen(false)}
        title="Sync Transport & Firebase Setup"
      >
        <form onSubmit={handleSaveFirebase} className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300">
            <p className="font-semibold text-white">
              Active Mode:{" "}
              <span className={isFirebase ? "text-emerald-400" : "text-cyan-300"}>
                {isFirebase
                  ? "Firebase Realtime Database (Cross-Network)"
                  : isDevRelay
                    ? "Vite Dev Relay (Cross-Device LAN / Tunnel)"
                    : "Local BroadcastChannel (Same-Browser Tabs)"}
              </span>
            </p>
            <p className="mt-1 text-slate-400">
              To pair a physical phone over 4G/5G, configure Firebase Realtime Database keys in <code>.env.local</code> or paste them below.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="fb-api-key" className="mb-1 block text-xs text-slate-300">
                API Key *
              </label>
              <input
                id="fb-api-key"
                type="text"
                value={fbForm.apiKey}
                onChange={(e) => setFbForm((f) => ({ ...f, apiKey: e.target.value }))}
                placeholder="AIzaSy..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="fb-project-id" className="mb-1 block text-xs text-slate-300">
                Project ID
              </label>
              <input
                id="fb-project-id"
                type="text"
                value={fbForm.projectId}
                onChange={(e) => setFbForm((f) => ({ ...f, projectId: e.target.value }))}
                placeholder="decksync-app"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="fb-db-url" className="mb-1 block text-xs text-slate-300">
                Database URL *
              </label>
              <input
                id="fb-db-url"
                type="url"
                value={fbForm.databaseURL}
                onChange={(e) => setFbForm((f) => ({ ...f, databaseURL: e.target.value }))}
                placeholder="https://decksync-app-default-rtdb.firebaseio.com"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="fb-auth-domain" className="mb-1 block text-xs text-slate-300">
                Auth Domain
              </label>
              <input
                id="fb-auth-domain"
                type="text"
                value={fbForm.authDomain}
                onChange={(e) => setFbForm((f) => ({ ...f, authDomain: e.target.value }))}
                placeholder="decksync-app.firebaseapp.com"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="fb-app-id" className="mb-1 block text-xs text-slate-300">
                App ID
              </label>
              <input
                id="fb-app-id"
                type="text"
                value={fbForm.appId}
                onChange={(e) => setFbForm((f) => ({ ...f, appId: e.target.value }))}
                placeholder="1:123456:web:abcdef"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
          </div>

          {fbError && (
            <p role="alert" className="text-xs text-red-400">
              {fbError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleClearFirebase}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              Use Local Sync Mode
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFirebaseOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                Close
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Connect Firebase
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
