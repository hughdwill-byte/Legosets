/**
 * Drives the built app in Chromium. Brickognize and GitHub are faked, so nothing real is ever called.
 * Run `npm run build` first. Pass names to run only some parts: node tests/browser.ts photo mistakes sweep sync names offline
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { RawData } from '../src/data.ts';
import { openApp } from '../scripts/browser.ts';

const PHOTO = 'test-photos/plain-08-08.jpg', SHOTS = process.env.SCREENSHOTS;
const phone = { viewport: { width: 390, height: 844 }, serviceWorkers: 'block', acceptDownloads: true };
const data: RawData = {
  date: '2026-12-22', translation: 'full', categories: { 13: 'Minifigs' }, themes: ['City'], excluded: ['head'], parent: {}, brickLink: {},
  colors: [[4, 'Red', 'C91A09', [5]], [1, 'Blue', '0055BF', [7]]], parts: [['3001', 'Brick 2 x 4', [4, 1]], ['3002', 'Brick 2 x 3', [4]]],
  sets: [['100-1', 'Small Red House', 2020, 0, [13, 2], 1, [0, 4, 5]], ['200-1', 'Blue Tower', 2021, 0, [], 0, [0, 1, 4]], ['300-1', 'Big Mix', 2022, 0, [], 0, [0, 4, 5, 1, 4, 90]]],
};
mkdirSync('dist/data', { recursive: true });
if (!existsSync('dist/data/sets.json')) writeFileSync('dist/data/sets.json', JSON.stringify(data));

let asked = 0;
async function fakes(context: any) {
  await context.route('**/data/sets.json', (r: any) => r.fulfill({ json: data }));
  await context.route('https://cdn.rebrickable.com/**', (r: any) => r.abort());
  // The answers below don't match the bricks in the photo, so our own recogniser would rightly object. It has its own check, 'names'.
  await context.route('**/models/names.onnx', (r: any) => r.fulfill({ status: 404 }));
  await context.route('https://api.brickognize.com/**', (r: any) => {
    const n = asked++;
    if (n === 1) return r.fulfill({ status: 429, headers: { 'retry-after': '1', 'access-control-allow-origin': '*' } });
    assert.match(r.request().headers()['content-type'], /multipart/);
    // Shape as read by brickscope 0.3.0. Every third answer is a close call.
    r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { listing_id: 'x', bounding_box: {}, items: [{ id: '3001', name: 'Brick 2 x 4', type: 'part', score: n % 3 ? 0.9 : 0.8 }, { id: '3002', name: 'Brick 2 x 3', type: 'part', score: n % 3 ? 0.2 : 0.9 }], colors: [{ id: '5', name: 'Red', score: 0.8 }] } });
  });
}
const snap = async (p: any, name: string) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const heading = (p: any, text: string | RegExp, timeout = 60_000) => p.getByRole('heading', { name: text }).first().waitFor({ timeout });
const typeIn = async (p: any, n: number) => {
  await p.getByRole('button', { name: 'Type in' }).click();
  await p.getByLabel('Search parts').fill('brick 2 x 4'); await p.locator('dialog .list button').first().click();
  await p.getByLabel('How many').fill(String(n)); await p.getByRole('button', { name: 'Add pieces' }).click();
  await p.getByLabel('Close').click();
};

const parts: Record<string, () => Promise<void>> = {
  async photo() {
    const app = await openApp({ built: true, context: phone }), { page: p } = app;
    await fakes(app.context);
    await p.goto(app.url); await heading(p, '0 pieces'); await snap(p, '1-empty');
    await p.goto(`${app.url}#/scan`);
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: /Choose photos/ }).click()]);
    await chooser.setFiles(PHOTO);
    await heading(p, 'Check the outlines');
    const count = async () => Number((await p.getByRole('status').first().textContent()).match(/^\d+/)[0]), found = await count();
    assert.ok(found >= 6, `only ${found} found`);
    await snap(p, '2-outlines');
    const box = await p.locator('.mark').first().boundingBox(); // tap just under a number to remove that piece
    await p.mouse.click(box.x + box.width / 2, box.y + box.height + 6);
    assert.equal(await count(), found - 1);
    await p.getByRole('button', { name: 'Add a missed piece' }).click();
    await p.mouse.move(box.x - 10, box.y + 6); await p.mouse.down(); await p.mouse.move(box.x + 60, box.y + 70, { steps: 4 }); await p.mouse.up();
    await p.waitForFunction((n: number) => document.querySelector('[role=status]')!.textContent!.startsWith(`${n} `), found);
    await p.getByRole('button', { name: 'Identify' }).click();
    await p.getByRole('button', { name: 'Send pieces' }).click();
    await heading(p, /pieces?$/);
    await p.waitForFunction(() => !document.querySelector('.banner'), null, { timeout: 60_000 });
    await snap(p, '3-collection');
    // Review
    await p.getByRole('link', { name: /^Review \(\d+\)/ }).click(); await heading(p, 'Review'); await snap(p, '4-review');
    const before = Number((await p.locator('#tabs').textContent()).match(/Review \((\d+)\)/)[1]);
    await p.getByRole('button', { name: await p.getByText('cut off by the edge').count() ? 'Remove' : 'This is right' }).click();
    await p.waitForFunction((n: number) => document.querySelector('#tabs')!.textContent!.includes(n ? `Review (${n})` : 'ReviewSets'), before - 1);
    // Quick check of the names nobody has looked at
    await heading(p, 'Quick check'); await p.locator('.crops img').first().waitFor(); await snap(p, '4b-quick');
    await p.getByRole('button', { name: /^Confirm \d+ piece/ }).first().click(); await p.getByRole('heading', { name: 'Quick check' }).waitFor({ state: 'detached' });
    // Sets, set page, find
    await p.getByRole('link', { name: 'Sets' }).click();
    await p.getByText('Small Red House').waitFor(); await snap(p, '5-sets');
    assert.equal(await p.getByText('Blue Tower').count(), 0);
    await p.getByLabel('Ignore colour').check(); await p.getByText('Blue Tower').waitFor();
    await p.getByLabel('Ignore colour').uncheck();
    await p.getByText('Small Red House').click(); await p.getByText('100% in the right colours').waitFor(); await snap(p, '6-set');
    assert.equal(await p.getByRole('link', { name: 'Instructions' }).getAttribute('href'), 'https://www.lego.com/en-au/service/building-instructions/100');
    await p.getByRole('link', { name: 'Find these pieces' }).click();
    await p.locator('.outline.chosen').first().waitFor({ state: 'attached' });
    assert.equal(await p.locator('.outline.chosen').count(), 5);
    await p.getByRole('checkbox', { name: 'Pulled number 1' }).check(); await p.getByText('1 of 5 pulled').waitFor();
    await p.getByRole('button', { name: 'Not this one' }).nth(1).click(); await p.getByText('Here is the next match.').waitFor();
    await snap(p, '7-find');
    await p.getByRole('link', { name: 'Back to the set' }).click();
    await p.getByRole('button', { name: 'Put everything back' }).click(); await p.getByRole('button', { name: 'Put back', exact: true }).click();
    await p.waitForFunction(() => !document.querySelector('.banner'));
    // Import a design with a hostile link, then a good one
    await p.getByRole('link', { name: 'Sets' }).click(); await p.getByRole('button', { name: 'Add a design' }).click();
    await p.getByLabel('Name', { exact: true }).fill('<img src=x onerror=alert(1)>');
    await p.getByLabel('Parts list (CSV)').setInputFiles({ name: 'd.csv', mimeType: 'text/csv', buffer: Buffer.from('Part,Color,Quantity\n3001,4,2\n') });
    await p.getByLabel('Link to the instructions').fill('javascript:alert(1)');
    await p.getByRole('button', { name: 'Add design', exact: true }).click(); await p.getByText('should start with https').waitFor();
    await p.getByLabel('Link to the instructions').fill('https://example.com/i');
    await p.getByRole('button', { name: 'Add design', exact: true }).click(); await heading(p, '<img src=x onerror=alert(1)>');
    // Backup
    await p.goto(`${app.url}#/settings`); await snap(p, '8-settings');
    const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Save a backup' }).click()]);
    const saved = JSON.parse(readFileSync(await file.path(), 'utf8'));
    assert.equal(Object.keys(saved.pictures).length, 1); assert.equal(saved.designs.length, 1);
    await app.close();
  },

  /** A damaged photo, and changing one's mind about sending pieces. */
  async mistakes() {
    const app = await openApp({ built: true, context: phone }), { page: p } = app;
    await fakes(app.context); await p.goto(`${app.url}#/scan`);
    const bad = { name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') };
    const choose = async (files: object) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: /Choose photos/ }).click()]); await c.setFiles(files); };
    await choose(bad); await p.getByText('couldn\'t be scanned').waitFor(); await heading(p, 'New scan');
    await choose([bad, { name: 'good.jpg', mimeType: 'image/jpeg', buffer: readFileSync(PHOTO) }]); await heading(p, 'Check the outlines');
    await p.getByRole('button', { name: 'Identify' }).click(); await p.locator('dialog').getByRole('button', { name: 'Cancel' }).click();
    await p.getByRole('button', { name: 'Identify now' }).click(); await p.getByRole('button', { name: 'Send pieces' }).click(); await p.getByText(/^Identifying/).waitFor();
    await app.close();
  },

  async sweep() {
    // A camera moving over a real photo: right, down, then left.
    const make = await openApp({ built: true, context: phone });
    await make.page.goto(make.url);
    const frames: string = await make.page.evaluate(async (b64: string) => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))])), W = 960, H = 720;
      const c = new OffscreenCanvas(W, H), g = c.getContext('2d')!, stops = [[0, 0], [img.width - W, 0], [img.width - W, img.height - H], [0, img.height - H]], out: Blob[] = [];
      const steps = 130;
      for (let i = 0; i < steps; i++) {
        const t = Math.min(2.999, 3 * i / (steps - 1)), s = Math.floor(t), f = t - s, a = stops[s], b = stops[s + 1];
        g.setTransform(1, 0, 0, 1, W / 2, H / 2); g.rotate(0.03 * Math.sin(i / 9)); g.translate(-W / 2, -H / 2);
        g.drawImage(img, -(a[0] + (b[0] - a[0]) * f), -(a[1] + (b[1] - a[1]) * f));
        for (let k = 0; k < (i ? 3 : 40); k++) out.push(await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
      }
      return new Promise<string>(ok => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1]); r.readAsDataURL(new Blob(out)); });
    }, readFileSync('test-photos/carpet-or-fabric-15-39.jpg').toString('base64'));
    await make.close();
    mkdirSync('.cache', { recursive: true }); writeFileSync('.cache/sweep.mjpeg', Buffer.from(frames, 'base64'));

    const app = await openApp({ built: true, context: { ...phone, permissions: ['camera'] }, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=.cache/sweep.mjpeg'] }), { page: p } = app;
    await fakes(app.context);
    await p.goto(`${app.url}#/scan`); await p.getByRole('button', { name: /Sweep the floor/ }).click();
    const shots = async () => Number((await p.locator('.sweep + .buttons span').textContent() || '0').match(/\d+/)?.[0] ?? 0);
    const end = Date.now() + 22_000;
    while (await shots() < 7 && Date.now() < end) await p.waitForTimeout(300);
    await snap(p, '9-sweep');
    const taken = await shots();
    assert.ok(taken >= 4, `only ${taken} shots taken by itself`);
    await p.getByRole('button', { name: 'Finish' }).click();
    await heading(p, /Check the outlines|There is a gap/); await snap(p, '10-joined');
    console.log(`sweep: ${taken} shots, then "${await p.locator('h1').textContent()}", ${await p.getByRole('status').first().textContent().catch(() => '')}`);
    await heading(p, 'Check the outlines', 1000);
    await app.close();
  },

  async sync() {
    const files = new Map<string, { sha: string; body: Buffer }>();
    let version = 0, writes = 0;
    const github = async (r: any) => {
      const q = r.request(), path = decodeURIComponent(new URL(q.url()).pathname).replace(/^\/repos\/me\/lego-data\/?/, '').replace(/^contents\//, ''), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (q.method() === 'OPTIONS') return r.fulfill({ headers });
      assert.equal(q.headers().authorization, 'Bearer key');
      if (!path) return r.fulfill({ headers, json: { private: true } });
      if (q.method() === 'GET') {
        if (files.has(path)) return r.fulfill({ headers, body: files.get(path)!.body });
        const list = [...files].filter(([n]) => n.startsWith(`${path}/`)).map(([n, f]) => ({ name: n.slice(path.length + 1), sha: f.sha }));
        return r.fulfill(list.length ? { headers, json: list } : { headers, status: 404, json: {} });
      }
      const b = q.postDataJSON(), old = files.get(path);
      if (old && b.sha !== old.sha) return r.fulfill({ headers, status: 409, json: {} });
      if (q.method() === 'DELETE') { files.delete(path); return r.fulfill({ headers, json: {} }); }
      writes++;
      files.set(path, { sha: `s${++version}`, body: Buffer.from(b.content, 'base64') });
      r.fulfill({ headers, json: { content: { sha: `s${version}` } } });
    };
    const app = await openApp({ built: true, context: phone }), devices: any[] = [];
    for (let i = 0; i < 2; i++) {
      const c = i ? await app.context.browser().newContext(phone) : app.context;
      await fakes(c); await c.route('https://api.github.com/**', github);
      const p = i ? await c.newPage() : app.page; devices.push(p);
      await p.goto(app.url); await heading(p, '0 pieces');
    }
    const [a, b] = devices, open = async (p: any, page: string) => { await p.goto(`${app.url}#/${page}`); };
    const sync = async (p: any) => { await open(p, 'settings'); await p.getByLabel('Private repository').fill('me/lego-data'); await p.getByLabel('Access key').fill('key'); await p.getByRole('button', { name: 'Save and sync now' }).click(); await p.waitForTimeout(150); await p.getByText('Synced at').waitFor(); await open(p, 'collection'); };
    await typeIn(a, 3); await sync(a); await sync(b); await heading(b, '3 pieces');
    // Both change the same section while apart: nothing may be lost.
    await typeIn(a, 2); await typeIn(b, 4);
    await Promise.all([sync(a), sync(b)]); await sync(a); await sync(b); await heading(a, '9 pieces'); await heading(b, '9 pieces');
    const quiet = writes; await sync(a); await sync(b); assert.equal(writes, quiet, 'a sync with nothing new should write nothing');
    // A deletion stays deleted.
    await b.getByRole('link', { name: /Typed in/ }).click(); await b.getByRole('button', { name: 'Delete' }).click(); await b.locator('dialog').getByRole('button', { name: 'Delete' }).click(); await heading(b, '0 pieces');
    await sync(b); await sync(a); await heading(a, '0 pieces'); await sync(b); await heading(b, '0 pieces');
    await app.close();
  },

  async names() {
    const app = await openApp(), { page: p } = app; await p.goto(app.url);
    const own = await p.evaluate(async ([photo]: string[]) => {
      const { vision } = await import('/src/vision.ts' as string);
      return vision('name', { crop: new Blob([Uint8Array.from(atob(photo), c => c.charCodeAt(0))]) });
    }, [readFileSync(PHOTO).toString('base64')]);
    assert.ok(own, 'names.onnx and names.json should load and belong together');
    assert.equal(Object.keys(own).length, JSON.parse(readFileSync('public/models/names.json', 'utf8')).filter(Boolean).length);
    const sum = Object.values<number>(own).reduce((t, c) => t + c, 0); assert.ok(sum > 0.5 && sum < 1.01);
    await app.close();
  },

  async offline() {
    const app = await openApp({ built: true, context: { ...phone, serviceWorkers: 'allow' } }), { page: p } = app;
    await p.goto(app.url); await heading(p, '0 pieces');
    await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(500); await p.reload(); await heading(p, '0 pieces'); await p.waitForTimeout(300);
    await app.context.setOffline(true);
    await p.reload(); await heading(p, '0 pieces', 5000);
    await p.getByRole('link', { name: 'Sets' }).click(); await p.getByLabel('Ignore colour').waitFor({ timeout: 5000 });
    await app.close();
  },
};

const chosen = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(parts);
const results = await Promise.allSettled(chosen.map(n => parts[n]()));
results.forEach((r, i) => console.log(r.status === 'fulfilled' ? `ok      ${chosen[i]}` : `FAILED  ${chosen[i]}: ${(r.reason as Error).stack}`));
process.exit(results.some(r => r.status === 'rejected') ? 1 : 0);
