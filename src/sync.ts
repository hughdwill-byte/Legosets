/** Sync through a private GitHub repository: one JSON file per section or design, one JPEG per picture. */
import { blobs, cleanDesign, cleanSection, designs, mergeDesign, mergeSection, saveDesign, saveSection, sections, settings, type Design, type Section } from './store.ts';

export interface SyncConfig { repo: string; token: string }
export const syncState = { message: '', busy: false, listeners: new Set<() => void>() };
const tell = (message: string, busy = false) => { Object.assign(syncState, { message, busy }); syncState.listeners.forEach(f => f()); };

const encode = async (b: Blob) => { // chunked: spreading a whole picture into one call overflows the stack
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};

export class GitHub {
  private base: string; private token: string;
  constructor(c: SyncConfig) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(c.repo)) throw new Error('The repository should look like yourname/lego-data.');
    this.base = `https://api.github.com/repos/${c.repo}`;
    this.token = c.token;
  }
  private async call(path: string, init: RequestInit = {}, accept = 'application/vnd.github+json') {
    const res = await fetch(this.base + path, { ...init, cache: 'no-store', headers: { Authorization: `Bearer ${this.token}`, Accept: accept } });
    if (res.status === 401) throw new Error('GitHub did not accept the access key. It may have expired.');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub refused. The key may lack "Contents: read and write", or it is asking us to slow down.');
    return res;
  }
  async check() {
    const res = await this.call('');
    if (!res.ok) throw new Error('GitHub can\'t find that repository with this key.');
    if ((await res.json()).private !== true) throw new Error('That repository is public. Use a private one, because it will hold pictures of your floor.');
  }
  /** File name -> sha */
  async list(dir: string): Promise<Map<string, string>> {
    const res = await this.call(`/contents/${dir}`);
    if (res.status === 404) return new Map();
    if (!res.ok) throw new Error(`GitHub: ${res.status}`);
    return new Map((await res.json()).map((f: any) => [f.name, f.sha]));
  }
  async read(path: string): Promise<Blob | null> {
    const res = await this.call(`/contents/${path}`, {}, 'application/vnd.github.raw+json');
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub: ${res.status}`);
    return res.blob();
  }
  /** New sha, or null when someone else changed the file first. */
  async write(path: string, content: Blob, sha?: string): Promise<string | null> {
    const res = await this.call(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'Update', content: await encode(content), sha }) });
    if (res.status === 409 || res.status === 422) return null;
    if (!res.ok) throw new Error(`GitHub: ${res.status}`);
    return (await res.json()).content.sha;
  }
  async remove(path: string, sha: string) { await this.call(`/contents/${path}`, { method: 'DELETE', body: JSON.stringify({ message: 'Remove', sha }) }); }
}

type Synced = Record<string, { sha: string; text: string }>;

async function syncKind<T extends Section | Design>(gh: GitHub, dir: string, synced: Synced, local: Map<string, T>,
  clean: (v: unknown) => T, merge: (a: T, b: T) => T, save: (v: T, local: boolean) => Promise<void>) {
  const remote = await gh.list(dir);
  const ids = new Set([...local.keys(), ...[...remote.keys()].filter(n => n.endsWith('.json')).map(n => n.slice(0, -5))]);
  for (const id of ids) {
    const path = `${dir}/${id}.json`;
    let sha = remote.get(`${id}.json`);
    for (let attempt = 0; ; attempt++) {
      const last = synced[path];
      let theirs: T | null = null;
      if (sha && sha !== last?.sha) {
        const file = await gh.read(path);
        if (file) {
          theirs = clean(JSON.parse(await file.text()));
          if (theirs.id !== id) throw new Error(`${path} holds the wrong item`);
        }
      }
      if (theirs) { // read `local` after the wait, so an edit made meanwhile is merged too
        const mine = local.get(id), merged = mine ? merge(mine, theirs) : theirs;
        if (JSON.stringify(merged) !== JSON.stringify(mine)) await save(merged, false);
      }
      const text = JSON.stringify(local.get(id));
      if (sha && text === (theirs ? JSON.stringify(theirs) : last?.text)) { synced[path] = { sha, text }; break; }
      const written = await gh.write(path, new Blob([text]), sha);
      if (written) { synced[path] = { sha: written, text }; break; }
      if (attempt === 4) throw new Error('Another device keeps changing the same section. Try again shortly.');
      sha = (await gh.list(dir)).get(`${id}.json`);
    }
    await settings.put('synced', synced);
  }
}

/** Picture files are named "<section>-<time>", never change, and are removed once a newer one replaces them. */
async function syncPictures(gh: GitHub) {
  const remote = await gh.list('pictures');
  for (const s of sections.values()) {
    const file = s.deleted ? null : s.picture?.file;
    if (file) {
      const key = `pic:${file}`, mine = await blobs.get(key), there = remote.has(`${file}.jpg`);
      if (mine && !there) await gh.write(`pictures/${file}.jpg`, mine);
      if (!mine && there) { const b = await gh.read(`pictures/${file}.jpg`); if (b) await blobs.put(key, new Blob([b], { type: 'image/jpeg' })); }
    }
    for (const [name, sha] of remote) {
      const m = /^(.+)-(\d+)\.jpg$/.exec(name);
      if (m?.[1] === s.id && (s.deleted || file && Number(m[2]) < Number(file.slice(s.id.length + 1)))) await gh.remove(`pictures/${name}`, sha);
    }
  }
}

let again = false;
export async function syncNow(): Promise<void> {
  const config = await settings.get<SyncConfig>('sync');
  if (!config?.token) return;
  if (syncState.busy) { again = true; return; }
  tell('Syncing…', true);
  try {
    await navigator.locks.request('sync', async () => {
      const gh = new GitHub(config);
      await gh.check();
      const all = await settings.get<Synced>('synced') ?? {};
      const synced: Synced = (await settings.get('syncedRepo')) === config.repo ? all : {};
      await settings.put('syncedRepo', config.repo);
      await syncKind(gh, 'sections', synced, sections, cleanSection, mergeSection, saveSection);
      await syncKind(gh, 'designs', synced, designs, cleanDesign, mergeDesign, saveDesign);
      await syncPictures(gh);
    });
    tell(`Synced at ${new Date().toLocaleTimeString()}.`);
  } catch (e) {
    tell(navigator.onLine ? `Sync didn't finish: ${(e as Error).message}` : 'Offline. Will sync when the connection is back.');
  }
  if (again) { again = false; return syncNow(); }
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** Waits for a quiet moment, so ticking off pieces doesn't make a commit each time. */
export function syncSoon() { clearTimeout(timer); timer = setTimeout(syncNow, 15_000); }
