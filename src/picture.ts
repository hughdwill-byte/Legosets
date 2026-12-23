/** A zoomable picture with numbered outlines. Used for checking a scan, browsing a section and finding pieces. */
import { h, svg } from './ui.ts';
import { boundsOf, type Box, type Points } from './geometry.ts';

export interface Shape { id: string; outline: Points; label: string; kind: 'piece' | 'warn' | 'chosen' | 'done' | 'moved' } // outline is 0..1
export interface Viewer { el: HTMLElement; show(shapes: Shape[]): void; zoomTo(id: string): void; drawing(on: boolean): void }

export function viewer(o: { url: string; width: number; height: number; dim?: boolean; onTap?: (id: string) => void; onBox?: (b: Box) => void }): Viewer {
  const { width: W, height: H } = o, art = svg('g', {}), sketch = svg('rect', { class: 'sketch', width: 0, height: 0 });
  const root = svg('svg', { class: 'picture', role: 'img', 'aria-label': 'Scan picture with numbered pieces. The same pieces are in the list.' },
    svg('image', { href: o.url, width: W, height: H }), art, sketch) as SVGSVGElement;
  root.style.aspectRatio = `${W} / ${H}`;
  let shapes: Shape[] = [], view = { x: 0, y: 0, k: 1 }, draw = false; // k = zoom; the view is W/k by H/k
  let marks: { el: Element; x: number; y: number }[] = [];

  const unit = () => W / view.k / (root.clientWidth || 400); // picture pixels per screen pixel
  const place = () => {
    view.k = Math.min(20, Math.max(1, view.k));
    view.x = Math.min(W - W / view.k, Math.max(0, view.x)); view.y = Math.min(H - H / view.k, Math.max(0, view.y));
    root.setAttribute('viewBox', `${view.x} ${view.y} ${W / view.k} ${H / view.k}`);
    const u = unit();
    for (const m of marks) m.el.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${u})`);
  };
  const zoom = (factor: number, cx = view.x + W / view.k / 2, cy = view.y + H / view.k / 2) => {
    const before = view.k;
    view.k = Math.min(20, Math.max(1, view.k * factor));
    const r = before / view.k;
    view.x = cx - (cx - view.x) * r; view.y = cy - (cy - view.y) * r;
    place();
  };
  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = root.getBoundingClientRect();
    return [view.x + (e.clientX - r.left) / r.width * W / view.k, view.y + (e.clientY - r.top) / r.height * H / view.k];
  };

  const down = new Map<number, { x: number; y: number }>();
  let travelled = 0, from: [number, number] = [0, 0];
  root.addEventListener('pointerdown', e => {
    root.setPointerCapture(e.pointerId);
    if (!down.size) { travelled = 0; from = at(e); }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  root.addEventListener('pointermove', e => {
    const p = down.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, u = unit();
    travelled += Math.hypot(dx, dy);
    if (down.size === 2) {
      const other = [...down].find(([id]) => id !== e.pointerId)![1];
      const was = Math.hypot(p.x - other.x, p.y - other.y), is = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      zoom(is / (was || 1), ...at({ clientX: other.x, clientY: other.y }));
      travelled += 99;
    } else if (draw) {
      const [x, y] = at(e);
      for (const [k, v] of Object.entries({ x: Math.min(x, from[0]), y: Math.min(y, from[1]), width: Math.abs(x - from[0]), height: Math.abs(y - from[1]) })) sketch.setAttribute(k, String(v));
    } else { view.x -= dx * u; view.y -= dy * u; place(); }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  const up = (e: PointerEvent) => {
    if (!down.delete(e.pointerId) || down.size) return;
    sketch.setAttribute('width', '0');
    if (e.type === 'pointercancel') return;
    const [x, y] = at(e);
    if (draw) {
      const clip = (v: number, max: number) => Math.min(max, Math.max(0, v));
      const b: Box = [clip(Math.min(x, from[0]), W), clip(Math.min(y, from[1]), H), clip(Math.max(x, from[0]), W), clip(Math.max(y, from[1]), H)];
      if (b[2] - b[0] > 8 * unit() && b[3] - b[1] > 8 * unit()) o.onBox?.(b);
    } else if (travelled < 10 && o.onTap) {
      // Small pieces are hard to hit, so allow a finger's width around them. The nearest centre wins.
      const slack = 14 * unit();
      const hit = shapes.map(s => ({ s, b: boundsOf(s.outline) })).filter(({ b }) => x > b[0] * W - slack && x < b[2] * W + slack && y > b[1] * H - slack && y < b[3] * H + slack)
        .sort((a, c) => Math.hypot((a.b[0] + a.b[2]) / 2 * W - x, (a.b[1] + a.b[3]) / 2 * H - y) - Math.hypot((c.b[0] + c.b[2]) / 2 * W - x, (c.b[1] + c.b[3]) / 2 * H - y))[0];
      if (hit) o.onTap(hit.s.id);
    }
  };
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY / 400), ...at(e)); }, { passive: false });
  new ResizeObserver(place).observe(root);

  const path = (s: Shape) => 'M' + s.outline.map(([x, y]) => `${(x * W).toFixed(1)} ${(y * H).toFixed(1)}`).join('L') + 'Z';
  const button = (label: string, text: string, fn: () => void) => h('button', { class: 'quiet', 'aria-label': label, onclick: fn }, text);
  return {
    el: h('div', { class: 'viewer' }, root as unknown as Node, h('div', { class: 'zoom' }, button('Zoom in', '+', () => zoom(1.6)), button('Zoom out', '−', () => zoom(1 / 1.6)))),
    show(next) {
      shapes = next.filter(s => s.outline.length > 2);
      art.replaceChildren(); marks = [];
      if (o.dim) art.append(svg('path', { class: 'dim', 'fill-rule': 'evenodd', d: `M0 0H${W}V${H}H0Z` + shapes.filter(s => s.kind !== 'done').map(path).join('') }));
      for (const s of shapes) art.append(svg('path', { class: 'casing', d: path(s) }), svg('path', { class: `outline ${s.kind}`, d: path(s) }));
      for (const s of shapes) {
        const b = boundsOf(s.outline), t = svg('text', { 'text-anchor': 'middle', dy: '0.35em' });
        t.textContent = s.kind === 'done' ? '✓' : s.kind === 'moved' ? `${s.label} moved` : s.label;
        const w = Math.max(18, 8 * t.textContent.length + 6);
        const el = svg('g', { class: `mark ${s.kind}` }, svg('rect', { x: -w / 2, y: -9, width: w, height: 18, rx: 9 }), t);
        marks.push({ el, x: (b[0] + b[2]) / 2 * W, y: b[1] * H });
        art.append(el);
      }
      place();
    },
    zoomTo(id) {
      const s = shapes.find(s => s.id === id);
      if (!s) return;
      const b = boundsOf(s.outline), k = Math.min(20, Math.max(1, 0.25 / Math.max(b[2] - b[0], b[3] - b[1], 0.02)));
      view = { k, x: (b[0] + b[2]) / 2 * W - W / k / 2, y: (b[1] + b[3]) / 2 * H - H / k / 2 };
      place();
      root.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    drawing(on) { draw = on; root.classList.toggle('drawing', on); },
  };
}
