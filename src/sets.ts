/** Sets, set page, imported designs and Find pieces. */
import { plural, showPicture } from './collection.ts';
import { readPartsCsv, writePartsCsv } from './csv.ts';
import { isAnyColor, type Data, type Needs, type RawSet } from './data.ts';
import { choosePieces, completion, toNeeds, type Completion, type Pick } from './match.ts';
import type { Viewer } from './picture.ts';
import { allPieces, blobs, designs, editPiece, editPieces, findPiece, freePieces, isCounted, liveDesigns, newId, owned, safeLink, saveDesign, sections, stamp, type Design } from './store.ts';
import { app, attempt, confirmDialog, dialog, download, go, h, live, swatch, toast } from './ui.ts';

/** A LEGO set or an imported design. */
interface Kit { id: string; name: string; needs: Needs; set?: RawSet; design?: Design }
const PREFIX = 'design:';
const kitOfSet = (s: RawSet): Kit => ({ id: s[0], name: s[1], needs: s[6], set: s });
const kitOfDesign = (data: Data, d: Design): Kit => ({ id: PREFIX + d.id, name: d.name, needs: toNeeds(data, d.needs), design: d });
function findKit(data: Data, id: string): Kit | null {
  const d = id.startsWith(PREFIX) ? designs.get(id.slice(PREFIX.length)) : undefined;
  if (d) return d.deleted ? null : kitOfDesign(data, d);
  const s = data.raw.sets.find(s => s[0] === id);
  return s ? kitOfSet(s) : null;
}
const usedFor = (id: string) => allPieces().filter(({ p }) => p.usedBy === id);
/** Rounded down, so 100% always means every piece. */
const percent = (n: number, total: number) => total ? Math.floor(100 * n / total) : 0;
export const shareText = (c: Completion) => `${percent(c.exact, c.total)}% in the right colours, ${percent(c.shape, c.total)}% if you mix colours`;

// Kept while the app is open, so coming back from a set page shows the same list.
const filter = { ignoreColor: false, min: 100, size: '', theme: '', kind: '' };
const SIZES: Record<string, [string, number, number]> = { s: ['Under 100 pieces', 0, 99], m: ['100 to 499', 100, 499], l: ['500 to 999', 500, 999], x: ['1,000 or more', 1000, Infinity] };

export function rank(data: Data, f: typeof filter) {
  const own = owned(data), used = new Set(allPieces().map(({ p }) => p.usedBy).filter(Boolean));
  const kits = [...f.kind === 'official' ? [] : liveDesigns().map(d => kitOfDesign(data, d)), ...f.kind === 'mine' ? [] : data.raw.sets.map(kitOfSet)];
  const size = SIZES[f.size], scored: { kit: Kit; c: Completion }[] = [];
  for (const kit of kits) {
    if (f.theme && (!kit.set || data.raw.themes[kit.set[3]].split(' > ')[0] !== f.theme)) continue;
    const c = completion(used.has(kit.id) ? owned(data, kit.id) : own, kit.needs);
    if (!c.shape || size && (c.total < size[1] || c.total > size[2])) continue;
    scored.push({ kit, c });
  }
  const main = (c: Completion) => (f.ignoreColor ? c.shape : c.exact) / c.total, second = (c: Completion) => (f.ignoreColor ? c.exact : c.shape) / c.total;
  scored.sort((a, b) => main(b.c) - main(a.c) || second(b.c) - second(a.c) || b.c.total - a.c.total);
  const enough = scored.filter(s => main(s.c) * 100 >= f.min);
  return enough.length ? { list: enough, closest: false } : { list: scored.slice(0, 30), closest: true };
}

const setImage = (kit: Kit) => kit.set ? h('img', { class: 'thumb', loading: 'lazy', alt: '', src: `https://cdn.rebrickable.com/media/sets/${kit.set[0].toLowerCase()}.jpg`, onerror: (e: Event) => (e.target as HTMLElement).replaceWith(h('div', { class: 'thumb' })) }) : h('div', { class: 'thumb' });

export function setsPage(): HTMLElement {
  const data = app.data;
  if (!data) return h('p', { class: 'empty' }, 'Loading the set data…');
  let shown = 40;
  const results = live(() => {
    const { list, closest } = rank(data, filter);
    if (!list.length) return h('p', { class: 'empty' }, 'No sets share a piece with your collection yet. Scan some pieces, or change the filters.');
    return [h('p', { role: 'status' }, closest ? `Nothing reaches ${filter.min}% yet. These are the closest.` : `${plural(list.length, 'set')} at ${filter.min}%${filter.min < 100 ? ' or more' : ''}.`),
      h('ul', { class: 'list' }, list.slice(0, shown).map(({ kit, c }) => h('li', {}, h('a', { class: 'item', href: link('set', kit.id) }, setImage(kit),
        h('span', { class: 'grow' }, kit.name, h('small', {}, kit.set ? `${kit.set[0]}, ${kit.set[2]}, ${plural(c.total, 'piece')}` : `My design, ${plural(c.total, 'piece')}`), h('small', {}, shareText(c))))))),
      list.length > shown && h('button', { onclick: () => { shown += 40; results.redraw(); } }, 'Show more')];
  });
  const choose = (label: string, key: 'min' | 'size' | 'theme' | 'kind', options: [string | number, string][]) => {
    const s = h('select', { onchange: () => { (filter as any)[key] = key === 'min' ? Number(s.value) : s.value; shown = 40; results.redraw(); } }, options.map(([v, t]) => h('option', { value: v, selected: filter[key] === v }, t)));
    return h('label', {}, label, s);
  };
  const ignore: HTMLInputElement = h('input', { type: 'checkbox', checked: filter.ignoreColor, onchange: () => { filter.ignoreColor = ignore.checked; shown = 40; results.redraw(); } });
  const themes = [...new Set(data.raw.themes.map(t => t.split(' > ')[0]))].sort();
  return h('div', {}, h('h1', {}, 'Sets'),
    h('label', { class: 'switch' }, ignore, 'Ignore colour'),
    h('div', { class: 'filters' },
      choose('Complete', 'min', [100, 95, 90, 80, 70, 60, 50].map(n => [n, n === 100 ? '100%' : `${n}% or more`])),
      choose('Size', 'size', [['', 'Any size'], ...Object.entries(SIZES).map(([k, v]): [string, string] => [k, v[0]])]),
      choose('Theme', 'theme', [['', 'All themes'], ...themes.map((t): [string, string] => [t, t])]),
      choose('Show', 'kind', [['', 'Sets and my designs'], ['official', 'Official sets'], ['mine', 'My designs']])),
    results,
    h('section', {}, h('h2', {}, 'Unofficial designs'), h('div', { class: 'buttons' }, h('button', { onclick: attempt(addDesign) }, 'Add a design'), h('button', { onclick: attempt(exportDialog) }, 'Search on Rebrickable'))));
}
const link = (page: string, id: string) => `#/${page}/${encodeURIComponent(id)}`;

async function addDesign() {
  const data = app.data!;
  await dialog('Add a design', close => {
    const name = h('input', { maxLength: 120 }), url = h('input', { type: 'url', placeholder: 'https://' });
    let csv: File | undefined, pdf: File | undefined;
    const file = (label: string, accept: string, set: (f?: File) => void) => h('label', {}, label, h('input', { type: 'file', accept, onchange: (e: Event) => set((e.target as HTMLInputElement).files?.[0]) }));
    return [
      h('p', {}, 'On the design\'s Rebrickable page, open its parts list and choose Export, then Rebrickable CSV.'),
      h('label', {}, 'Name', name), file('Parts list (CSV)', '.csv,text/csv', f => { csv = f; }),
      h('label', {}, 'Link to the instructions', url), file('Or the instructions PDF. It stays on this device.', 'application/pdf', f => { pdf = f; }),
      h('button', { class: 'main', onclick: attempt(async () => {
        if (!name.value.trim() || !csv) throw new Error('Give it a name and a parts list.');
        const good = safeLink(url.value.trim());
        if (url.value.trim() && !good) throw new Error('The link should start with https://');
        const needs = readPartsCsv(await csv.text()), id = newId();
        if (!toNeeds(data, needs).length) throw new Error('None of those pieces count towards a build.');
        if (pdf) await blobs.put(`pdf:${id}`, pdf);
        await saveDesign({ id, updatedAt: Date.now(), deleted: false, name: name.value.trim(), link: good, needs });
        close(); go(link('set', PREFIX + id));
      }) }, 'Add design')];
  });
}

export function exportCsv(data: Data) {
  const count = new Map<string, [string, number, number]>();
  for (const { p } of allPieces()) if (isCounted(data, p) && !isAnyColor(p.color)) { const k = `${p.part}/${p.color}`, r = count.get(k); if (r) r[2]++; else count.set(k, [p.part, p.color, 1]); }
  download('my-pieces-rebrickable.csv', new Blob([writePartsCsv([...count.values()])], { type: 'text/csv' }));
}
async function exportDialog() {
  await dialog('Search on Rebrickable', () => [h('ol', {}, h('li', {}, 'Save your parts list: ', h('button', { onclick: () => exportCsv(app.data!) }, 'Export for Rebrickable')),
    h('li', {}, 'Sign in at rebrickable.com. Under My LEGO, make a new part list and import that file into it.'), h('li', {}, out('https://rebrickable.com/build/', 'Open the Build page'), ' and search with that list. Turn on MOCs to see fan designs.'), h('li', {}, 'Found one? Come back and use “Add a design”.'))]);
}
const out = (href: string, text: string, cls = '') => h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: cls }, text);

export function setPage(id: string): HTMLElement {
  const data = app.data, kit = data && findKit(data, id);
  if (!data) return h('p', { class: 'empty' }, 'Loading the set data…');
  if (!kit) return h('p', { class: 'empty' }, 'That set isn\'t in the data.');
  const { set, design } = kit;
  return live(() => {
    const own = owned(data, kit.id), c = completion(own, kit.needs), pulled = usedFor(kit.id).length, missing = [];
    for (let i = 0; i < kit.needs.length; i += 3) {
      const [part, color, need] = kit.needs.slice(i, i + 3), have = own.get(part);
      const any = [...have?.values() ?? []].reduce((a, b) => a + b, 0), exact = isAnyColor(color) ? any : (have?.get(color) ?? 0) + (have?.get(-1) ?? 0) + (have?.get(9999) ?? 0);
      if (exact < need) missing.push({ part: data.raw.parts[part], color, short: need - exact, other: any - exact });
    }
    return [
      set && h('img', { class: 'hero', alt: `Picture of ${kit.name}`, src: `https://cdn.rebrickable.com/media/sets/${set[0].toLowerCase()}.jpg`, onerror: (e: Event) => (e.target as HTMLElement).remove() }),
      h('h1', {}, kit.name), h('p', {}, set ? `${set[0]}, ${set[2]}, ${data.raw.themes[set[3]]}` : 'My design'),
      h('p', { class: 'share' }, shareText(c)), h('progress', { max: c.total, value: c.exact, 'aria-label': 'Pieces in the right colours' }), h('p', {}, `${c.exact} of ${c.total} pieces in the right colours, ${c.shape} in any colour.`),
      h('div', { class: 'buttons' }, h('a', { class: 'button main', href: link('find', kit.id) }, 'Find these pieces'),
        set && out(`https://www.lego.com/en-au/service/building-instructions/${encodeURIComponent(set[0].replace(/-\d+$/, ''))}`, 'Instructions', 'button'),
        set && out(`https://rebrickable.com/sets/${encodeURIComponent(set[0])}/`, 'Rebrickable page', 'button'),
        design?.link && out(design.link, 'Instructions', 'button'),
        design && h('button', { onclick: attempt(async () => {
          const b = await blobs.get(`pdf:${design.id}`);
          if (!b) throw new Error('No instructions PDF on this device.');
          const w = open(URL.createObjectURL(new Blob([b], { type: 'application/pdf' })), '_blank');
          if (!w) throw new Error('The browser blocked the new tab.');
        }) }, 'Instructions PDF')),
      set && h('p', { class: 'note' }, 'LEGO doesn\'t have instructions for every old set, and the app can\'t check beforehand. If the first link has nothing, try the Rebrickable page.'),
      pulled > 0 && h('div', { class: 'banner' }, `${plural(pulled, 'piece')} pulled for this set.`, h('button', { onclick: attempt(async () => {
        if (await confirmDialog('Put everything back?', 'The pieces become free for other sets. Their outlines will be marked “moved”, because the picture no longer shows where they are.', 'Put back')) await editPieces(new Map(usedFor(kit.id).map(({ p }) => [p.id, { usedBy: null, moved: true }])));
      }) }, 'Put everything back')),
      missing.length > 0 && h('section', {}, h('h2', {}, 'Missing'), h('ul', { class: 'list' }, missing.map(m => h('li', { class: 'item' }, swatch(data, m.color),
        h('span', { class: 'grow' }, m.part[1], h('small', {}, `${m.part[0]}, ${data.colorName(m.color)}`), m.other > 0 && h('small', {}, `You have ${m.other} in other colours`)), h('b', {}, `${m.short}×`))))),
      set && h('section', {}, h('h2', {}, 'Left out of the count'), h('p', {}, 'Minifigures and spare pieces are never counted.'),
        set[4].length > 0 && h('ul', {}, Array.from({ length: set[4].length / 2 }, (_, i) => h('li', {}, `${set[4][2 * i + 1]} × ${data.raw.categories[set[4][2 * i]] ?? 'Other'}`))),
        set[5] > 0 && h('p', {}, `${plural(set[5], 'printed or variant piece')} in the real set ${set[5] === 1 ? 'is' : 'are'} counted as the plain version, because a scan can't tell them apart reliably.`)),
      design && h('button', { class: 'quiet', onclick: attempt(async () => {
        if (!await confirmDialog('Delete this design?', `“${design.name}” will be removed on every synced device.`, 'Delete')) return;
        await editPieces(new Map(usedFor(kit.id).map(({ p }) => [p.id, { usedBy: null, moved: true }])));
        await blobs.del(`pdf:${design.id}`);
        await saveDesign({ ...design, deleted: true, needs: [], link: '', updatedAt: stamp(design.updatedAt) });
        go('#/sets');
      }) }, 'Delete design'),
    ];
  });
}

/** Pulls a kit's pieces: outlines them on each section's picture and ticks them off. */
export function findPage(id: string): HTMLElement {
  const data = app.data, kit = data && findKit(data, id), page = h('div');
  if (!data) return h('p', { class: 'empty' }, 'Loading the set data…');
  if (!kit) return h('p', { class: 'empty' }, 'That set isn\'t in the data.');
  const skipped = new Set<string>();
  // The plan is made once and then only patched, so numbers don't jump around while the owner is picking.
  let plan: Pick[] = [], at = 0;
  const makePlan = () => {
    const pulled = choosePieces(kit.needs, usedFor(kit.id).map(({ s, p }) => ({ id: p.id, section: s.id, part: data.partIndex(p.part), color: p.color })), true);
    plan = [...pulled, ...choosePieces(kit.needs, freePieces(data, skipped), filter.ignoreColor, tally(pulled))];
  };
  const tally = (picks: Pick[]) => { const m = new Map<number, number>(); for (const p of picks) m.set(p.need, (m.get(p.need) ?? 0) + 1); return m; };
  const isDone = (p: Pick) => findPiece(p.piece.id)?.p.usedBy === kit.id;
  const total = kit.needs.reduce((t, n, i) => i % 3 === 2 ? t + n : t, 0);

  const progress = h('p', { role: 'status', class: 'share' }), body = h('div');
  const tick = async (p: Pick) => { const done = isDone(p); await editPiece(p.piece.id, { usedBy: done ? null : kit.id }); update(); };
  const notThis = async (p: Pick) => {
    skipped.add(p.piece.id);
    await editPiece(p.piece.id, { usedBy: null, part: '', status: 'review', confidence: 0 });
    const i = plan.indexOf(p), others = plan.filter(x => x !== p), planned = new Set([...skipped, ...others.map(x => x.piece.id)]);
    const found = choosePieces(kit.needs, freePieces(data, planned), filter.ignoreColor, tally(others)).find(x => x.need === p.need);
    if (found) plan.splice(i, 1, found); else plan.splice(i, 1);
    toast(found ? found.piece.section === p.piece.section ? 'Here is the next match.' : `The next match is in “${sections.get(found.piece.section)?.name}”.` : 'No other piece matches. That one went to Review.');
    show();
  };

  let update = () => {};
  const groups = () => [...Map.groupBy(plan, p => p.piece.section)];
  function show() {
    const all = groups();
    at = Math.min(at, Math.max(0, all.length - 1));
    if (!all.length) { progress.textContent = ''; body.replaceChildren(h('p', { class: 'empty' }, filter.ignoreColor ? 'You have none of these pieces free.' : 'You have none of these pieces free in the right colours. Turn on “Use other colours too”.')); update = () => {}; return; }
    const [sid, picks] = all[at], s = sections.get(sid)!, picture = h('div'), rows = new Map<string, HTMLElement>();
    let view: Viewer | null = null, chosen = '';
    const choose = (pid: string) => { chosen = pid; rows.forEach((r, k) => r.classList.toggle('chosen', k === pid)); };
    const list = h('ul', { class: 'list' }, picks.map((p, i) => {
      const box: HTMLInputElement = h('input', { type: 'checkbox', 'aria-label': `Pulled number ${i + 1}`, onchange: attempt(() => tick(p)) });
      const row = h('li', { class: 'item' }, box, h('button', { class: 'plain grow', onclick: () => { choose(p.piece.id); view?.zoomTo(p.piece.id); } }, h('b', {}, `${i + 1} `), swatch(data!, p.piece.color), ` ${data!.raw.parts[p.piece.part][1]}`,
        h('small', {}, data!.colorName(p.piece.color), !p.rightColor && `, instead of ${data!.colorName(kit!.needs[p.need + 1])}`)),
        h('button', { class: 'quiet', onclick: attempt(() => notThis(p)) }, 'Not this one'));
      rows.set(p.piece.id, row);
      return row;
    }));
    update = () => {
      progress.textContent = `${plan.filter(isDone).length} of ${total} pulled${plan.length < total ? ` (${plan.length} available)` : ''}, section ${at + 1} of ${all.length}`;
      for (const p of picks) { const r = rows.get(p.piece.id)!, done = isDone(p); r.classList.toggle('done', done); (r.firstChild as HTMLInputElement).checked = done; }
      view?.show(picks.map((p, i) => { const f = findPiece(p.piece.id)?.p; return { id: p.piece.id, label: String(i + 1), outline: f?.outline ?? [], kind: isDone(p) ? 'done' : f?.moved ? 'moved' : 'chosen' }; }));
    };
    body.replaceChildren(h('h2', {}, s.name), picture, h('div', { class: 'buttons' },
      h('button', { disabled: at === 0, onclick: () => { at--; show(); } }, 'Previous section'), h('button', { disabled: at === all.length - 1, onclick: () => { at++; show(); } }, 'Next section')), list);
    if (!s.picture) picture.append(h('p', { class: 'note' }, 'These were typed in, so there is no picture of them.'));
    void showPicture(picture, s, pid => {
      choose(pid);
      rows.get(pid)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const p = picks.find(p => p.piece.id === pid);
      if (p) void attempt(() => tick(p))();
    }, true).then(v => { view = v; update(); if (chosen) v?.zoomTo(chosen); });
    update();
  }
  const colors: HTMLInputElement = h('input', { type: 'checkbox', checked: filter.ignoreColor, onchange: () => { filter.ignoreColor = colors.checked; makePlan(); show(); } });
  page.append(h('h1', {}, 'Find pieces'), h('p', {}, kit.name), h('p', { class: 'warn' }, 'The outlines are only right if the pieces haven\'t moved since the scan.'),
    h('label', { class: 'switch' }, colors, 'Use other colours too'), progress, body, h('p', {}, h('a', { href: link('set', id) }, 'Back to the set')));
  makePlan(); show();
  return page;
}
