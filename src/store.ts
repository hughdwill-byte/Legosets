/** The collection: kept in memory, saved in IndexedDB. Totals are always worked out from the sections. */
import type { Data } from './data.ts';
import { addOwned, type Candidate, type Owned } from './match.ts';
import type { Points } from './geometry.ts';

export type Status = 'queued' | 'ok' | 'review' | 'not-lego';
export interface Guess { part: string; name: string; score: number; img?: string }
export interface Piece {
  id: string; updatedAt: number; deleted?: boolean;
  outline: Points; // 0..1 of the picture; empty for typed-in pieces
  part: string; color: number; confidence: number; guesses: Guess[]; status: Status;
  usedBy: string | null; moved: boolean; cut?: boolean;
}
export interface Picture { file: string; width: number; height: number }
/** updatedAt covers the name, picture and deleted flag. Each piece has its own. */
export interface Section { id: string; name: string; createdAt: number; updatedAt: number; deleted: boolean; picture: Picture | null; pieces: Piece[] }
export interface Design { id: string; updatedAt: number; deleted: boolean; name: string; link: string; needs: [string, number, number][] }

export const sections = new Map<string, Section>();
export const designs = new Map<string, Design>();
export const newId = () => crypto.randomUUID().slice(0, 13);

// --- Merging: newest updatedAt wins, per piece. Used by sync and by backup import. ---

const newer = <T extends { updatedAt: number }>(a: T, b: T): T => {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b; // a tie must go the same way on every device
};
export function mergeSection(a: Section, b: Section): Section {
  const pieces = new Map(a.pieces.map(p => [p.id, p]));
  for (const p of b.pieces) { const mine = pieces.get(p.id); pieces.set(p.id, mine ? newer(mine, p) : p); }
  const { pieces: _a, ...metaA } = a, { pieces: _b, ...metaB } = b;
  return { ...newer(metaA, metaB), pieces: [...pieces.values()].sort((x, y) => x.id < y.id ? -1 : 1) };
}
export const mergeDesign = (a: Design, b: Design): Design => newer(a, b);

// --- Files from outside are untrusted: rebuild them field by field. ---

const str = (v: unknown, max = 300) => typeof v === 'string' ? v.slice(0, max) : '';
const num = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const list = (v: unknown): any[] => Array.isArray(v) ? v : [];
/** Clock time from another device. One in the future would win every merge, so hold it to now. */
const time = (v: unknown) => Math.min(num(v), Date.now());
const ID = /^[\w-]{1,64}$/;
export const safeLink = (v: unknown) => { const s = str(v, 2000); return /^https:\/\/[^\s]+$/i.test(s) && URL.canParse(s) ? s : ''; };

export function cleanSection(v: any): Section {
  if (!v || !ID.test(v.id)) throw new Error('Not a section file');
  const pic = v.picture;
  return {
    id: v.id, name: str(v.name) || 'Section', createdAt: num(v.createdAt), updatedAt: time(v.updatedAt), deleted: v.deleted === true,
    picture: pic && ID.test(pic.file) && num(pic.width) > 0 && num(pic.height) > 0 ? { file: pic.file, width: pic.width, height: pic.height } : null,
    pieces: list(v.pieces).filter(p => p && ID.test(p.id)).map((p): Piece => p.deleted === true ? tombstone(p.id, time(p.updatedAt)) : {
      id: p.id, updatedAt: time(p.updatedAt),
      outline: list(p.outline).slice(0, 100).filter(q => Array.isArray(q)).map(q => [num(q[0]), num(q[1])]),
      part: str(p.part, 40), color: num(p.color, -1), confidence: num(p.confidence),
      guesses: list(p.guesses).slice(0, 10).filter(g => g && typeof g === 'object').map(g => ({ part: str(g.part, 40), name: str(g.name), score: num(g.score), ...safeLink(g.img) && { img: safeLink(g.img) } })),
      status: ['queued', 'ok', 'review', 'not-lego'].includes(p.status) ? p.status : 'review',
      usedBy: str(p.usedBy, 80) || null, moved: p.moved === true, ...p.cut === true && { cut: true },
    }),
  };
}
export function cleanDesign(v: any): Design {
  if (!v || !ID.test(v.id)) throw new Error('Not a design file');
  return {
    id: v.id, updatedAt: time(v.updatedAt), deleted: v.deleted === true, name: str(v.name) || 'My design', link: safeLink(v.link),
    needs: list(v.needs).filter(n => Array.isArray(n) && str(n[0], 40) && num(n[2]) > 0).map(n => [str(n[0], 40), num(n[1], -1), Math.floor(num(n[2]))]),
  };
}
const tombstone = (id: string, updatedAt: number): Piece => ({
  id, updatedAt, deleted: true, outline: [], part: '', color: -1, confidence: 0, guesses: [], status: 'not-lego', usedBy: null, moved: false,
});

// --- IndexedDB ---

let db: Promise<IDBDatabase> | undefined;
const open = () => db ??= new Promise((ok, fail) => {
  const r = indexedDB.open('piece-finder', 1);
  r.onupgradeneeded = () => { for (const s of ['sections', 'designs', 'blobs', 'settings']) r.result.createObjectStore(s); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
type Store = 'sections' | 'designs' | 'blobs' | 'settings';
async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(store, mode), req = fn(tx.objectStore(store));
  return new Promise((ok, fail) => {
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => fail(tx.error ?? req.error);
  });
}
/** Pictures ("pic:"), piece crops waiting to be identified ("crop:") and design PDFs ("pdf:"). */
export const blobs = {
  get: (k: string) => run<Blob | undefined>('blobs', 'readonly', s => s.get(k)),
  put: (k: string, v: Blob) => run('blobs', 'readwrite', s => s.put(v, k)),
  del: (k: string) => run('blobs', 'readwrite', s => s.delete(k)),
};
export const settings = {
  get: <T>(k: string) => run<T | undefined>('settings', 'readonly', s => s.get(k)),
  put: (k: string, v: unknown) => run('settings', 'readwrite', s => s.put(v, k)),
};

const listeners = new Set<(local: boolean) => void>();
/** `local` is true for the owner's own change, false for one that arrived by sync. */
export const onChange = (fn: (local: boolean) => void) => { listeners.add(fn); return () => void listeners.delete(fn); };

export async function saveSection(s: Section, local = true) {
  sections.set(s.id, s);
  await run('sections', 'readwrite', st => st.put(s, s.id));
  listeners.forEach(f => f(local));
}
export async function saveDesign(d: Design, local = true) {
  designs.set(d.id, d);
  await run('designs', 'readwrite', st => st.put(d, d.id));
  listeners.forEach(f => f(local));
}
export async function loadAll() {
  for (const s of await run<Section[]>('sections', 'readonly', s => s.getAll())) sections.set(s.id, s);
  for (const d of await run<Design[]>('designs', 'readonly', s => s.getAll())) designs.set(d.id, d);
  void navigator.storage?.persist?.(); // ask the browser not to clear this under storage pressure
}

// --- Changes ---

export const liveSections = () => [...sections.values()].filter(s => !s.deleted).sort((a, b) => b.createdAt - a.createdAt);
export const liveDesigns = () => [...designs.values()].filter(d => !d.deleted);
export const livePieces = (s: Section) => s.pieces.filter(p => !p.deleted);
export const allPieces = () => liveSections().flatMap(s => livePieces(s).map(p => ({ s, p })));
export function findPiece(id: string) { for (const s of sections.values()) { const p = s.pieces.find(p => p.id === id); if (p && !p.deleted) return { s, p }; } }

/** A time later than the piece's last change, even if this device's clock is behind. */
export const stamp = (old = 0) => Math.max(Date.now(), old + 1);

export async function editPieces(changes: Map<string, Partial<Piece>>) {
  for (const s of sections.values()) {
    if (!s.pieces.some(p => changes.has(p.id))) continue;
    await saveSection({ ...s, pieces: s.pieces.map(p => changes.has(p.id) ? { ...p, ...changes.get(p.id), updatedAt: stamp(p.updatedAt) } : p) });
  }
  // Once the owner has checked a piece its crop is dead weight; the section picture still shows it.
  for (const [id, c] of changes) if (c.confidence === 1 || c.deleted) await blobs.del(`crop:${id}`);
}
export const editPiece = (id: string, change: Partial<Piece>) => editPieces(new Map([[id, change]]));

const forget = (pieces: Piece[]) => Promise.all(pieces.map(p => blobs.del(`crop:${p.id}`)));
export async function deleteSection(id: string) {
  const s = sections.get(id)!;
  await saveSection({ ...s, updatedAt: stamp(s.updatedAt), deleted: true, picture: null, pieces: [] });
  await forget(s.pieces);
  if (s.picture) await blobs.del(`pic:${s.picture.file}`);
}
/** Puts a new scan in a section. Whatever was there before is replaced. */
export async function fillSection(id: string, name: string, picture: Picture, blob: Blob, pieces: Piece[]) {
  const old = sections.get(id);
  await blobs.put(`pic:${picture.file}`, blob);
  await saveSection({
    id, name, createdAt: old?.createdAt ?? Date.now(), updatedAt: stamp(old?.updatedAt), deleted: false, picture,
    pieces: [...(old?.pieces ?? []).map(p => p.deleted ? p : tombstone(p.id, stamp(p.updatedAt))), ...pieces],
  });
  if (old) await forget(old.pieces);
  if (old?.picture && old.picture.file !== picture.file) await blobs.del(`pic:${old.picture.file}`);
}
export const typedPiece = (part: string, color: number): Piece => ({
  id: newId(), updatedAt: Date.now(), outline: [], part, color, confidence: 1, guesses: [], status: 'ok', usedBy: null, moved: false,
});
export async function addTyped(list: [string, number, number][]) {
  const s = sections.get('typed-in');
  const pieces = list.flatMap(([part, color, qty]) => Array.from({ length: qty }, () => typedPiece(part, color)));
  await saveSection({
    id: 'typed-in', name: 'Typed in', createdAt: s?.createdAt ?? Date.now(), picture: null, deleted: false,
    updatedAt: s && !s.deleted ? s.updatedAt : stamp(s?.updatedAt), pieces: [...s?.pieces ?? [], ...pieces],
  });
}

// --- What is owned ---

/** Identified pieces that count. Uncertain ones count as their best guess until corrected. */
export const isCounted = (data: Data, p: Piece) => !p.deleted && p.part !== '' && (p.status === 'ok' || p.status === 'review') && data.counts(p.part);

/** Pieces free to use, plus any already pulled for `forSet`. */
export function owned(data: Data, forSet?: string): Owned {
  const own: Owned = new Map();
  for (const { p } of allPieces()) if (isCounted(data, p) && (!p.usedBy || p.usedBy === forSet)) addOwned(own, data.partIndex(p.part), p.color);
  return own;
}
export const freePieces = (data: Data, skip: Set<string>): Candidate[] => allPieces()
  .filter(({ p }) => isCounted(data, p) && !p.usedBy && !skip.has(p.id))
  .map(({ s, p }) => ({ id: p.id, section: s.id, part: data.partIndex(p.part), color: p.color }));
