// Build-time HTML rendering. Each `<!--@name-->` / `%%name%%` placeholder in
// the page templates is replaced with markup generated from the data, so
// every page is complete, readable and indexable without JavaScript or WebGL.
//
// `root` is the path prefix back to the site root: './' on the home page,
// '../../' on a case page.

const esc = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Escapes, then turns `code` spans into <code>.
const rich = (s = '') => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const plain = (s = '') => String(s).replace(/`/g, '');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const date = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};
const shortDate = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
const compact = (n) => {
  if (n >= 10000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
};
const pad = (n) => String(n).padStart(2, '0');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const arrow = '<svg class="arr" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 9.5l7-7M4 2.5h5.5V8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
const arrowRight = '<svg class="arr arr-r" viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 6h9M6.5 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
const KIND = { fix: 'Fix', feature: 'Feature', docs: 'Docs' };

const avatar = (item, root, size = 22) =>
  item.avatar
    ? `<img class="av" src="${root}${item.avatar}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async">`
    : '<i class="av av-dot"></i>';
const caseHref = (p, root) => `${root}case/${p.slug}/`;

// ── Home page pieces ────────────────────────────────────────────────────
function stats(d) {
  const t = d.totals;
  const items = [
    [t.merged, 'merged pull requests'],
    [t.repos, 'open-source projects'],
    [`+${compact(t.additions)}`, 'lines added upstream'],
    [t.open, 'more in review'],
  ];
  return items
    .map(([v, l]) => `<div class="stat"><dt>${esc(l)}</dt><dd data-count="${esc(v)}">${esc(v)}</dd></div>`)
    .join('');
}

function orgs(d, root) {
  const seen = new Set();
  const owners = [...d.repos]
    .sort((a, b) => b.merged - a.merged || b.stars - a.stars)
    .filter((r) => r.avatar && !seen.has(r.owner) && seen.add(r.owner));
  return owners
    .map(
      (r) =>
        `<li><img src="${root}${r.avatar}" alt="${esc(r.owner)}" title="${esc(r.name)}" width="30" height="30" decoding="async"></li>`,
    )
    .join('');
}

function activity(d) {
  if (!d.weeks.length) return '';
  const max = Math.max(...d.weeks.map((w) => w.count), 1);
  const W = 12;
  const G = 5;
  const H = 64;
  let lastMonth = '';
  const bars = d.weeks
    .map((w, i) => {
      const x = i * (W + G);
      let y = H;
      const segs = Object.entries(w.parts)
        .map(([ri, c]) => {
          const h = (c / max) * (H - 4);
          y -= h;
          return `<rect x="${x}" y="${y.toFixed(1)}" width="${W}" height="${Math.max(h - 1, 1).toFixed(1)}" rx="1.5" fill="${d.repos[ri].color}"/>`;
        })
        .join('');
      const m = MONTHS[new Date(w.start).getUTCMonth()];
      const label = m !== lastMonth ? `<text x="${x}" y="${H + 16}">${m}</text>` : '';
      lastMonth = m;
      const base = `<rect x="${x}" y="${H - 1.5}" width="${W}" height="1.5" fill="currentColor" opacity=".22"/>`;
      return `<g><title>Week of ${shortDate(w.start)}: ${plural(w.count, 'merge')}</title>${base}${segs}${label}</g>`;
    })
    .join('');
  const width = d.weeks.length * (W + G) - G;
  return `<figure class="activity reveal">
  <svg viewBox="0 0 ${width} ${H + 20}" width="${width}" height="${H + 20}" role="img" aria-label="Merged pull requests per week">${bars}</svg>
  <figcaption>Merges per week, coloured by project</figcaption>
</figure>`;
}

function timelineList(d, root) {
  return d.prs
    .map((p) => {
      const r = d.repos[p.repoIndex];
      return `<li style="--c:${r.color}"><time datetime="${p.mergedAt}">${date(p.mergedAt)}</time><span class="tl-repo"><i></i>${esc(p.repo)}</span><span><a href="${caseHref(p, root)}">${rich(p.headline)}</a> <a class="tl-no" href="${esc(p.url)}" rel="noopener">#${p.number}</a></span></li>`;
    })
    .join('');
}

function rail(d) {
  let lastMonth = '';
  return d.prs
    .map((p) => {
      const r = d.repos[p.repoIndex];
      const m = MONTHS[new Date(p.mergedAt).getUTCMonth()];
      const label = m !== lastMonth ? `<span class="rail-month">${m}</span>` : '';
      lastMonth = m;
      return `<button class="tick" data-i="${p.index}" style="--c:${r.color}" aria-label="${esc(p.repo)} #${p.number}, merged ${date(p.mergedAt)}">${label}<i></i></button>`;
    })
    .join('');
}

function cases(d, root) {
  let picked = d.prs.filter((p) => p.featured);
  if (!picked.length) picked = [...d.prs].sort((a, b) => b.additions - a.additions).slice(0, 8);
  picked = picked.sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
  return picked
    .map((p, i) => {
      const r = d.repos[p.repoIndex];
      const body = p.story
        ? `<p class="case-story">${rich(p.story)}</p>`
        : p.symptom
          ? `<dl class="case-ba"><div><dt>Before</dt><dd>${rich(p.symptom)}</dd></div><div><dt>After</dt><dd>${rich(p.fix)}</dd></div></dl>`
          : `<p class="case-story">${rich(p.title)}</p>`;
      const tags = [p.silent ? 'silent failure' : null, ...p.tags.slice(0, 3)].filter(Boolean);
      return `<article class="case reveal" style="--c:${r.color}" data-pr="${p.index}">
  <div class="case-glow" aria-hidden="true"></div>
  <header><span class="case-no">Case ${pad(i + 1)}</span><span class="case-repo">${avatar(r, root, 18)}${esc(p.repo)}</span></header>
  <h3><a class="case-link" href="${caseHref(p, root)}">${rich(p.headline)}</a></h3>
  ${body}
  <footer>
    <ul class="tags">${tags.map((t) => `<li${t === 'silent failure' ? ' class="tag-silent"' : ''}>${esc(t)}</li>`).join('')}</ul>
    <span class="case-more"><span class="diff"><b>+${p.additions}</b> <s>−${p.deletions}</s></span><span class="case-open">Open the case ${arrowRight}</span></span>
  </footer>
</article>`;
    })
    .join('\n');
}

function ledger(d, root) {
  const rows = [...d.repos].sort((a, b) => b.merged - a.merged || b.stars - a.stars);
  return rows
    .map((r) => {
      const idx = d.repos.indexOf(r);
      const href = `https://github.com/${r.name}/pulls?q=${encodeURIComponent(`is:pr is:merged author:${d.site.github}`)}`;
      return `<li class="repo-row reveal" data-repo="${idx}" style="--c:${r.color}">
  <a href="${esc(href)}" rel="noopener">
    <span class="r-count">${pad(r.merged)}</span>
    <span class="r-name">${avatar(r, root, 26)}<span><span class="r-owner">${esc(r.owner)}/</span>${esc(r.short)}</span></span>
    <span class="r-what">${esc(r.what)}</span>
    <span class="r-focus">${rich(r.focus)}</span>
    <span class="r-meta"><span>${esc(r.language)}</span><span>${compact(r.stars)} ★</span></span>
    ${arrow}
  </a>
</li>`;
    })
    .join('\n');
}

function openList(d, root) {
  if (!d.open.length) return '';
  const rows = d.open
    .map(
      (o) => `<li class="open-row reveal" style="--c:${o.color}">
  <a href="${esc(o.url)}" rel="noopener">
    <span class="o-state"><i></i>In review</span>
    <span class="o-repo">${avatar(o, root, 20)}${esc(o.owner.toLowerCase() === o.short.toLowerCase() ? o.short : o.repo)}</span>
    <span class="o-title">${esc(o.headline)}</span>
    <span class="o-meta">#${o.number} · opened ${shortDate(o.createdAt)}</span>
    ${arrow}
  </a>
</li>`,
    )
    .join('\n');
  return `<div class="split inreview">
  <h3 class="split-title reveal">Still on a branch</h3>
  <div>
    <p class="inreview-lede reveal">${plural(d.totals.open, 'pull request')} open right now. These are the newest, waiting on review.</p>
    <ul class="open-list">${rows}</ul>
  </div>
</div>`;
}

function outroOpen(d) {
  return d.open
    .slice(0, 4)
    .map((o) => `<li style="--c:${o.color}"><i></i><span>${esc(o.repo)}</span><b>#${o.number}</b></li>`)
    .join('');
}

function method(d) {
  return (d.site.method ?? [])
    .map(
      (m, i) =>
        `<li class="reveal"><span class="m-no">${pad(i + 1)}</span><h3>${esc(m.step)}</h3><p>${esc(m.text)}</p></li>`,
    )
    .join('');
}

function about(d) {
  return (d.site.about ?? []).map((p) => `<p class="reveal">${esc(p)}</p>`).join('');
}

function experience(d) {
  return (d.site.experience ?? [])
    .map(
      (e) => `<article class="job reveal">
  <header><h3>${esc(e.title)} <span>· ${esc(e.org)}</span></h3><time>${esc(e.period)}</time></header>
  <ul>${e.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
</article>`,
    )
    .join('\n');
}

function skills(d) {
  return (d.site.skills ?? [])
    .map(
      (s) =>
        `<div class="skill reveal"><h3>${esc(s.group)}</h3><ul>${s.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`,
    )
    .join('');
}

function writing(d) {
  if (!d.posts.length) return '';
  const items = d.posts
    .slice(0, 4)
    .map(
      (p) => `<li class="post reveal"><a href="${esc(p.url)}" rel="noopener">
  <time datetime="${p.date}">${date(p.date)}</time>
  <h3>${esc(p.title)}</h3>
  ${arrow}
</a></li>`,
    )
    .join('\n');
  return `<section class="section" id="writing">
  <header class="section-head"><p class="kicker"><span>05</span> Writing</p>
    <h2 class="reveal split-words">${esc(d.site.blog.name)}<em>, a series on how things actually work.</em></h2></header>
  <ul class="posts">${items}</ul>
  <a class="text-link reveal" href="${esc(d.site.blog.url)}" rel="noopener">All articles ${arrow}</a>
</section>`;
}

function contact(d) {
  const l = d.site.links;
  const links = [
    ['GitHub', l.github, `@${d.site.github}`],
    ['LinkedIn', l.linkedin, 'in/avanish-garg'],
    ['X', l.x, '@GARGAVANISH'],
    ['Blog', d.site.blog?.url, 'hashnode'],
  ].filter(([, href]) => href);
  return `<a class="mail reveal" href="mailto:${esc(l.email)}"><span>${esc(l.email)}</span>${arrow}</a>
<ul class="socials">${links
    .map(([n, href, h]) => `<li class="reveal"><a href="${esc(href)}" rel="noopener me"><span>${esc(n)}</span><span>${esc(h)}</span>${arrow}</a></li>`)
    .join('')}</ul>`;
}

function jsonLd(d) {
  const s = d.site;
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: s.name,
    jobTitle: s.role,
    description: s.description,
    url: s.url,
    email: `mailto:${s.links.email}`,
    sameAs: [s.links.github, s.links.linkedin, s.links.x, s.blog?.url].filter(Boolean),
  }).replace(/</g, '\\u003c');
}

// Cloudflare Web Analytics: cookie-free visitor counting. The snippet is only
// written when a site token is set in content/site.json and the page is a
// production build (the beacon rejects other hostnames such as localhost).
// "spa": false keeps the #pr-N address updates of the flight from being
// counted as page views.
function analytics(d, enabled) {
  const token = d.site.analytics?.cloudflareToken ?? '';
  if (!enabled || !token) return '';
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
    console.warn('site-data: analytics.cloudflareToken does not look like a Cloudflare site token; snippet left out');
    return '';
  }
  return `<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${token}", "spa": false}'></script>`;
}

function shared(d) {
  const t = d.totals;
  return {
    name: d.site.name,
    role: d.site.role,
    location: d.site.location,
    availability: d.site.availability ?? '',
    merged: t.merged,
    repos: t.repos,
    open: t.open,
    email: d.site.links.email,
    github: d.site.links.github,
    synced: d.syncedAt ? date(d.syncedAt) : '',
    year: new Date().getUTCFullYear(),
  };
}

function fill(html, parts) {
  return html.replace(/<!--@([\w-]+)-->|%%([\w-]+)%%/g, (m, a, b) => {
    const key = a ?? b;
    if (!(key in parts)) return m;
    // %%key%% is used inside attributes and text, so it is always escaped.
    return b ? esc(parts[key]) : String(parts[key]);
  });
}

export function renderPage(html, d, { root = './', analytics: withAnalytics = false } = {}) {
  const t = d.totals;
  const first = d.prs[0] ? date(d.prs[0].mergedAt).replace(/ \d+,/, '') : '';
  return fill(html, {
    ...shared(d),
    analytics: analytics(d, withAnalytics),
    title: `${d.site.name} · ${d.site.role}`,
    description: `${d.site.description} ${t.merged} merged pull requests across ${t.repos} open-source projects.`,
    url: d.site.url,
    since: first,
    stats: stats(d),
    orgs: orgs(d, root),
    activity: activity(d),
    'timeline-list': timelineList(d, root),
    rail: rail(d),
    cases: cases(d, root),
    ledger: ledger(d, root),
    'open-list': openList(d, root),
    'outro-open': outroOpen(d),
    method: method(d),
    about: about(d),
    experience: experience(d),
    skills: skills(d),
    writing: writing(d),
    contact: contact(d),
    jsonld: jsonLd(d),
  });
}

// ── Case pages ──────────────────────────────────────────────────────────
const KEYWORDS =
  '\\b(?:def|class|return|if|elif|else|for|while|in|not|and|or|is|import|from|as|with|try|except|finally|raise|async|await|lambda|pass|yield|func|fn|let|const|var|type|struct|impl|pub|use|match|mod|mut|where|trait|enum|static|interface|export|new|throw|catch|package|defer|go|range|switch|case|default|break|continue|end|do|module|unless|require|None|True|False|true|false|nil|null|self|this)\\b';

/** Small single-line highlighter: comments, strings, numbers, keywords. */
function highlight(code, lang) {
  const hashComments = /^(py|rb|sh|ya?ml|toml)$/.test(lang);
  const groups = [
    ['c', hashComments ? '#.*$' : '\\/\\/.*$'],
    ['s', '"(?:\\\\.|[^"\\\\])*"'],
    ...(lang === 'rs' ? [] : [['s', "'(?:\\\\.|[^'\\\\])*'"]]),
    ['s', '`[^`]*`'],
    ['n', '\\b\\d+(?:\\.\\d+)?\\b'],
    ['k', KEYWORDS],
  ];
  const re = new RegExp(groups.map(([, p]) => `(${p})`).join('|'), 'g');
  let out = '';
  let last = 0;
  for (const m of code.matchAll(re)) {
    const cls = groups[m.slice(1).findIndex((g) => g !== undefined)][0];
    out += esc(code.slice(last, m.index)) + `<span class="t-${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(code.slice(last));
}

function diffView(p) {
  const d = p.diff;
  if (!d) return '';
  const rows = d.lines
    .map((line, n) => {
      const sign = line[0] === '+' ? '+' : line[0] === '-' ? '−' : ' ';
      const cls = line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'ctx';
      return `<span class="dl ${cls}" style="--n:${n + 1}"><i>${sign}</i>${highlight(line.slice(1), d.lang) || ' '}</span>`;
    })
    .join('');
  const ctx = d.context ? `<span class="dl hunk" style="--n:0"><i>@@</i>${esc(d.context)}</span>` : '';
  return `<figure class="diffview reveal">
  <figcaption><span class="dv-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="dv-file">${esc(d.file)}</span></figcaption>
  <pre class="dv-code" tabindex="0" aria-label="Excerpt of the merged change"><code>${ctx}${rows}</code></pre>
  <footer><span>Excerpt from the merged change${d.more ? ', one hunk of several' : ''}</span><a href="${esc(p.url)}/files" rel="noopener">Full diff ${arrow}</a></footer>
</figure>`;
}

// The pull request's branch drawn flat, with the same encoding as the 3D graph.
function branchSvg(p) {
  const xm = 470;
  const span = 120 + (Math.min(Math.sqrt(p.days), 9) / 9) * 250;
  const xf = xm - span;
  const yT = 104;
  const rise = 26 + Math.min(Math.log10(1 + p.additions + p.deletions) / 3.6, 1) * 52;
  const yB = yT - rise;
  const n = Math.min(p.commits, 9);
  const dots = Array.from({ length: n }, (_, i) => {
    const x = xf + 50 + ((xm - xf - 100) * (i + 0.5)) / n;
    return `<circle cx="${x.toFixed(1)}" cy="${yB.toFixed(1)}" r="3"/>`;
  }).join('');
  return `<figure class="branchviz reveal">
  <svg viewBox="0 0 560 150" role="img" aria-label="Branch opened ${shortDate(p.createdAt)}, merged ${shortDate(p.mergedAt)}, ${plural(p.commits, 'commit')}">
    <defs><linearGradient id="trunk-fade" gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="550" y2="0"><stop offset="0" stop-color="#ffe7c2" stop-opacity="0"/><stop offset=".12" stop-color="#ffe7c2"/><stop offset=".9" stop-color="#ffe7c2"/><stop offset="1" stop-color="#ffe7c2" stop-opacity="0"/></linearGradient></defs>
    <path class="bv-trunk" d="M10 ${yT}H550"/>
    <path class="bv-branch" pathLength="1" d="M${xf.toFixed(1)} ${yT}C${(xf + 30).toFixed(1)} ${yT} ${(xf + 20).toFixed(1)} ${yB.toFixed(1)} ${(xf + 50).toFixed(1)} ${yB.toFixed(1)}H${xm - 50}C${xm - 20} ${yB.toFixed(1)} ${xm - 30} ${yT} ${xm} ${yT}"/>
    <g class="bv-dots">${dots}</g>
    <circle class="bv-ring" cx="${xm}" cy="${yT}" r="11"/><circle class="bv-node" cx="${xm}" cy="${yT}" r="5"/>
    <circle class="bv-fork" cx="${xf.toFixed(1)}" cy="${yT}" r="3"/>
    <text x="${xf.toFixed(1)}" y="${yT + 24}" text-anchor="middle">opened ${shortDate(p.createdAt)}</text>
    <text x="${xm}" y="${yT + 24}" text-anchor="middle">merged ${shortDate(p.mergedAt)}</text>
    <text class="bv-top" x="${((xf + xm) / 2).toFixed(1)}" y="${(yB - 12).toFixed(1)}" text-anchor="middle">${p.days === 0 ? 'same day' : plural(p.days, 'day')} · ${plural(p.commits, 'commit')}</text>
    <text class="bv-main" x="14" y="${yT - 8}">main</text>
  </svg>
</figure>`;
}

function caseBody(d, p, root) {
  const r = d.repos[p.repoIndex];
  const N = d.prs.length;
  const prev = d.prs[p.index - 1];
  const next = d.prs[p.index + 1];
  const nav = (q, dir) =>
    q
      ? `<a class="cf-nav-${dir}" href="${caseHref(q, root)}" style="--c:${d.repos[q.repoIndex].color}" rel="${dir}"><span>${dir === 'prev' ? 'Earlier' : 'Later'} · ${esc(q.repo)} #${q.number}</span><b>${rich(q.headline)}</b></a>`
      : '<span></span>';
  const text = [
    p.symptom ? `<section class="reveal"><h2>Before</h2><p>${rich(p.symptom)}</p></section>` : '',
    p.fix ? `<section class="reveal"><h2>After</h2><p>${rich(p.fix)}</p></section>` : '',
    p.story ? `<section class="reveal"><h2>The case</h2><p>${rich(p.story)}</p></section>` : '',
    !p.symptom && !p.story ? `<section class="reveal"><h2>Pull request</h2><p>${rich(p.title)}</p></section>` : '',
  ].join('\n');
  const issue = p.issue
    ? `<a class="btn" href="https://github.com/${p.repo}/issues/${p.issue}" rel="noopener"><span>Issue #${p.issue}</span>${arrow}</a>`
    : '';
  const tags = [p.silent ? 'silent failure' : null, ...p.tags].filter(Boolean);
  return `<article class="cf">
  <a class="cf-back" href="${root}#pr-${p.index + 1}">${arrowRight}<span>The merge line</span></a>
  <header class="cf-head">
    <p class="kicker"><span>${pad(p.index + 1)} / ${N}</span> Case file · ${esc(KIND[p.kind] ?? 'Fix')}${p.area ? ` · ${esc(p.area)}` : ''}</p>
    <h1 class="cf-title">${rich(p.headline)}</h1>
    <ul class="cf-meta">
      <li class="cf-repo">${avatar(r, root, 22)}<a href="https://github.com/${esc(p.repo)}" rel="noopener">${esc(p.repo)}</a></li>
      <li>Merged ${date(p.mergedAt)}</li>
      <li class="diff"><b>+${p.additions}</b> <s>−${p.deletions}</s></li>
      <li>${plural(p.files, 'file')}</li>
      <li>${p.days === 0 ? 'same-day merge' : `${plural(p.days, 'day')} in review`}</li>
    </ul>
    <ul class="tags">${tags.map((t) => `<li${t === 'silent failure' ? ' class="tag-silent"' : ''}>${esc(t)}</li>`).join('')}</ul>
  </header>
  <div class="cf-grid">
    <div class="cf-text">
      ${text}
      <div class="cf-links reveal">
        <a class="btn btn-solid" href="${esc(p.url)}" rel="noopener"><span>Pull request #${p.number}</span>${arrow}</a>
        ${issue}
        <button class="btn cf-copy" type="button" data-copy><span>Copy link</span></button>
      </div>
    </div>
    <div class="cf-side">
      ${diffView(p)}
      ${branchSvg(p)}
    </div>
  </div>
  <nav class="cf-nav" aria-label="More case files">${nav(prev, 'prev')}${nav(next, 'next')}</nav>
</article>`;
}

export function renderCase(html, d, p, { root = '../../', analytics: withAnalytics = false } = {}) {
  const r = d.repos[p.repoIndex];
  const url = `${d.site.url}case/${p.slug}/`;
  return fill(html, {
    ...shared(d),
    analytics: analytics(d, withAnalytics),
    'case-title': `${plain(p.headline)} · ${p.repo} #${p.number} · ${d.site.name}`,
    'case-description': plain(p.symptom || p.title).slice(0, 300),
    'case-url': url,
    'case-color': r.color,
    'og-image': `${d.site.url}og.png`,
    home: root,
    'case-body': caseBody(d, p, root),
  }).replace(/(href|src)="\.\//g, `$1="${root}`);
}

export function renderNotFound(html, d, { analytics: withAnalytics = false } = {}) {
  const body = `<article class="cf cf-404">
  <header class="cf-head">
    <p class="kicker"><span>404</span> Not found</p>
    <h1 class="cf-title">This branch was never merged.</h1>
    <p class="cf-404-text">The page you asked for does not exist. The ${d.totals.merged} pull requests that did get merged are one click away.</p>
    <div class="cf-links"><a class="btn btn-solid" href="/"><span>Back to the merge line</span></a></div>
  </header>
</article>`;
  // The 404 page is served for any missing path, so its links must be absolute.
  return fill(html, {
    ...shared(d),
    analytics: analytics(d, withAnalytics),
    'case-title': `Not found · ${d.site.name}`,
    'case-description': 'This page does not exist.',
    'case-url': d.site.url,
    'case-color': '#ffe7c2',
    'og-image': `${d.site.url}og.png`,
    home: '/',
    'case-body': body,
  }).replace(/(href|src)="\.\//g, '$1="/');
}

export function sitemap(d) {
  const urls = [d.site.url, ...d.prs.map((p) => `${d.site.url}case/${p.slug}/`)];
  const day = (d.syncedAt ?? new Date().toISOString()).slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u)}</loc><lastmod>${day}</lastmod></url>`).join('\n')}
</urlset>
`;
}
