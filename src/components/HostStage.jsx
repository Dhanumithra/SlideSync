import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "react-qr-code";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileUp,
  FolderOpen,
  Home,
  LogOut,
  Maximize2,
  Minimize2,
  PenTool,
  Presentation,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  StickyNote,
  Trash2,
  Undo2,
  Wifi,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  createSampleDeck,
  generateSlidePreview,
  parseUploadedDeck,
  renderPdfPageToCanvas,
  renderStructuredSlideToCanvas,
} from "../lib/deckParser";
import {
  getStoredFirebaseConfig,
  resetFirebaseClient,
  saveStoredFirebaseConfig,
  validateFirebaseConfig,
} from "../lib/firebase";
import { useRoomSync } from "../hooks/useRoomSync";
import {
  clampSlideIndex,
  isFarEnough,
  normalizePoint,
} from "../utils/coordinates";
import AnnotationCanvas from "./AnnotationCanvas";
import LaserOverlay from "./LaserOverlay";
import ModalDialog from "./ModalDialog";

const PEN_COLORS = ["#ef4444", "#f59e0b", "#06b6d4", "#0f172a", "#f8fafc"];
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

function StageLaserLayer({ registerListener }) {
  const [laser, setLaser] = useState({ x: 0.5, y: 0.5, active: false });

  useEffect(() => {
    return registerListener(setLaser);
  }, [registerListener]);

  return <LaserOverlay laser={laser} />;
}

const StructuredSlideCanvas = memo(function StructuredSlideCanvas({ slide }) {
  return (
    <article
      aria-label={slide.title}
      className="relative flex h-full w-full flex-col justify-between overflow-hidden bg-gradient-to-br from-[#111520] via-[#0B0D12] to-[#141824] p-[clamp(1.5rem,4%,3.5rem)] text-zinc-100"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-amber-500/12 blur-3xl"
      />

      <div className="relative z-10 flex items-center justify-between gap-4">
        {slide.tag ? (
          <span className="text-[clamp(0.65rem,1.05vw,0.85rem)] font-semibold uppercase tracking-widest text-amber-400">
            {slide.tag}
          </span>
        ) : (
          <span />
        )}
      </div>

      <div className="relative z-10 my-auto flex flex-col gap-[clamp(0.85rem,2%,1.75rem)]">
        <h2 className="text-[clamp(1.35rem,3vw,2.65rem)] font-bold leading-tight tracking-tight text-white">
          {slide.title}
        </h2>

        <div
          className={`grid gap-[clamp(0.85rem,2%,1.75rem)] ${
            slide.code || slide.images?.length ? "lg:grid-cols-[1.2fr_1fr] items-start" : "grid-cols-1"
          }`}
        >
          {Array.isArray(slide.bullets) && slide.bullets.length > 0 && (
            <ul className="space-y-[clamp(0.45rem,1.1%,0.95rem)] text-[clamp(0.8rem,1.45vw,1.15rem)] leading-relaxed text-zinc-200">
              {slide.bullets.map((b, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-[0.45em] h-2 w-2 shrink-0 rounded-full bg-amber-400"
                  />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          )}

          {slide.code && (
            <pre
              role="region"
              aria-label="Code block"
              tabIndex={0}
              className="max-h-[clamp(8rem,22vw,18rem)] overflow-auto rounded-xl border border-zinc-800 bg-[#07090D] p-3.5 font-mono text-[clamp(0.64rem,1vw,0.84rem)] leading-relaxed text-amber-200"
            >
              <code>{slide.code}</code>
            </pre>
          )}

          {!slide.code && slide.images?.length > 0 && (
            <div className="flex items-center justify-center overflow-hidden rounded-xl border border-zinc-800/80 bg-black/30 p-2">
              <img
                src={slide.images[0]}
                alt=""
                className="max-h-[clamp(9rem,24vw,18rem)] w-auto rounded-lg object-contain"
              />
            </div>
          )}
        </div>
      </div>

      <div aria-hidden="true" className="h-1" />
    </article>
  );
});

export default function HostStage({ roomId, onNewRoom, onSwitchToJoin }) {
  const { syncState, syncRef, registerLaserListener, reconnect } = useRoomSync({
    roomId,
    role: "laptop",
  });

  const [deck, setDeck] = useState(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isParsingDeck, setIsParsingDeck] = useState(false);
  const [deckError, setDeckError] = useState("");
  const [dismissPptxBanner, setDismissPptxBanner] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const panOriginRef = useRef(null);

  const [qrOpen, setQrOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [firebaseOpen, setFirebaseOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dockVisible, setDockVisible] = useState(true);
  const [announcement, setAnnouncement] = useState("");

  const [drawEnabled, setDrawEnabled] = useState(false);
  const [penColor, setPenColor] = useState("#ef4444");
  const [localActiveStroke, setLocalActiveStroke] = useState(null);
  const activePointerIdRef = useRef(null);
  const activePointsRef = useRef([]);

  const stageViewportRef = useRef(null);
  const stageBoxRef = useRef(null);
  const pdfCanvasRef = useRef(null);
  const annotationRef = useRef(null);
  const fileInputRef = useRef(null);
  const hideDockTimerRef = useRef(null);

  const [viewportSize, setViewportSize] = useState({ width: 960, height: 540 });
  const [customOrigin, setCustomOrigin] = useState(() => window.location.origin);
  const isLocalhost =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";

  const [noteDraft, setNoteDraft] = useState("");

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

  const totalSlides = deck?.slides?.length || 5;
  const clampedSlide = clampSlideIndex(syncState.currentSlide, totalSlides);
  const activeSlide = deck?.slides?.[clampedSlide] || null;
  const isWhiteboard = syncState.viewMode === "whiteboard";
  const activeBucket = isWhiteboard ? "whiteboard" : `slide_${clampedSlide}`;

  const bucketStrokes = syncState.annotations?.[activeBucket] || {};
  const bucketStrokeKeys = useMemo(
    () => Object.keys(bucketStrokes).sort(),
    [bucketStrokes]
  );
  const bucketLiveStrokes = syncState.liveStrokes?.[activeBucket] || {};

  const targetAspect = isWhiteboard
    ? 16 / 9
    : activeSlide?.aspectRatio || syncState.slideAspect || 16 / 9;

  // Base fitted dimensions at zoom = 1
  const stageDims = useMemo(() => {
    const maxW = Math.max(240, viewportSize.width - 16);
    const maxH = Math.max(160, viewportSize.height - 16);
    if (maxW / maxH > targetAspect) {
      const height = maxH;
      const width = Math.round(height * targetAspect);
      return { width, height };
    }
    const width = maxW;
    const height = Math.round(width / targetAspect);
    return { width, height };
  }, [viewportSize.width, viewportSize.height, targetAspect]);

  const zoomedWidth = Math.round(stageDims.width * zoom);
  const zoomedHeight = Math.round(stageDims.height * zoom);

  // Cleanup deck resources on unmount or replace
  useEffect(() => {
    return () => {
      deck?.cleanup?.();
    };
  }, [deck]);

  // Observe available stage viewport dimensions
  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [deck]);

  // Render active PDF slide into an isolated offscreen canvas (prevents Y-axis inversion on concurrent/re-renders)
  useEffect(() => {
    if (!activeSlide || activeSlide.kind !== "pdf" || isWhiteboard) return;
    let cancelled = false;
    let activeRenderTask = null;

    const renderPdf = async () => {
      const targetCanvas = pdfCanvasRef.current;
      if (!targetCanvas || !activeSlide.pdfDoc) return;

      try {
        const page = await activeSlide.pdfDoc.getPage(activeSlide.pageNumber);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const desiredWidth = Math.min(3840, Math.max(640, zoomedWidth * dpr));
        const scale = Math.min(4, desiredWidth / baseVp.width);
        const viewport = page.getViewport({ scale });

        const offscreen = document.createElement("canvas");
        offscreen.width = Math.max(1, Math.round(viewport.width));
        offscreen.height = Math.max(1, Math.round(viewport.height));

        activeRenderTask = page.render({
          canvas: offscreen,
          viewport,
          background: "#ffffff",
        });
        await activeRenderTask.promise;

        if (cancelled || !pdfCanvasRef.current) return;

        const dest = pdfCanvasRef.current;
        dest.width = offscreen.width;
        dest.height = offscreen.height;
        const destCtx = dest.getContext("2d");
        if (destCtx) {
          destCtx.setTransform(1, 0, 0, 1, 0, 0);
          destCtx.clearRect(0, 0, dest.width, dest.height);
          destCtx.drawImage(offscreen, 0, 0);
        }
      } catch {
        // Ignore cancelled render tasks when rapidly changing slides or zooming
      }
    };

    renderPdf();
    return () => {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        // ignore
      }
    };
  }, [activeSlide, isWhiteboard, zoomedWidth]);

  // Sync compressed JPEG preview to Firebase whenever active slide changes
  useEffect(() => {
    if (!activeSlide) return;
    let cancelled = false;

    const syncPreview = async () => {
      try {
        const { previewUrl, aspectRatio } = await generateSlidePreview(activeSlide);
        if (!cancelled && previewUrl) {
          syncRef.current?.setSlidePreview(previewUrl, aspectRatio);
        }
      } catch {
        // Ignore preview error
      }
    };

    syncPreview();
    return () => {
      cancelled = true;
    };
  }, [activeSlide, syncState.mode, syncState.connectionStatus, syncRef]);

  // Auto-hide dock in Fullscreen after 2.5s of inactivity
  useEffect(() => {
    const onFs = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      setDockVisible(true);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    if (!isFullscreen) {
      setDockVisible(true);
      if (hideDockTimerRef.current) clearTimeout(hideDockTimerRef.current);
      return;
    }

    const reveal = () => {
      setDockVisible(true);
      if (hideDockTimerRef.current) clearTimeout(hideDockTimerRef.current);
      hideDockTimerRef.current = window.setTimeout(() => {
        setDockVisible(false);
      }, 2500);
    };

    reveal();
    window.addEventListener("mousemove", reveal);
    window.addEventListener("pointerdown", reveal);
    window.addEventListener("keydown", reveal);
    return () => {
      if (hideDockTimerRef.current) clearTimeout(hideDockTimerRef.current);
      window.removeEventListener("mousemove", reveal);
      window.removeEventListener("pointerdown", reveal);
      window.removeEventListener("keydown", reveal);
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (!clearConfirm) return;
    const t = window.setTimeout(() => setClearConfirm(false), 3000);
    return () => clearTimeout(t);
  }, [clearConfirm]);

  const controllerUrl = useMemo(() => {
    const base = (customOrigin || window.location.origin).replace(/\/+$/, "");
    return `${base}/?room=${encodeURIComponent(roomId)}&role=controller`;
  }, [customOrigin, roomId]);

  const applyParsedDeck = useCallback(
    (nextDeck) => {
      setDeck((prev) => {
        prev?.cleanup?.();
        return nextDeck;
      });
      setZoom(1);
      setDismissPptxBanner(false);
      setDeckError("");
      syncRef.current?.setTotalSlides(nextDeck.slides.length);
      syncRef.current?.setSlide(0);
      syncRef.current?.setViewMode("slides");
      syncRef.current?.setSpeakerNotes(nextDeck.speakerNotes || {});
      setAnnouncement(`Loaded ${nextDeck.slides.length} slides`);
    },
    [syncRef]
  );

  const handleLoadSample = useCallback(() => {
    const sample = createSampleDeck();
    applyParsedDeck(sample);
  }, [applyParsedDeck]);

  const handleFilesSelected = useCallback(
    async (fileList) => {
      if (!fileList || fileList.length === 0) return;
      setIsParsingDeck(true);
      setDeckError("");
      try {
        const parsed = await parseUploadedDeck(fileList);
        applyParsedDeck(parsed);
      } catch (err) {
        setDeckError(err instanceof Error ? err.message : "Failed to load presentation file.");
      } finally {
        setIsParsingDeck(false);
      }
    },
    [applyParsedDeck]
  );

  const handleGoHome = useCallback(() => {
    setDeck((prev) => {
      prev?.cleanup?.();
      return null;
    });
    setZoom(1);
    setDrawEnabled(false);
    setDeckError("");
    syncRef.current?.setSlidePreview("", 16 / 9);
    syncRef.current?.setViewMode("slides");
    setAnnouncement("Returned to Home");
  }, [syncRef]);

  const handleExitRoom = useCallback(() => {
    setDeck((prev) => {
      prev?.cleanup?.();
      return null;
    });
    setZoom(1);
    setDrawEnabled(false);
    setDeckError("");
    onNewRoom?.();
    setAnnouncement("Exited room and started a new session");
  }, [onNewRoom]);

  const goToSlide = useCallback(
    (idx) => {
      const clamped = clampSlideIndex(idx, totalSlides);
      syncRef.current?.setSlide(clamped);
      setAnnouncement(`Slide ${clamped + 1} of ${totalSlides}`);
    },
    [totalSlides, syncRef]
  );

  const handleToggleViewMode = useCallback(() => {
    const next = isWhiteboard ? "slides" : "whiteboard";
    syncRef.current?.setViewMode(next);
    setAnnouncement(next === "whiteboard" ? "Whiteboard mode" : "Slide mode");
  }, [isWhiteboard, syncRef]);

  const handleUndo = useCallback(() => {
    if (!bucketStrokeKeys.length) return;
    const lastKey = bucketStrokeKeys[bucketStrokeKeys.length - 1];
    syncRef.current?.undoStroke(activeBucket, lastKey);
  }, [bucketStrokeKeys, activeBucket, syncRef]);

  const handleClear = useCallback(() => {
    if (!bucketStrokeKeys.length) return;
    if (!clearConfirm) {
      setClearConfirm(true);
      return;
    }
    syncRef.current?.clearBucket(activeBucket);
    setClearConfirm(false);
  }, [bucketStrokeKeys.length, clearConfirm, activeBucket, syncRef]);

  const adjustZoom = useCallback((delta) => {
    setZoom((z) => {
      const next = Math.round((z + delta) * 100) / 100;
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    });
  }, []);

  const handleExportPng = useCallback(async () => {
    if (!annotationRef.current) return;
    let backgroundCanvas = null;
    let backgroundImageUrl = null;

    if (!isWhiteboard && activeSlide) {
      if (activeSlide.kind === "pdf") {
        backgroundCanvas = await renderPdfPageToCanvas(activeSlide, 1920);
      } else if (activeSlide.kind === "image") {
        backgroundImageUrl = activeSlide.imageUrl;
      } else {
        backgroundCanvas = await renderStructuredSlideToCanvas(activeSlide, 1920);
      }
    }

    await annotationRef.current.exportAnnotatedPng({
      filename: isWhiteboard
        ? `decksync-whiteboard-${roomId}.png`
        : `decksync-slide-${clampedSlide + 1}.png`,
      aspectRatio: targetAspect,
      isWhiteboard,
      backgroundCanvas,
      backgroundImageUrl,
    });
    setAnnouncement("Exported annotated PNG");
  }, [isWhiteboard, activeSlide, roomId, clampedSlide, targetAspect]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!deck) return;
    const onKeyDown = (e) => {
      if (qrOpen || notesOpen || firebaseOpen) return;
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
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        adjustZoom(ZOOM_STEP);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "-") {
        e.preventDefault();
        adjustZoom(-ZOOM_STEP);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "0") {
        e.preventDefault();
        setZoom(1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deck, qrOpen, notesOpen, firebaseOpen, clampedSlide, goToSlide, handleToggleViewMode, adjustZoom, handleUndo]);

  const onStageWheel = (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
    }
  };

  const onStagePointerDown = (e) => {
    if (!drawEnabled) {
      // Allow drag-to-pan when zoomed in
      if (zoom > 1 && e.button === 0 && stageViewportRef.current) {
        activePointerIdRef.current = e.pointerId;
        panOriginRef.current = {
          x: e.clientX,
          y: e.clientY,
          scrollLeft: stageViewportRef.current.scrollLeft,
          scrollTop: stageViewportRef.current.scrollTop,
        };
        setIsPanning(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      return;
    }

    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (activePointerIdRef.current !== null) return;

    const rect = stageBoxRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    activePointsRef.current = [pt];
    setLocalActiveStroke({
      color: penColor,
      width: 3,
      tool: "pen",
      points: [pt],
    });
  };

  const onStagePointerMove = (e) => {
    if (activePointerIdRef.current !== e.pointerId) return;

    if (!drawEnabled && panOriginRef.current && stageViewportRef.current) {
      const dx = e.clientX - panOriginRef.current.x;
      const dy = e.clientY - panOriginRef.current.y;
      stageViewportRef.current.scrollLeft = panOriginRef.current.scrollLeft - dx;
      stageViewportRef.current.scrollTop = panOriginRef.current.scrollTop - dy;
      return;
    }

    if (!drawEnabled) return;
    const rect = stageBoxRef.current?.getBoundingClientRect();
    const pt = normalizePoint(e.clientX, e.clientY, rect);
    if (!pt) return;

    const pts = activePointsRef.current;
    const prev = pts[pts.length - 1];
    if (!isFarEnough(prev, pt)) return;

    const nextPts = [...pts, pt];
    activePointsRef.current = nextPts;
    setLocalActiveStroke({
      color: penColor,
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
    activePointerIdRef.current = null;

    if (panOriginRef.current) {
      panOriginRef.current = null;
      setIsPanning(false);
      return;
    }

    const pts = activePointsRef.current;
    activePointsRef.current = [];
    setLocalActiveStroke(null);

    if (pts.length >= 2) {
      syncRef.current?.pushStroke(activeBucket, {
        color: penColor,
        width: 3,
        tool: "pen",
        points: pts,
      });
    }
  };

  const openNotesModal = () => {
    setNoteDraft(syncState.speakerNotes?.[String(clampedSlide)] || "");
    setNotesOpen(true);
  };

  const saveSpeakerNote = (e) => {
    e.preventDefault();
    syncRef.current?.setSlideNote(clampedSlide, noteDraft);
    setNotesOpen(false);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(controllerUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleSaveFirebase = (e) => {
    e.preventDefault();
    if (!validateFirebaseConfig(fbForm)) {
      setFbError("Enter a valid Firebase API Key and Realtime Database URL.");
      return;
    }
    saveStoredFirebaseConfig(fbForm);
    resetFirebaseClient();
    setFbError("");
    setFirebaseOpen(false);
    reconnect();
  };

  const handleClearFirebase = () => {
    saveStoredFirebaseConfig(null);
    resetFirebaseClient();
    setFbForm({ apiKey: "", authDomain: "", databaseURL: "", projectId: "", appId: "" });
    setFbError("");
    setFirebaseOpen(false);
    reconnect();
  };

  const isFirebase = syncState.mode === "firebase";
  const isDevRelay = syncState.mode === "dev-relay";
  const isConnected = syncState.connectionStatus === "connected";

  const statusLabel = isFirebase
    ? isConnected
      ? "Live"
      : "Connecting"
    : isDevRelay
      ? isConnected
        ? "Relay"
        : "Connecting"
      : "Local";

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#0B0D12] text-zinc-100">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Top Studio Header */}
      <header
        className={`z-30 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 bg-[#161A23]/80 px-4 py-2.5 backdrop-blur-xl transition-opacity duration-300 ${
          isFullscreen && !dockVisible ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleGoHome}
            className="flex items-center gap-2 rounded-lg pr-1 text-left transition hover:opacity-85"
            aria-label="DeckSync Home"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <Presentation className="h-4 w-4" aria-hidden="true" />
            </div>
            <h1 className="text-sm font-semibold tracking-tight text-white">DeckSync</h1>
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#0B0D12]/80 px-2.5 py-1 text-xs">
            <code className="font-mono font-semibold tracking-wider text-amber-400">
              {roomId}
            </code>
            {onNewRoom && (
              <button
                type="button"
                onClick={handleExitRoom}
                aria-label="New room code"
                className="ml-1 rounded p-0.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-amber-300"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setFirebaseOpen(true)}
            className={`touch-target inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
              isFirebase
                ? isConnected
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                : "border-zinc-700 bg-zinc-800/80 text-zinc-300 hover:bg-zinc-800"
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
            <span>{statusLabel}</span>
          </button>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
              syncState.controllerCount > 0
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-zinc-800 bg-zinc-900 text-zinc-400"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {syncState.controllerCount > 0 ? "Phone Connected" : "Waiting for phone..."}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {deck && (
            <button
              type="button"
              onClick={handleGoHome}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Home</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setQrOpen(true)}
            className="touch-target inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 shadow-sm transition hover:bg-amber-400"
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            <span>Pair Phone</span>
          </button>

          {deck && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Change Deck</span>
            </button>
          )}

          <a
            href={controllerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-700"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Remote</span>
          </a>

          <button
            type="button"
            onClick={handleExitRoom}
            aria-label="Exit room"
            className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-red-500/40 hover:bg-red-950/40 hover:text-red-200"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Exit Room</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800/80 p-1.5 text-zinc-300 transition hover:bg-zinc-700 hover:text-white"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Firebase Notice */}
      {!isFirebase && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <span>
            {isDevRelay
              ? "Dev Relay active — same-Wi-Fi & tunnel sync enabled. Configure Firebase for permanent public hosting."
              : "Firebase keys not configured — previewing in local tab mode."}
          </span>
          <button
            type="button"
            onClick={() => setFirebaseOpen(true)}
            className="inline-flex items-center gap-1 rounded border border-amber-400/40 px-2 py-0.5 text-xs font-medium text-amber-100 hover:bg-amber-500/20"
          >
            <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
            <span>Configure Firebase</span>
          </button>
        </div>
      )}

      {syncState.connectionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-red-500/30 bg-red-950/60 px-4 py-2 text-xs text-red-200"
        >
          <span>{syncState.connectionError}</span>
          <button
            type="button"
            onClick={() => setFirebaseOpen(true)}
            className="rounded border border-red-400/40 px-2 py-0.5 text-xs font-medium text-red-100 hover:bg-red-900/50"
          >
            Check Settings
          </button>
        </div>
      )}

      {deck?.warning && !dismissPptxBanner && (
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800 bg-[#161A23] px-4 py-1.5 text-xs text-zinc-300">
          <span>{deck.warning}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setDismissPptxBanner(true)}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.pptx,image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Home Upload Landing OR Active Presentation Stage */}
      {!deck ? (
        <main className="flex flex-1 items-center justify-center overflow-y-auto p-4 sm:p-8">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFile(false);
              handleFilesSelected(e.dataTransfer?.files);
            }}
            className={`w-full max-w-2xl rounded-3xl border-2 border-dashed p-8 text-center shadow-2xl backdrop-blur-xl transition sm:p-12 ${
              isDraggingFile
                ? "border-amber-400 bg-amber-500/10"
                : "border-zinc-800 bg-[#161A23]/80"
            }`}
          >
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <FileUp className="h-7 w-7" aria-hidden="true" />
            </div>

            <h2 className="text-2xl font-bold tracking-tight text-white">
              Drop your presentation deck
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
              Supports pixel-perfect <strong className="text-zinc-200">.pdf</strong> decks,{" "}
              <strong className="text-zinc-200">.pptx</strong> files, or{" "}
              <strong className="text-zinc-200">PNG/JPG</strong> slide images. Files stay locally in your browser.
            </p>

            {deckError && (
              <p role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-2 text-xs text-red-200">
                {deckError}
              </p>
            )}

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isParsingDeck}
                onClick={() => fileInputRef.current?.click()}
                className="touch-target inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-zinc-700 disabled:opacity-50"
              >
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>{isParsingDeck ? "Loading Deck..." : "Choose File"}</span>
              </button>

              <button
                type="button"
                disabled={isParsingDeck}
                onClick={handleLoadSample}
                className="touch-target inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 shadow-lg transition hover:bg-amber-400 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Load Sample Deck (5 Slides)</span>
              </button>
            </div>

            {onSwitchToJoin && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={onSwitchToJoin}
                  className="text-xs font-medium text-zinc-400 underline-offset-4 transition hover:text-amber-300 hover:underline"
                >
                  Joining an existing room as a remote controller?
                </button>
              </div>
            )}

            <div className="mt-7 flex flex-col items-center gap-2 border-t border-zinc-800/80 pt-6">
              <div className="rounded-xl bg-white p-2.5 shadow">
                <QRCode value={controllerUrl} size={96} />
              </div>
              <p className="text-xs text-zinc-400">
                Scan now to pair your phone · Room{" "}
                <code className="font-mono font-semibold text-amber-400">{roomId}</code>
              </p>
            </div>
          </div>
        </main>
      ) : (
        <main className="relative flex flex-1 flex-col overflow-hidden p-3 sm:p-5">
          {/* Scrollable Zoom Viewport using margin:auto so zoomed edges never clip */}
          <div
            ref={stageViewportRef}
            onWheel={onStageWheel}
            className="flex flex-1 overflow-auto rounded-xl"
          >
            <div
              ref={stageBoxRef}
              onPointerDown={onStagePointerDown}
              onPointerMove={onStagePointerMove}
              onPointerUp={finishStageStroke}
              onPointerCancel={finishStageStroke}
              style={{
                width: `${zoomedWidth}px`,
                height: `${zoomedHeight}px`,
                ...(drawEnabled ? { touchAction: "none" } : {}),
              }}
              className={`relative m-auto shrink-0 overflow-hidden rounded-2xl border shadow-2xl transition-colors ${
                isWhiteboard
                  ? "whiteboard-grid border-zinc-300"
                  : "border-zinc-800 bg-[#0B0D12]"
              } ${
                drawEnabled
                  ? "cursor-crosshair select-none"
                  : zoom > 1
                    ? isPanning
                      ? "cursor-grabbing select-none"
                      : "cursor-grab select-none"
                    : ""
              }`}
            >
              {!isWhiteboard && activeSlide && (
                <>
                  {activeSlide.kind === "pdf" && (
                    <canvas
                      ref={pdfCanvasRef}
                      aria-label={`PDF Slide ${clampedSlide + 1}`}
                      className="block h-full w-full bg-white"
                    />
                  )}
                  {activeSlide.kind === "image" && (
                    <img
                      src={activeSlide.imageUrl}
                      alt={activeSlide.title || `Slide ${clampedSlide + 1}`}
                      className="block h-full w-full select-none object-contain"
                      draggable={false}
                    />
                  )}
                  {activeSlide.kind === "structured" && (
                    <StructuredSlideCanvas slide={activeSlide} />
                  )}
                </>
              )}

              {/* Transparent Drawing Canvas pinned tightly to exact slide bounds */}
              <div className="absolute inset-0 z-20">
                <AnnotationCanvas
                  ref={annotationRef}
                  strokes={bucketStrokes}
                  strokeKeys={bucketStrokeKeys}
                  liveStrokes={bucketLiveStrokes}
                  localStroke={localActiveStroke}
                  ignoreClientId={syncState.clientId}
                />
              </div>

              <div className="pointer-events-none absolute inset-0 z-30">
                <StageLaserLayer registerListener={registerLaserListener} />
              </div>
            </div>
          </div>

          {/* Floating Minimalist Presenter Dock */}
          <nav
            aria-label="Presenter dock"
            className={`z-40 mx-auto mt-3 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-zinc-800/90 bg-[#161A23]/90 px-3 py-2 shadow-2xl backdrop-blur-xl transition-all duration-300 ${
              isFullscreen ? "fixed bottom-4 left-1/2 -translate-x-1/2" : ""
            } ${
              isFullscreen && !dockVisible
                ? "pointer-events-none translate-y-4 opacity-0"
                : "translate-y-0 opacity-100"
            }`}
          >
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => goToSlide(clampedSlide - 1)}
                disabled={clampedSlide <= 0}
                aria-label="Previous slide"
                className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700/80 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="min-w-[4rem] text-center font-mono text-xs font-medium text-zinc-300">
                {clampedSlide + 1} / {totalSlides}
              </span>
              <button
                type="button"
                onClick={() => goToSlide(clampedSlide + 1)}
                disabled={clampedSlide >= totalSlides - 1}
                aria-label="Next slide"
                className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700/80 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="h-5 w-px bg-zinc-800" aria-hidden="true" />

            {/* Zoom In / Reset / Zoom Out */}
            <div className="flex items-center gap-1" role="group" aria-label="Zoom controls">
              <button
                type="button"
                onClick={() => adjustZoom(-ZOOM_STEP)}
                disabled={zoom <= MIN_ZOOM}
                aria-label="Zoom out"
                className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700/80 bg-zinc-800 px-2 py-1.5 text-xs text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset zoom to 100%"
                className="touch-target min-w-[3.25rem] rounded-lg border border-zinc-700/80 bg-zinc-800 px-2 py-1.5 font-mono text-xs text-zinc-200 transition hover:bg-zinc-700"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => adjustZoom(ZOOM_STEP)}
                disabled={zoom >= MAX_ZOOM}
                aria-label="Zoom in"
                className="touch-target inline-flex items-center justify-center rounded-lg border border-zinc-700/80 bg-zinc-800 px-2 py-1.5 text-xs text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="h-5 w-px bg-zinc-800" aria-hidden="true" />

            <button
              type="button"
              aria-pressed={isWhiteboard}
              onClick={handleToggleViewMode}
              className={`touch-target inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                isWhiteboard
                  ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                  : "border-zinc-700/80 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              }`}
            >
              <Presentation className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isWhiteboard ? "Slides" : "Whiteboard"}</span>
            </button>

            <button
              type="button"
              aria-pressed={drawEnabled}
              onClick={() => setDrawEnabled((v) => !v)}
              className={`touch-target inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                drawEnabled
                  ? "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                  : "border-zinc-700/80 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              }`}
            >
              <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Annotate</span>
            </button>

            {drawEnabled && (
              <div className="flex items-center gap-1 px-1" role="group" aria-label="Ink colors">
                {PEN_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Color ${c}`}
                    aria-pressed={penColor === c}
                    onClick={() => setPenColor(c)}
                    className={`h-5 w-5 rounded-full border-2 transition ${
                      penColor === c ? "scale-110 border-white" : "border-zinc-600"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleUndo}
              disabled={bucketStrokeKeys.length === 0}
              className="touch-target inline-flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Undo</span>
            </button>

            <button
              type="button"
              onClick={handleClear}
              disabled={bucketStrokeKeys.length === 0}
              className={`touch-target inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                clearConfirm
                  ? "border-red-500 bg-red-600 text-white"
                  : "border-zinc-700/80 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{clearConfirm ? "Confirm" : "Clear"}</span>
            </button>

            <button
              type="button"
              onClick={openNotesModal}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Notes</span>
            </button>

            <button
              type="button"
              onClick={handleExportPng}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export PNG</span>
            </button>
          </nav>
        </main>
      )}

      {/* QR Code Pairing Modal */}
      <ModalDialog open={qrOpen} onClose={() => setQrOpen(false)} title="Pair Wireless Controller">
        <div className="flex flex-col items-center gap-4">
          <div className="rounded-2xl bg-white p-4 shadow-lg">
            <QRCode value={controllerUrl} size={184} />
          </div>

          <div className="flex items-center gap-3 text-sm text-zinc-300">
            <span>
              Room{" "}
              <code className="rounded bg-zinc-800 px-2 py-0.5 font-mono font-bold text-amber-400">
                {roomId}
              </code>
            </span>
            <span className="text-zinc-600">·</span>
            <span className={syncState.controllerCount > 0 ? "text-emerald-400" : "text-zinc-400"}>
              {syncState.controllerCount > 0 ? "Phone Connected" : "Waiting for phone..."}
            </span>
          </div>

          {isLocalhost && (
            <div className="w-full rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <label htmlFor="qr-origin-input" className="mb-1 block font-medium text-amber-100">
                Replace localhost with your LAN IP or HTTPS URL for phone scanning
              </label>
              <input
                id="qr-origin-input"
                type="url"
                value={customOrigin}
                onChange={(e) => setCustomOrigin(e.target.value)}
                className="w-full rounded-lg border border-amber-500/40 bg-[#0B0D12] px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
          )}

          <div className="flex w-full items-center gap-2">
            <input
              type="text"
              readOnly
              aria-label="Controller URL"
              value={controllerUrl}
              className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-[#0B0D12] px-3 py-2 font-mono text-xs text-zinc-300"
            />
            <button
              type="button"
              onClick={handleCopyUrl}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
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

          <div className="flex w-full justify-end">
            <button
              type="button"
              autoFocus
              onClick={() => setQrOpen(false)}
              className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
            >
              Done
            </button>
          </div>
        </div>
      </ModalDialog>

      {/* Speaker Notes Editor Modal */}
      <ModalDialog
        open={notesOpen}
        onClose={() => setNotesOpen(false)}
        title={`Speaker Notes · Slide ${clampedSlide + 1}`}
      >
        <form onSubmit={saveSpeakerNote} className="space-y-4">
          <div>
            <label htmlFor="speaker-note-textarea" className="mb-1.5 block text-xs text-zinc-400">
              Notes appear privately on your phone controller.
            </label>
            <textarea
              id="speaker-note-textarea"
              rows={6}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Add talking points for this slide..."
              className="w-full rounded-xl border border-zinc-700 bg-[#0B0D12] p-3 text-sm leading-relaxed text-zinc-100 focus:border-amber-400 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNotesOpen(false)}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
            >
              Save to Phone
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Firebase Setup Modal */}
      <ModalDialog
        open={firebaseOpen}
        onClose={() => setFirebaseOpen(false)}
        title="Firebase Realtime Database"
      >
        <form onSubmit={handleSaveFirebase} className="space-y-4">
          <div className="rounded-xl border border-zinc-800 bg-[#0B0D12]/80 px-3 py-2.5 text-xs text-zinc-300">
            Active Sync:{" "}
            <span className={isFirebase ? "font-medium text-emerald-400" : "font-medium text-amber-300"}>
              {isFirebase ? "Firebase Realtime Database" : isDevRelay ? "Vite Dev Relay" : "Local Tab Preview"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="fb-api-key" className="mb-1 block text-xs text-zinc-300">
                API Key *
              </label>
              <input
                id="fb-api-key"
                type="text"
                value={fbForm.apiKey}
                onChange={(e) => setFbForm((f) => ({ ...f, apiKey: e.target.value }))}
                placeholder="AIzaSy..."
                className="w-full rounded-lg border border-zinc-700 bg-[#0B0D12] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label htmlFor="fb-project-id" className="mb-1 block text-xs text-zinc-300">
                Project ID
              </label>
              <input
                id="fb-project-id"
                type="text"
                value={fbForm.projectId}
                onChange={(e) => setFbForm((f) => ({ ...f, projectId: e.target.value }))}
                placeholder="slidesync-745ea"
                className="w-full rounded-lg border border-zinc-700 bg-[#0B0D12] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="fb-db-url" className="mb-1 block text-xs text-zinc-300">
                Database URL *
              </label>
              <input
                id="fb-db-url"
                type="url"
                value={fbForm.databaseURL}
                onChange={(e) => setFbForm((f) => ({ ...f, databaseURL: e.target.value }))}
                placeholder="https://slidesync-745ea-default-rtdb.asia-southeast1.firebasedatabase.app"
                className="w-full rounded-lg border border-zinc-700 bg-[#0B0D12] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label htmlFor="fb-auth-domain" className="mb-1 block text-xs text-zinc-300">
                Auth Domain
              </label>
              <input
                id="fb-auth-domain"
                type="text"
                value={fbForm.authDomain}
                onChange={(e) => setFbForm((f) => ({ ...f, authDomain: e.target.value }))}
                placeholder="slidesync-745ea.firebaseapp.com"
                className="w-full rounded-lg border border-zinc-700 bg-[#0B0D12] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label htmlFor="fb-app-id" className="mb-1 block text-xs text-zinc-300">
                App ID
              </label>
              <input
                id="fb-app-id"
                type="text"
                value={fbForm.appId}
                onChange={(e) => setFbForm((f) => ({ ...f, appId: e.target.value }))}
                placeholder="1:...:web:..."
                className="w-full rounded-lg border border-zinc-700 bg-[#0B0D12] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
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
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
            >
              Reset
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFirebaseOpen(false)}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
              >
                Close
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
              >
                Save &amp; Connect
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
