// Pulls everything the site shows from GitHub and writes it under src/data:
//
//   prs.json    every merged pull request, plus the ones still open
//   diffs.json  one representative hunk of the merged change per pull request
//   posts.json  latest blog posts (public RSS feed)
//   public/orgs one avatar per project owner
//
// Runs locally (`npm run sync`) and in the deploy workflow, so the site
// rebuilds itself whenever a pull request is merged.
//
// Auth: GITHUB_TOKEN / GH_TOKEN env var, or the local `gh` CLI session.
// Only public data is read. If GitHub cannot be reached the previous files
// are kept, so a build never fails because of the sync.

import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = JSON.parse(readFileSync(resolve(root, 'content/site.json'), 'utf8'));
const out = resolve(root, 'src/data/prs.json');
const diffsOut = resolve(root, 'src/data/diffs.json');
const postsOut = resolve(root, 'src/data/posts.json');
const orgsDir = resolve(root, 'public/orgs');

const login = site.github;
const excludeOwners = new Set((site.sync?.excludeOwners ?? []).map((s) => s.toLowerCase()));
excludeOwners.add(login.toLowerCase());

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return execSync('gh auth token', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
}

const headers = (tok) => ({
  authorization: `bearer ${tok}`,
  'content-type': 'application/json',
  accept: 'application/vnd.github+json',
  'user-agent': 'portfolio-sync',
});

async function gql(query, variables, tok) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: headers(tok),
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));
  return json.data;
}

async function rest(path, tok) {
  const res = await fetch(`https://api.github.com/${path}`, { headers: headers(tok) });
  if (!res.ok) throw new Error(`GitHub REST ${res.status} for ${path}`);
  return res.json();
}

const QUERY = `
query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title url createdAt mergedAt additions deletions changedFiles isDraft
        commits { totalCount }
        repository {
          nameWithOwner isPrivate stargazerCount description
          owner { login }
          primaryLanguage { name }
        }
      }
    }
  }
}`;

async function search(q, tok) {
  const nodes = [];
  let after = null;
  do {
    const data = await gql(QUERY, { q, after }, tok);
    nodes.push(...data.search.nodes.filter((n) => n && n.repository));
    after = data.search.pageInfo.hasNextPage ? data.search.pageInfo.endCursor : null;
  } while (after);
  return nodes.filter(
    (n) => !n.repository.isPrivate && !excludeOwners.has(n.repository.owner.login.toLowerCase()),
  );
}

// ── One representative hunk per pull request ────────────────────────────
// Tests, docs, changelogs and data files are skipped so the excerpt shows
// the change itself. Within the remaining files the hunk that both removes
// and adds lines (the shape of a fix) and is short enough to read wins.
const NOISE = new RegExp(
  [
    '(^|/)(tests?|testing|t|__tests__|specs?|testdata|fixtures|docs?|examples?|releasenotes|changelog|\\.changeset|\\.github|vendor|golden)(/|$)',
    '(^|/)(test_[^/]*|[^/]*_test\\.[a-z]+|[^/]*\\.(test|spec)\\.[a-z]+|conftest\\.py|CHANGELOG[^/]*)$',
    '\\.(md|mdx|rst|txt|json|ya?ml|lock|snap|toml|svg|png|ipynb|csv)$',
  ].join('|'),
  'i',
);
const MAX_LINES = 30;

function splitHunks(patch) {
  const hunks = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) hunks.push({ header: line, lines: [] });
    else if (hunks.length && line !== '\\ No newline at end of file') hunks[hunks.length - 1].lines.push(line);
  }
  return hunks;
}

// A changed line counts as code unless it is a comment or reads like prose
// (docstrings), so a hunk that only rewords a comment does not win.
const isCode = (line) => {
  const t = line.slice(1).trim();
  if (!t || /^(#|\/\/|\/\*|\*|"""|'''|--)/.test(t)) return false;
  return /[=(){}\[\];]|^(def|class|return|if|elif|else|for|while|raise|import|from|func|fn|let|const|use|pub|end|when|rescue)\b/.test(t);
};

async function pickHunk(pr, tok, want) {
  const files = await rest(`repos/${pr.repo}/pulls/${pr.number}/files?per_page=100`, tok);
  let candidates = files.filter((f) => f.patch && f.status !== 'removed' && !NOISE.test(f.filename));
  if (!candidates.length) candidates = files.filter((f) => f.patch && !/\.(lock|snap|svg|png)$/i.test(f.filename));
  // content/cases.json can pin the excerpt: { "excerpt": { "file": "...", "match": "text in the hunk" } }
  if (want?.file) {
    const pinned = files.filter((f) => f.patch && f.filename.endsWith(want.file));
    if (pinned.length) candidates = pinned;
  }
  let best = null;
  for (const f of candidates) {
    for (const h of splitHunks(f.patch)) {
      const adds = h.lines.filter((l) => l.startsWith('+') && isCode(l)).length;
      const dels = h.lines.filter((l) => l.startsWith('-') && isCode(l)).length;
      if (!h.lines.some((l) => l.startsWith('+') || l.startsWith('-'))) continue;
      const score =
        (adds && dels ? 40 : adds || dels ? 15 : 0) +
        Math.min(adds + dels, 18) +
        Math.min(f.changes, 60) / 6 -
        Math.max(0, h.lines.length - MAX_LINES) * 0.8 +
        (want?.match && h.lines.some((l) => l.includes(want.match)) ? 1000 : 0);
      if (!best || score > best.score) best = { score, file: f, hunk: h };
    }
  }
  if (!best) return null;

  // Keep the changed lines in view: trim leading context when the hunk is long.
  let lines = best.hunk.lines;
  const more = lines.length > MAX_LINES;
  if (more) {
    const hit = want?.match ? lines.findIndex((l) => l.includes(want.match)) : -1;
    const first = hit >= 0 ? hit : lines.findIndex((l) => l.startsWith('+') || l.startsWith('-'));
    const start = Math.max(0, Math.min(first - 2, lines.length - MAX_LINES));
    lines = lines.slice(start, start + MAX_LINES);
  }
  const ctx = best.hunk.header.replace(/^@@[^@]*@@\s?/, '').trim();
  return {
    file: best.file.filename,
    context: ctx.length > 90 ? ctx.slice(0, 87) + '…' : ctx,
    lines: lines.map((l) => (l.length > 160 ? l.slice(0, 157) + '…' : l)),
    more: more || splitHunks(best.file.patch).length > 1 || candidates.length > 1,
  };
}

async function syncDiffs(prs, tok) {
  const diffs = readJson(diffsOut, {});
  const cases = readJson(resolve(root, 'content/cases.json'), {});
  let fetched = 0;
  for (const pr of prs) {
    const want = cases[pr.id]?.excerpt;
    // refetch when the pinned excerpt changed
    if (pr.id in diffs && JSON.stringify(diffs[pr.id]?.pin ?? null) === JSON.stringify(want ?? null)) continue;
    try {
      diffs[pr.id] = await pickHunk(pr, tok, want);
      if (diffs[pr.id] && want) diffs[pr.id].pin = want;
      fetched += 1;
    } catch (err) {
      console.warn(`sync: no diff for ${pr.id} (${err.message})`);
    }
  }
  writeFileSync(diffsOut, JSON.stringify(diffs, null, 1) + '\n');
  console.log(`sync: ${Object.keys(diffs).length} diff excerpts (${fetched} new)`);
}

async function syncAvatars(owners) {
  mkdirSync(orgsDir, { recursive: true });
  let fetched = 0;
  for (const owner of owners) {
    const file = resolve(orgsDir, `${owner.toLowerCase()}.png`);
    if (existsSync(file)) continue;
    try {
      const res = await fetch(`https://github.com/${owner}.png?size=120`, { headers: { 'user-agent': 'portfolio-sync' } });
      if (!res.ok) throw new Error(String(res.status));
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      fetched += 1;
    } catch (err) {
      console.warn(`sync: no avatar for ${owner} (${err.message})`);
    }
  }
  console.log(`sync: ${owners.length} project avatars (${fetched} new)`);
}

async function syncPrs() {
  const tok = token();
  if (!tok) throw new Error('no GitHub token (set GITHUB_TOKEN or log in with gh)');

  const merged = await search(`is:pr is:merged author:${login}`, tok);
  const open = await search(`is:pr is:open author:${login}`, tok);

  const prs = merged
    .map((n) => ({
      id: `${n.repository.nameWithOwner}#${n.number}`,
      repo: n.repository.nameWithOwner,
      number: n.number,
      title: n.title,
      url: n.url,
      createdAt: n.createdAt,
      mergedAt: n.mergedAt,
      additions: n.additions,
      deletions: n.deletions,
      files: n.changedFiles,
      commits: n.commits.totalCount,
    }))
    .sort((a, b) => a.mergedAt.localeCompare(b.mergedAt));

  const repos = {};
  for (const n of merged) {
    const r = n.repository;
    repos[r.nameWithOwner] ??= {
      name: r.nameWithOwner,
      stars: r.stargazerCount,
      language: r.primaryLanguage?.name ?? null,
      description: r.description ?? '',
      merged: 0,
    };
    repos[r.nameWithOwner].merged += 1;
  }

  const data = {
    syncedAt: new Date().toISOString(),
    login,
    totals: {
      merged: prs.length,
      repos: Object.keys(repos).length,
      open: open.length,
      additions: prs.reduce((s, p) => s + p.additions, 0),
      deletions: prs.reduce((s, p) => s + p.deletions, 0),
    },
    repos: Object.values(repos).sort((a, b) => b.merged - a.merged || b.stars - a.stars),
    prs,
    open: open
      .filter((n) => !n.isDraft)
      .map((n) => ({
        id: `${n.repository.nameWithOwner}#${n.number}`,
        repo: n.repository.nameWithOwner,
        number: n.number,
        title: n.title,
        url: n.url,
        createdAt: n.createdAt,
        additions: n.additions,
        deletions: n.deletions,
        commits: n.commits.totalCount,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
  writeFileSync(out, JSON.stringify(data, null, 2) + '\n');
  console.log(`sync: ${prs.length} merged PRs across ${data.totals.repos} repos, ${open.length} open`);

  const owners = [...new Set([...prs, ...data.open].map((p) => p.repo.split('/')[0]))];
  await syncDiffs(prs, tok).catch((err) => console.warn(`sync: diffs skipped (${err.message})`));
  await syncAvatars(owners).catch((err) => console.warn(`sync: avatars skipped (${err.message})`));
}

// Blog posts come from the public RSS feed (no API key needed).
async function syncPosts() {
  if (!site.blog?.rss) return;
  const res = await fetch(site.blog.rss, { headers: { 'user-agent': 'portfolio-sync' } });
  if (!res.ok) throw new Error(`RSS ${res.status}`);
  const xml = await res.text();
  const pick = (block, tag) => {
    const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
    if (!m) return '';
    return m[1].replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
  };
  const strip = (s) =>
    s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const posts = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6).map((m) => {
    const b = m[1];
    const summary = strip(pick(b, 'description'));
    return {
      title: strip(pick(b, 'title')),
      url: pick(b, 'link'),
      date: new Date(pick(b, 'pubDate')).toISOString(),
      summary: summary.length > 180 ? summary.slice(0, 177).replace(/\s+\S*$/, '') + '…' : summary,
    };
  });
  writeFileSync(postsOut, JSON.stringify(posts, null, 2) + '\n');
  console.log(`sync: ${posts.length} blog posts`);
}

for (const [name, fn, file] of [['pull requests', syncPrs, out], ['blog', syncPosts, postsOut]]) {
  try {
    await fn();
  } catch (err) {
    if (!existsSync(file)) writeFileSync(file, name === 'blog' ? '[]\n' : '{"prs":[],"repos":[],"totals":{},"open":[]}\n');
    console.warn(`sync: ${name} skipped (${err.message}); keeping the previous data`);
  }
}
