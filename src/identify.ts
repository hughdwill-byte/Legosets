/** Sends one piece at a time to Brickognize. Pieces marked "queued" are the queue, so it survives closing the app. */
import type { Data } from './data.ts';
import { allPieces, blobs, editPiece, findPiece, settings, type Guess, type Piece } from './store.ts';

const URL_PREDICT = 'https://api.brickognize.com/predict/parts/?predict_color=true&min_similarity_items=0.2&top_k_items=5';
// ponytail: starting points, not measured. Tune once the owner has marked some pieces right or wrong.
// Brickognize leaves out anything under 0.5 unless asked, so the address above asks for more.
const SURE = 0.7, NOT_LEGO = 0.3, SURE_COLOR = 0.3;
/** Old and new versions of the same colour (Rebrickable ids): light gray, dark gray, brown. */
const MODERN = new Map([[7, 71], [8, 72], [6, 70]]);

type Result = Pick<Piece, 'part' | 'color' | 'confidence' | 'guesses' | 'status'>;

/** Turns Brickognize's answer (BrickLink numbers) into ours (Rebrickable numbers). */
export function interpret(data: Data, answer: any): Result {
  const items: any[] = Array.isArray(answer?.items) ? answer.items.filter((i: any) => typeof i?.id === 'string' && typeof i.score === 'number') : [];
  const guesses = items.sort((a, b) => b.score - a.score).slice(0, 5).map((i): Guess => ({
    part: data.partFromBrickLink(i.id), name: String(i.name ?? '').slice(0, 200), score: i.score,
    ...typeof i.img_url === 'string' && i.img_url.startsWith('https://') && { img: i.img_url },
  }));
  const top = guesses[0];
  if (!top || top.score < NOT_LEGO) return { part: '', color: -1, confidence: top?.score ?? 0, guesses, status: 'not-lego' };
  const { color, unsure } = pickColor(data, top.part, Array.isArray(answer.colors) ? answer.colors : []);
  return { part: top.part, color, confidence: Math.min(top.score, 0.999), /* 1 means the owner checked it */ guesses, status: top.score < SURE || unsure ? 'review' : 'ok' };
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
      const missing = new Set<string>();
      for (let next; (next = waiting().find(({ p }) => !missing.has(p.id)));) {
        const { id } = next.p, crop = await blobs.get(`crop:${id}`);
        if (!crop) { missing.add(id); continue; } // scanned on another device, which holds the crop
        set('working');
        const started = Date.now();
        let res: Response | null = null, answer: unknown;
        try {
          const form = new FormData();
          form.append('query_image', crop, 'piece.jpg');
          res = await fetch(URL_PREDICT, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
          if (res.ok) answer = await res.json();
        } catch { res = null; }
        if (res?.ok) {
          pause = 0;
          // The owner may have corrected or removed it while we waited.
          if (findPiece(id)?.p.status === 'queued') await editPiece(id, interpret(data, answer));
          await sleep(Math.max(0, 1000 - (Date.now() - started)));
        } else if (!res || res.status === 429 || res.status >= 500) {
          pause = Math.min(300_000, Math.max(2 * pause, 5000, 1000 * (Number(res?.headers.get('retry-after')) || 0)));
          set('waiting', `${navigator.onLine ? 'Brickognize is busy or unreachable' : 'No connection'}. Trying again in ${Math.round(pause / 1000)} seconds.`);
          await sleep(pause);
        } else { // it refused this picture, and would again
          await editPiece(id, { status: 'review', guesses: [] });
          await sleep(1000);
        }
      }
    });
  } finally { running = false; }
  const rest = waiting().length;
  set('idle', rest ? `${rest} pieces are waiting on the device that scanned them.` : '');
}
