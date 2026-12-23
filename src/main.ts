import './style.css';
import { collectionPage, plural, queueBar, reviewPage, sectionPage, showPage, toReview } from './collection.ts';
import { loadData } from './data.ts';
import { runQueue } from './identify.ts';
import { scanPage } from './scan.ts';
import { exportCsv, findPage, setPage, setsPage } from './sets.ts';
import { blobs, cleanDesign, cleanSection, designs, loadAll, mergeDesign, mergeSection, onChange, saveDesign, saveSection, sections, settings } from './store.ts';
import { GitHub, syncNow, syncSoon, syncState, type SyncConfig } from './sync.ts';
import { app, attempt, confirmDialog, download, h, leavePage, onLeave, pickFiles, toast } from './ui.ts';

const main = document.getElementById('app')!, tabs = document.getElementById('tabs')!;
const pages: Record<string, (...args: string[]) => HTMLElement> = {
  collection: () => h('div', {}, queueBar(), collectionPage()), scan: id => scanPage(id), review: reviewPage, sets: setsPage, settings: settingsPage,
  section: sectionPage, show: (part, color) => showPage(part, Number(color)), set: setPage, find: findPage,
};
const PARENT: Record<string, string> = { section: 'collection', show: 'collection', set: 'sets', find: 'sets' };
const current = () => location.hash.slice(2).split('/').map(decodeURIComponent);

let shown = '';
function render() {
  const [name = 'collection', ...args] = current(), page = pages[name] ? name : 'collection';
  leavePage();
  document.querySelectorAll('dialog').forEach(d => d.close());
  main.replaceChildren(pages[page](...args));
  if (shown !== location.hash) { scrollTo(0, 0); if (shown) main.focus({ preventScroll: true }); }
  shown = location.hash;
  drawTabs();
}
function drawTabs() {
  const page = current()[0] || 'collection', n = toReview().length;
  tabs.replaceChildren(...([['collection', 'Collection'], ['scan', 'Scan'], ['review', n ? `Review (${n})` : 'Review'], ['sets', 'Sets'], ['settings', 'Settings']] as const)
    .map(([k, t]) => h('a', { href: `#/${k}`, 'aria-current': (PARENT[page] ?? page) === k ? 'page' : undefined }, t)));
}

function settingsPage(): HTMLElement {
  const repo = h('input', { placeholder: 'yourname/lego-data', autocapitalize: 'off', spellcheck: false }), token = h('input', { type: 'password', autocomplete: 'off' }), status = h('p', { role: 'status' });
  void settings.get<SyncConfig>('sync').then(c => { if (c) { repo.value = c.repo; token.placeholder = 'Saved on this device'; } });
  const tell = () => { status.textContent = syncState.message; };
  syncState.listeners.add(tell); onLeave(() => syncState.listeners.delete(tell)); tell();
  const out = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  return h('div', {}, h('h1', {}, 'Settings'),
    h('section', {}, h('h2', {}, 'Sync'), h('p', {}, 'Keeps your phone and computer the same, through your own private GitHub repository. The access key stays on this device and is only sent to GitHub.'),
      h('label', {}, 'Private repository', repo), h('label', {}, 'Access key', token), status,
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: attempt(async () => {
        const old = await settings.get<SyncConfig>('sync'), c = { repo: repo.value.trim(), token: token.value.trim() || old?.token || '' };
        if (!c.token) throw new Error('Paste your access key first.');
        await new GitHub(c).check();
        await settings.put('sync', c);
        token.value = ''; token.placeholder = 'Saved on this device';
        await syncNow();
      }) }, 'Save and sync now'), h('button', { onclick: attempt(async () => { await settings.put('sync', undefined); repo.value = ''; token.placeholder = ''; toast('Sync is off. The key is gone from this device.'); }) }, 'Turn off'))),
    h('section', {}, h('h2', {}, 'Backup'), h('p', {}, 'One file with your collection, designs and scan pictures. Instruction PDFs and the access key are not in it.'),
      h('div', { class: 'buttons' }, h('button', { onclick: attempt(backup) }, 'Save a backup'), h('button', { onclick: attempt(restore) }, 'Load a backup'), h('button', { onclick: attempt(() => { if (!app.data) throw new Error('The set data hasn\'t loaded yet.'); exportCsv(app.data); }) }, 'Export for Rebrickable'))),
    h('section', {}, h('h2', {}, 'About'),
      app.data ? [h('p', {}, `Set data from ${app.data.raw.date}, ${app.data.raw.sets.length.toLocaleString()} sets. It should renew every week. If this date is more than a few weeks old, the weekly update has paused: open the project on GitHub, then Actions, and turn it back on.`),
        app.data.raw.translation === 'basic' && h('p', { class: 'warn' }, 'This data was built without a Rebrickable key, so rarer colours and some part numbers from Brickognize can\'t be translated.')] : h('p', { class: 'warn' }, 'The set data hasn\'t loaded.'),
      h('p', {}, 'Pieces are identified by ', out('https://brickognize.com/', 'Brickognize'), ', checked by a small recogniser of our own. Sets, parts and pictures come from ', out('https://rebrickable.com/', 'Rebrickable'), '.'),
      h('p', {}, 'The piece finder is trained on ', out('https://doi.org/10.34808/anq4-rn44', 'Tagged images with LEGO bricks'), ' by K. Zawora, S. Zaraziński, B. Śledź and B. Łobacz, ', out('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'), '. Our own part recogniser is trained on three more collections from Gdańsk University of Technology, all CC BY 4.0: ', out('https://doi.org/10.34808/rcza-jy08', 'photos and renders'), ', ', out('https://doi.org/10.34808/dmx2-p304', 'tagged photos'), ' and ', out('https://doi.org/10.34808/xfgk-6f77', 'conveyor belt renders'), '. The simple finder is from ', out('https://github.com/NazarLysyi/brickscope', 'brickscope'), ' (MIT).'),
      h('p', {}, 'LEGO is a trademark of the LEGO Group, which does not sponsor, authorise or endorse this app.')));
}

const dataUrl = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => no(r.error); r.readAsDataURL(b); });
async function backup() {
  const pictures: Record<string, string> = {};
  for (const s of sections.values()) if (s.picture) { const b = await blobs.get(`pic:${s.picture.file}`); if (b) pictures[s.picture.file] = (await dataUrl(b)).split(',')[1]; }
  download(`piece-finder-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify({ app: 'piece-finder', sections: [...sections.values()], designs: [...designs.values()], pictures })], { type: 'application/json' }));
}
async function restore() {
  const [f] = await pickFiles('application/json,.json');
  if (!f) return;
  let v: any;
  try { v = JSON.parse(await f.text()); } catch { /* reported below */ }
  if (v?.app !== 'piece-finder' || !Array.isArray(v.sections) || !Array.isArray(v.designs)) throw new Error('That isn\'t a backup from this app.');
  const ss = v.sections.map(cleanSection), ds = v.designs.map(cleanDesign); // check everything before changing anything
  if (!await confirmDialog('Load this backup?', `It has ${plural(ss.length, 'section')} and ${plural(ds.length, 'design')}. They are combined with what is here, and the newest version of each piece is kept. Anything you deleted since stays deleted.`, 'Load')) return;
  for (const s of ss) {
    const data = s.picture && v.pictures?.[s.picture.file];
    if (typeof data === 'string') await blobs.put(`pic:${s.picture.file}`, new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/jpeg' }));
    const mine = sections.get(s.id);
    await saveSection(mine ? mergeSection(mine, s) : s);
  }
  for (const d of ds) { const mine = designs.get(d.id); await saveDesign(mine ? mergeDesign(mine, d) : d); }
  toast('Backup loaded.');
}

await loadAll();
addEventListener('hashchange', render);
render();
onChange(local => { drawTabs(); if (local) syncSoon(); });
const wake = () => { void syncNow(); if (app.data) void runQueue(app.data); };
addEventListener('online', wake);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
try { app.data = await loadData(); if (!['scan', 'settings'].includes(current()[0])) render(); } catch (e) { console.error(e); toast('The set data didn\'t load. Check the connection and open the app again.'); }
wake();
if (import.meta.env.PROD) void navigator.serviceWorker?.register('./sw.js');
