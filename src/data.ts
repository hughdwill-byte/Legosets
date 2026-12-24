/** The set data made by scripts/build-data.ts, plus lookups on it. */
export type Needs = number[]; // flat triples: part index, colour id, quantity. Sorted by part index.
export type RawColor = [id: number, name: string, rgb: string, brickLinkIds: number[]];
export type RawPart = [num: string, name: string, madeInColors: number[]];
export type RawSet = [num: string, name: string, year: number, theme: number, leftOut: number[], swapped: number, needs: Needs];
export interface RawData {
  date: string;
  translation: 'full' | 'basic';
  colors: RawColor[];
  categories: Record<string, string>;
  themes: string[];
  parts: RawPart[];
  excluded: string[];
  parent: Record<string, string>;
  brickLink: Record<string, string>; // only numbers that differ
  sets: RawSet[];
}

/** Colour ids that mean "unknown" and "any". */
export const isAnyColor = (c: number) => c === -1 || c === 9999;

export class Data {
  raw: RawData;
  index = new Map<string, number>();
  colors = new Map<number, RawColor>();
  private excluded: Set<string>;
  private parent: Map<string, string>;
  private brickLink: Map<string, string>;
  private brickLinkColors = new Map<number, number>();

  constructor(raw: RawData) {
    this.raw = raw;
    raw.parts.forEach((p, i) => this.index.set(p[0], i));
    this.excluded = new Set(raw.excluded);
    this.parent = new Map(Object.entries(raw.parent));
    this.brickLink = new Map(Object.entries(raw.brickLink));
    for (const c of raw.colors) {
      this.colors.set(c[0], c);
      for (const b of c[3]) if (!this.brickLinkColors.has(b)) this.brickLinkColors.set(b, c[0]);
    }
  }
  /** Printed pieces and mould variants become their plain parent. */
  canon(part: string): string {
    for (let i = 0; i < 9; i++) { // guards against loops in the data
      const up = this.parent.get(part);
      if (up === undefined) break;
      part = up;
    }
    return part;
  }
  /** False for minifigures, animals, Duplo, stickers and so on. */
  counts(part: string) { return !this.excluded.has(part) && !this.excluded.has(this.canon(part)); }
  /** Index of the plain part. Parts the data has never heard of get a new index. */
  partIndex(part: string): number {
    const p = this.canon(part);
    let i = this.index.get(p);
    if (i === undefined) {
      i = this.raw.parts.push([p, 'Unknown part', []]) - 1;
      this.index.set(p, i);
    }
    return i;
  }
  partName(part: string) { return this.raw.parts[this.index.get(this.canon(part)) ?? -1]?.[1] ?? 'Unknown part'; }
  colorName(c: number) { return isAnyColor(c) ? 'Any colour' : this.colors.get(c)?.[1] ?? `Colour ${c}`; }
  colorRgb(c: number) { const rgb = this.colors.get(c)?.[2]; return rgb && /^[0-9a-f]{6}$/i.test(rgb) ? `#${rgb}` : 'transparent'; }
  /** Colours a part was made in. Empty means we don't know. */
  madeIn(part: string): number[] { return this.raw.parts[this.index.get(this.canon(part)) ?? -1]?.[2] ?? []; }
  /**
   * Our number for a BrickLink one. Prints (87079pb0937), pieces with something fitted (60592c05, a window with its glass) and
   * other spellings (2476 for 2476a) that the set data lacks become the plain piece, or they'd never count towards a set.
   * One letter is never swapped for another: 6538a is ridged and 6538c is smooth.
   */
  partFromBrickLink(num: string): string {
    const n = this.brickLink.get(num) ?? num, plain = n.replace(/(old|p[a-z]{0,2}(?=\d)).*$/, ''), alone = plain.replace(/c\d+$/, ''), bare = alone.replace(/[a-z]$/, '');
    return [n, plain, alone, bare, ...alone === bare ? ['a', 'b', 'c', 'd'].map(l => bare + l) : []].find(p => this.index.has(this.canon(p)) || this.excluded.has(p)) ?? n;
  }
  colorFromBrickLink(id: number) { return this.brickLinkColors.get(id); }

  /** Search parts by name or number. Every word must appear. */
  searchParts(query: string, limit = 40): RawPart[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const exact = this.raw.parts[this.index.get(this.canon(query.trim())) ?? -1];
    const hits = exact ? [exact] : [];
    const found: RawPart[] = [];
    for (const p of this.raw.parts) {
      const text = `${p[0]} ${p[1]}`.toLowerCase();
      if (p !== exact && words.every(w => text.includes(w))) found.push(p);
    }
    // Common pieces come in more colours and have shorter names.
    found.sort((a, b) => b[2].length - a[2].length || a[1].length - b[1].length);
    return hits.concat(found).slice(0, limit);
  }
}

export async function loadData(): Promise<Data> {
  const res = await fetch('data/sets.json');
  if (!res.ok) throw new Error(`Set data: ${res.status}`);
  return new Data(await res.json());
}
