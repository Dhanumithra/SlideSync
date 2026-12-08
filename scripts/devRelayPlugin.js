/**
 * Zero-dependency Vite dev middleware providing granular SSE + POST
 * room synchronization matching the DeckSync Firebase schema.
 */

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export function deckSyncDevRelayPlugin() {
  const rooms = new Map();
  let strokeSeq = 0;

  function getOrCreateRoom(roomId) {
    let room = rooms.get(roomId);
    if (room && Date.now() - room.createdAt > ROOM_TTL_MS && room.clients.size === 0) {
      rooms.delete(roomId);
      room = null;
    }
    if (!room) {
      room = {
        createdAt: Date.now(),
        status: "connected",
        totalSlides: 5,
        currentSlide: 0,
        viewMode: "slides",
        slideAspect: 16 / 9,
        activeSlidePreview: "",
        laser: { x: 0.5, y: 0.5, active: false },
        annotations: {},
        liveStrokes: {},
        speakerNotes: {},
        controllers: new Set(),
        clients: new Set(),
      };
      rooms.set(roomId, room);
    }
    return room;
  }

  function fullSnapshot(room) {
    return {
      roomExists: true,
      status: room.status,
      totalSlides: room.totalSlides,
      currentSlide: room.currentSlide,
      viewMode: room.viewMode,
      slideAspect: room.slideAspect,
      activeSlidePreview: room.activeSlidePreview,
      laser: room.laser,
      annotations: room.annotations,
      liveStrokes: room.liveStrokes,
      speakerNotes: room.speakerNotes,
      controllerCount: room.controllers.size,
    };
  }

  function emitEvent(room, eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of room.clients) {
      try {
        res.write(payload);
      } catch {
        room.clients.delete(res);
      }
    }
  }

  return {
    name: "decksync-dev-relay",
    configureServer(server) {
      server.middlewares.use("/__decksync-relay", (req, res, next) => {
        const url = new URL(req.url || "/", "http://localhost");

        if (req.method === "GET") {
          const roomId = (url.searchParams.get("room") || "").trim().toLowerCase();
          const clientId = (url.searchParams.get("clientId") || "").trim();
          const role = url.searchParams.get("role") === "controller" ? "controller" : "laptop";

          if (!/^[a-z0-9]{4,12}$/.test(roomId)) {
            res.statusCode = 400;
            res.end("Invalid roomId");
            return;
          }

          const room = getOrCreateRoom(roomId);

          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          });

          room.clients.add(res);
          if (role === "controller" && clientId) {
            room.controllers.add(clientId);
          }

          try {
            res.write(`event: state\ndata: ${JSON.stringify(fullSnapshot(room))}\n\n`);
          } catch {
            room.clients.delete(res);
          }
          emitEvent(room, "presence", { controllerCount: room.controllers.size });

          const keepAlive = setInterval(() => {
            try {
              res.write(": ping\n\n");
            } catch {
              clearInterval(keepAlive);
            }
          }, 20000);

          req.on("close", () => {
            clearInterval(keepAlive);
            room.clients.delete(res);
            if (role === "controller" && clientId) {
              room.controllers.delete(clientId);
              for (const bucket of Object.keys(room.liveStrokes)) {
                if (room.liveStrokes[bucket]) {
                  delete room.liveStrokes[bucket][clientId];
                }
              }
              room.laser = { x: 0.5, y: 0.5, active: false };
              emitEvent(room, "presence", { controllerCount: room.controllers.size });
              emitEvent(room, "liveStrokes", { liveStrokes: room.liveStrokes });
              emitEvent(room, "laser", room.laser);
            }
          });
          return;
        }

        if (req.method === "POST") {
          let bytes = 0;
          const chunks = [];
          req.on("data", (chunk) => {
            bytes += chunk.length;
            if (bytes > MAX_BODY_BYTES) {
              res.statusCode = 413;
              res.end("Payload too large");
              req.destroy();
              return;
            }
            chunks.push(chunk);
          });

          req.on("end", () => {
            if (res.writableEnded) return;
            try {
              const msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              const roomId = typeof msg.roomId === "string" ? msg.roomId.trim().toLowerCase() : "";
              if (!/^[a-z0-9]{4,12}$/.test(roomId)) {
                res.statusCode = 400;
                res.end("Invalid roomId");
                return;
              }
              const room = getOrCreateRoom(roomId);

              switch (msg.type) {
                case "SET_SLIDE":
                  if (Number.isFinite(msg.index)) {
                    room.currentSlide = Math.max(0, Math.trunc(msg.index));
                    emitEvent(room, "slide", { currentSlide: room.currentSlide });
                  }
                  break;
                case "SET_TOTAL_SLIDES":
                  if (Number.isFinite(msg.totalSlides)) {
                    room.totalSlides = Math.max(1, Math.trunc(msg.totalSlides));
                    emitEvent(room, "totalSlides", { totalSlides: room.totalSlides });
                  }
                  break;
                case "SET_VIEW_MODE":
                  room.viewMode = msg.viewMode === "whiteboard" ? "whiteboard" : "slides";
                  emitEvent(room, "viewMode", { viewMode: room.viewMode });
                  break;
                case "SET_PREVIEW":
                  if (typeof msg.previewUrl === "string") {
                    room.activeSlidePreview = msg.previewUrl;
                    if (Number.isFinite(msg.slideAspect) && msg.slideAspect > 0) {
                      room.slideAspect = msg.slideAspect;
                    }
                    emitEvent(room, "preview", {
                      activeSlidePreview: room.activeSlidePreview,
                      slideAspect: room.slideAspect,
                    });
                  }
                  break;
                case "SET_LASER":
                  if (msg.laser && typeof msg.laser === "object") {
                    room.laser = {
                      x: Number.isFinite(msg.laser.x) ? Math.min(1, Math.max(0, msg.laser.x)) : 0,
                      y: Number.isFinite(msg.laser.y) ? Math.min(1, Math.max(0, msg.laser.y)) : 0,
                      active: Boolean(msg.laser.active),
                    };
                    emitEvent(room, "laser", room.laser);
                  }
                  break;
                case "SET_LIVE_STROKE":
                  if (msg.clientId && typeof msg.bucket === "string") {
                    if (!room.liveStrokes[msg.bucket]) room.liveStrokes[msg.bucket] = {};
                    if (msg.stroke) {
                      room.liveStrokes[msg.bucket][msg.clientId] = msg.stroke;
                    } else {
                      delete room.liveStrokes[msg.bucket][msg.clientId];
                    }
                    emitEvent(room, "liveStrokes", { liveStrokes: room.liveStrokes });
                  }
                  break;
                case "PUSH_STROKE":
                  if (
                    typeof msg.bucket === "string" &&
                    msg.stroke?.points &&
                    Array.isArray(msg.stroke.points) &&
                    msg.stroke.points.length >= 2
                  ) {
                    if (!room.annotations[msg.bucket]) room.annotations[msg.bucket] = {};
                    strokeSeq = (strokeSeq + 1) % 10000;
                    const key = `-${Date.now().toString().padStart(13, "0")}-${String(strokeSeq).padStart(4, "0")}`;
                    room.annotations[msg.bucket][key] = msg.stroke;
                    emitEvent(room, "annotations", { annotations: room.annotations });
                  }
                  break;
                case "UNDO_STROKE":
                  if (typeof msg.bucket === "string" && typeof msg.key === "string") {
                    if (room.annotations[msg.bucket]) {
                      delete room.annotations[msg.bucket][msg.key];
                      emitEvent(room, "annotations", { annotations: room.annotations });
                    }
                  }
                  break;
                case "CLEAR_BUCKET":
                  if (typeof msg.bucket === "string") {
                    delete room.annotations[msg.bucket];
                    delete room.liveStrokes[msg.bucket];
                    emitEvent(room, "annotations", { annotations: room.annotations });
                    emitEvent(room, "liveStrokes", { liveStrokes: room.liveStrokes });
                  }
                  break;
                case "SET_SPEAKER_NOTES":
                  if (msg.speakerNotes && typeof msg.speakerNotes === "object") {
                    room.speakerNotes = msg.speakerNotes;
                    emitEvent(room, "speakerNotes", { speakerNotes: room.speakerNotes });
                  }
                  break;
                case "SET_SLIDE_NOTE":
                  if (typeof msg.index === "number" || typeof msg.index === "string") {
                    room.speakerNotes[String(msg.index)] = typeof msg.note === "string" ? msg.note : "";
                    emitEvent(room, "speakerNotes", { speakerNotes: room.speakerNotes });
                  }
                  break;
                default:
                  break;
              }

              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json");
              res.end('{"ok":true}');
            } catch {
              res.statusCode = 400;
              res.end("Invalid JSON");
            }
          });
          return;
        }

        next();
      });
    },
  };
}
