/** Plain maths for the scanner: joining sweep shots (port of reference/stitch.py) and tiling for the detector. */

/** Similarity transform: x' = p·x − q·y + tx, y' = q·x + p·y + ty */
export type Pose = [p: number, q: number, tx: number, ty: number];
export type Points = [x: number, y: number][];
export const IDENTITY: Pose = [1, 0, 0, 0];

export const apply = ([p, q, tx, ty]: Pose, x: number, y: number): [number, number] => [p * x - q * y + tx, q * x + p * y + ty];
/** a after b */
export const compose = (a: Pose, b: Pose): Pose => [a[0] * b[0] - a[1] * b[1], a[1] * b[0] + a[0] * b[1], ...apply(a, b[2], b[3])];
export function invert([p, q, tx, ty]: Pose): Pose {
  const d = p * p + q * q;
  return [p / d, -q / d, -(p * tx + q * ty) / d, (q * tx - p * ty) / d];
}

/** Least-squares similarity taking a onto b, using only the listed points. */
export function fitSimilarity(a: Points, b: Points, use: number[]): Pose | null {
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const i of use) { ax += a[i][0]; ay += a[i][1]; bx += b[i][0]; by += b[i][1]; }
  const n = use.length;
  ax /= n; ay /= n; bx /= n; by /= n;
  let p = 0, q = 0, d = 0;
  for (const i of use) {
    const x = a[i][0] - ax, y = a[i][1] - ay, u = b[i][0] - bx, v = b[i][1] - by;
    p += x * u + y * v; q += x * v - y * u; d += x * x + y * y;
  }
  if (d < 1e-6) return null;
  p /= d; q /= d;
  return [p, q, bx - p * ax + q * ay, by - q * ax - p * ay];
}

/** Two-point RANSAC. Stands in for estimateAffinePartial2D, which opencv.js lacks. */
export function ransacSimilarity(a: Points, b: Points, threshold = 4, maxIters = 5000): { pose: Pose; inliers: number[] } | null {
  const n = a.length;
  if (n < 2) return null;
  let seed = 1;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647; // repeatable results
  const inliersOf = (m: Pose) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const dx = m[0] * a[i][0] - m[1] * a[i][1] + m[2] - b[i][0], dy = m[1] * a[i][0] + m[0] * a[i][1] + m[3] - b[i][1];
      if (dx * dx + dy * dy < threshold * threshold) out.push(i);
    }
    return out;
  };
  let best: number[] = [];
  for (let it = 0, needed = maxIters; it < needed; it++) {
    const i = Math.floor(random() * n), j = Math.floor(random() * n);
    if (i === j) continue;
    const m = fitSimilarity(a, b, [i, j]);
    if (!m) continue;
    const inl = inliersOf(m);
    if (inl.length > best.length) {
      best = inl;
      needed = Math.min(maxIters, Math.ceil(Math.log(0.001) / Math.log(1 - (inl.length / n) ** 2 + 1e-12)));
    }
  }
  if (best.length < 2) return null;
  let pose: Pose | null = null;
  for (let k = 0; k < 3; k++) {
    pose = fitSimilarity(a, b, best);
    if (!pose) return null;
    const next = inliersOf(pose);
    if (next.length < best.length * 0.8) break;
    best = next;
  }
  return pose && { pose, inliers: best };
}

export interface Link { a: number; b: number; pa: Points; pb: Points; aToB: Pose }

/** One pair of shots: a link if the matched points agree well enough, otherwise null. */
export function linkShots(a: number, b: number, pa: Points, pb: Points): Link | null {
  if (pa.length < 12) return null;
  const fit = ransacSimilarity(pa, pb);
  if (!fit) return null;
  const [p, q] = fit.pose, scale = Math.hypot(p, q), turn = Math.abs(Math.atan2(q, p)) * 180 / Math.PI;
  if (fit.inliers.length < 15 || !(scale > 0.85 && scale < 1.18) || turn > 15) return null;
  return { a, b, pa: fit.inliers.map(i => pa[i]), pb: fit.inliers.map(i => pb[i]), aToB: fit.pose };
}

/** Shot number -> transform into one shared frame. Shots that never link are left out. */
export function placeShots(count: number, unsorted: Link[]): Map<number, Pose> {
  const links = [...unsorted].sort((x, y) => y.pa.length - x.pa.length);
  // 1. Strongest-link spanning tree: a safe first guess even when some links are false.
  const grow = (root: number) => {
    const pose = new Map<number, Pose>([[root, IDENTITY]]);
    for (let l; (l = links.find(l => pose.has(l.a) !== pose.has(l.b)));) {
      if (pose.has(l.a)) pose.set(l.b, compose(pose.get(l.a)!, invert(l.aToB)));
      else pose.set(l.a, compose(pose.get(l.b)!, l.aToB));
    }
    return pose;
  };
  let pose = new Map<number, Pose>();
  for (let s = 0; s < count; s++) if (!pose.has(s)) { // keep the biggest joined group, not whichever holds the first shot
    const group = grow(s);
    if (group.size > pose.size) pose = group;
  }
  // 2. Keep links that agree with the tree, then solve all shots together (linear least squares).
  const ids = [...pose.keys()].sort((x, y) => x - y);
  if (ids.length < 2) return pose;
  const root = ids.find(i => pose.get(i) === IDENTITY)!;
  const order = [root, ...ids.filter(i => i !== root)];
  const col = new Map(order.map((s, i) => [s, 4 * (i - 1)])); // the root is fixed, so it has no column
  const n = 4 * (order.length - 1), S = 1000; // pixels are divided by S to keep the numbers well behaved
  const M = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const l of links) {
    const A = pose.get(l.a), B = pose.get(l.b);
    if (!A || !B) continue;
    const gaps = l.pa.map((p, i) => { const u = apply(A, ...p), v = apply(B, ...l.pb[i]); return Math.hypot(u[0] - v[0], u[1] - v[1]); }).sort((x, y) => x - y);
    if (gaps[gaps.length >> 1] >= 60) continue;
    for (let i = 0; i < Math.min(60, l.pa.length); i++) {
      const [px, py] = l.pa[i].map(v => v / S), [qx, qy] = l.pb[i].map(v => v / S);
      for (const [ra, rb] of [[[px, -py, 1, 0], [-qx, qy, -1, 0]], [[py, px, 0, 1], [-qy, -qx, 0, -1]]]) {
        const row: [number, number][] = [];
        let rhs = 0;
        for (const [c, r] of [[col.get(l.a)!, ra], [col.get(l.b)!, rb]] as [number, number[]][]) {
          if (c < 0) rhs -= r[0]; else r.forEach((v, k) => row.push([c + k, v]));
        }
        for (const [i1, v1] of row) { for (const [i2, v2] of row) M[i1][i2] += v1 * v2; M[i1][n] += v1 * rhs; }
      }
    }
  }
  const x = solve(M);
  if (!x) return pose;
  return new Map(order.map((s, i) => [s, i ? [x[4 * i - 4], x[4 * i - 3], x[4 * i - 2] * S, x[4 * i - 1] * S] as Pose : IDENTITY]));
}

/** Gaussian elimination on an augmented matrix; null if it has no single answer. */
function solve(M: Float64Array[]): number[] | null {
  const n = M.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[best][c])) best = r;
    if (Math.abs(M[best][c]) < 1e-10) return null;
    [M[c], M[best]] = [M[best], M[c]];
    for (let r = 0; r < n; r++) if (r !== c && M[r][c]) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export type Box = [left: number, top: number, right: number, bottom: number];
export interface Found { box: Box; score: number }

export const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
export const overlap = (a: Box, b: Box) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
export const iou = (a: Box, b: Box) => { const i = overlap(a, b); return i / (area(a) + area(b) - i || 1); };
export const boundsOf = (pts: Points): Box => pts.reduce<Box>((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

/** Half-overlapping square tiles covering the picture, plus the whole picture when there is more than one. */
export function tiles(width: number, height: number, size = 640): Box[] {
  const starts = (len: number) => {
    if (len <= size) return [0];
    const n = Math.ceil((len - size) / (size / 2));
    return Array.from({ length: n + 1 }, (_, i) => Math.round(i * (len - size) / n));
  };
  const out: Box[] = starts(height).flatMap(y => starts(width).map((x): Box => [x, y, x + size, y + size]));
  if (out.length > 1) out.push([0, 0, Math.max(width, height), Math.max(width, height)]);
  return out;
}

// Tuned with 240 bricks in training-collection photos that were never trained on, not on test-photos/.
export const VOTE = { min: 0.3, keep: 0.5, edge: 12 / 640 };

/**
 * One box per piece. Tiles overlap, so several of them show the same piece: its score is the average over every tile that shows
 * all of it, counting 0 where it wasn't seen. A real piece is seen in most; a shadow, a pattern or half a piece usually in one.
 */
export function mergeBoxes(found: (Found & { tile: number })[], all: Box[], width: number, height: number): Found[] {
  /** Whether a tile's edge cuts through the box. The picture's own edge doesn't count. */
  const sliced = (b: Box, t: Box) => { const e = VOTE.edge * (t[2] - t[0]); return b[0] < t[0] + e && t[0] > 0 || b[1] < t[1] + e && t[1] > 0 || b[2] > t[2] - e && t[2] < width || b[3] > t[3] - e && t[3] < height; };
  const seen: Found[][] = all.map(() => []);
  for (const f of [...found].sort((a, b) => b.score - a.score)) if (!seen[f.tile].some(k => iou(k.box, f.box) > 0.5)) seen[f.tile].push({ box: f.box, score: f.score });
  const voted = seen.flatMap((list, tile) => list.map(({ box, score }) => {
    const votes = all.flatMap((t, i) => sliced(box, t) ? [] : [Math.max(0, ...seen[i].filter(o => iou(o.box, box) >= 0.5).map(o => o.score))]);
    return { box, sliced: sliced(box, all[tile]), score: votes.length ? votes.reduce((a, b) => a + b) / votes.length : 0.6 * score }; // no tile shows all of it
  })).filter(f => f.score >= VOTE.keep).sort((a, b) => Number(a.sliced) - Number(b.sliced) || b.score - a.score);
  const kept: Found[] = [];
  for (const f of voted) {
    // A sliver's box is often a bit off, and its whole piece shows in the next tile, so less overlap is enough to drop it.
    if (!kept.some(k => overlap(k.box, f.box) > (f.sliced ? 0.3 : 0.6) * Math.min(area(k.box), area(f.box)))) kept.push({ box: f.box, score: f.score });
  }
  return kept;
}

/** Top to bottom in rough rows, then left to right, so numbers are easy to follow. */
export function readingOrder<T extends { box: Box }>(items: T[]): T[] {
  const rows: { bottom: number; items: T[] }[] = [];
  for (const it of [...items].sort((a, b) => a.box[1] + a.box[3] - b.box[1] - b.box[3])) {
    const row = rows.at(-1);
    if (row && (it.box[1] + it.box[3]) / 2 < row.bottom) row.items.push(it);
    else rows.push({ bottom: it.box[3], items: [it] });
  }
  return rows.flatMap(r => r.items.sort((a, b) => a.box[0] - b.box[0]));
}
