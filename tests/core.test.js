import { describe, expect, it, vi } from "vitest";
import {
  clampSlideIndex,
  generateRoomId,
  isFarEnough,
  isValidRoomId,
  normalizePoint,
  sanitizeRoomId,
  trySnapShape,
} from "../src/utils/coordinates.js";
import { throttle } from "../src/utils/throttle.js";
import { deckToMarkdown, parseMarkdownDeck } from "../src/utils/markdownDeck.js";
import { SAMPLE_DECK } from "../src/data/sampleDeck.js";

describe("coordinates & boundary clamping", () => {
  it("normalizes coordinates into [0, 1] and clamps out-of-bounds drags", () => {
    const rect = { left: 100, top: 50, width: 400, height: 225 };
    expect(normalizePoint(300, 162.5, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePoint(50, -10, rect)).toEqual({ x: 0, y: 0 });
    expect(normalizePoint(900, 500, rect)).toEqual({ x: 1, y: 1 });
  });

  it("returns null on zero-dimension or invalid rects to prevent NaN writes", () => {
    expect(normalizePoint(10, 10, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
    expect(normalizePoint(NaN, 10, { left: 0, top: 0, width: 100, height: 100 })).toBeNull();
  });

  it("filters micro-jitter points below Euclidean threshold", () => {
    const p1 = { x: 0.5, y: 0.5 };
    expect(isFarEnough(null, p1)).toBe(true);
    expect(isFarEnough(p1, { x: 0.501, y: 0.501 }, 0.004)).toBe(false);
    expect(isFarEnough(p1, { x: 0.505, y: 0.5 }, 0.004)).toBe(true);
  });

  it("clamps slide indices across negative, overflow, and NaN inputs (TC-02)", () => {
    expect(clampSlideIndex(-3, 6)).toBe(0);
    expect(clampSlideIndex(99, 6)).toBe(5);
    expect(clampSlideIndex(2.8, 6)).toBe(2);
    expect(clampSlideIndex(NaN, 6)).toBe(0);
    expect(clampSlideIndex(3, 0)).toBe(0);
  });

  it("generates unambiguous 5-char room IDs and sanitizes user input", () => {
    const id = generateRoomId();
    expect(id).toHaveLength(5);
    expect(isValidRoomId(id)).toBe(true);
    expect(sanitizeRoomId("  K9M-4X! ")).toBe("k9m4x");
    expect(isValidRoomId("ab")).toBe(false);
  });
});

describe("geometric shape snapping", () => {
  it("snaps rough closed circular strokes to clean loops", () => {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const t = (i / 24) * Math.PI * 2;
      pts.push({
        x: 0.5 + Math.cos(t) * 0.12,
        y: 0.5 + Math.sin(t) * 0.21,
      });
    }
    const res = trySnapShape(pts);
    expect(res.snapped).toBe(true);
    expect(res.shape).toBe("circle");
    expect(res.points.length).toBeGreaterThan(20);
  });

  it("leaves short freehand gestures unsnapped", () => {
    const pts = [
      { x: 0.1, y: 0.1 },
      { x: 0.15, y: 0.14 },
      { x: 0.12, y: 0.2 },
    ];
    expect(trySnapShape(pts).snapped).toBe(false);
  });
});

describe("throttle & stuck-laser cancellation (TC-06)", () => {
  it("rate-limits rapid calls and cancels pending trailing writes on release", () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    const throttled = throttle(spy, 40);

    throttled({ x: 0.1, y: 0.1 });
    throttled({ x: 0.2, y: 0.2 });
    throttled({ x: 0.3, y: 0.3 });
    expect(spy).toHaveBeenCalledTimes(1);

    // Cancel before trailing timer fires (simulates pointerup)
    throttled.cancel();
    vi.advanceTimersByTime(100);
    expect(spy).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });
});

describe("markdown slide deck parser", () => {
  it("round-trips SAMPLE_DECK cleanly and preserves private speaker notes", () => {
    const md = deckToMarkdown(SAMPLE_DECK);
    const parsed = parseMarkdownDeck(md);
    expect(parsed).toHaveLength(SAMPLE_DECK.length);
    expect(parsed[0].title).toBe(SAMPLE_DECK[0].title);
    expect(parsed[0].notes).toContain("Welcome everyone!");
    expect(parsed[0].code).toContain("URLSearchParams");
  });

  it("handles empty or whitespace-only markdown safely", () => {
    expect(parseMarkdownDeck("")).toEqual([]);
    expect(parseMarkdownDeck("   \n  ")).toEqual([]);
  });
});
