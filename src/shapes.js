const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function bounds(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

function pathLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  return len;
}

function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function rectPoints(b) {
  const corners = [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
    { x: b.minX, y: b.minY },
  ];
  const out = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], c = corners[i + 1];
    for (let s = 0; s < 6; s++) {
      const t = s / 6;
      out.push({ x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t });
    }
  }
  out.push(corners[0]);
  return out;
}

function ellipsePoints(cx, cy, rx, ry, steps = 40) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return pts;
}

/**
 * On-device geometric shape recognizer (100% offline, instant, zero API key).
 * Takes normalized 0..1 stroke points and returns `{ shape, points }` or `null`.
 */
export function recognizeShape(pts, aspect = 1) {
  if (!Array.isArray(pts) || pts.length < 5) return null;
  const scaled = pts.map((p) => ({ x: p.x * aspect, y: p.y }));
  const totalLen = pathLength(scaled);
  if (totalLen < 0.08) return null;

  const first = scaled[0];
  const last = scaled.at(-1);
  const endGap = dist(first, last);
  const b = bounds(scaled);
  const diag = Math.hypot(b.w, b.h);
  if (diag < 0.04) return null;

  // 1. Straight line (open stroke that stays close to the segment between endpoints)
  const straightRatio = endGap / totalLen;
  if (straightRatio > 0.88 && endGap > 0.06) {
    let maxDev = 0;
    for (const p of scaled) maxDev = Math.max(maxDev, pointToSegmentDist(p, first, last));
    if (maxDev / endGap < 0.075) {
      return { shape: 'line', points: [pts[0], pts.at(-1)] };
    }
  }

  // Only test closed shapes if endpoints are reasonably close
  if (endGap > Math.max(diag * 0.42, totalLen * 0.25)) return null;
  if (b.w < 0.04 || b.h < 0.04) return null;

  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const rx = b.w / 2;
  const ry = b.h / 2;

  // 2. Circle / Ellipse score (normalized radial distance ~1.0 + perimeter sanity check)
  const approxEllipsePerim = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const ellipseLenRatio = totalLen / Math.max(approxEllipsePerim, 1e-6);
  let ellipseErr = 0;
  for (const p of scaled) {
    const r = Math.hypot((p.x - cx) / Math.max(rx, 1e-6), (p.y - cy) / Math.max(ry, 1e-6));
    ellipseErr += Math.abs(r - 1);
  }
  ellipseErr /= scaled.length;

  // 3. Rectangle score (average edge distance + perimeter coverage + length sanity check)
  const rectPerim = 2 * (b.w + b.h);
  const rectLenRatio = totalLen / Math.max(rectPerim, 1e-6);
  let rectErr = 0;
  let hitTop = false, hitBottom = false, hitLeft = false, hitRight = false;
  const sideTol = diag * 0.08;
  for (const p of scaled) {
    const dt = Math.abs(p.y - b.minY);
    const db = Math.abs(p.y - b.maxY);
    const dl = Math.abs(p.x - b.minX);
    const dr = Math.abs(p.x - b.maxX);
    const dEdge = Math.min(dt, db, dl, dr);
    rectErr += dEdge / diag;
    if (dt < sideTol) hitTop = true;
    if (db < sideTol) hitBottom = true;
    if (dl < sideTol) hitLeft = true;
    if (dr < sideTol) hitRight = true;
  }
  rectErr /= scaled.length;

  if (
    rectErr < 0.055 &&
    rectErr < ellipseErr * 0.62 &&
    rectLenRatio > 0.72 && rectLenRatio < 1.35 &&
    hitTop && hitBottom && hitLeft && hitRight
  ) {
    const normB = bounds(pts);
    return { shape: 'rectangle', points: rectPoints(normB) };
  }

  if (ellipseErr < 0.16 && ellipseLenRatio > 0.72 && ellipseLenRatio < 1.38) {
    const normB = bounds(pts);
    const ncx = (normB.minX + normB.maxX) / 2;
    const ncy = (normB.minY + normB.maxY) / 2;
    const nrx = normB.w / 2;
    const nry = normB.h / 2;
    // Snap near-circles into exact circles in visual aspect space
    const ratio = (nrx * aspect) / Math.max(nry, 1e-6);
    if (ratio > 0.8 && ratio < 1.25) {
      const visualR = (nrx * aspect + nry) / 2;
      return { shape: 'circle', points: ellipsePoints(ncx, ncy, visualR / Math.max(aspect, 1e-6), visualR) };
    }
    return { shape: 'ellipse', points: ellipsePoints(ncx, ncy, nrx, nry) };
  }

  return null;
}
