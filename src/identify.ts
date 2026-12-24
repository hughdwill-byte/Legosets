/** Sends one piece at a time to Brickognize. Pieces marked "queued" are the queue, so it survives closing the app. */
import type { Data } from './data.ts';
import { allPieces, blobs, editPiece, findPiece, settings, type Guess, type Piece } from './store.ts';
import { vision } from './vision.ts';

const URL_PREDICT = 'https://api.brickognize.com/predict/parts/?predict_color=true&min_similarity_items=0.2&top_k_items=5';
// ponytail: the last three are still guesses, not measured.
// Brickognize leaves out anything under 0.5 unless asked, so the address above asks for more.
const SURE = 0.98, NOT_LEGO = 0.3, SURE_COLOR = 0.3;
/** How much each clue counts. Fitted to Brickognize's real answers for 972 university photos, see ACCURACY.md. */
const W = { score: 12.35, listed: -3.96, own: 0.589, unlearned: -2.36, color: 1.53, other: Math.exp(-5) };
/** Old and new versions of the same colour (Rebrickable ids): light gray, dark gray, brown. */
const MODERN = new Map([[7, 71], [8, 72], [6, 70]]);

type Result = Pick<Piece, 'part' | 'color' | 'confidence' | 'guesses' | 'status'>;

/** How likely each part is, from our own recogniser. It only knows some parts, so a missing part means "no idea", not "no". */
export type Own = Record<string, number> | null;

/**
 * Weighs Brickognize's guesses together with our own, and turns the scores into the chance that each name is right.
 * Two that agree end up near certain. If they disagree, no name does, so the piece goes to Review with the likely ones on offer.
 */
function weigh(data: Data, guesses: Guess[], own: Own, colors: any[]): Guess[] {
  const mine = new Map<string, number>();
  for (const [n, c] of Object.entries(own ?? {})) { const p = data.canon(data.partFromBrickLink(n)); mine.set(p, (mine.get(p) ?? 0) + c); }
  const seen = colors.map(c => ({ id: data.colorFromBrickLink(Number(c?.id)), score: Number(c?.score) || 0 })).filter(c => c.id !== undefined), light = seen.reduce((t, c) => t + c.score, 0);
  /** How much of the colour seen is one this part was ever made in, 0 to 1. */
  const possible = (p: string) => { const made = data.madeIn(p); return made.length && light ? seen.reduce((t, c) => t + (made.includes(c.id!) ? c.score : 0), 0) / light : 1; };
  const listed = new Set(guesses.map(g => data.canon(g.part)));
  const all = [...guesses, ...[...mine].sort((a, b) => b[1] - a[1]).slice(0, 5).filter(([p]) => !listed.has(p)).map(([part]): Guess => ({ part, name: data.partName(part), score: 0 }))]
    .map(g => {
      const p = data.canon(g.part), c = mine.get(p);
      return { g, z: W.score * g.score + (g.score ? W.listed : 0) + (c === undefined ? W.unlearned : W.own * Math.log(c + 0.003)) + W.color * Math.log(possible(p) + 0.05) };
    });
  const top = Math.max(...all.map(a => a.z)), sum = all.reduce((t, a) => t + Math.exp(a.z - top), W.other);
  return all.map(({ g, z }) => ({ ...g, score: Math.exp(z - top) / sum })).sort((a, b) => b.score - a.score).slice(0, 5);
}

/** Turns Brickognize's answer (BrickLink numbers) into ours (Rebrickable numbers), checked against our own recogniser. */
export function interpret(data: Data, answer: any, own: Own = null): Result {
  const items: any[] = Array.isArray(answer?.items) ? answer.items.filter((i: any) => typeof i?.id === 'string' && typeof i.score === 'number') : [];
  const seen = new Set<string>(); // several prints of one piece are one guess
  const said = items.sort((a, b) => b.score - a.score).map((i): Guess => ({
    part: data.partFromBrickLink(i.id), name: String(i.name ?? '').slice(0, 200), score: i.score,
    ...typeof i.img_url === 'string' && i.img_url.startsWith('https://') && { img: i.img_url },
  })).filter(g => !seen.has(data.canon(g.part)) && seen.add(data.canon(g.part))).slice(0, 5);
  if (!said.length || said[0].score < NOT_LEGO) return { part: '', color: -1, confidence: said[0]?.score ?? 0, guesses: said, status: 'not-lego' };
  const colors = Array.isArray(answer.colors) ? answer.colors : [], guesses = weigh(data, said, own, colors), top = guesses[0], { color, unsure } = pickColor(data, top.part, colors);
  const mirror = (g?: Guess) => g && data.partName(g.part).replace(/\b(Left|Right)\b/g, side => side === 'Left' ? 'Right' : 'Left');
  const twin = guesses.length > 1 && mirror(top) !== data.partName(top.part) && mirror(top) === data.partName(guesses[1].part); // left or right is for the owner to say
  const objects = Object.entries(own ?? {}).some(([n, c]) => c >= 0.9 && data.canon(data.partFromBrickLink(n)) !== data.canon(top.part)); // ours is sure it's something else
  return { part: top.part, color, confidence: top.score, guesses, status: top.score < SURE || unsure || twin || objects ? 'review' : 'ok' };
}

/** Two looks at one piece: scores are averaged, counting 0 for a name only one look gave. */
export function combine(data: Data, a: any, b: any, own: Own = null): Result {
  const each = (key: string, x: any): any[] => Array.isArray(x?.[key]) ? x[key].filter((i: any) => i && typeof i.score === 'number') : [];
  const mean = (key: string) => [...Map.groupBy([...each(key, a), ...each(key, b)], i => String(i.id)).values()].map(l => ({ ...l[0], score: l.reduce((t, i) => t + i.score, 0) / 2 }));
  return interpret(data, { items: mean('items'), colors: mean('colors') }, own);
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
            if (!first && answer && result.status !== 'ok') firstLook.set(id, answer); // still queued, so it comes round again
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
