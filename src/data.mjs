// Build-time data assembly (runs in Node, inside the Vite plugin).
// Merges the synced GitHub data, the hand-written case notes and the site
// profile into the single object the page and the 3D scene are built from.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p, fallback) => {
  const file = resolve(root, p);
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

// OKLCH -> sRGB hex, so repo colours share one lightness and chroma.
function oklch(l, c, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [L, M, S] = [l_ ** 3, m_ ** 3, s_ ** 3];
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return (
    '#' +
    lin
      .map((v) => {
        const x = Math.min(1, Math.max(0, v));
        const s = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
        return Math.round(s * 255).toString(16).padStart(2, '0');
      })
      .join('')
  );
}

const cleanTitle = (t) =>
  t
    .replace(/^`|`$/g, '')
    .replace(/^(fix|feat|docs|chore|refactor)(\([^)]*\))?!?:\s*/i, '')
    .replace(/`/g, '')
    .replace(/^./, (c) => c.toUpperCase());

export function buildData() {
  const site = read('content/site.json', {});
  const gh = read('src/data/prs.json', { prs: [], repos: [], totals: {} });
  const cases = read('content/cases.json', {});
  const posts = read('src/data/posts.json', []);
  const repoNotes = cases._repos ?? {};

  // Repos in order of first merge; hue stepped so neighbours differ strongly.
  const order = [];
  for (const p of gh.prs) if (!order.includes(p.repo)) order.push(p.repo);
  const n = Math.max(order.length, 1);
  const step = n > 4 ? Math.round(n * 0.382) || 1 : 1;
  const repos = order.map((name, i) => {
    const meta = gh.repos.find((r) => r.name === name) ?? {};
    const note = repoNotes[name] ?? {};
    const hue = (28 + ((i * step) % n) * (360 / n)) % 360;
    return {
      name,
      owner: name.split('/')[0],
      short: name.split('/')[1],
      stars: note.stars ?? meta.stars ?? 0,
      language: note.lang ?? meta.language ?? '',
      merged: meta.merged ?? 0,
      what: note.what ?? meta.description ?? '',
      focus: note.focus ?? '',
      hue,
      color: oklch(0.8, 0.14, hue),
    };
  });

  const prs = gh.prs.map((p, index) => {
    const c = cases[p.id] ?? {};
    const days = Math.max(0, Math.round((new Date(p.mergedAt) - new Date(p.createdAt)) / 864e5));
    return {
      ...p,
      index,
      repoIndex: order.indexOf(p.repo),
      days,
      kind: c.kind ?? (/^feat/i.test(p.title) ? 'feature' : /^docs?/i.test(p.title) ? 'docs' : 'fix'),
      area: c.area ?? '',
      headline: c.headline ?? cleanTitle(p.title),
      symptom: c.symptom ?? '',
      fix: c.fix ?? '',
      silent: Boolean(c.silent),
      tags: c.tags ?? [],
      issue: c.issue ?? null,
      featured: Boolean(c.featured),
      story: c.story ?? null,
    };
  });

  return {
    site,
    syncedAt: gh.syncedAt ?? null,
    totals: { ...gh.totals, silent: prs.filter((p) => p.silent).length },
    repos,
    prs,
    posts,
  };
}
