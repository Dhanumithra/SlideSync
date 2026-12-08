import { useCallback, useEffect, useRef, useState } from "react";
import {
  get,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
  update,
} from "firebase/database";
import { getFirebaseClient } from "../lib/firebase";

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const LOCAL_STORAGE_PREFIX = "decksync.v2.room.";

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
    // Ignore storage quota errors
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
    totalSlides: 5,
    currentSlide: 0,
    viewMode: "slides",
    slideAspect: 16 / 9,
    activeSlidePreview: "",
    annotations: {},
    liveStrokes: {},
    speakerNotes: {},
    controllerCount: 0,
    clientId,
  };

  const emit = () => {
    if (disposed) return;
    onStateChange({ ...state });
  };

  const emitLaser = (laser) => {
    if (disposed) return;
    onLaserChange?.({
      x: Number.isFinite(laser?.x) ? Math.min(1, Math.max(0, laser.x)) : 0.5,
      y: Number.isFinite(laser?.y) ? Math.min(1, Math.max(0, laser.y)) : 0.5,
      active: Boolean(laser?.active),
    });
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
    const liveStrokesBaseRef = ref(db, `${base}/liveStrokes`);
    let hasConnectedOnce = false;

    const connectTimeout = window.setTimeout(() => {
      if (!disposed && !hasConnectedOnce && state.connectionStatus !== "connected") {
        state.connectionError =
          "Cannot reach Firebase Realtime Database. Verify Realtime Database is enabled and your Database URL is correct.";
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
            status: "connected",
            createdAt: Date.now(),
            lastActiveAt: Date.now(),
            totalSlides: 5,
            currentSlide: 0,
            viewMode: "slides",
            slideAspect: 16 / 9,
            activeSlidePreview: "",
            laser: { x: 0.5, y: 0.5, active: false },
            annotations: {},
            speakerNotes: {},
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
              onDisconnect(laserRef).set({ x: 0.5, y: 0.5, active: false }).catch(() => {});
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
      onValue(ref(db, `${base}/totalSlides`), (snap) => {
        const val = snap.val();
        state.totalSlides = typeof val === "number" && val >= 1 ? val : 5;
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
        state.viewMode = val === "whiteboard" ? "whiteboard" : "slides";
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/slideAspect`), (snap) => {
        const val = snap.val();
        if (typeof val === "number" && val > 0) {
          state.slideAspect = val;
          emit();
        }
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/activeSlidePreview`), (snap) => {
        const val = snap.val();
        state.activeSlidePreview = typeof val === "string" ? val : "";
        emit();
      })
    );

    unsubs.push(
      onValue(laserRef, (snap) => {
        emitLaser(snap.val());
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/annotations`), (snap) => {
        state.annotations = snap.val() || {};
        emit();
      })
    );

    unsubs.push(
      onValue(liveStrokesBaseRef, (snap) => {
        state.liveStrokes = snap.val() || {};
        emit();
      })
    );

    unsubs.push(
      onValue(ref(db, `${base}/speakerNotes`), (snap) => {
        state.speakerNotes = snap.val() || {};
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
      setSlide: (index) => safeWrite(set(ref(db, `${base}/currentSlide`), index)),
      setTotalSlides: (count) => safeWrite(set(ref(db, `${base}/totalSlides`), count)),
      setViewMode: (mode) =>
        safeWrite(
          set(ref(db, `${base}/viewMode`), mode === "whiteboard" ? "whiteboard" : "slides")
        ),
      setSlidePreview: (previewUrl, slideAspect) =>
        safeWrite(
          update(roomRef, {
            activeSlidePreview: previewUrl || "",
            ...(Number.isFinite(slideAspect) && slideAspect > 0 ? { slideAspect } : {}),
          })
        ),
      setLaser: (laser) =>
        safeWrite(
          set(laserRef, {
            x: laser.x,
            y: laser.y,
            active: Boolean(laser.active),
          })
        ),
      setLiveStroke: (bucket, stroke) => {
        const liveRef = ref(db, `${base}/liveStrokes/${bucket}/${clientId}`);
        if (!stroke) {
          return safeWrite(remove(liveRef));
        }
        onDisconnect(liveRef).remove().catch(() => {});
        return safeWrite(set(liveRef, stroke));
      },
      pushStroke: (bucket, stroke) => {
        if (!stroke?.points || stroke.points.length < 2) return Promise.resolve();
        return safeWrite(push(ref(db, `${base}/annotations/${bucket}`), stroke));
      },
      undoStroke: (bucket, lastKey) => {
        if (!bucket || !lastKey) return Promise.resolve();
        return safeWrite(remove(ref(db, `${base}/annotations/${bucket}/${lastKey}`)));
      },
      clearBucket: (bucket) =>
        Promise.all([
          safeWrite(remove(ref(db, `${base}/annotations/${bucket}`))),
          safeWrite(remove(ref(db, `${base}/liveStrokes/${bucket}`))),
        ]),
      setSpeakerNotes: (speakerNotes) =>
        safeWrite(set(ref(db, `${base}/speakerNotes`), speakerNotes || {})),
      setSlideNote: (index, note) =>
        safeWrite(set(ref(db, `${base}/speakerNotes/${index}`), note || "")),
      destroy: () => {
        disposed = true;
        window.clearTimeout(connectTimeout);
        if (role === "controller") {
          remove(presenceRef).catch(() => {});
          set(laserRef, { x: 0.5, y: 0.5, active: false }).catch(() => {});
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
  // 2. VITE DEV CROSS-DEVICE RELAY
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
        state.totalSlides = typeof next.totalSlides === "number" ? next.totalSlides : 5;
        state.currentSlide = typeof next.currentSlide === "number" ? next.currentSlide : 0;
        state.viewMode = next.viewMode === "whiteboard" ? "whiteboard" : "slides";
        state.slideAspect = typeof next.slideAspect === "number" ? next.slideAspect : 16 / 9;
        state.activeSlidePreview = typeof next.activeSlidePreview === "string" ? next.activeSlidePreview : "";
        state.annotations = next.annotations || {};
        state.liveStrokes = next.liveStrokes || {};
        state.speakerNotes = next.speakerNotes || {};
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
        const d = JSON.parse(event.data);
        state.currentSlide = typeof d.currentSlide === "number" ? d.currentSlide : 0;
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("totalSlides", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.totalSlides = typeof d.totalSlides === "number" ? d.totalSlides : 5;
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("viewMode", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.viewMode = d.viewMode === "whiteboard" ? "whiteboard" : "slides";
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("preview", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.activeSlidePreview = d.activeSlidePreview || "";
        if (typeof d.slideAspect === "number" && d.slideAspect > 0) {
          state.slideAspect = d.slideAspect;
        }
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("annotations", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.annotations = d.annotations || {};
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("liveStrokes", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.liveStrokes = d.liveStrokes || {};
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("speakerNotes", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.speakerNotes = d.speakerNotes || {};
        emit();
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener("presence", (event) => {
      try {
        const d = JSON.parse(event.data);
        state.controllerCount = typeof d.controllerCount === "number" ? d.controllerCount : 0;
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
          JSON.stringify({ roomId, clientId, type: "SET_LASER", laser: { x: 0.5, y: 0.5, active: false } })
        );
      }
    };
    window.addEventListener("pagehide", onPageHide);

    emit();

    return {
      clientId,
      setSlide: (index) => postMutation({ type: "SET_SLIDE", index }),
      setTotalSlides: (totalSlides) => postMutation({ type: "SET_TOTAL_SLIDES", totalSlides }),
      setViewMode: (viewMode) =>
        postMutation({
          type: "SET_VIEW_MODE",
          viewMode: viewMode === "whiteboard" ? "whiteboard" : "slides",
        }),
      setSlidePreview: (previewUrl, slideAspect) =>
        postMutation({ type: "SET_PREVIEW", previewUrl, slideAspect }),
      setLaser: (laser) =>
        postMutation({
          type: "SET_LASER",
          laser: { x: laser.x, y: laser.y, active: Boolean(laser.active) },
        }),
      setLiveStroke: (bucket, stroke) =>
        postMutation({ type: "SET_LIVE_STROKE", bucket, stroke: stroke || null }),
      pushStroke: (bucket, stroke) => {
        if (!stroke?.points || stroke.points.length < 2) return Promise.resolve();
        return postMutation({ type: "PUSH_STROKE", bucket, stroke });
      },
      undoStroke: (bucket, key) => {
        if (!bucket || !key) return Promise.resolve();
        return postMutation({ type: "UNDO_STROKE", bucket, key });
      },
      clearBucket: (bucket) => postMutation({ type: "CLEAR_BUCKET", bucket }),
      setSpeakerNotes: (speakerNotes) =>
        postMutation({ type: "SET_SPEAKER_NOTES", speakerNotes }),
      setSlideNote: (index, note) =>
        postMutation({ type: "SET_SLIDE_NOTE", index, note }),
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
    state.totalSlides = existingLocal.totalSlides ?? 5;
    state.currentSlide = existingLocal.currentSlide ?? 0;
    state.viewMode = existingLocal.viewMode === "whiteboard" ? "whiteboard" : "slides";
    state.slideAspect = existingLocal.slideAspect ?? 16 / 9;
    state.activeSlidePreview = existingLocal.activeSlidePreview ?? "";
    state.annotations = existingLocal.annotations || {};
    state.speakerNotes = existingLocal.speakerNotes || {};
  } else if (role === "laptop") {
    state.roomExists = true;
    writeLocalRoom(roomId, {
      createdAt: Date.now(),
      totalSlides: 5,
      currentSlide: 0,
      viewMode: "slides",
      slideAspect: 16 / 9,
      activeSlidePreview: "",
      annotations: {},
      speakerNotes: {},
    });
  }

  const peers = new Map();
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(`decksync-v2-room-${roomId}`)
      : null;

  const persistLocalSnapshot = () => {
    const current = readLocalRoom(roomId) || { createdAt: Date.now() };
    writeLocalRoom(roomId, {
      ...current,
      lastActiveAt: Date.now(),
      totalSlides: state.totalSlides,
      currentSlide: state.currentSlide,
      viewMode: state.viewMode,
      slideAspect: state.slideAspect,
      activeSlidePreview: state.activeSlidePreview,
      annotations: state.annotations,
      speakerNotes: state.speakerNotes,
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
            totalSlides: state.totalSlides,
            currentSlide: state.currentSlide,
            viewMode: state.viewMode,
            slideAspect: state.slideAspect,
            activeSlidePreview: state.activeSlidePreview,
            annotations: state.annotations,
            speakerNotes: state.speakerNotes,
          });
        }
        emit();
        break;
      case "BYE_CONTROLLER":
        peers.delete(msg.senderId);
        for (const bucket of Object.keys(state.liveStrokes)) {
          if (state.liveStrokes[bucket]) {
            delete state.liveStrokes[bucket][msg.senderId];
          }
        }
        refreshPeerCount();
        emit();
        emitLaser({ x: 0.5, y: 0.5, active: false });
        break;
      case "SYNC_REQUEST":
        if (role === "laptop") {
          broadcast({
            type: "SYNC_STATE",
            totalSlides: state.totalSlides,
            currentSlide: state.currentSlide,
            viewMode: state.viewMode,
            slideAspect: state.slideAspect,
            activeSlidePreview: state.activeSlidePreview,
            annotations: state.annotations,
            speakerNotes: state.speakerNotes,
          });
        }
        break;
      case "SYNC_STATE":
        state.roomExists = true;
        state.totalSlides = msg.totalSlides ?? 5;
        state.currentSlide = msg.currentSlide ?? 0;
        state.viewMode = msg.viewMode === "whiteboard" ? "whiteboard" : "slides";
        state.slideAspect = msg.slideAspect ?? 16 / 9;
        state.activeSlidePreview = msg.activeSlidePreview ?? "";
        state.annotations = msg.annotations || {};
        state.speakerNotes = msg.speakerNotes || {};
        emit();
        break;
      case "SET_SLIDE":
        state.currentSlide = msg.index;
        persistLocalSnapshot();
        emit();
        break;
      case "SET_TOTAL_SLIDES":
        state.totalSlides = msg.totalSlides;
        persistLocalSnapshot();
        emit();
        break;
      case "SET_VIEW_MODE":
        state.viewMode = msg.viewMode;
        persistLocalSnapshot();
        emit();
        break;
      case "SET_PREVIEW":
        state.activeSlidePreview = msg.previewUrl || "";
        if (msg.slideAspect > 0) state.slideAspect = msg.slideAspect;
        persistLocalSnapshot();
        emit();
        break;
      case "SET_LASER":
        emitLaser(msg.laser);
        break;
      case "SET_LIVE_STROKE": {
        const nextLive = { ...state.liveStrokes };
        const bucketMap = { ...(nextLive[msg.bucket] || {}) };
        if (msg.stroke) bucketMap[msg.senderId] = msg.stroke;
        else delete bucketMap[msg.senderId];
        nextLive[msg.bucket] = bucketMap;
        state.liveStrokes = nextLive;
        emit();
        break;
      }
      case "PUSH_STROKE": {
        const nextAnn = { ...state.annotations };
        const bucketMap = { ...(nextAnn[msg.bucket] || {}), [msg.key]: msg.stroke };
        nextAnn[msg.bucket] = bucketMap;
        state.annotations = nextAnn;
        persistLocalSnapshot();
        emit();
        break;
      }
      case "UNDO_STROKE": {
        const nextAnn = { ...state.annotations };
        if (nextAnn[msg.bucket]) {
          const bucketMap = { ...nextAnn[msg.bucket] };
          delete bucketMap[msg.key];
          nextAnn[msg.bucket] = bucketMap;
          state.annotations = nextAnn;
          persistLocalSnapshot();
          emit();
        }
        break;
      }
      case "CLEAR_BUCKET": {
        const nextAnn = { ...state.annotations };
        delete nextAnn[msg.bucket];
        state.annotations = nextAnn;
        const nextLive = { ...state.liveStrokes };
        delete nextLive[msg.bucket];
        state.liveStrokes = nextLive;
        persistLocalSnapshot();
        emit();
        break;
      }
      case "SET_SPEAKER_NOTES":
        state.speakerNotes = msg.speakerNotes || {};
        persistLocalSnapshot();
        emit();
        break;
      case "SET_SLIDE_NOTE":
        state.speakerNotes = { ...state.speakerNotes, [String(msg.index)]: msg.note || "" };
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
        state.totalSlides = parsed.totalSlides ?? 5;
        state.currentSlide = parsed.currentSlide ?? 0;
        state.viewMode = parsed.viewMode === "whiteboard" ? "whiteboard" : "slides";
        state.slideAspect = parsed.slideAspect ?? 16 / 9;
        state.activeSlidePreview = parsed.activeSlidePreview ?? "";
        state.annotations = parsed.annotations || {};
        state.speakerNotes = parsed.speakerNotes || {};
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
    setTotalSlides: (totalSlides) => {
      state.totalSlides = totalSlides;
      persistLocalSnapshot();
      broadcast({ type: "SET_TOTAL_SLIDES", totalSlides });
      emit();
      return Promise.resolve();
    },
    setViewMode: (mode) => {
      const normalized = mode === "whiteboard" ? "whiteboard" : "slides";
      state.viewMode = normalized;
      persistLocalSnapshot();
      broadcast({ type: "SET_VIEW_MODE", viewMode: normalized });
      emit();
      return Promise.resolve();
    },
    setSlidePreview: (previewUrl, slideAspect) => {
      state.activeSlidePreview = previewUrl || "";
      if (slideAspect > 0) state.slideAspect = slideAspect;
      persistLocalSnapshot();
      broadcast({ type: "SET_PREVIEW", previewUrl: state.activeSlidePreview, slideAspect: state.slideAspect });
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
    setLiveStroke: (bucket, stroke) => {
      const nextLive = { ...state.liveStrokes };
      const bucketMap = { ...(nextLive[bucket] || {}) };
      if (stroke) bucketMap[clientId] = stroke;
      else delete bucketMap[clientId];
      nextLive[bucket] = bucketMap;
      state.liveStrokes = nextLive;
      broadcast({ type: "SET_LIVE_STROKE", bucket, stroke: stroke || null });
      emit();
      return Promise.resolve();
    },
    pushStroke: (bucket, stroke) => {
      if (!stroke?.points || stroke.points.length < 2) return Promise.resolve();
      const key = createLocalPushId();
      const nextAnn = { ...state.annotations };
      nextAnn[bucket] = { ...(nextAnn[bucket] || {}), [key]: stroke };
      state.annotations = nextAnn;
      persistLocalSnapshot();
      broadcast({ type: "PUSH_STROKE", bucket, key, stroke });
      emit();
      return Promise.resolve();
    },
    undoStroke: (bucket, key) => {
      if (!bucket || !key || !state.annotations[bucket]) return Promise.resolve();
      const nextAnn = { ...state.annotations };
      const bucketMap = { ...nextAnn[bucket] };
      delete bucketMap[key];
      nextAnn[bucket] = bucketMap;
      state.annotations = nextAnn;
      persistLocalSnapshot();
      broadcast({ type: "UNDO_STROKE", bucket, key });
      emit();
      return Promise.resolve();
    },
    clearBucket: (bucket) => {
      const nextAnn = { ...state.annotations };
      delete nextAnn[bucket];
      state.annotations = nextAnn;
      const nextLive = { ...state.liveStrokes };
      delete nextLive[bucket];
      state.liveStrokes = nextLive;
      persistLocalSnapshot();
      broadcast({ type: "CLEAR_BUCKET", bucket });
      emit();
      return Promise.resolve();
    },
    setSpeakerNotes: (speakerNotes) => {
      state.speakerNotes = speakerNotes || {};
      persistLocalSnapshot();
      broadcast({ type: "SET_SPEAKER_NOTES", speakerNotes: state.speakerNotes });
      emit();
      return Promise.resolve();
    },
    setSlideNote: (index, note) => {
      state.speakerNotes = { ...state.speakerNotes, [String(index)]: note || "" };
      persistLocalSnapshot();
      broadcast({ type: "SET_SLIDE_NOTE", index, note: note || "" });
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

/**
 * React hook wrapping createRoomSync with isolated laser listener registration.
 */
export function useRoomSync({ roomId, role }) {
  const [syncState, setSyncState] = useState({
    mode: "local",
    configSource: "none",
    connectionStatus: "connecting",
    connectionError: null,
    roomExists: false,
    totalSlides: 5,
    currentSlide: 0,
    viewMode: "slides",
    slideAspect: 16 / 9,
    activeSlidePreview: "",
    annotations: {},
    liveStrokes: {},
    speakerNotes: {},
    controllerCount: 0,
    clientId: null,
  });

  const [reconnectTick, setReconnectTick] = useState(0);
  const syncRef = useRef(null);
  const laserListenersRef = useRef(new Set());

  const registerLaserListener = useCallback((fn) => {
    laserListenersRef.current.add(fn);
    return () => {
      laserListenersRef.current.delete(fn);
    };
  }, []);

  useEffect(() => {
    const client = createRoomSync({
      roomId,
      role,
      onStateChange: (next) => setSyncState(next),
      onLaserChange: (laser) => {
        for (const fn of laserListenersRef.current) {
          fn(laser);
        }
      },
    });
    syncRef.current = client;
    return () => {
      client.destroy();
      syncRef.current = null;
    };
  }, [roomId, role, reconnectTick]);

  const reconnect = useCallback(() => setReconnectTick((t) => t + 1), []);

  return {
    syncState,
    syncRef,
    registerLaserListener,
    reconnect,
  };
}
