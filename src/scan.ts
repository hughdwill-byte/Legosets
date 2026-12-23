/** The Scan tab: photos and the live sweep, then checking the outlines before identifying. */
import { boundsOf, compose, IDENTITY, type Box, type Pose } from './geometry.ts';
import { runQueue, waiting } from './identify.ts';
import { viewer } from './picture.ts';
import { blobs, fillSection, newId, sections, settings, stamp, type Piece } from './store.ts';
import { app, attempt, blobUrl, confirmDialog, go, h, onLeave, pickFiles, svg, toast } from './ui.ts';
import { toPicture, vision } from './vision.ts';
import type { FoundPiece, Joined } from './vision.worker.ts';

export function scanPage(replaceId?: string): HTMLElement {
  const old = replaceId ? sections.get(replaceId) : undefined, page = h('div');
  const photos = async (files: File[]) => {
    let scanned = 0;
    for (const [i, f] of files.entries()) {
      try { await checkScan(page, f, { id: i ? undefined : old?.id, name: i ? undefined : old?.name, of: files.length > 1 ? `Photo ${i + 1} of ${files.length}` : '' }); scanned++; }
      catch (e) { console.error(e); toast(`“${f.name}” couldn't be scanned. It may be damaged, or not a picture.`); }
    }
    if (scanned) go('#/collection'); else if (files.length) page.replaceWith(scanPage(replaceId));
  };
  page.append(
    h('h1', {}, old ? `Scan “${old.name}” again` : 'New scan'),
    old && h('p', { class: 'note' }, 'The new scan replaces everything in this section.') || '',
    h('div', { class: 'stack' },
      h('button', { class: 'main big', onclick: attempt(() => sweep(page, old)) }, 'Sweep the floor', h('small', {}, 'Move the phone slowly over about a square metre')),
      h('label', { class: 'button big' }, 'Take photo', h('small', {}, 'One photo of a small area'),
        h('input', { type: 'file', accept: 'image/*', class: 'hidden', capture: 'environment', onchange: (e: Event) => attempt(() => photos([...(e.target as HTMLInputElement).files!]))() })),
      h('button', { class: 'big', onclick: attempt(async () => photos(await pickFiles('image/*', !old))) }, 'Choose photos', h('small', {}, 'Each photo becomes its own section, so they must not overlap'))),
    h('p', { class: 'note' }, 'Loose pieces only, spread out so each one is visible. Put white and clear pieces on something darker, and black ones on something paler. Leave them where they are until you have finished picking.'));
  return page;
}

/** Finds the pieces, lets the owner correct the outlines, then saves the section and queues its pieces. */
async function checkScan(page: HTMLElement, source: Blob, o: { id?: string; name?: string; of?: string; joined?: Joined }): Promise<void> {
  const bar = h('progress', { max: 1 });
  page.replaceChildren(h('h1', {}, 'Looking for pieces'), h('p', {}, o.of || 'This can take a minute.'), bar);
  const { blob, img } = await toPicture(source), { width, height } = img;
  const scale = o.joined ? width / o.joined.width : 1; // only differs if the picture had to shrink
  const joined = o.joined?.toPicture.map(([i, p]): [number, Pose] => [i, compose([scale, 0, 0, 0], p)]);
  const { engine, pieces: found } = await vision('detect', { img, joined }, p => { bar.value = p; });
  let pieces = found.map(f => ({ ...f, id: newId() })), drawing = false;

  const view = viewer({
    url: blobUrl(blob), width, height,
    onTap: id => { pieces = pieces.filter(p => p.id !== id); show(); },
    onBox: attempt2(async (box: Box) => {
      pieces.push({ id: newId(), box, outline: await vision('outline', { img, box }), cut: false, crowded: false });
      show();
    }),
  });
  const count = h('p', { role: 'status' }), warn = h('p', { class: 'warn' });
  const show = () => {
    view.show(pieces.map((p, i) => ({ id: p.id, label: String(i + 1), kind: p.cut || p.crowded ? 'warn' : 'piece', outline: p.outline.map(([x, y]) => [x / width, y / height]) })));
    count.textContent = `${pieces.length} pieces found. Tap an outline to remove it.`;
    const cut = pieces.filter(p => p.cut).length, big = pieces.map((p, i) => p.crowded ? i + 1 : 0).filter(Boolean);
    warn.textContent = [
      cut && `${cut} cut off by the edge of the picture won't be identified.`,
      big.length && `Number ${big.join(', ')} is much bigger than the rest, so pieces may be touching.`,
      engine === 'basic' && 'The trained finder isn\'t installed yet, so a simple one was used. Expect misses and extras, mostly on carpet and patterns.',
    ].filter(Boolean).join(' ');
  };
  const name = h('input', { value: o.name ?? `Scan ${new Date().toLocaleDateString()}`, maxLength: 80 });
  const draw: HTMLButtonElement = h('button', { 'aria-pressed': 'false', onclick: () => {
    view.drawing(drawing = !drawing);
    draw.setAttribute('aria-pressed', String(drawing));
    draw.textContent = drawing ? 'Done adding' : 'Add a missed piece';
  } }, 'Add a missed piece');

  await new Promise<void>(done => {
    const identify: HTMLButtonElement = h('button', { class: 'main', onclick: async () => {
      identify.disabled = true;
      try { await save(); done(); } catch (e) { identify.disabled = false; warn.textContent = `Not saved: ${(e as Error).message}`; }
    } }, 'Identify');
    page.replaceChildren(h('h1', {}, 'Check the outlines'), o.of ? h('p', {}, o.of) : '', count, warn, view.el,
      h('div', { class: 'buttons' }, draw, identify), h('label', {}, 'Section name, such as the box it came from', name));
    show();
  });
  img.close();
  await askAndRun();

  async function save() {
    const now = Date.now(), id = o.id ?? newId();
    const crops = await vision('crops', { img, boxes: pieces.map(p => p.outline.length > 2 ? boundsOf(p.outline) : p.box), joined });
    await Promise.all(crops.map((c, i) => blobs.put(`crop:${pieces[i].id}`, c)));
    await fillSection(id, name.value.trim() || 'Scan', { file: `${id}-${stamp()}`, width, height }, blob, pieces.map((p: FoundPiece & { id: string }): Piece => ({
      id: p.id, updatedAt: now, outline: p.outline.map(([x, y]) => [round(x / width), round(y / height)]), part: '', color: -1, confidence: 0, guesses: [],
      status: p.cut ? 'review' : 'queued', usedBy: null, moved: false, ...p.cut && { cut: true },
    })));
  }
}
const round = (v: number) => Math.round(v * 1e5) / 1e5;
const attempt2 = <A>(fn: (a: A) => Promise<void>) => (a: A) => void attempt(() => fn(a))();

/** Brickognize keeps what it's sent, so the owner agrees once before the first piece goes. */
export async function askAndRun() {
  if (waiting().length && !await settings.get('brickognizeOk')) {
    const ok = await confirmDialog('Send pieces to Brickognize?',
      'To name each piece, the app sends a small picture of just that piece to brickognize.com, one a second. Brickognize may keep those pictures and use them for training. The picture of your whole floor is never sent.', 'Send pieces');
    if (ok) await settings.put('brickognizeOk', true); // if not, the queue shows "Identify now" for later
  }
  if (app.data) void runQueue(app.data);
}

// --- Sweep ---

const TAKE_AT = 0.55, TOO_FAST = 0.9, MAX_SHOTS = 60; // share of the last shot still in view; screens per second

async function sweep(page: HTMLElement, old?: { id: string; name: string }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can\'t use the camera here. Use “Take photo” instead.');
  page.replaceChildren(h('h1', {}, 'Starting the camera'), h('p', {}, 'The first time, this also downloads the picture tools (about 4 MB).'));
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
    .catch(() => { throw new Error('No camera access. Allow the camera for this site, or use “Take photo”.'); });
  const stop = () => stream.getTracks().forEach(t => t.stop());
  let running = true;
  onLeave(() => { running = false; stop(); });
  await vision('sweepStart');

  const video = h('video', { playsInline: true, muted: true, srcObject: stream });
  const guide = h('p', { class: 'guide', role: 'status' }), map = svg('svg', { class: 'map', role: 'img', 'aria-label': 'Area covered so far' }), counter = h('span');
  let placed: { pose: Pose; ok: boolean }[] = [], here: Pose = IDENTITY, size = { width: 480, height: 270 };
  let takeNow = false, busy = false, finish = () => {};

  const drawMap = () => {
    const rects = placed.map(p => ({ ...p, b: boundsOf([[0, 0], [size.width, 0], [size.width, size.height], [0, size.height]].map(([x, y]) => [p.pose[0] * x - p.pose[1] * y + p.pose[2], p.pose[1] * x + p.pose[0] * y + p.pose[3]])) }));
    const all = boundsOf([...rects.flatMap(r => [[r.b[0], r.b[1]], [r.b[2], r.b[3]]] as [number, number][]), [here[2], here[3]], [here[2] + size.width, here[3] + size.height]]);
    map.setAttribute('viewBox', `${all[0] - 20} ${all[1] - 20} ${all[2] - all[0] + 40} ${all[3] - all[1] + 40}`);
    map.replaceChildren(...rects.map(r => svg('rect', { class: r.ok ? 'covered' : 'gap', x: r.b[0], y: r.b[1], width: r.b[2] - r.b[0], height: r.b[3] - r.b[1] })),
      svg('rect', { class: 'here', x: here[2], y: here[3], width: size.width, height: size.height }));
    // 480 tracked pixels stand for 1920 in the joined picture, which can't pass 4096.
    return Math.max(all[2] - all[0], all[3] - all[1]) * 1920 / Math.max(size.width, size.height);
  };
  const shoot = async () => {
    const c = h('canvas', { width: video.videoWidth, height: video.videoHeight });
    c.getContext('2d')!.drawImage(video, 0, 0);
    const blob = await new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('The camera gave no picture.')), 'image/jpeg', 0.92));
    c.width = 0;
    const { index, linked } = await vision('addShot', { blob });
    placed.push({ pose: here, ok: index === 0 || linked > 0 });
    counter.textContent = `${placed.length} shots`;
    navigator.vibrate?.(20);
  };
  const take = h('button', { class: 'main', onclick: () => { takeNow = true; } }, 'Take a shot now');
  const done = h('button', { onclick: () => finish() }, 'Finish');
  const camera = () => page.replaceChildren(h('div', { class: 'sweep' }, video, map as unknown as Node, guide), h('div', { class: 'buttons' }, take, done, counter));
  camera();
  await video.play();

  for (;;) {
    let finished = false;
    finish = () => { finished = true; };
    const recent: number[] = [];
    let before: { pose: Pose; at: number } | null = null, base = here;
    while (running && !finished) {
      if (busy || !video.videoWidth) { await new Promise(r => setTimeout(r, 50)); continue; }
      busy = true;
      const s = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight)), at = performance.now();
      const t = await vision('track', { img: await createImageBitmap(video, { resizeWidth: Math.round(video.videoWidth * s), resizeHeight: Math.round(video.videoHeight * s) }) });
      size = t;
      recent.push(t.sharp); if (recent.length > 15) recent.shift();
      const usual = [...recent].sort((a, b) => a - b)[recent.length >> 1], sharp = t.sharp >= 0.7 * usual;
      let fast = false;
      if (t.pose) {
        here = compose(base, t.pose);
        if (before) fast = Math.hypot(here[2] - before.pose[2], here[3] - before.pose[3]) / t.width / ((at - before.at) / 1000) > TOO_FAST;
        before = { pose: here, at };
      } else before = null;
      const extent = drawMap(), lost = placed.length > 0 && !t.pose;
      guide.textContent = placed.length >= MAX_SHOTS || extent > 4096 ? 'This section is full. Tap Finish, then add another section for the rest.'
        : lost ? 'Lost the place. Go back to the last spot on the map.'
        : fast ? 'Too fast. Slow down.'
        : !placed.length ? 'Hold the phone flat, 30 to 40 cm up. Starting…' : 'Keep moving slowly, in rows that overlap by about half.';
      guide.classList.toggle('alert', lost || fast);
      if (placed.length < MAX_SHOTS && (takeNow || !placed.length && recent.length > 4 && sharp || t.pose && t.overlap < TAKE_AT && extent <= 4096 && (sharp && !fast || t.overlap < 0.35))) {
        takeNow = false;
        await shoot();
        base = here;
      }
      busy = false;
    }
    if (!running) return;
    if (!placed.length) { stop(); go('#/collection'); return; }
    page.replaceChildren(h('h1', {}, 'Joining the shots'), h('progress'));
    const joined = await vision('sweepJoin');
    for (const [i, p] of placed.entries()) p.ok = !joined.missing.includes(i);
    if (joined.missing.length) {
      drawMap();
      const more = await new Promise<boolean>(ok => page.replaceChildren(h('h1', {}, 'There is a gap'), h('p', {}, `${joined.missing.length} of ${placed.length} shots didn't join. They are the dashed boxes marked on the map. Pieces there will be missed unless you go over that area again.`),
        map as unknown as Node, h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => ok(true) }, 'Go over it again'), h('button', { onclick: () => ok(false) }, 'Carry on without it'))));
      if (more) { camera(); await video.play(); continue; }
    }
    running = false; stop();
    await checkScan(page, joined.blob, { id: old?.id, name: old?.name, joined });
    go('#/collection');
    return;
  }
}
