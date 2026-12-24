/** Collection, section, part search and Review pages. */
import { askAndRun } from './scan.ts';
import { checked, queue, waiting } from './identify.ts';
import { viewer, type Shape } from './picture.ts';
import { addTyped, allPieces, blobs, deleteSection, editPiece, editPieces, isCounted, livePieces, liveSections, saveSection, sections, stamp, type Guess, type Piece, type Section } from './store.ts';
import { app, attempt, blobUrl, colorSelect, confirmDialog, dialog, go, h, live, onLeave, pieceImage, swatch, toast } from './ui.ts';

export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function queueBar(): HTMLElement {
  const el = h('div', { 'aria-live': 'polite' });
  const draw = () => {
    const n = waiting().length;
    el.replaceChildren(...!n ? [] : [h('div', { class: 'banner' },
      queue.state === 'needs-ok' ? `${plural(n, 'piece')} waiting to be identified.` : queue.message || `Identifying: ${plural(n, 'piece')} to go, about ${plural(Math.ceil(n / 30), 'minute')}. You can keep browsing.`,
      queue.state === 'needs-ok' && h('button', { onclick: attempt(askAndRun) }, 'Identify now'))]);
  };
  draw();
  queue.listeners.add(draw);
  onLeave(() => queue.listeners.delete(draw));
  return el;
}

function thumb(s: Section) {
  const box = h('div', { class: 'thumb' });
  if (s.picture) void blobs.get(`pic:${s.picture.file}`).then(b => { if (b) box.append(h('img', { src: blobUrl(b), alt: '' })); });
  return box;
}

export function collectionPage(): HTMLElement {
  const results = h('div'), find = h('input', { type: 'search', placeholder: 'Part name or number', 'aria-label': 'Search your pieces', oninput: () => search() });
  const color = h('select', { 'aria-label': 'Filter by colour', onchange: () => search() });
  const search = () => {
    const data = app.data;
    if (!data) return;
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean), only = color.value === '' ? null : Number(color.value);
    const groups = new Map<string, { part: string; color: number; n: number }>(), colors = new Set<number>();
    for (const { p } of allPieces()) {
      if (!isCounted(data, p)) continue;
      colors.add(p.color);
      const part = data.canon(p.part), text = `${part} ${p.part} ${data.partName(part)}`.toLowerCase();
      if (only !== null && p.color !== only || !words.every(w => text.includes(w))) continue;
      const k = `${part}/${p.color}`, g = groups.get(k);
      if (g) g.n++; else groups.set(k, { part, color: p.color, n: 1 });
    }
    if (color.options.length !== colors.size + 1) {
      const was = color.value;
      color.replaceChildren(h('option', { value: '' }, 'All colours'), ...[...colors].map(c => [data.colorName(c), c] as const).sort().map(([n, c]) => h('option', { value: c }, n)));
      color.value = was;
    }
    if (!words.length && only === null) { results.replaceChildren(); return; }
    const list = [...groups.values()].sort((a, b) => b.n - a.n);
    results.replaceChildren(h('p', {}, plural(list.reduce((t, g) => t + g.n, 0), 'piece')), h('ul', { class: 'list' }, list.slice(0, 200).map(g => h('li', {},
      h('a', { class: 'item', href: `#/show/${encodeURIComponent(g.part)}/${g.color}` }, swatch(data, g.color), h('span', { class: 'grow' }, data.partName(g.part), h('small', {}, `${g.part}, ${data.colorName(g.color)}`)), h('b', {}, `${g.n}×`))))));
  };
  return h('div', {},
    live(() => {
      const list = liveSections(), all = allPieces(), data = app.data;
      search();
      const n = data ? all.filter(({ p }) => isCounted(data, p)).length : 0;
      return [
        h('h1', {}, plural(n, 'piece')),
        h('div', { class: 'buttons' }, h('a', { class: 'button main', href: '#/scan' }, 'New scan'), h('button', { onclick: attempt(typeIn) }, 'Type in')),
        list.length ? h('ul', { class: 'list' }, list.map(s => h('li', {}, h('a', { class: 'item', href: `#/section/${s.id}` }, thumb(s),
          h('span', { class: 'grow' }, s.name, h('small', {}, new Date(s.createdAt).toLocaleDateString())), h('b', {}, plural(livePieces(s).filter(p => p.status !== 'not-lego').length, 'piece'))))))
          : h('p', { class: 'empty' }, 'Nothing here yet. Spread some pieces on the floor and start a scan.'),
      ];
    }),
    h('section', {}, h('h2', {}, 'Find a part'), h('div', { class: 'row' }, find, color), results));
}

async function typeIn() {
  const data = app.data;
  if (!data) throw new Error('The set data hasn\'t loaded yet.');
  await dialog('Type in pieces', close => {
    let part = '', color = 4;
    const chosen = h('div'), qty = h('input', { type: 'number', min: '1', max: '999', value: '1', 'aria-label': 'How many' });
    const pick = (p: string) => { part = p; const made = data.madeIn(p); if (made.length && !made.includes(color)) color = made[0]; chosen.replaceChildren(h('p', {}, h('b', {}, data.partName(p)), ` (${p})`), h('div', { class: 'row' }, colorSelect(data, p, color, c => { color = c; }), qty)); };
    const set = h('input', { placeholder: 'Such as 10696', inputMode: 'numeric' });
    return [
      partSearch(pick), chosen,
      h('button', { class: 'main', onclick: attempt(async () => {
        const n = Number(qty.value);
        if (!part) throw new Error('Choose a part first.');
        if (!Number.isInteger(n) || n < 1 || n > 999) throw new Error('How many? 1 to 999.');
        await addTyped([[part, color, n]]);
        toast(`Added ${n} × ${data.partName(part)}.`);
      }) }, 'Add pieces'),
      h('h3', {}, 'Or add everything from a set you own'), h('div', { class: 'row' }, set, h('button', { onclick: attempt(async () => {
        const v = set.value.trim(), s = data.raw.sets.find(s => s[0] === v || s[0] === `${v}-1`);
        if (!s) throw new Error('No set with that number.');
        const list = Array.from({ length: s[6].length / 3 }, (_, i): [string, number, number] => [data.raw.parts[s[6][3 * i]][0], s[6][3 * i + 1], s[6][3 * i + 2]]);
        await addTyped(list);
        close(); toast(`Added the ${list.reduce((t, l) => t + l[2], 0)} pieces of ${s[1]}.`);
      }) }, 'Add set')),
    ];
  });
}

function partSearch(onpick: (part: string) => void, start = '') {
  const data = app.data!, out = h('ul', { class: 'list short' });
  const input = h('input', { type: 'search', value: start, placeholder: 'Search by name or number, such as brick 2 x 4', 'aria-label': 'Search parts', oninput: () => {
    out.replaceChildren(...data.searchParts(input.value, 20).map(p => h('li', {}, h('button', { class: 'item', onclick: () => { out.replaceChildren(); onpick(p[0]); } }, h('span', { class: 'grow' }, p[1], h('small', {}, p[0]))))));
  } });
  return h('div', {}, input, out);
}

/** Everything the owner can change about one piece. */
export function pieceEditor(s: Section, p: Piece, done: () => void): HTMLElement {
  const data = app.data;
  if (!data) return h('p', {}, 'The set data hasn\'t loaded yet.');
  let part = p.part, color = p.color;
  const colors = h('div'), title = h('p');
  const show = () => {
    title.replaceChildren(part ? h('b', {}, data.partName(part)) : 'Not identified', part && ` (${part})`);
    colors.replaceChildren(colorSelect(data, part, color, c => { color = c; }));
  };
  const choose = (n: string) => { part = n; show(); };
  const save = (change: Partial<Piece>) => attempt(async () => { await editPiece(p.id, change); done(); });
  const guess = (g: Guess) => h('button', { class: 'guess', onclick: () => choose(g.part) }, g.img ? h('img', { src: g.img, alt: '', loading: 'lazy' }) : '', h('span', {}, g.name || data.partName(g.part)), h('small', {}, `${g.part}, ${Math.round(g.score * 100)}%`));
  show();
  return h('div', { class: 'editor' }, h('div', { class: 'compare' }, pieceImage(s, p), h('div', { class: 'guesses' }, p.guesses.slice(0, 5).map(guess))),
    p.cut && h('p', { class: 'warn' }, 'This piece was cut off by the edge of the picture, so it wasn\'t sent to be identified.'),
    title, partSearch(choose), colors,
    h('div', { class: 'buttons' },
      h('button', { class: 'main', onclick: () => part ? save({ part, color, status: 'ok', confidence: 1, ...p.cut && { cut: false } })() : toast('Choose a part first.') }, 'This is right'),
      h('button', { onclick: save({ status: 'not-lego' }) }, 'Not LEGO'),
      h('button', { class: 'quiet', onclick: save({ deleted: true, outline: [], guesses: [], part: '', color: -1, usedBy: null, status: 'not-lego' }) }, 'Remove')));
}
export const editDialog = (s: Section, p: Piece) => dialog(`Piece in ${s.name}`, close => pieceEditor(s, p, () => close()));

export function sectionPage(id: string): HTMLElement {
  const s = sections.get(id);
  if (!s || s.deleted) return h('p', { class: 'empty' }, 'That section is gone.');
  const page = h('div'), picture = h('div');
  const tap = (pid: string) => { const p = sections.get(id)?.pieces.find(p => p.id === pid); if (p) void editDialog(sections.get(id)!, p); };
  void showPicture(picture, s, tap).then(v => {
    if (!v) return;
    const draw = () => v.show(livePieces(sections.get(id)!).map((p, i): Shape => ({ id: p.id, label: String(i + 1), outline: p.outline, kind: p.moved ? 'moved' : p.usedBy ? 'done' : p.status === 'ok' ? 'piece' : 'warn' })));
    draw();
    picture.append(live(() => { draw(); return ''; }));
  });
  page.append(live(() => {
    const now = sections.get(id)!, data = app.data;
    return [h('h1', {}, now.name), h('p', {}, `${plural(livePieces(now).length, 'piece')}, ${new Date(now.createdAt).toLocaleDateString()}`),
      h('div', { class: 'buttons' },
        now.picture && h('a', { class: 'button', href: `#/scan/${id}` }, 'Scan again'),
        h('button', { onclick: attempt(async () => {
          const name = await dialog<string>('Rename section', close => { const i = h('input', { value: now.name, maxLength: 80, 'aria-label': 'Name' }); return [i, h('button', { class: 'main', onclick: () => close(i.value.trim()) }, 'Save')]; });
          if (name) await saveSection({ ...sections.get(id)!, name, updatedAt: stamp(now.updatedAt) });
        }) }, 'Rename'),
        h('button', { class: 'quiet', onclick: attempt(async () => { if (await confirmDialog('Delete this section?', `“${now.name}” and its pieces will be removed from your collection, on every synced device.`, 'Delete')) { await deleteSection(id); go('#/collection'); } }) }, 'Delete')),
      h('ul', { class: 'list' }, livePieces(now).slice(0, 500).map((p, i) => h('li', {}, h('button', { class: 'item', onclick: () => tap(p.id) }, h('b', {}, i + 1), data && swatch(data, p.color), h('span', { class: 'grow' }, describe(p)))))),
      livePieces(now).length > 500 && h('p', { class: 'note' }, 'Showing the first 500. Use “Find a part” for the rest.')];
  }));
  page.firstElementChild!.after(picture);
  return page;
}
const describe = (p: Piece) => p.status === 'queued' ? 'Waiting to be identified' : p.status === 'not-lego' ? 'Probably not LEGO' : !p.part ? 'Needs a look'
  : app.data ? [app.data.partName(p.part), h('small', {}, `${p.part}, ${app.data.colorName(p.color)}${p.status === 'review' ? ', not certain' : ''}`)] : p.part;

export async function showPicture(into: HTMLElement, s: Section, onTap: (id: string) => void, dim = false) {
  if (!s.picture) return null;
  const b = await blobs.get(`pic:${s.picture.file}`);
  if (!b) { into.append(h('p', { class: 'note' }, 'The picture isn\'t on this device. Sync to fetch it.')); return null; }
  const v = viewer({ url: blobUrl(b), ...s.picture, dim, onTap });
  into.append(v.el);
  return v;
}

/** Every piece of one part and colour, highlighted where it was scanned. */
export function showPage(part: string, color: number): HTMLElement {
  const data = app.data;
  if (!data) return h('p', { class: 'empty' }, 'Loading the set data…');
  const mine = allPieces().filter(({ p }) => isCounted(data, p) && data.canon(p.part) === part && p.color === color);
  const page = h('div', {}, h('h1', {}, data.partName(part)), h('p', {}, swatch(data, color), ` ${data.colorName(color)}, ${mine.length} owned. Outlines are only right if the pieces haven't moved since the scan.`));
  for (const [s, list] of Map.groupBy(mine, m => m.s)) {
    const box = h('div', {}, h('h2', {}, s.name), h('p', {}, plural(list.length, 'piece')));
    page.append(box);
    void showPicture(box, s, id => { const m = list.find(m => m.p.id === id); if (m) void editDialog(m.s, m.p); }, true).then(v => v?.show(list.map(({ p }, i) => ({ id: p.id, label: String(i + 1), outline: p.outline, kind: p.moved ? 'moved' : p.usedBy ? 'done' : 'chosen' }))));
  }
  return page;
}

export const toReview = () => allPieces().filter(({ p }) => p.status === 'review').sort((a, b) => a.p.confidence - b.p.confidence);

/** How often the names have been right so far, measured on what the owner has checked. */
function score(): HTMLElement | false {
  const all = app.data ? checked(app.data) : [], right = all.filter(c => c.right).length;
  return all.length > 0 && h('p', {}, `Naming so far: ${right} of ${plural(all.length, 'checked piece')} had the right part name first time${all.length >= 50 ? ` (${(100 * right / all.length).toFixed(1)}%)` : '. Check 50 or more for a fair percentage'}.`);
}

/** Names the app was sure of but nobody has looked at, grouped so a whole group takes one glance. Checked pieces have confidence 1. */
function quickCheck(): HTMLElement | false {
  const data = app.data, todo = allPieces().filter(({ p }) => p.status === 'ok' && p.guesses.length && p.confidence < 1);
  if (!data || !todo.length) return false;
  const groups = [...Map.groupBy(todo, ({ p }) => `${p.part}/${p.color}`).values()].sort((a, b) => b.length - a.length);
  return h('section', {}, h('h2', {}, 'Quick check'), h('p', {}, `${plural(todo.length, 'piece')} named but not checked by you. Tap any picture that doesn't match its name, then confirm the rest.`),
    groups.slice(0, 20).map(all => {
      const list = all.slice(0, 24), { p } = list[0], img = p.guesses.find(g => g.part === p.part)?.img, name = data.partName(p.part);
      return h('div', { class: 'check' },
        h('div', { class: 'row' }, img ? h('img', { class: 'thumb', src: img, alt: 'Catalogue picture', loading: 'lazy' }) : '', h('span', { class: 'grow' }, name, h('small', {}, swatch(data, p.color), ` ${data.colorName(p.color)}`)),
          h('button', { 'aria-label': `Confirm ${plural(list.length, 'piece')}: ${name}`, onclick: attempt(async () => { await editPieces(new Map(list.map(({ p }) => [p.id, { confidence: 1 }]))); }) }, list.length === 1 ? 'Right' : `All ${list.length} right`)),
        h('div', { class: 'crops' }, list.map(({ s, p }) => h('button', { 'aria-label': `Change this ${name}`, onclick: () => editDialog(s, p) }, pieceImage(s, p, 'thumb')))));
    }), groups.length > 20 && h('p', { class: 'note' }, 'More appear as you confirm these.'));
}

export function reviewPage(): HTMLElement {
  const skipped = new Set<string>(), page = h('div'), editor = h('section'), rest = h('div');
  let showing = '';
  // Pieces keep arriving while the owner works, so the open editor is only replaced when its piece is dealt with.
  const draw = () => {
    const all = toReview(), next = all.find(({ p }) => p.id === showing) ?? all.find(({ p }) => !skipped.has(p.id));
    count.textContent = all.length ? `${plural(all.length, 'uncertain piece')}. Least certain first.` : '';
    if (next && next.p.id === showing) return;
    showing = next?.p.id ?? '';
    editor.replaceChildren(next ? pieceEditor(next.s, next.p, () => {}) : h('p', { class: 'empty' }, all.length ? 'You skipped the rest. Open this page again to see them.' : 'Nothing needs checking.'),
      next ? h('button', { class: 'quiet', onclick: () => { skipped.add(showing); showing = ''; draw(); } }, 'Skip') : '');
  };
  const count = h('p');
  rest.append(live(() => {
    draw();
    const not = allPieces().filter(({ p }) => p.status === 'not-lego'), sure = allPieces().filter(({ p }) => p.status === 'ok' && p.guesses.length).length;
    return [h('p', { class: 'note' }, `${plural(sure, 'piece')} identified with confidence. Open a section to change any of them.`), score(), quickCheck(),
      not.length > 0 && h('section', {}, h('h2', {}, 'Probably not LEGO'), h('ul', { class: 'list' }, not.slice(0, 100).map(({ s, p }) => h('li', {}, h('button', { class: 'item', onclick: () => editDialog(s, p) }, pieceImage(s, p, 'thumb'), h('span', { class: 'grow' }, `In ${s.name}`))))))];
  }));
  page.append(h('h1', {}, 'Review'), count, editor, rest);
  return page;
}
