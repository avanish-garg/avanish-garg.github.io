import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { buildData } from './src/data.mjs';
import { renderPage, renderCase, renderNotFound, sitemap } from './src/render.mjs';

const VIRTUAL = 'virtual:site-data';
const RESOLVED = '\0' + VIRTUAL;
const DATA_FILES = ['content/site.json', 'content/cases.json', 'src/data/prs.json', 'src/data/diffs.json', 'src/data/posts.json'];

// The plugin does three jobs:
//  - `virtual:site-data` gives the browser code the assembled data object
//  - the placeholders of index.html are filled at build time, so every pull
//    request, case note and link is real HTML before any script runs
//  - case.html is a template: one static page per merged pull request is
//    written from it (case/<slug>/index.html), plus 404.html and sitemap.xml
function siteData() {
  let outDir = 'dist';
  return {
    name: 'site-data',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    resolveId(id) {
      if (id === VIRTUAL) return RESOLVED;
    },
    load(id) {
      if (id !== RESOLVED) return;
      for (const f of DATA_FILES) this.addWatchFile(resolve(__dirname, f));
      return `export default ${JSON.stringify(buildData())};`;
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        // case.html keeps its %%case-*%% placeholders until the pages are written
        if (/case\.html$/.test(ctx.filename) || ctx.path.startsWith('/case/')) return html;
        return renderPage(html, buildData(), { analytics: !ctx.server });
      },
    },
    configureServer(server) {
      // dev: render case pages on request
      server.middlewares.use(async (req, res, next) => {
        const m = req.url?.match(/^\/case\/([a-z0-9-]+)\/?(?:index\.html)?(?:\?.*)?$/);
        if (!m) return next();
        const data = buildData({ diffs: true });
        const pr = data.prs.find((p) => p.slug === m[1]);
        const template = readFileSync(resolve(__dirname, 'case.html'), 'utf8');
        const page = pr ? renderCase(template, data, pr, { root: '/' }) : renderNotFound(template, data);
        res.statusCode = pr ? 200 : 404;
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(await server.transformIndexHtml(req.url, page));
      });
    },
    handleHotUpdate({ file, server }) {
      if (/content\/.*\.json$|src\/data\/.*\.json$|src\/render\.mjs$|src\/data\.mjs$|case\.html$/.test(file)) {
        const mod = server.moduleGraph.getModuleById(RESOLVED);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
        return [];
      }
    },
    closeBundle() {
      const templateFile = resolve(outDir, 'case.html');
      if (!existsSync(templateFile)) return;
      const template = readFileSync(templateFile, 'utf8');
      const data = buildData({ diffs: true });
      for (const pr of data.prs) {
        const dir = resolve(outDir, 'case', pr.slug);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, 'index.html'), renderCase(template, data, pr, { root: '../../', analytics: true }));
      }
      writeFileSync(resolve(outDir, '404.html'), renderNotFound(template, data, { analytics: true }));
      writeFileSync(resolve(outDir, 'sitemap.xml'), sitemap(data));
      writeFileSync(resolve(outDir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${data.site.url}sitemap.xml\n`);
      rmSync(templateFile);
      console.log(`site-data: wrote ${data.prs.length} case pages, 404.html, sitemap.xml, robots.txt`);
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
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        case: resolve(__dirname, 'case.html'),
      },
    },
  },
  server: { host: '127.0.0.1' },
});
