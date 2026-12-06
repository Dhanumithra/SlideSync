/**
 * Normalized Coordinate Projection, Distance Filtering, Boundary Clamping,
 * and Optional Geometric Shape Snapping for DeckSync.
 */

const ROOM_CHARSET = "abcdefghjkmnpqrstuvwxyz23456789";

export function generateRoomId(length = 5) {
  let id = "";
  for (let i = 0; i < length; i++) {
    id += ROOM_CHARSET[Math.floor(Math.random() * ROOM_CHARSET.length)];
  }
  return id;
}

export function sanitizeRoomId(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
}

export function isValidRoomId(roomId) {
  return /^[a-z0-9]{4,12}$/.test(roomId);
}

export function clampSlideIndex(index, totalSlides) {
  if (!Number.isFinite(totalSlides) || totalSlides <= 0) return 0;
  const numeric = Number(index);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(totalSlides - 1, Math.trunc(numeric)));
}

/**
 * Projects a client pointer coordinate into dimensionless Normalized Device Coordinates [0, 1].
 * Returns null if the container rect has zero dimensions (e.g. hidden/unmounted).
 */
export function normalizePoint(clientX, clientY, rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
    return null;
  }
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
  };
}

/**
 * Euclidean distance filter in normalized [0, 1] space to reject micro-jitter.
 */
export function isFarEnough(p1, p2, minDist = 0.004) {
  if (!p2) return false;
  if (!p1) return true;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return Math.hypot(dx, dy) >= minDist;
}

/**
 * Heuristic geometric shape classifier (Section 9 v2 enhancement).
 * Converts rough closed loops into circles/rectangles or nearly straight segments into lines.
 */
export function trySnapShape(points) {
  if (!Array.isArray(points) || points.length < 6) {
    return { snapped: false, shape: null, points };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const first = points[0];
  const last = points[points.length - 1];
  const endGap = Math.hypot(last.x - first.x, last.y - first.y);
  const diag = Math.hypot(width, height);

  // 1. Straight line check (open stroke with low perpendicular deviation)
  if (diag >= 0.08 && endGap >= diag * 0.85) {
    const lineLen = endGap;
    if (lineLen > 0) {
      let maxPerp = 0;
      for (const p of points) {
        const area2 = Math.abs(
          (last.y - first.y) * p.x -
            (last.x - first.x) * p.y +
            last.x * first.y -
            last.y * first.x
        );
        const perp = area2 / lineLen;
        if (perp > maxPerp) maxPerp = perp;
      }
      if (maxPerp <= Math.max(0.012, lineLen * 0.045)) {
        return {
          snapped: true,
          shape: "line",
          points: [first, last],
        };
      }
    }
  }

  // 2. Closed loop check (circle/ellipse or rectangle)
  if (points.length >= 10 && width >= 0.04 && height >= 0.04 && endGap <= Math.max(0.055, diag * 0.25)) {
    const cx = minX + width / 2;
    const cy = minY + height / 2;

    // Normalize points into unit circle space by dividing by rx, ry so ellipses also classify cleanly
    const rx = width / 2;
    const ry = height / 2;
    const radii = points.map((p) => Math.hypot((p.x - cx) / rx, (p.y - cy) / ry));
    const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
    const variance =
      radii.reduce((acc, r) => acc + (r - meanR) ** 2, 0) / radii.length;
    const cv = meanR > 0 ? Math.sqrt(variance) / meanR : 1;

    if (cv < 0.16) {
      // Snap to circle if nearly 1:1 in 16:9 space, else ellipse
      const aspectRatio = (width * 16) / (height * 9);
      const finalRx = aspectRatio > 0.82 && aspectRatio < 1.22
        ? (rx + (ry * 9) / 16) / 2
        : rx;
      const finalRy = aspectRatio > 0.82 && aspectRatio < 1.22
        ? (finalRx * 16) / 9
        : ry;

      const steps = 36;
      const circlePoints = [];
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        circlePoints.push({
          x: Number(Math.min(1, Math.max(0, cx + Math.cos(theta) * finalRx)).toFixed(4)),
          y: Number(Math.min(1, Math.max(0, cy + Math.sin(theta) * finalRy)).toFixed(4)),
        });
      }
      return {
        snapped: true,
        shape: "circle",
        points: circlePoints,
      };
    }

    // Check rectangle fit: average distance from each point to nearest bounding box edge
    let totalEdgeDist = 0;
    for (const p of points) {
      const distEdge = Math.min(
        Math.abs(p.x - minX),
        Math.abs(p.x - maxX),
        Math.abs(p.y - minY),
        Math.abs(p.y - maxY)
      );
      totalEdgeDist += distEdge;
    }
    const meanEdgeDist = totalEdgeDist / points.length;
    if (meanEdgeDist <= Math.max(0.014, diag * 0.06)) {
      const rectPoints = [
        { x: Number(minX.toFixed(4)), y: Number(minY.toFixed(4)) },
        { x: Number(maxX.toFixed(4)), y: Number(minY.toFixed(4)) },
        { x: Number(maxX.toFixed(4)), y: Number(maxY.toFixed(4)) },
        { x: Number(minX.toFixed(4)), y: Number(maxY.toFixed(4)) },
        { x: Number(minX.toFixed(4)), y: Number(minY.toFixed(4)) },
      ];
      return {
        snapped: true,
        shape: "rectangle",
        points: rectPoints,
      };
    }
  }

  return { snapped: false, shape: null, points };
}
