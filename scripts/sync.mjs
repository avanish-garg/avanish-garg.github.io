// Pulls every merged pull request for the configured GitHub login and writes
// src/data/prs.json. Runs locally (`npm run sync`) and in the deploy workflow,
// so the site rebuilds itself whenever a new PR is merged.
//
// Auth: GITHUB_TOKEN / GH_TOKEN env var, or the local `gh` CLI session.
// Only public data is read. If GitHub cannot be reached the previous
// prs.json is kept, so a build never fails because of the sync.

import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = JSON.parse(readFileSync(resolve(root, 'content/site.json'), 'utf8'));
const out = resolve(root, 'src/data/prs.json');
const postsOut = resolve(root, 'src/data/posts.json');

const login = site.github;
const excludeOwners = new Set((site.sync?.excludeOwners ?? []).map((s) => s.toLowerCase()));
excludeOwners.add(login.toLowerCase());

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return execSync('gh auth token', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
}

async function gql(query, variables, tok) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${tok}`,
      'content-type': 'application/json',
      'user-agent': 'portfolio-sync',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));
  return json.data;
}

const QUERY = `
query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title url createdAt mergedAt additions deletions changedFiles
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
  };
  writeFileSync(out, JSON.stringify(data, null, 2) + '\n');
  console.log(`sync: ${prs.length} merged PRs across ${data.totals.repos} repos, ${open.length} open`);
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
    if (!existsSync(file)) writeFileSync(file, name === 'blog' ? '[]\n' : '{"prs":[],"repos":[],"totals":{}}\n');
    console.warn(`sync: ${name} skipped (${err.message}); keeping the previous data`);
  }
}
