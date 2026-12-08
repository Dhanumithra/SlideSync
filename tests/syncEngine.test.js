import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoomSync } from "../src/hooks/useRoomSync.js";

function createMockBrowserEnv() {
  const storage = new Map();
  const channels = new Map();
  const listeners = new Map();

  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
    }
    postMessage(data) {
      const peers = channels.get(this.name);
      if (!peers) return;
      for (const peer of peers) {
        if (peer !== this && typeof peer.onmessage === "function") {
          peer.onmessage({ data });
        }
      }
    }
    close() {
      channels.get(this.name)?.delete(this);
    }
  }

  globalThis.BroadcastChannel = MockBroadcastChannel;
  globalThis.window = {
    localStorage: {
      get length() {
        return storage.size;
      },
      key(i) {
        return Array.from(storage.keys())[i] ?? null;
      },
      getItem(k) {
        return storage.has(k) ? storage.get(k) : null;
      },
      setItem(k, v) {
        storage.set(k, String(v));
      },
      removeItem(k) {
        storage.delete(k);
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
}

describe("DeckSync v2 room sync: per-slide buckets, previews, notes & isolated laser", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    createMockBrowserEnv();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.BroadcastChannel;
    delete globalThis.window;
  });

  it("syncs slide previews, speaker notes, per-slide annotations, whiteboard bucket, and isolated laser", async () => {
    let laptopState = null;
    let phoneState = null;
    let laptopLaser = { x: 0.5, y: 0.5, active: false };
    let laptopStateUpdates = 0;

    const laptop = createRoomSync({
      roomId: "abc12",
      role: "laptop",
      onStateChange: (s) => {
        laptopState = s;
        laptopStateUpdates += 1;
      },
      onLaserChange: (l) => {
        laptopLaser = l;
      },
    });

    const phone = createRoomSync({
      roomId: "abc12",
      role: "controller",
      onStateChange: (s) => {
        phoneState = s;
      },
    });

    expect(laptopState.controllerCount).toBe(1);
    expect(phoneState.roomExists).toBe(true);

    // Sync slide count, preview thumbnail + aspect, and private speaker note
    await laptop.setTotalSlides(10);
    await laptop.setSlidePreview("data:image/jpeg;base64,thumb", 4 / 3);
    await laptop.setSlideNote(0, "Introduce the core architecture.");
    expect(phoneState.totalSlides).toBe(10);
    expect(phoneState.activeSlidePreview).toBe("data:image/jpeg;base64,thumb");
    expect(phoneState.slideAspect).toBeCloseTo(4 / 3);
    expect(phoneState.speakerNotes["0"]).toBe("Introduce the core architecture.");

    // Isolated laser updates never trigger full onStateChange
    const beforeLaserUpdates = laptopStateUpdates;
    await phone.setLaser({ x: 0.35, y: 0.72, active: true });
    expect(laptopLaser).toEqual({ x: 0.35, y: 0.72, active: true });
    expect(laptopStateUpdates).toBe(beforeLaserUpdates);

    // Per-slide annotations vs whiteboard bucket isolation
    await phone.pushStroke("slide_0", {
      color: "#ef4444",
      width: 4,
      tool: "highlighter",
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.5, y: 0.25 },
      ],
    });
    expect(Object.keys(laptopState.annotations.slide_0 || {})).toHaveLength(1);

    await phone.setViewMode("whiteboard");
    expect(laptopState.viewMode).toBe("whiteboard");

    await phone.pushStroke("whiteboard", {
      color: "#06b6d4",
      width: 3,
      tool: "pen",
      points: [
        { x: 0.3, y: 0.3 },
        { x: 0.6, y: 0.6 },
      ],
    });
    expect(Object.keys(laptopState.annotations.whiteboard || {})).toHaveLength(1);
    expect(Object.keys(laptopState.annotations.slide_0 || {})).toHaveLength(1);

    // Clear only whiteboard bucket preserves slide_0 annotations
    await phone.clearBucket("whiteboard");
    expect(laptopState.annotations.whiteboard).toBeUndefined();
    expect(Object.keys(laptopState.annotations.slide_0 || {})).toHaveLength(1);

    // Undo slide_0 stroke
    const slide0Key = Object.keys(laptopState.annotations.slide_0)[0];
    await phone.undoStroke("slide_0", slide0Key);
    expect(Object.keys(laptopState.annotations.slide_0 || {})).toHaveLength(0);

    phone.destroy();
    expect(laptopState.controllerCount).toBe(0);
    laptop.destroy();
  });
});
