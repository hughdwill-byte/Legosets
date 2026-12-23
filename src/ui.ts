/** Page helpers. Text is always inserted as text, never as HTML. */
import type { Data } from './data.ts';
import { blobs, onChange, type Piece, type Section } from './store.ts';

type Child = Node | string | number | false | null | undefined | Child[];
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class' || k.includes('-') || k === 'for' || k === 'role' || k === 'list') el.setAttribute(k, v);
    else if (k === 'style') Object.assign(el.style, v);
    else (el as any)[k] = v;
  }
  add(el, children);
  return el;
}
export function add(el: Node, children: Child[]) {
  for (const c of children) if (Array.isArray(c)) add(el, c); else if (c instanceof Node) el.appendChild(c); else if (c || c === 0) el.appendChild(document.createTextNode(String(c)));
}
export const svg = (tag: string, attrs: Record<string, string | number>, ...children: Node[]) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
};

export const app: { data: Data | null } = { data: null };

// Things to undo when leaving a page.
let cleanups: (() => void)[] = [];
export const onLeave = (fn: () => void) => void cleanups.push(fn);
export function leavePage() { const c = cleanups; cleanups = []; c.forEach(f => f()); }
export function blobUrl(b: Blob) { const u = URL.createObjectURL(b); onLeave(() => URL.revokeObjectURL(u)); return u; }

/** A part of the page that is redrawn whenever the collection changes. */
export function live(draw: () => Child): HTMLElement & { redraw(): void } {
  const el = h('div');
  let due = 0;
  const redraw = () => { due = 0; const y = scrollY; el.replaceChildren(); add(el, [draw()]); scrollTo(0, y); };
  redraw();
  onLeave(onChange(() => { due ||= requestAnimationFrame(redraw); }));
  return Object.assign(el, { redraw });
}
export const go = (hash: string) => { location.hash = hash; };

export function toast(text: string) {
  const el = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
}
/** Runs something the owner asked for, and says so if it goes wrong. */
export const attempt = (fn: () => unknown) => async () => { try { await fn(); } catch (e) { console.error(e); toast((e as Error).message || 'Something went wrong.'); } };

export function dialog<T>(title: string, build: (close: (v?: T) => void) => Child): Promise<T | undefined> {
  return new Promise(done => {
    let value: T | undefined;
    const el: HTMLDialogElement = h('dialog', { 'aria-label': title, onclose: () => { el.remove(); done(value); } });
    const close = (v?: T) => { value = v; el.close(); };
    add(el, [h('header', { class: 'row' }, h('h2', {}, title), h('button', { class: 'quiet', 'aria-label': 'Close', onclick: () => close() }, '✕')), build(close)]);
    document.body.append(el);
    el.showModal();
  });
}
export const confirmDialog = async (title: string, text: string, yes: string) => await dialog<boolean>(title, close => [
  h('p', {}, text), h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => close(true) }, yes), h('button', { onclick: () => close() }, 'Cancel'))]) ?? false;

export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise(ok => {
    const i = h('input', { type: 'file', accept, multiple, onchange: () => ok([...i.files ?? []]), oncancel: () => ok([]) });
    i.click();
  });
}
export function download(name: string, content: Blob) {
  const u = URL.createObjectURL(content);
  h('a', { href: u, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(u), 60_000);
}

export const swatch = (data: Data, color: number) => h('span', { class: 'swatch', style: { background: data.colorRgb(color) }, 'aria-hidden': 'true' });
export const colorSelect = (data: Data, part: string, value: number, onchange: (c: number) => void) => {
  const made = data.madeIn(part), all = [...data.colors.values()].sort((a, b) => a[1].localeCompare(b[1]));
  const options = (l: typeof all) => l.map(c => h('option', { value: c[0], selected: c[0] === value }, c[1]));
  const s = h('select', { 'aria-label': 'Colour', onchange: () => onchange(Number(s.value)) },
    !data.colors.has(value) && h('option', { value, selected: true }, 'Colour not known'),
    made.length ? [h('optgroup', { label: 'Made in' }, options(all.filter(c => made.includes(c[0])))), h('optgroup', { label: 'Other colours' }, options(all.filter(c => !made.includes(c[0]))))] : options(all));
  return s;
};

/** Scan pictures opened for this page, so many small pictures share one. */
const open = new Map<string, Promise<ImageBitmap>>();
/** The piece's crop, or the same area cut from the section picture. */
export function pieceImage(s: Section, p: Piece, cls = 'crop'): HTMLElement {
  const img = h('img', { class: cls, alt: 'The piece as scanned' });
  void (async () => {
    const crop = await blobs.get(`crop:${p.id}`);
    if (crop) { img.src = blobUrl(crop); return; }
    const pic = s.picture && p.outline.length ? await blobs.get(`pic:${s.picture.file}`) : undefined;
    if (!pic) { img.alt = 'No picture on this device'; return; }
    const file = s.picture!.file;
    if (!open.has(file)) { if (!open.size) onLeave(() => { open.forEach(b => void b.then(x => x.close(), () => {})); open.clear(); }); open.set(file, createImageBitmap(pic)); }
    const full = await open.get(file)!, xs = p.outline.map(q => q[0] * full.width), ys = p.outline.map(q => q[1] * full.height);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, hh = Math.max(...ys) - y, pad = 0.1 * Math.max(w, hh);
    const c = h('canvas', { width: Math.max(1, w + 2 * pad), height: Math.max(1, hh + 2 * pad) });
    c.getContext('2d')!.drawImage(full, pad - x, pad - y);
    c.toBlob(b => { if (b) img.src = blobUrl(b); }, 'image/jpeg');
  })();
  return img;
}
