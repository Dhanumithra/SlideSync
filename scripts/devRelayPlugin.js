/**
 * Zero-dependency Vite dev middleware providing cross-device SSE + POST
 * room synchronization so physical phones can pair with the laptop over
 * Wi-Fi or HTTPS tunnels before Firebase credentials are configured.
 * Active only during `vite dev` (never bundled into `dist/`).
 */

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 1024 * 1024;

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
        currentSlide: 0,
        viewMode: "slide",
        laser: { x: 0, y: 0, active: false },
        strokes: {},
        liveStrokes: {},
        deck: null,
        controllers: new Set(),
        clients: new Set(),
      };
      rooms.set(roomId, room);
    }
    return room;
  }

  function snapshot(room) {
    return {
      roomExists: true,
      currentSlide: room.currentSlide,
      viewMode: room.viewMode,
      laser: room.laser,
      strokes: room.strokes,
      liveStrokes: room.liveStrokes,
      deck: room.deck,
      controllerCount: room.controllers.size,
    };
  }

  function broadcastRoom(room) {
    const payload = `event: state\ndata: ${JSON.stringify(snapshot(room))}\n\n`;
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

          broadcastRoom(room);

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
              delete room.liveStrokes[clientId];
              room.laser = { x: 0, y: 0, active: false };
              broadcastRoom(room);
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
                  }
                  break;
                case "SET_VIEW_MODE":
                  room.viewMode = msg.viewMode === "whiteboard" ? "whiteboard" : "slide";
                  break;
                case "SET_LASER":
                  if (msg.laser && typeof msg.laser === "object") {
                    room.laser = {
                      x: Number.isFinite(msg.laser.x) ? Math.min(1, Math.max(0, msg.laser.x)) : 0,
                      y: Number.isFinite(msg.laser.y) ? Math.min(1, Math.max(0, msg.laser.y)) : 0,
                      active: Boolean(msg.laser.active),
                    };
                  }
                  break;
                case "SET_LIVE_STROKE":
                  if (msg.clientId) {
                    if (msg.stroke) {
                      room.liveStrokes[msg.clientId] = msg.stroke;
                    } else {
                      delete room.liveStrokes[msg.clientId];
                    }
                  }
                  break;
                case "PUSH_STROKE":
                  if (msg.stroke?.points && Array.isArray(msg.stroke.points) && msg.stroke.points.length >= 2) {
                    strokeSeq = (strokeSeq + 1) % 10000;
                    const key = `-${Date.now().toString().padStart(13, "0")}-${String(strokeSeq).padStart(4, "0")}`;
                    room.strokes[key] = msg.stroke;
                  }
                  break;
                case "UNDO_STROKE":
                  if (typeof msg.key === "string" && msg.key in room.strokes) {
                    delete room.strokes[msg.key];
                  }
                  break;
                case "CLEAR_STROKES":
                  room.strokes = {};
                  room.liveStrokes = {};
                  break;
                case "SET_DECK":
                  room.deck = Array.isArray(msg.deck) && msg.deck.length > 0 ? msg.deck : null;
                  break;
                default:
                  break;
              }

              broadcastRoom(room);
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
