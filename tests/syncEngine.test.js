import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoomSync } from "../src/services/syncEngine.js";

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

describe("Room synchronization & isolated laser updates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    createMockBrowserEnv();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.BroadcastChannel;
    delete globalThis.window;
  });

  it("synchronizes state and isolates laser telemetry from full state updates", async () => {
    let laptopState = null;
    let phoneState = null;
    let laptopLaser = { x: 0, y: 0, active: false };
    let laptopStateUpdates = 0;

    const laptop = createRoomSync({
      roomId: "k9m4x",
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
      roomId: "k9m4x",
      role: "controller",
      onStateChange: (s) => {
        phoneState = s;
      },
    });

    expect(laptopState.controllerCount).toBe(1);
    expect(phoneState.roomExists).toBe(true);

    await phone.setSlide(2);
    expect(laptopState.currentSlide).toBe(2);

    await phone.setViewMode("whiteboard");
    expect(laptopState.viewMode).toBe("whiteboard");

    // Laser updates fire onLaserChange WITHOUT causing full onStateChange re-renders
    const updatesBeforeLaser = laptopStateUpdates;
    await phone.setLaser({ x: 0.42, y: 0.68, active: true });
    expect(laptopLaser).toEqual({ x: 0.42, y: 0.68, active: true });
    expect(laptopStateUpdates).toBe(updatesBeforeLaser);

    await phone.setLaser({ x: 0, y: 0, active: false });
    expect(laptopLaser.active).toBe(false);

    // Single-tap 1-point stroke rejection (TC-05)
    await phone.pushStroke({ color: "#ef4444", width: 4, tool: "pen", points: [{ x: 0.2, y: 0.2 }] });
    expect(laptopState.strokeKeys).toHaveLength(0);

    // Valid multi-point stroke & deterministic Undo (FR-07)
    await phone.pushStroke({
      color: "#ef4444",
      width: 4,
      tool: "pen",
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.4, y: 0.5 },
      ],
    });
    expect(laptopState.strokeKeys).toHaveLength(1);

    await laptop.undoStroke(laptopState.strokeKeys[0]);
    expect(laptopState.strokeKeys).toHaveLength(0);
    expect(phoneState.strokeKeys).toHaveLength(0);

    await phone.pushStroke({
      color: "#3b82f6",
      width: 3,
      tool: "pen",
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.8, y: 0.8 },
      ],
    });
    await phone.clearStrokes();
    expect(laptopState.strokeKeys).toHaveLength(0);

    phone.destroy();
    expect(laptopState.controllerCount).toBe(0);
    laptop.destroy();
  });
});
