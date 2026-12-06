import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

function drawSmoothStroke(ctx, stroke, width, height, { remapWhiteToDark = false } = {}) {
  const points = stroke?.points;
  if (!Array.isArray(points) || points.length < 2) return;

  ctx.save();
  const isEraser = stroke.tool === "eraser";
  ctx.globalCompositeOperation = isEraser ? "destination-out" : "source-over";
  let strokeColor = stroke.color || "#ef4444";
  if (remapWhiteToDark && /^#(f8fafc|ffffff|fff)$/i.test(strokeColor)) {
    strokeColor = "#0f172a";
  }
  ctx.strokeStyle = isEraser ? "rgba(0,0,0,1)" : strokeColor;

  // Scale stroke width proportionally to stage width so drawings keep visual weight on any screen
  const scaleFactor = Math.max(0.45, width / 960);
  const baseWidth = Number.isFinite(stroke.width) ? stroke.width : 3;
  ctx.lineWidth = Math.max(1, baseWidth * (isEraser ? 2.8 : 1) * scaleFactor);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.beginPath();
  const p0 = points[0];
  ctx.moveTo(p0.x * width, p0.y * height);

  if (points.length === 2) {
    const p1 = points[1];
    ctx.lineTo(p1.x * width, p1.y * height);
  } else {
    for (let i = 1; i < points.length - 1; i++) {
      const curr = points[i];
      const next = points[i + 1];
      const midX = ((curr.x + next.x) / 2) * width;
      const midY = ((curr.y + next.y) / 2) * height;
      ctx.quadraticCurveTo(curr.x * width, curr.y * height, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x * width, last.y * height);
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * High-DPI HTML5 2D Canvas renderer for SyncBoard.
 * Automatically rescales internal bitmap via ResizeObserver & devicePixelRatio
 * and redraws normalized [0, 1] strokes cleanly without blur or clipping (TC-04).
 */
const WhiteboardCanvas = forwardRef(function WhiteboardCanvas(
  {
    strokes = {},
    strokeKeys = [],
    liveStrokes = {},
    localStroke = null,
    ignoreClientId = null,
    className = "",
  },
  ref
) {
  const wrapperRef = useRef(null);
  const canvasRef = useRef(null);
  const sizeRef = useRef({ cssWidth: 0, cssHeight: 0, dpr: 1 });

  const renderAllRef = useRef(null);

  renderAllRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { cssWidth, cssHeight, dpr } = sizeRef.current;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const keys = strokeKeys.length > 0 ? strokeKeys : Object.keys(strokes || {}).sort();
    for (const key of keys) {
      const stroke = strokes[key];
      if (stroke) {
        drawSmoothStroke(ctx, stroke, cssWidth, cssHeight);
      }
    }

    if (liveStrokes && typeof liveStrokes === "object") {
      for (const [senderId, live] of Object.entries(liveStrokes)) {
        if (ignoreClientId && senderId === ignoreClientId && localStroke) {
          continue;
        }
        if (live) {
          drawSmoothStroke(ctx, live, cssWidth, cssHeight);
        }
      }
    }

    if (localStroke) {
      drawSmoothStroke(ctx, localStroke, cssWidth, cssHeight);
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      redraw: () => renderAllRef.current?.(),
      exportPng: (filename = "decksync-diagram.png") => {
        const exportW = 1920;
        const exportH = 1080;
        const offscreen = document.createElement("canvas");
        offscreen.width = exportW;
        offscreen.height = exportH;
        const offCtx = offscreen.getContext("2d");
        if (!offCtx) return false;

        // FR-08: White backdrop ensures transparent PNGs remain readable in dark viewers
        offCtx.fillStyle = "#ffffff";
        offCtx.fillRect(0, 0, exportW, exportH);

        // Render strokes directly at 1920x1080 into a transparent layer first so eraser destination-out works properly
        const strokeLayer = document.createElement("canvas");
        strokeLayer.width = exportW;
        strokeLayer.height = exportH;
        const strokeCtx = strokeLayer.getContext("2d");
        if (strokeCtx) {
          const keys = strokeKeys.length > 0 ? strokeKeys : Object.keys(strokes || {}).sort();
          for (const key of keys) {
            if (strokes[key]) {
              drawSmoothStroke(strokeCtx, strokes[key], exportW, exportH, {
                remapWhiteToDark: true,
              });
            }
          }
          offCtx.drawImage(strokeLayer, 0, 0);
        }

        const link = document.createElement("a");
        link.download = filename;
        link.href = offscreen.toDataURL("image/png");
        link.click();
        return true;
      },
    }),
    [strokes, strokeKeys]
  );

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;

    const syncCanvasDimensions = () => {
      const rect = wrapper.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cssWidth = Math.max(0, rect.width);
      const cssHeight = Math.max(0, rect.height);

      sizeRef.current = { cssWidth, cssHeight, dpr };

      const targetW = Math.round(cssWidth * dpr);
      const targetH = Math.round(cssHeight * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      renderAllRef.current?.();
    };

    syncCanvasDimensions();

    const observer = new ResizeObserver(syncCanvasDimensions);
    observer.observe(wrapper);
    window.addEventListener("resize", syncCanvasDimensions);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncCanvasDimensions);
    };
  }, []);

  useEffect(() => {
    renderAllRef.current?.();
  }, [strokes, strokeKeys, liveStrokes, localStroke]);

  return (
    <div ref={wrapperRef} className={`pointer-events-none relative h-full w-full ${className}`}>
      <canvas
        ref={canvasRef}
        aria-label="Synchronized annotation canvas"
        className="block h-full w-full"
      />
    </div>
  );
});

export default WhiteboardCanvas;
