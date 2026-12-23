import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Gives public/sw.js the list of built files, so the app opens offline and old files get cleared. */
const fileList = (): Plugin => ({
  name: 'service-worker-files', apply: 'build',
  closeBundle() {
    const files = readdirSync('dist', { recursive: true, withFileTypes: true }).filter(f => f.isFile() && f.name !== 'sw.js')
      .map(f => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').replace(/^dist\//, '').replace(/^index\.html$/, './')).sort();
    const sw = readFileSync('public/sw.js', 'utf8');
    writeFileSync('dist/sw.js', sw.replace('[/* files */]', JSON.stringify(files)));
  },
});

export default defineConfig({ base: './', plugins: [fileList()], worker: { format: 'es' }, build: { target: 'es2023', chunkSizeWarningLimit: 20000 } });
