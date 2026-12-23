/** Serves the app and opens it in Chromium, for the scripts that need a real browser. */
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';

export async function openApp(o: { built?: boolean; args?: string[]; context?: object } = {}) {
  const { chromium } = createRequire('/')('playwright') as any; // preinstalled globally; not a dependency of the app
  const server = o.built ? await preview({ preview: { port: 0 }, logLevel: 'error' }) : await createServer({ server: { port: 0 }, logLevel: 'error' });
  if ('listen' in server) await server.listen();
  const url = server.resolvedUrls!.local[0];
  const browser = await chromium.launch({ args: o.args });
  const context = await browser.newContext(o.context);
  const page = await context.newPage();
  page.on('pageerror', (e: Error) => console.error('page error:', e.message));
  return { page, context, url, async close() { await browser.close(); await server.close(); } };
}
