/**
 * Runs the app's own piece finder on test-photos/ and prints found, missed and false extras per background.
 * A brick counts as found when a box overlaps it by at least half (IoU >= 0.5). Each box can match one brick.
 */
import { readFileSync } from 'node:fs';
import { iou, type Box } from '../src/geometry.ts';
import { openApp } from './browser.ts';

const truth: Record<string, { background: string; boxes: Box[] }> = JSON.parse(readFileSync('test-photos/truth.json', 'utf8'));
const names = Object.keys(truth), found: Record<string, Box[]> = {};
const { page, url, close } = await openApp();
await page.goto(url);
let engine = '';
const workers = await Promise.all([0, 1, 2].map(async i => { const p = i ? await page.context().newPage() : page; if (i) await p.goto(url); return p; }));
const start = Date.now();
await Promise.all(workers.map(async p => {
  for (let n; (n = names.shift());) {
    const r = await p.evaluate(async (path: string) => {
      const { vision } = await import(/* @vite-ignore */ '/src/vision.ts' as string);
      const img = await createImageBitmap(await (await fetch(path)).blob());
      const d = await vision('detect', { img, sweep: false });
      return { engine: d.engine, boxes: d.pieces.map((p: any) => p.box), shaped: d.pieces.filter((p: any) => p.outline.length > 4).length };
    }, `/test-photos/${n}`);
    engine = r.engine; found[n] = r.boxes;
  }
}));
await close();

console.log(`Finder: ${engine === 'model' ? 'trained detector' : 'simple stand-in'}, ${Object.keys(found).length} photos, ${((Date.now() - start) / 1000).toFixed(0)} s`);
let pass = true;
const table: Record<string, object> = {};
for (const bg of new Set(Object.values(truth).map(t => t.background))) {
  let bricks = 0, hit = 0, extra = 0;
  for (const [n, t] of Object.entries(truth)) {
    if (t.background !== bg) continue;
    const pairs = found[n].flatMap((f, i) => t.boxes.map((b, j) => ({ i, j, v: iou(f, b) }))).filter(p => p.v >= 0.5).sort((a, b) => b.v - a.v);
    const usedF = new Set<number>(), usedB = new Set<number>();
    for (const p of pairs) if (!usedF.has(p.i) && !usedB.has(p.j)) { usedF.add(p.i); usedB.add(p.j); }
    bricks += t.boxes.length; hit += usedB.size; extra += found[n].length - usedF.size;
  }
  const ok = hit / bricks >= 0.9 && extra <= bricks / 10;
  pass &&= ok;
  table[bg] = { bricks, found: `${(100 * hit / bricks).toFixed(0)}%`, missed: bricks - hit, 'false extras': extra, target: ok ? 'met' : 'NOT met' };
}
console.table(table);
console.log(pass ? 'Target met on every background.' : 'Target (90% found, at most 1 false extra per 10 bricks, on every background) NOT met.');
process.exitCode = pass ? 0 : 1;
