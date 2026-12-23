/** Talks to the vision worker, which is only started when something needs it. */
import type { Api } from './vision.worker.ts';

let worker: Worker | undefined, next = 0;
const calls = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void; progress?: (p: number) => void }>();

function start() {
  const w = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    const c = calls.get(data.id);
    if (!c) return;
    if (data.progress !== undefined) return c.progress?.(data.progress);
    calls.delete(data.id);
    if (data.error !== undefined) c.fail(new Error(data.error)); else c.ok(data.result);
  };
  w.onerror = e => { calls.forEach(c => c.fail(new Error(e.message || 'The picture tools could not start.'))); calls.clear(); worker = undefined; };
  w.postMessage({ id: -1, method: 'setup', arg: { base: new URL('.', location.href).pathname } });
  return w;
}

type Arg<M extends keyof Api> = Parameters<Api[M]>[0];
export function vision<M extends keyof Api>(method: M, arg?: Arg<M>, progress?: (p: number) => void): Promise<Awaited<ReturnType<Api[M]>>> {
  worker ??= start();
  return new Promise((ok, fail) => {
    calls.set(++next, { ok, fail, progress });
    worker!.postMessage({ id: next, method, arg });
  });
}

/** Shrinks to 4096 pixels a side and at most 1.5 MB, which also drops the photo's location data. */
export async function toPicture(source: Blob): Promise<{ blob: Blob; img: ImageBitmap }> {
  const full = await createImageBitmap(source), s = Math.min(1, 4096 / Math.max(full.width, full.height));
  const c = document.createElement('canvas');
  c.width = Math.round(full.width * s); c.height = Math.round(full.height * s);
  c.getContext('2d')!.drawImage(full, 0, 0, c.width, c.height);
  full.close();
  let blob: Blob;
  for (let q = 0.9; ; q -= 0.12) {
    blob = await new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('This picture is too large for this device.')), 'image/jpeg', q));
    if (blob.size <= 1.5e6 || q < 0.3) break;
  }
  const img = await createImageBitmap(c);
  c.width = 0; // iPhones are slow to give canvas memory back
  return { blob, img };
}
