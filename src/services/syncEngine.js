import {
  get,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
} from "firebase/database";
import { getFirebaseClient } from "../firebase";

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const LOCAL_STORAGE_PREFIX = "decksync.room.";

function createClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().slice(0, 12);
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createLocalPushId() {
  const ts = Date.now().toString().padStart(13, "0");
  const rand = Math.random().toString(36).slice(2, 8);
  return `-${ts}-${rand}`;
}

function readLocalRoom(roomId) {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${roomId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.createdAt && Date.now() - parsed.createdAt > ROOM_TTL_MS) {
      window.localStorage.removeItem(`${LOCAL_STORAGE_PREFIX}${roomId}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalRoom(roomId, state) {
  try {
    window.localStorage.setItem(
      `${LOCAL_STORAGE_PREFIX}${roomId}`,
      JSON.stringify(state)
    );
  } catch {
    // Ignore storage quota errors in restricted/incognito browsers
  }
}

export function pruneStaleLocalRooms() {
  try {
    const keysToRemove = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(LOCAL_STORAGE_PREFIX)) {
        const raw = window.localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (!parsed?.createdAt || Date.now() - parsed.createdAt > ROOM_TTL_MS) {
            keysToRemove.push(k);
          }
        }
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // Safe no-op
  }
}

function formatFirebaseError(err) {
  const msg = err instanceof Error ? err.message : String(err || "");
  if (msg.toLowerCase().includes("permission_denied")) {
    return "Firebase permission denied. Publish rules in Realtime Database → Rules.";
  }
  return msg || "Firebase connection failed.";
}

/**
 * Creates a room synchronization client with isolated high-frequency laser callbacks
 * so 25Hz laser telemetry never triggers full-page React re-renders.
 */
export function createRoomSync({ roomId, role, onStateChange, onLaserChange }) {
  const clientId = createClientId();
  const { db, source: configSource, error: configError } = getFirebaseClient();

  let disposed = false;

  const useDevRelay =
    !db &&
    typeof EventSource !== "undefined" &&
    typeof fetch !== "undefined" &&
    Boolean(import.meta.env?.DEV);

  const state = {
    mode: db ? "firebase" : useDevRelay ? "dev-relay" : "local",
    configSource,
    connectionStatus: db || useDevRelay ? "connecting" : "connected",
    connectionError: configError || null,
    roomExists: false,
    currentSlide: 0,
    viewMode: "slide",
    strokes: {},
    strokeKeys: [],
    liveStrokes: {},
    deck: null,
    controllerCount: 0,
    clientId,
  };

  let currentLaser = { x: 0, y: 0, active: false };

  const emit = () => {
    if (disposed) return;
    onStateChange({ ...state });
  };

  const emitLaser = (laser) => {
    if (disposed) return;
    currentLaser = {
      x: Number.isFinite(laser?.x) ? Math.min(1, Math.max(0, laser.x)) : 0,
      y: Number.isFinite(laser?.y) ? Math.min(1, Math.max(0, laser.y)) : 0,
      active: Boolean(laser?.active),
    };
    onLaserChange?.(currentLaser);
  };

  // =========================================================================
  // 1. FIREBASE REALTIME DATABASE MODE
  // =========================================================================
  if (db) {
    const unsubs = [];
    const base = `rooms/${roomId}`;
    const connectedRef = ref(db, ".info/connected");
    const roomRef = ref(db, base);
    const presenceRef = ref(db, `${base}/presence/controllers/${clientId}`);
    const laserRef = ref(db, `${base}/laser`);
    const liveStrokeRef = ref(db, `${base}/liveStrokes/${clientId}`);
    let hasConnectedOnce = false;

    // Diagnostic timeout if RTDB hasn't been created in Firebase Console (404) or is unreachable
    const connectTimeout = window.setTimeout(() => {
      if (!disposed && !hasConnectedOnce && state.connectionStatus !== "connected") {
        state.connectionError =
          "Cannot reach Firebase Realtime Database. Verify Realtime Database is enabled in Firebase Console and your Database URL is correct.";
        emit();
      }
    }, 6500);

    const ensureHostRoom = async () => {
      try {
        const snap = await get(roomRef);
        const existing = snap.val();
        const isStale =
          existing &&
          typeof existing.createdAt === "number" &&
          Date.now() - existing.createdAt > ROOM_TTL_MS;

        if (!existing || isStale) {
          await set(roomRef, {
            createdAt: Date.now(),
            lastActiveAt: Date.now(),
            currentSlide: 0,
            viewMode: "slide",
            controllerMode: "laser",
            laser: { x: 0, y: 0, active: false },
          });
        } else {
          await set(ref(db, `${base}/lastActiveAt`), Date.now());
        }
        state.roomExists = true;
        emit();
      } catch (err) {
        state.connectionError = formatFirebaseError(err);
        emit();
      }
    };

    if (role === "laptop") {
      ensureHostRoom();
    }

    unsubs.push(
      onValue(
        connectedRef,
        (snap) => {
          const isConnected = snap.val() === true;
          if (isConnected) {
            hasConnectedOnce = true;
            window.clearTimeout(connectTimeout);
            state.connectionStatus = "connected";
            state.connectionError = null;
            if (role === "controller") {
              set(presenceRef, { connectedAt: Date.now() }).catch(() => {});
              onDisconnect(presenceRef).remove().catch(() => {});
              onDisconnect(laserRef).set({ x: 0, y: 0, active: false }).catch(() => {});
              onDisconnect(liveStrokeRef).remove().catch(() => {});
            }
          } else {
            state.connectionStatus = hasConnectedOnce ? "reconnecting" : "connecting";
          }
          emit();
        },
        (err) => {
          state.connectionStatus = "disconnected";
          state.connectionError = formatFirebaseError(err);
          emit();
        }
      )
    );

    unsubs.push(
      onValue(ref(db, `${base}/createdAt`), (snap) => {
        state.roomExists = snap.exists();
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/currentSlide`), (snap) => {
        const val = snap.val();
        state.currentSlide = typeof val === "number" ? val : 0;
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/viewMode`), (snap) => {
        const val = snap.val();
        state.viewMode = val === "whiteboard" ? "whiteboard" : "slide";
        emit();
      })
    );

    // Isolated laser listener: invokes onLaserChange only, never triggers full state emission
    unsubs.push(
      onValue(laserRef, (snap) => {
        emitLaser(snap.val());
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/strokes`), (snap) => {
        const val = snap.val() || {};
        state.strokes = val;
        state.strokeKeys = Object.keys(val).sort();
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/liveStrokes`), (snap) => {
        state.liveStrokes = snap.val() || {};
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/deck`), (snap) => {
        const val = snap.val();
        state.deck = Array.isArray(val) && val.length > 0 ? val : null;
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/presence/controllers`), (snap) => {
        const val = snap.val() || {};
        state.controllerCount = Object.keys(val).length;
        emit();
      })
    );

    const safeWrite = (promise) =>
      promise.catch((err) => {
        state.connectionError = formatFirebaseError(err);
        emit();
      });

    emit();

    return {
      clientId,
      setSlide: (index) =>
        safeWrite(set(ref(db, `${base}/currentSlide`), index)),
      setViewMode: (mode) =>
        safeWrite(
          set(
            ref(db, `${base}/viewMode`),
            mode === "whiteboard" ? "whiteboard" : "slide"
          )
        ),
      setLaser: (laser) =>
        safeWrite(
          set(laserRef, {
            x: laser.x,
            y: laser.y,
            active: Boolean(laser.active),
          })
        ),
      setLiveStroke: (stroke) => {
        if (!stroke) {
          return safeWrite(remove(liveStrokeRef));
        }
        return safeWrite(set(liveStrokeRef, stroke));
      },
      pushStroke: (stroke) => {
        if (!stroke?.points || stroke.points.length < 2) return Promise.resolve();
        return safeWrite(push(ref(db, `${base}/strokes`), stroke));
      },
      undoStroke: (lastKey) => {
        if (!lastKey) return Promise.resolve();
        return safeWrite(remove(ref(db, `${base}/strokes/${lastKey}`)));
      },
      clearStrokes: () =>
        Promise.all([
          safeWrite(remove(ref(db, `${base}/strokes`))),
          safeWrite(remove(ref(db, `${base}/liveStrokes`))),
        ]),
      setDeck: (slides) =>
        safeWrite(set(ref(db, `${base}/deck`), slides || null)),
      destroy: () => {
        disposed = true;
        window.clearTimeout(connectTimeout);
        if (role === "controller") {
          remove(presenceRef).catch(() => {});
          set(laserRef, { x: 0, y: 0, active: false }).catch(() => {});
          remove(liveStrokeRef).catch(() => {});
        }
        unsubs.forEach((fn) => {
          try {
            fn();
          } catch {
            // ignore
          }
        });
      },
    };
  }

  // =========================================================================
  // 2. VITE DEV CROSS-DEVICE RELAY (LAN Wi-Fi & HTTPS Tunnels)
  // =========================================================================
  if (useDevRelay) {
    const relayUrl = `/__decksync-relay?room=${encodeURIComponent(roomId)}&clientId=${encodeURIComponent(clientId)}&role=${encodeURIComponent(role)}`;
    const eventSource = new EventSource(relayUrl);

    const postMutation = (payload) =>
      fetch("/__decksync-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, clientId, ...payload }),
      }).catch((err) => {
        state.connectionError =
          err instanceof Error ? err.message : "Relay sync error";
        emit();
      });

    eventSource.onopen = () => {
      state.connectionStatus = "connected";
      state.connectionError = null;
      emit();
    };

    eventSource.addEventListener("state", (event) => {
      try {
        const next = JSON.parse(event.data);
        state.connectionStatus = "connected";
        state.roomExists = Boolean(next.roomExists);
        state.currentSlide = typeof next.currentSlide === "number" ? next.currentSlide : 0;
        state.viewMode = next.viewMode === "whiteboard" ? "whiteboard" : "slide";
        state.strokes = next.strokes || {};
        state.strokeKeys = Object.keys(state.strokes).sort();
        state.liveStrokes = next.liveStrokes || {};
        state.deck = Array.isArray(next.deck) && next.deck.length > 0 ? next.deck : null;
        state.controllerCount = typeof next.controllerCount === "number" ? next.controllerCount : 0;
        emit();
        emitLaser(next.laser);
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("laser", (event) => {
      try {
        emitLaser(JSON.parse(event.data));
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("slide", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.currentSlide = typeof data.currentSlide === "number" ? data.currentSlide : 0;
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("viewMode", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.viewMode = data.viewMode === "whiteboard" ? "whiteboard" : "slide";
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("strokes", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.strokes = data.strokes || {};
        state.strokeKeys = Object.keys(state.strokes).sort();
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("liveStrokes", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.liveStrokes = data.liveStrokes || {};
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("deck", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.deck = Array.isArray(data.deck) && data.deck.length > 0 ? data.deck : null;
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("presence", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.controllerCount = typeof data.controllerCount === "number" ? data.controllerCount : 0;
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.onerror = () => {
      if (!disposed) {
        state.connectionStatus = "reconnecting";
        emit();
      }
    };

    const onPageHide = () => {
      if (role === "controller" && typeof navigator?.sendBeacon === "function") {
        navigator.sendBeacon(
          "/__decksync-relay",
          JSON.stringify({ roomId, clientId, type: "SET_LASER", laser: { x: 0, y: 0, active: false } })
        );
      }
    };
    window.addEventListener("pagehide", onPageHide);

    emit();

    return {
      clientId,
      setSlide: (index) => postMutation({ type: "SET_SLIDE", index }),
      setViewMode: (viewMode) =>
        postMutation({
          type: "SET_VIEW_MODE",
          viewMode: viewMode === "whiteboard" ? "whiteboard" : "slide",
        }),
      setLaser: (laser) =>
        postMutation({
          type: "SET_LASER",
          laser: { x: laser.x, y: laser.y, active: Boolean(laser.active) },
        }),
      setLiveStroke: (stroke) =>
        postMutation({ type: "SET_LIVE_STROKE", stroke: stroke || null }),
      pushStroke: (stroke) => {
        if (!stroke?.points || stroke.points.length < 2) return Promise.resolve();
        return postMutation({ type: "PUSH_STROKE", stroke });
      },
      undoStroke: (lastKey) => {
        if (!lastKey) return Promise.resolve();
        return postMutation({ type: "UNDO_STROKE", key: lastKey });
      },
      clearStrokes: () => postMutation({ type: "CLEAR_STROKES" }),
      setDeck: (slides) => postMutation({ type: "SET_DECK", deck: slides || null }),
      destroy: () => {
        disposed = true;
        window.removeEventListener("pagehide", onPageHide);
        eventSource.close();
      },
    };
  }

  // =========================================================================
  // 3. LOCAL BROADCASTCHANNEL + LOCALSTORAGE FALLBACK MODE
  // =========================================================================
  pruneStaleLocalRooms();

  const existingLocal = readLocalRoom(roomId);
  if (existingLocal) {
    state.roomExists = true;
    state.currentSlide = existingLocal.currentSlide ?? 0;
    state.viewMode = existingLocal.viewMode === "whiteboard" ? "whiteboard" : "slide";
    state.strokes = existingLocal.strokes || {};
    state.strokeKeys = Object.keys(state.strokes).sort();
    state.deck = existingLocal.deck || null;
  } else if (role === "laptop") {
    state.roomExists = true;
    writeLocalRoom(roomId, {
      createdAt: Date.now(),
      currentSlide: 0,
      viewMode: "slide",
      strokes: {},
      deck: null,
    });
  }

  const peers = new Map();
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(`decksync-room-${roomId}`)
      : null;

  const persistLocalSnapshot = () => {
    const current = readLocalRoom(roomId) || { createdAt: Date.now() };
    writeLocalRoom(roomId, {
      ...current,
      lastActiveAt: Date.now(),
      currentSlide: state.currentSlide,
      viewMode: state.viewMode,
      strokes: state.strokes,
      deck: state.deck,
    });
    state.roomExists = true;
  };

  const broadcast = (payload) => {
    if (channel) {
      try {
        channel.postMessage({ ...payload, senderId: clientId });
      } catch {
        // ignore
      }
    }
  };

  const refreshPeerCount = () => {
    const now = Date.now();
    for (const [id, lastSeen] of peers.entries()) {
      if (now - lastSeen > 12000) {
        peers.delete(id);
      }
    }
    state.controllerCount = peers.size;
  };

  const handleIncoming = (msg) => {
    if (!msg || msg.senderId === clientId) return;

    switch (msg.type) {
      case "HELLO_CONTROLLER":
        peers.set(msg.senderId, Date.now());
        refreshPeerCount();
        if (role === "laptop") {
          broadcast({
            type: "SYNC_STATE",
            currentSlide: state.currentSlide,
            viewMode: state.viewMode,
            strokes: state.strokes,
            deck: state.deck,
          });
        }
        emit();
        break;
      case "BYE_CONTROLLER":
        peers.delete(msg.senderId);
        delete state.liveStrokes[msg.senderId];
        refreshPeerCount();
        emit();
        emitLaser({ x: 0, y: 0, active: false });
        break;
      case "SYNC_REQUEST":
        if (role === "laptop") {
          broadcast({
            type: "SYNC_STATE",
            currentSlide: state.currentSlide,
            viewMode: state.viewMode,
            strokes: state.strokes,
            deck: state.deck,
          });
        }
        break;
      case "SYNC_STATE":
        state.roomExists = true;
        state.currentSlide = msg.currentSlide ?? 0;
        state.viewMode = msg.viewMode === "whiteboard" ? "whiteboard" : "slide";
        state.strokes = msg.strokes || {};
        state.strokeKeys = Object.keys(state.strokes).sort();
        state.deck = msg.deck || null;
        emit();
        break;
      case "SET_SLIDE":
        state.currentSlide = msg.index;
        persistLocalSnapshot();
        emit();
        break;
      case "SET_VIEW_MODE":
        state.viewMode = msg.viewMode;
        persistLocalSnapshot();
        emit();
        break;
      case "SET_LASER":
        emitLaser(msg.laser);
        break;
      case "SET_LIVE_STROKE":
        if (msg.stroke) {
          state.liveStrokes = {
            ...state.liveStrokes,
            [msg.senderId]: msg.stroke,
          };
        } else {
          const next = { ...state.liveStrokes };
          delete next[msg.senderId];
          state.liveStrokes = next;
        }
        emit();
        break;
      case "PUSH_STROKE":
        state.strokes = {
          ...state.strokes,
          [msg.key]: msg.stroke,
        };
        state.strokeKeys = Object.keys(state.strokes).sort();
        persistLocalSnapshot();
        emit();
        break;
      case "UNDO_STROKE": {
        const next = { ...state.strokes };
        delete next[msg.key];
        state.strokes = next;
        state.strokeKeys = Object.keys(next).sort();
        persistLocalSnapshot();
        emit();
        break;
      }
      case "CLEAR_STROKES":
        state.strokes = {};
        state.strokeKeys = [];
        state.liveStrokes = {};
        persistLocalSnapshot();
        emit();
        break;
      case "SET_DECK":
        state.deck = msg.deck;
        persistLocalSnapshot();
        emit();
        break;
      default:
        break;
    }
  };

  if (channel) {
    channel.onmessage = (event) => handleIncoming(event.data);
  }

  const onStorage = (e) => {
    if (e.key === `${LOCAL_STORAGE_PREFIX}${roomId}` && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        state.roomExists = true;
        state.currentSlide = parsed.currentSlide ?? 0;
        state.viewMode = parsed.viewMode === "whiteboard" ? "whiteboard" : "slide";
        state.strokes = parsed.strokes || {};
        state.strokeKeys = Object.keys(state.strokes).sort();
        state.deck = parsed.deck || null;
        emit();
      } catch {
        // ignore
      }
    }
  };
  window.addEventListener("storage", onStorage);

  let heartbeatTimer = null;
  if (role === "controller") {
    broadcast({ type: "HELLO_CONTROLLER" });
    broadcast({ type: "SYNC_REQUEST" });
    heartbeatTimer = window.setInterval(() => {
      broadcast({ type: "HELLO_CONTROLLER" });
    }, 4000);
  } else {
    broadcast({ type: "SYNC_STATE", ...state });
    heartbeatTimer = window.setInterval(() => {
      const prevCount = state.controllerCount;
      refreshPeerCount();
      if (state.controllerCount !== prevCount) {
        emit();
      }
    }, 5000);
  }

  const onPageHide = () => {
    if (role === "controller") {
      broadcast({ type: "BYE_CONTROLLER" });
    }
  };
  window.addEventListener("pagehide", onPageHide);

  emit();

  return {
    clientId,
    setSlide: (index) => {
      state.currentSlide = index;
      persistLocalSnapshot();
      broadcast({ type: "SET_SLIDE", index });
      emit();
      return Promise.resolve();
    },
    setViewMode: (mode) => {
      const normalized = mode === "whiteboard" ? "whiteboard" : "slide";
      state.viewMode = normalized;
      persistLocalSnapshot();
      broadcast({ type: "SET_VIEW_MODE", viewMode: normalized });
      emit();
      return Promise.resolve();
    },
    setLaser: (laser) => {
      const clean = {
        x: laser.x,
        y: laser.y,
        active: Boolean(laser.active),
      };
      emitLaser(clean);
      broadcast({ type: "SET_LASER", laser: clean });
      return Promise.resolve();
    },
    setLiveStroke: (stroke) => {
      if (stroke) {
        state.liveStrokes = { ...state.liveStrokes, [clientId]: stroke };
      } else {
        const next = { ...state.liveStrokes };
        delete next[clientId];
        state.liveStrokes = next;
      }
      broadcast({ type: "SET_LIVE_STROKE", stroke: stroke || null });
      emit();
      return Promise.resolve();
    },
    pushStroke: (stroke) => {
      if (!stroke?.points || stroke.points.length < 2) return Promise.resolve();
      const key = createLocalPushId();
      state.strokes = { ...state.strokes, [key]: stroke };
      state.strokeKeys = Object.keys(state.strokes).sort();
      persistLocalSnapshot();
      broadcast({ type: "PUSH_STROKE", key, stroke });
      emit();
      return Promise.resolve();
    },
    undoStroke: (lastKey) => {
      if (!lastKey) return Promise.resolve();
      const next = { ...state.strokes };
      delete next[lastKey];
      state.strokes = next;
      state.strokeKeys = Object.keys(next).sort();
      persistLocalSnapshot();
      broadcast({ type: "UNDO_STROKE", key: lastKey });
      emit();
      return Promise.resolve();
    },
    clearStrokes: () => {
      state.strokes = {};
      state.strokeKeys = [];
      state.liveStrokes = {};
      persistLocalSnapshot();
      broadcast({ type: "CLEAR_STROKES" });
      emit();
      return Promise.resolve();
    },
    setDeck: (slides) => {
      state.deck = slides || null;
      persistLocalSnapshot();
      broadcast({ type: "SET_DECK", deck: state.deck });
      emit();
      return Promise.resolve();
    },
    destroy: () => {
      disposed = true;
      if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onPageHide);
      if (role === "controller") {
        broadcast({ type: "BYE_CONTROLLER" });
      }
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore
        }
      }
    },
  };
}
