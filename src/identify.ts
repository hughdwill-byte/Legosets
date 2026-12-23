/** Sends one piece at a time to Brickognize. Pieces marked "queued" are the queue, so it survives closing the app. */
import type { Data } from './data.ts';
import { allPieces, blobs, editPiece, findPiece, settings, type Guess, type Piece } from './store.ts';
import { vision } from './vision.ts';

const URL_PREDICT = 'https://api.brickognize.com/predict/parts/?predict_color=true&min_similarity_items=0.2&top_k_items=5';
// ponytail: starting points, not measured. Tune once the owner has marked some pieces right or wrong.
// Brickognize leaves out anything under 0.5 unless asked, so the address above asks for more.
const SURE = 0.7, NOT_LEGO = 0.3, SURE_COLOR = 0.3, NO_SECOND_LOOK = 0.9, TOO_CLOSE = 0.1;
/** Old and new versions of the same colour (Rebrickable ids): light gray, dark gray, brown. */
const MODERN = new Map([[7, 71], [8, 72], [6, 70]]);

type Result = Pick<Piece, 'part' | 'color' | 'confidence' | 'guesses' | 'status'>;

/** How likely each part is, from our own recogniser. It only knows some parts, so a missing part means "no idea", not "no". */
export type Own = Record<string, number> | null;

/**
 * Weighs Brickognize's guesses against our own. The surer ours is, the more it counts, up to half. Guesses for parts ours has
 * never learned are left alone. So two that agree stay high, and two that disagree both drop and go to Review.
 */
function weigh(data: Data, guesses: Guess[], own: Own): Guess[] {
  if (!own) return guesses;
  const mine = new Map<string, number>();
  for (const [n, c] of Object.entries(own)) { const p = data.canon(data.partFromBrickLink(n)); mine.set(p, (mine.get(p) ?? 0) + c); }
  const w = Math.max(...mine.values()) / 2, listed = new Set(guesses.map(g => data.canon(g.part)));
  return [...guesses.map(g => { const c = mine.get(data.canon(g.part)); return c === undefined ? g : { ...g, score: (1 - w) * g.score + w * c }; }),
    ...[...mine].filter(([p, c]) => c > 0.1 && !listed.has(p)).map(([part, c]): Guess => ({ part, name: data.partName(part), score: w * c }))].sort((a, b) => b.score - a.score).slice(0, 5);
}

/** Turns Brickognize's answer (BrickLink numbers) into ours (Rebrickable numbers), checked against our own recogniser. */
export function interpret(data: Data, answer: any, own: Own = null): Result {
  const items: any[] = Array.isArray(answer?.items) ? answer.items.filter((i: any) => typeof i?.id === 'string' && typeof i.score === 'number') : [];
  const seen = new Set<string>(); // several prints of one piece are one guess
  const guesses = weigh(data, items.sort((a, b) => b.score - a.score).map((i): Guess => ({
    part: data.partFromBrickLink(i.id), name: String(i.name ?? '').slice(0, 200), score: i.score,
    ...typeof i.img_url === 'string' && i.img_url.startsWith('https://') && { img: i.img_url },
  })).filter(g => !seen.has(data.canon(g.part)) && seen.add(data.canon(g.part))).slice(0, 5), own);
  const top = guesses[0];
  if (!top || top.score < NOT_LEGO) return { part: '', color: -1, confidence: top?.score ?? 0, guesses, status: 'not-lego' };
  const { color, unsure } = pickColor(data, top.part, Array.isArray(answer.colors) ? answer.colors : []);
  const rival = guesses[1];
  if (rival && top.score - rival.score < TOO_CLOSE) return { part: top.part, color, confidence: Math.min(top.score, 0.999), guesses, status: 'review' };
  return { part: top.part, color, confidence: Math.min(top.score, 0.999), /* 1 means the owner checked it */ guesses, status: top.score < SURE || unsure ? 'review' : 'ok' };
}

/** Two looks at one piece: scores are averaged, counting 0 for a name only one look gave. If the looks disagree, the owner decides. */
export function combine(data: Data, a: any, b: any, own: Own = null): Result {
  const each = (key: string, x: any): any[] => Array.isArray(x?.[key]) ? x[key].filter((i: any) => i && typeof i.score === 'number') : [];
  const mean = (key: string) => [...Map.groupBy([...each(key, a), ...each(key, b)], i => String(i.id)).values()].map(l => ({ ...l[0], score: l.reduce((t, i) => t + i.score, 0) / 2 }));
  const both = interpret(data, { items: mean('items'), colors: mean('colors') }, own), [x, y] = [interpret(data, a, own), interpret(data, b, own)];
  return both.status === 'ok' && (data.canon(x.part) !== data.canon(y.part) || x.color !== y.color) ? { ...both, status: 'review' } : both;
}

/** Every piece the owner has checked, and whether the first name for it was right. Colours aren't compared. */
export const checked = (data: Data) => allPieces().filter(({ p }) => p.confidence === 1 && p.guesses.length && p.status === 'ok')
  .map(({ p }) => ({ said: data.canon(p.guesses[0].part), right: data.canon(p.guesses[0].part) === data.canon(p.part) }));

/** The same picture turned a quarter, which is a fresh look for an image recogniser. */
async function turned(crop: Blob): Promise<Blob> {
  const img = await createImageBitmap(crop), c = new OffscreenCanvas(img.height, img.width), g = c.getContext('2d')!;
  g.translate(img.height, 0); g.rotate(Math.PI / 2); g.drawImage(img, 0, 0); img.close();
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

export function pickColor(data: Data, part: string, raw: any[]): { color: number; unsure: boolean } {
  const all = raw.map(c => ({ id: data.colorFromBrickLink(Number(c?.id)), score: Number(c?.score) || 0 }))
    .filter((c): c is { id: number; score: number } => c.id !== undefined).sort((a, b) => b.score - a.score);
  const made = data.madeIn(part);
  const possible = made.length ? all.filter(c => made.includes(c.id)) : all;
  const best = possible[0] ?? all[0];
  if (!best) return { color: -1, unsure: true };
  for (const [old, modern] of MODERN) {
    const o = possible.find(c => c.id === old), m = possible.find(c => c.id === modern);
    if (o && m && (best === o || best === m) && Math.abs(o.score - m.score) <= 0.15 + 1e-9) return { color: modern, unsure: true };
  }
  return { color: best.id, unsure: !possible.length || best.score < SURE_COLOR };
}

export const queue = { state: 'idle' as 'idle' | 'working' | 'waiting' | 'needs-ok', message: '', listeners: new Set<() => void>() };
const set = (state: typeof queue.state, message = '') => { queue.state = state; queue.message = message; queue.listeners.forEach(f => f()); };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export const waiting = () => allPieces().filter(({ p }) => p.status === 'queued');

let running = false;
/** Safe to call at any time. Works through the queue, at most one piece a second. */
export async function runQueue(data: Data) {
  if (running) return;
  if (!waiting().length) return set('idle');
  if (!await settings.get('brickognizeOk')) return set('needs-ok');
  running = true;
  try {
    // One tab at a time, so two open windows don't double the rate.
    await navigator.locks.request('identify', async () => {
      let pause = 0;
      const missing = new Set<string>(), firstLook = new Map<string, unknown>(), owns = new Map<string, Own>();
      for (let next; (next = waiting().find(({ p }) => !missing.has(p.id)));) {
        const { id } = next.p, crop = await blobs.get(`crop:${id}`);
        if (!crop) { missing.add(id); continue; } // scanned on another device, which holds the crop
        set('working');
        const started = Date.now();
        let res: Response | null = null, answer: unknown;
        try {
          const form = new FormData();
          form.append('query_image', firstLook.has(id) ? await turned(crop) : crop, 'piece.jpg');
          res = await fetch(URL_PREDICT, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
          if (res.ok) answer = await res.json();
        } catch { res = null; }
        if (res?.ok) {
          pause = 0;
          // The owner may have corrected or removed it while we waited.
          if (findPiece(id)?.p.status === 'queued') {
            if (!owns.has(id)) owns.set(id, await vision('name', { crop }).catch(() => null));
            const own = owns.get(id), first = firstLook.get(id), result = first ? combine(data, first, answer, own) : interpret(data, answer, own);
            if (!first && answer && (result.confidence < NO_SECOND_LOOK || result.status !== 'ok')) firstLook.set(id, answer); // still queued, so it comes round again
            else {
              // A name the owner has had to correct before is never accepted without them.
              const wrongBefore = checked(data).some(c => !c.right && c.said === data.canon(result.part));
              await editPiece(id, result.status === 'ok' && wrongBefore ? { ...result, status: 'review' } : result);
            }
          }
          await sleep(Math.max(0, 1000 - (Date.now() - started)));
        } else if (!res || res.status === 429 || res.status >= 500) {
          pause = Math.min(300_000, Math.max(2 * pause, 5000, 1000 * (Number(res?.headers.get('retry-after')) || 0)));
          set('waiting', `${navigator.onLine ? 'Brickognize is busy or unreachable' : 'No connection'}. Trying again in ${Math.round(pause / 1000)} seconds.`);
          await sleep(pause);
        } else { // it refused this picture, and would again
          await editPiece(id, firstLook.has(id) ? { ...interpret(data, firstLook.get(id), owns.get(id)), status: 'review' } : { status: 'review', guesses: [] });
          await sleep(1000);
        }
      }
    });
  } finally { running = false; }
  const rest = waiting().length;
  set('idle', rest ? `${rest} pieces are waiting on the device that scanned them.` : '');
}
