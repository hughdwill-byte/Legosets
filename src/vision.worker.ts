/** All heavy picture work, off the main thread: finding pieces, outlining them, and joining a sweep. */
import cvModule from '@techstark/opencv-js';
import * as ort from 'onnxruntime-web/wasm';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { apply, area, boundsOf, invert, linkShots, mergeBoxes, overlap, placeShots, ransacSimilarity, readingOrder, tiles, VOTE, type Box, type Found, type Link, type Points, type Pose } from './geometry.ts';
import { segmentParts } from './vendor/brickscope-segment.js';

const MAX_SIDE = 4096; // iPhones limit canvas size
const TILE = 640;
const PHOTO_SIDE = 1600; // photos are shrunk to this for the detector; sweeps are already at a known scale

let cv: any;
const loadCv = async () => cv ??= await (cvModule as any);

const canvas = (w: number, h: number) => {
  const c = new OffscreenCanvas(w, h);
  return { c, g: c.getContext('2d', { willReadFrequently: true })! };
};
function pixels(src: CanvasImageSource, w: number, h: number, sx = 0, sy = 0, sw = w, sh = h) {
  const { g } = canvas(w, h);
  g.fillStyle = '#808080'; // seen only where a tile hangs over the edge
  g.fillRect(0, 0, w, h);
  g.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
  return g.getImageData(0, 0, w, h);
}
const jpeg = (c: OffscreenCanvas, quality = 0.9) => c.convertToBlob({ type: 'image/jpeg', quality });
/** Runs fn with a tracker that frees every OpenCV object afterwards; OpenCV memory isn't garbage collected. */
function withMats<T>(fn: (keep: <M>(m: M) => M) => T): T {
  const mats: any[] = [];
  try { return fn(m => { mats.push(m); return m; }); } finally { for (const m of mats) m.delete(); }
}

// --- Finding pieces ---

const sessions = new Map<string, Promise<ort.InferenceSession | null>>();
const modelFile = async (name: string) => {
  const res = await fetch(new URL(`models/${name}`, self.location.origin + base)).catch(() => null);
  return res?.ok && !res.headers.get('content-type')?.includes('html') ? res : null;
};
/** A trained model, or null while there isn't one. Asks again next time if it couldn't be fetched. */
const load = (name: string) => sessions.get(name) ?? sessions.set(name, (async () => {
  const res = await modelFile(name);
  if (!res) { sessions.delete(name); return null; }
  ort.env.wasm.numThreads = 1; // GitHub Pages can't send the headers that threads need
  ort.env.wasm.wasmPaths = { wasm: ortWasm };
  return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()));
})()).get(name)!;
let base = '/', partNames: Promise<string[] | null> | undefined;

async function detectWithModel(model: ort.InferenceSession, img: ImageBitmap, sweep: boolean, progress: (p: number) => void): Promise<Found[]> {
  const scale = sweep ? 1 : Math.min(1, PHOTO_SIDE / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const found: (Found & { tile: number })[] = [], all = tiles(w, h, TILE);
  for (const [n, t] of all.entries()) {
    const side = t[2] - t[0];
    const { data } = pixels(img, TILE, TILE, t[0] / scale, t[1] / scale, side / scale, side / scale);
    const input = new Float32Array(3 * TILE * TILE);
    for (let i = 0, N = TILE * TILE; i < N; i++) for (let c = 0; c < 3; c++) input[c * N + i] = data[4 * i + c] / 255;
    const out = await model.run({ pixel_values: new ort.Tensor('float32', input, [1, 3, TILE, TILE]) });
    const logits = out.logits.data as Float32Array, boxes = out.pred_boxes.data as Float32Array;
    for (let i = 0; i < logits.length; i++) {
      const score = 1 / (1 + Math.exp(-logits[i]));
      if (score < VOTE.min) continue;
      const [cx, cy, bw, bh] = boxes.subarray(4 * i, 4 * i + 4);
      const b: Box = [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2].map((v, j) => v * side + t[j % 2]) as Box;
      found.push({ score, tile: n, box: [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(w, b[2]), Math.min(h, b[3])] });
    }
    progress((n + 1) / all.length);
  }
  return mergeBoxes(found, all, w, h).map(f => ({ ...f, box: f.box.map(v => v / scale) as Box }));
}

/** Fallback while the detector cannot be loaded: whatever differs from the background. */
function detectBasic(img: ImageBitmap): Found[] {
  const s = Math.min(1, 1024 / Math.max(img.width, img.height)), w = Math.round(img.width * s), h = Math.round(img.height * s);
  const rgba = pixels(img, w, h, 0, 0, img.width, img.height).data, data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { data[3 * i] = rgba[4 * i]; data[3 * i + 1] = rgba[4 * i + 1]; data[3 * i + 2] = rgba[4 * i + 2]; }
  return segmentParts({ data, width: w, height: h }).rects.map((r: any): Found => (
    { score: 0.5, box: [r.left / s, r.top / s, (r.left + r.width) / s, (r.top + r.height) / s] }));
}

/** The piece's real shape inside its box, in picture pixels. Falls back to the box. */
function outline(img: ImageBitmap, box: Box): Points {
  const rect: Points = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
  const pad = 0.2 * Math.max(box[2] - box[0], box[3] - box[1]) + 2;
  const x0 = Math.max(0, box[0] - pad), y0 = Math.max(0, box[1] - pad);
  const w0 = Math.min(img.width, box[2] + pad) - x0, h0 = Math.min(img.height, box[3] + pad) - y0;
  const s = Math.min(1, 160 / Math.max(w0, h0)), w = Math.round(w0 * s), h = Math.round(h0 * s);
  if (w < 12 || h < 12) return rect;
  try {
    return withMats(keep => {
      const rgba = keep(cv.matFromImageData(pixels(img, w, h, x0, y0, w0, h0))), rgb = keep(new cv.Mat()), mask = keep(new cv.Mat());
      cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
      const inner = new cv.Rect(Math.round((box[0] - x0) * s), Math.round((box[1] - y0) * s), Math.max(1, Math.round((box[2] - box[0]) * s)), Math.max(1, Math.round((box[3] - box[1]) * s)));
      cv.grabCut(rgb, mask, inner, keep(new cv.Mat()), keep(new cv.Mat()), 3, cv.GC_INIT_WITH_RECT);
      for (let i = 0; i < mask.data.length; i++) mask.data[i] = mask.data[i] & 1 ? 255 : 0; // 1 and 3 mean "piece"
      const contours = keep(new cv.MatVector());
      cv.findContours(mask, contours, keep(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      let best: any = null, size = 0;
      for (let i = 0; i < contours.size(); i++) { const c = keep(contours.get(i)), a = cv.contourArea(c); if (a > size) [best, size] = [c, a]; }
      if (!best || size < 0.12 * inner.width * inner.height) return rect; // lost most of the piece
      const poly = keep(new cv.Mat());
      for (let eps = 1; ; eps *= 1.4) { cv.approxPolyDP(best, poly, eps, true); if (poly.rows <= 40) break; }
      if (poly.rows < 3) return rect;
      return Array.from({ length: poly.rows }, (_, i): [number, number] => [poly.data32S[2 * i] / s + x0, poly.data32S[2 * i + 1] / s + y0]);
    });
  } catch { return rect; }
}

export interface FoundPiece { box: Box; outline: Points; cut: boolean; crowded: boolean }
export interface Detection { engine: 'model' | 'basic'; pieces: FoundPiece[] }

// --- Joining a sweep ---

const STITCH_SIDE = 1920, TRACK_SIDE = 480;
interface Features { points: Points; mat: any }
interface Shot { blob: Blob; w: number; h: number; full: number; sharp: number; f: Features }
let shots: Shot[] = [], links: Link[] = [];
let lastShot: Features | null = null, latest: Features | null = null;

function features(img: ImageData, count: number, fast: number): Features & { sharp: number } {
  return withMats(keep => {
    const gray = keep(new cv.Mat()), kp = keep(new cv.KeyPointVector()), mat = new cv.Mat(), lap = keep(new cv.Mat()), mean = keep(new cv.Mat()), dev = keep(new cv.Mat());
    cv.cvtColor(keep(cv.matFromImageData(img)), gray, cv.COLOR_RGBA2GRAY);
    const orb = keep(new cv.ORB(count));
    orb.setFastThreshold(fast);
    orb.detectAndCompute(gray, keep(new cv.Mat()), kp, mat);
    cv.Laplacian(gray, lap, cv.CV_64F);
    cv.meanStdDev(lap, mean, dev);
    return { points: Array.from({ length: kp.size() }, (_, i): [number, number] => { const { pt } = kp.get(i); return [pt.x, pt.y]; }), mat, sharp: dev.data64F[0] ** 2 };
  });
}
function matches(a: Features, b: Features): [Points, Points] {
  const pa: Points = [], pb: Points = [];
  if (a.mat.rows < 2 || b.mat.rows < 2) return [pa, pb];
  withMats(keep => {
    const found = keep(new cv.DMatchVectorVector());
    keep(new cv.BFMatcher(cv.NORM_HAMMING)).knnMatch(a.mat, b.mat, found, 2);
    for (let i = 0; i < found.size(); i++) {
      const pair = found.get(i);
      if (pair.size() === 2) {
        const m = pair.get(0);
        if (m.distance < 0.8 * pair.get(1).distance) { pa.push(a.points[m.queryIdx]); pb.push(b.points[m.trainIdx]); }
      }
      pair.delete();
    }
  });
  return [pa, pb];
}

export interface Track { pose: Pose | null; overlap: number; sharp: number; width: number; height: number }
export interface Joined { blob: Blob; width: number; height: number; missing: number[]; toPicture: [number, Pose][] }

const api = {
  setup(p: { base: string }) { base = p.base; },

  async detect({ img, joined }: { img: ImageBitmap; joined?: [number, Pose][] }, progress: (p: number) => void): Promise<Detection> {
    const [model] = await Promise.all([load('detector.onnx'), loadCv()]);
    const found = readingOrder(model ? await detectWithModel(model, img, !!joined, progress) : detectBasic(img))
      // In a joined sweep, a "piece" centred where no shot reached is only the edge of the filled-in corner.
      .filter(({ box }) => !joined || joined.some(([i, pose]) => {
        const [x, y] = apply(invert(pose), (box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
        return x >= 0 && y >= 0 && x <= shots[i].w && y <= shots[i].h;
      }));
    const sizes = found.map(f => area(f.box)).sort((a, b) => a - b), usual = sizes[sizes.length >> 1] ?? 0;
    const edge = Math.max(img.width, img.height) * 0.003;
    const pieces = found.map(({ box }): FoundPiece => ({
      box, outline: outline(img, box),
      cut: box[0] <= edge || box[1] <= edge || box[2] >= img.width - edge || box[3] >= img.height - edge,
      crowded: found.length >= 5 && area(box) > 6 * usual,
    }));
    return { engine: model ? 'model' : 'basic', pieces };
  },

  /** Our own recogniser: how likely each part it knows is, averaged over four quarter turns. Null if it isn't there. */
  async name({ crop }: { crop: Blob }): Promise<Record<string, number> | null> {
    const [model, parts] = await Promise.all([load('names.onnx'), partNames ??= modelFile('names.json').then(r => r?.json() ?? null)]);
    if (!model || !parts) { partNames = undefined; return null; }
    const S = 192, img = await createImageBitmap(crop), k = S / Math.max(img.width, img.height), w = img.width * k, h = img.height * k, x = (S - w) / 2, y = (S - h) / 2;
    const { g } = canvas(S, S), input = new Float32Array(4 * 3 * S * S);
    // Fill the rest of the square with the picture's own edge, as in training.
    if (x > 0) { g.drawImage(img, 0, 0, 1, img.height, 0, y, x + 1, h); g.drawImage(img, img.width - 1, 0, 1, img.height, x + w - 1, y, x + 1, h); }
    if (y > 0) { g.drawImage(img, 0, 0, img.width, 1, x, 0, w, y + 1); g.drawImage(img, 0, img.height - 1, img.width, 1, x, y + h - 1, w, y + 1); }
    g.drawImage(img, x, y, w, h); img.close();
    const { data } = g.getImageData(0, 0, S, S);
    for (let v = 0; v < S; v++) for (let u = 0; u < S; u++) for (let c = 0; c < 3; c++) {
      const value = data[4 * (v * S + u) + c] / 255;
      [[u, v], [S - 1 - v, u], [S - 1 - u, S - 1 - v], [v, S - 1 - u]].forEach(([a, b], turn) => { input[((turn * 3 + c) * S + b) * S + a] = value; });
    }
    const chance = (await model.run({ picture: new ort.Tensor('float32', input, [4, 3, S, S]) })).chance.data as Float32Array, n = parts.length;
    if (chance.length !== 4 * n) return null; // the two files don't belong together
    // A part without a name was learned from wrongly labelled photos, so its answer is left out.
    return Object.fromEntries(parts.map((p: string, i: number) => [p, (chance[i] + chance[n + i] + chance[2 * n + i] + chance[3 * n + i]) / 4]).filter((e: [string, number]) => e[0]));
  },

  async outline({ img, box }: { img: ImageBitmap; box: Box }) { await loadCv(); return outline(img, box); },

  /** Small crop of each box. After a sweep, taken from the sharpest original shot that shows the whole piece. */
  async crops({ img, boxes, joined }: { img: ImageBitmap; boxes: Box[]; joined?: [number, Pose][] }): Promise<Blob[]> {
    const out: Blob[] = [], opened = new Map<number, ImageBitmap>();
    for (const box of boxes) {
      let src: ImageBitmap = img, b = box;
      const best = (joined ?? []).map(([i, pose]) => {
        const back = invert(pose), s = shots[i].full;
        const c = boundsOf(([[0, 1], [2, 1], [2, 3], [0, 3]] as const).map(([x, y]) => apply(back, box[x], box[y]))).map(v => v * s) as Box;
        return { i, c, sharp: shots[i].sharp, inside: c[0] >= 0 && c[1] >= 0 && c[2] <= shots[i].w * s && c[3] <= shots[i].h * s };
      }).filter(x => x.inside).sort((x, y) => y.sharp - x.sharp)[0];
      if (best) {
        if (!opened.has(best.i)) opened.set(best.i, await createImageBitmap(shots[best.i].blob));
        src = opened.get(best.i)!; b = best.c;
      }
      const pad = 0.1 * Math.max(b[2] - b[0], b[3] - b[1]);
      const x = Math.max(0, b[0] - pad), y = Math.max(0, b[1] - pad), w = Math.min(src.width, b[2] + pad) - x, h = Math.min(src.height, b[3] + pad) - y;
      const s = Math.min(1, 640 / Math.max(w, h)), { c, g } = canvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
      g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
      out.push(await jpeg(c));
    }
    opened.forEach(o => o.close());
    return out;
  },

  async sweepStart() {
    await loadCv();
    shots.forEach(s => s.f.mat.delete());
    for (const f of new Set([lastShot, latest])) f?.mat.delete();
    shots = []; links = []; lastShot = latest = null;
  },

  /** Where the live view is, compared with the last shot taken. */
  async track({ img }: { img: ImageBitmap }): Promise<Track> {
    const s = TRACK_SIDE / Math.max(img.width, img.height), width = Math.round(img.width * s), height = Math.round(img.height * s);
    const { sharp, ...f } = features(pixels(img, width, height, 0, 0, img.width, img.height), 600, 5);
    if (latest && latest !== lastShot) latest.mat.delete();
    latest = f;
    if (!lastShot) return { pose: null, overlap: 0, sharp, width, height };
    const fit = ransacSimilarity(...matches(f, lastShot), 3, 500);
    if (!fit || fit.inliers.length < 12) return { pose: null, overlap: 0, sharp, width, height };
    const view = boundsOf([[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => apply(fit.pose, x, y)));
    return { pose: fit.pose, overlap: overlap(view, [0, 0, width, height]) / (width * height), sharp, width, height };
  },

  /** Adds a full-size shot and links it to the earlier ones. The most recent tracked view becomes the new reference. */
  async addShot({ blob }: { blob: Blob }): Promise<{ index: number; linked: number }> {
    const img = await createImageBitmap(blob), s = Math.min(1, STITCH_SIDE / Math.max(img.width, img.height));
    const w = Math.round(img.width * s), h = Math.round(img.height * s), index = shots.length;
    const { sharp, ...f } = features(pixels(img, w, h, 0, 0, img.width, img.height), 4000, 5);
    let linked = 0;
    shots.forEach((other, a) => { const l = linkShots(a, index, ...matches(other.f, f)); if (l) { links.push(l); linked++; } });
    shots.push({ blob, w, h, full: 1 / s, sharp, f });
    img.close();
    if (lastShot && lastShot !== latest) lastShot.mat.delete();
    lastShot = latest;
    return { index, linked };
  },

  async sweepJoin(): Promise<Joined> {
    const pose = placeShots(shots.length, links);
    const corners = [...pose].flatMap(([i, p]) => ([[0, 0], [shots[i].w, 0], [shots[i].w, shots[i].h], [0, shots[i].h]] as Points).map(([x, y]) => apply(p, x, y)));
    const [l, t, r, b] = boundsOf(corners), k = Math.min(1, MAX_SIDE / Math.max(r - l, b - t));
    const width = Math.round((r - l) * k), height = Math.round((b - t) * k);
    const { c, g } = canvas(width, height), out = g.getImageData(0, 0, width, height), best = new Float32Array(width * height);
    const toPicture: [number, Pose][] = [];
    for (const [i, p] of pose) {
      const shot = shots[i], m: Pose = [p[0] * k, p[1] * k, (p[2] - l) * k, (p[3] - t) * k], back = invert(m);
      toPicture.push([i, m]);
      const box = boundsOf(([[0, 0], [shot.w, 0], [shot.w, shot.h], [0, shot.h]] as Points).map(([x, y]) => apply(m, x, y)));
      const x0 = Math.max(0, Math.floor(box[0])), y0 = Math.max(0, Math.floor(box[1])), x1 = Math.min(width, Math.ceil(box[2])), y1 = Math.min(height, Math.ceil(box[3]));
      const img = await createImageBitmap(shot.blob), part = canvas(x1 - x0, y1 - y0);
      part.g.setTransform(m[0], m[1], -m[1], m[0], m[2] - x0, m[3] - y0);
      part.g.drawImage(img, 0, 0, shot.w, shot.h);
      img.close();
      const src = new Uint32Array(part.g.getImageData(0, 0, x1 - x0, y1 - y0).data.buffer), dst = new Uint32Array(out.data.buffer);
      // Each pixel comes from the shot whose centre it is nearest to. No blending, so no ghosts.
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const u = back[0] * x - back[1] * y + back[2], v = back[1] * x + back[0] * y + back[3];
        const near = Math.min(u / shot.w, 1 - u / shot.w, v / shot.h, 1 - v / shot.h) + 1e-3, at = y * width + x;
        if (near > best[at] && u >= 1 && v >= 1 && u < shot.w - 1 && v < shot.h - 1) { best[at] = near; dst[at] = src[(y - y0) * (x1 - x0) + x - x0]; }
      }
    }
    // Fill uncovered corners with the floor's average colour, so their edges don't look like pieces.
    const d = out.data, sum = [0, 0, 0];
    let covered = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { covered++; for (let c = 0; c < 3; c++) sum[c] += d[i + c]; }
    for (let i = 0; i < d.length; i += 4) if (!d[i + 3]) { for (let c = 0; c < 3; c++) d[i + c] = sum[c] / (covered || 1); d[i + 3] = 255; }
    g.putImageData(out, 0, 0);
    return { blob: await jpeg(c, 0.92), width, height, missing: shots.map((_, i) => i).filter(i => !pose.has(i)), toPicture };
  },
};
export type Api = typeof api;

self.onmessage = async ({ data: { id, method, arg } }) => {
  try {
    const result = await (api as any)[method](arg, (p: number) => self.postMessage({ id, progress: p }));
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: typeof e === 'number' && cv?.exceptionFromPtr ? cv.exceptionFromPtr(e).msg : String((e as Error)?.message ?? e) });
  }
};
