import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { buildData } from './src/data.mjs';
import { renderPage } from './src/render.mjs';

const VIRTUAL = 'virtual:site-data';
const RESOLVED = '\0' + VIRTUAL;

// One plugin does two jobs:
//  - `virtual:site-data` gives the browser code the assembled data object
//  - the index.html placeholders are filled at build time, so every pull
//    request, case note and link is real HTML before any script runs
function siteData() {
  return {
    name: 'site-data',
    resolveId(id) {
      if (id === VIRTUAL) return RESOLVED;
    },
    load(id) {
      if (id !== RESOLVED) return;
      for (const f of ['content/site.json', 'content/cases.json', 'src/data/prs.json', 'src/data/posts.json']) {
        this.addWatchFile(resolve(__dirname, f));
      }
      return `export default ${JSON.stringify(buildData())};`;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => renderPage(html, buildData()),
    },
    handleHotUpdate({ file, server }) {
      if (/content\/.*\.json$|src\/data\/.*\.json$|src\/render\.mjs$/.test(file)) {
        const mod = server.moduleGraph.getModuleById(RESOLVED);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
        return [];
      }
    },
  };
}

export default defineConfig({
  // Relative base: the same build works on GitHub Pages (user or project
  // site), Cloudflare Pages, Netlify or Vercel without changes.
  base: './',
  plugins: [siteData()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
  server: { host: '127.0.0.1' },
});
