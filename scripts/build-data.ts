/**
 * Makes public/data/sets.json from Rebrickable's daily files. Same rules as reference/match.py.
 * With REBRICKABLE_KEY set, also builds the BrickLink number table; without it, uses a short built-in colour table.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parseCsv } from '../src/csv.ts';
import type { RawColor, RawData, RawPart, RawSet } from '../src/data.ts';

const EXCLUDED = new Set([4, 13, 17, 27, 28, 41, 42, 43, 48, 50, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65,
  66, 70, 71, 72, 73, 74, 75, 77, 78]); // see SPEC section 5
const MIN_SETS = 10_000;
const CACHE = '.cache', OUT = 'public/data/sets.json';
const NAMES = ['parts', 'sets', 'part_relationships', 'inventories', 'inventory_parts', 'colors', 'part_categories', 'themes', 'elements'];

/** Rebrickable colour id -> BrickLink colour id, for the common colours. Only used when there is no API key. */
const BASIC_COLORS: Record<number, number> = {
  0: 11, 1: 7, 2: 6, 3: 39, 4: 5, 5: 47, 6: 8, 7: 9, 8: 10, 9: 62, 10: 36, 14: 3, 15: 1, 19: 2, 22: 24, 25: 4, 26: 71, 27: 34, 28: 69,
  29: 104, 30: 157, 31: 154, 33: 14, 34: 20, 36: 17, 40: 13, 41: 15, 46: 19, 47: 12, 70: 88, 71: 86, 72: 85, 73: 42, 78: 90, 84: 150,
  85: 89, 92: 28, 148: 77, 179: 95, 182: 98, 191: 110, 212: 105, 226: 103, 272: 63, 288: 80, 297: 115, 308: 120, 320: 59, 321: 153,
  322: 156, 323: 152, 330: 155, 378: 48, 379: 55, 484: 68, 1050: 220,
};

/** BrickLink part number -> Rebrickable part number, for common parts whose numbers have nothing in common. Seen in Brickognize's answers. */
const BASIC_PARTS: Record<string, string> = { 4073: '6141', 30413: '43337', 553: '30367b', '6538c': '59443', 44: '32126', '4265c': '32123a' };

async function download(name: string) {
  const path = `${CACHE}/${name}.csv.gz`;
  if (existsSync(path)) return;
  const res = await fetch(`https://cdn.rebrickable.com/media/downloads/${name}.csv.gz`);
  if (!res.ok || !res.body) throw new Error(`${name}.csv.gz: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as any), createWriteStream(`${path}.part`));
  renameSync(`${path}.part`, path);
}
const rows = (name: string) => parseCsv(gunzipSync(readFileSync(`${CACHE}/${name}.csv.gz`)).toString('utf8'));

/** One page of the API, at about one request a second, waiting when told to. */
async function api(path: string, key: string): Promise<any> {
  for (let attempt = 0; attempt < 8; attempt++) {
    await new Promise(r => setTimeout(r, 1100));
    const res = await fetch(`https://rebrickable.com/api/v3/lego/${path}`, { headers: { Authorization: `key ${key}` } });
    if (res.ok) return res.json();
    if (res.status !== 429 && res.status < 500) throw new Error(`Rebrickable API: ${res.status}`);
    await new Promise(r => setTimeout(r, 1000 * Math.max(Number(res.headers.get('retry-after')) || 0, 5 * 2 ** attempt)));
  }
  throw new Error('Rebrickable API kept refusing. Stopping so the address is not banned.');
}
/** external_ids.BrickLink is a plain list for parts and { ext_ids: [...] } for colours. */
const brickLinkIds = (x: any): (string | number)[] => { const b = x?.external_ids?.BrickLink; return (Array.isArray(b) ? b : b?.ext_ids ?? []).filter((v: unknown) => v !== null); };

mkdirSync(CACHE, { recursive: true });
mkdirSync('public/data', { recursive: true });
await Promise.all(NAMES.map(download));

const category = new Map<string, number>(), partName = new Map<string, string>();
for (const p of rows('parts')) { category.set(p.part_num, Number(p.part_cat_id)); partName.set(p.part_num, p.name); }
const sets = new Map([...rows('sets')].map(s => [s.set_num, s]));
const parent = new Map<string, string>(); // P = print of, M = mould variant of
for (const r of rows('part_relationships')) if ('PM'.includes(r.rel_type)) parent.set(r.child_part_num, r.parent_part_num);
const canon = (p: string) => { for (let i = 0; i < 9 && parent.has(p); i++) p = parent.get(p)!; return p; };

const first = new Map<string, [id: string, version: number]>(); // lowest inventory version per set
for (const i of rows('inventories')) {
  const v = Number(i.version);
  if (sets.has(i.set_num) && !(v >= (first.get(i.set_num)?.[1] ?? Infinity))) first.set(i.set_num, [i.id, v]);
}
const setOf = new Map([...first].map(([s, [id]]) => [id, s]));

interface Tally { all: number; counted: number; swapped: number; left: Map<number, number>; needs: Map<string, number> }
const tallies = new Map<string, Tally>();
for (const r of rows('inventory_parts')) {
  const s = setOf.get(r.inventory_id);
  if (!s || r.is_spare.toLowerCase().startsWith('t')) continue;
  let t = tallies.get(s);
  if (!t) tallies.set(s, t = { all: 0, counted: 0, swapped: 0, left: new Map(), needs: new Map() });
  const q = Number(r.quantity), cat = category.get(r.part_num)!;
  t.all += q;
  if (EXCLUDED.has(cat)) { t.left.set(cat, (t.left.get(cat) ?? 0) + q); continue; }
  const c = canon(r.part_num), k = `${c}\t${r.color_id}`;
  t.counted += q;
  if (c !== r.part_num) t.swapped += q;
  t.needs.set(k, (t.needs.get(k) ?? 0) + q);
}
// Without the share rule, a set that is mostly excluded pieces looks falsely easy to build.
const eligible = [...tallies].filter(([, t]) => t.counted >= 20 && t.counted / t.all >= 0.5);
if (eligible.length < MIN_SETS) throw new Error(`Only ${eligible.length} eligible sets. The download looks bad, so nothing was changed.`);

const used = new Set(eligible.flatMap(([, t]) => [...t.needs.keys()].map(k => k.split('\t')[0])));
const made = new Map<string, Set<number>>();
const note = (p: string, c: number) => { p = canon(p); if (used.has(p) && c >= 0 && c !== 9999) (made.get(p) ?? made.set(p, new Set()).get(p)!).add(c); };
for (const e of rows('elements')) note(e.part_num, Number(e.color_id));
for (const [, t] of tallies) for (const k of t.needs.keys()) { const [p, c] = k.split('\t'); note(p, Number(c)); }
const parts: RawPart[] = [...used].sort().map(p => [p, partName.get(p) ?? p, [...made.get(p) ?? []]]);
const index = new Map(parts.map((p, i) => [p[0], i]));

const themeRows = new Map([...rows('themes')].map(t => [t.id, t]));
const themeName = (id: string): string => { const t = themeRows.get(id); return !t ? 'Other' : t.parent_id ? `${themeName(t.parent_id)} > ${t.name}` : t.name; };
const themes: string[] = [], themeIndex = new Map<string, number>();
const theme = (id: string) => themeIndex.get(id) ?? (themeIndex.set(id, themes.push(themeName(id)) - 1), themes.length - 1);

let colors: RawColor[] = [...rows('colors')].map(c => [Number(c.id), c.name, c.rgb, c.id in BASIC_COLORS ? [BASIC_COLORS[Number(c.id)]] : []]);
const brickLink: Record<string, string> = Object.fromEntries(Object.entries(BASIC_PARTS).filter(([, p]) => index.has(canon(p))));
const key = process.env.REBRICKABLE_KEY;
if (key) {
  const found = new Map<number, number[]>();
  for (const c of (await api('colors/?page_size=1000', key)).results) found.set(c.id, brickLinkIds(c).map(Number));
  if (!found.get(4)?.includes(5)) throw new Error('Rebrickable colour records changed shape: Red should be BrickLink 5.');
  colors = colors.map(c => [c[0], c[1], c[2], found.get(c[0]) ?? []]);
  const nums = [...used];
  for (let i = 0; i < nums.length; i += 100) {
    const { results } = await api(`parts/?part_nums=${encodeURIComponent(nums.slice(i, i + 100).join(','))}&inc_part_details=1&page_size=100`, key);
    for (const p of results) for (const b of brickLinkIds(p)) if (String(b) !== p.part_num && !index.has(String(b))) brickLink[b] ??= p.part_num;
  }
  if (!Object.keys(brickLink).length) throw new Error('Rebrickable part records changed shape: no BrickLink numbers found.');
} else console.warn('No REBRICKABLE_KEY: using the short colour table and no part-number table.');

const data: RawData = {
  date: new Date().toISOString().slice(0, 10), translation: key ? 'full' : 'basic', colors, themes, parts, brickLink,
  categories: Object.fromEntries([...rows('part_categories')].map(c => [c.id, c.name])),
  excluded: [...category].filter(([p, c]) => EXCLUDED.has(c) && !(parent.has(p) && EXCLUDED.has(category.get(canon(p)) ?? 0))).map(([p]) => p),
  parent: Object.fromEntries([...parent.keys()].map(p => [p, canon(p)])),
  sets: eligible.map(([num, t]): RawSet => {
    const s = sets.get(num)!;
    const needs = [...t.needs].map(([k, q]) => { const [p, c] = k.split('\t'); return [index.get(p)!, Number(c), q]; }).sort((a, b) => a[0] - b[0]);
    return [num, s.name, Number(s.year), theme(s.theme_id), [...t.left].flat(), t.swapped, needs.flat()];
  }),
};
const text = JSON.stringify(data);
writeFileSync(OUT, text);
console.log(`${data.sets.length} eligible sets, ${parts.length} parts, ${(text.length / 1e6).toFixed(1)} MB, ${(gzipSync(text).length / 1e6).toFixed(1)} MB compressed`);
