// Build-time HTML rendering. Each `<!--@name-->` placeholder in index.html is
// replaced with markup generated from the data, so the page is complete,
// readable and indexable without JavaScript or WebGL.

const esc = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Escapes, then turns `code` spans into <code>.
const rich = (s = '') => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const date = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};
const compact = (n) => {
  if (n >= 10000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
};
const pad = (n) => String(n).padStart(2, '0');
const arrow = '<svg class="arr" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 9.5l7-7M4 2.5h5.5V8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';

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

function timelineList(d) {
  return d.prs
    .map((p) => {
      const r = d.repos[p.repoIndex];
      return `<li style="--c:${r.color}"><time datetime="${p.mergedAt}">${date(p.mergedAt)}</time><span class="tl-repo"><i></i>${esc(p.repo)}</span><a href="${esc(p.url)}" rel="noopener">${rich(p.headline)} <span class="tl-no">#${p.number}</span></a></li>`;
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

function cases(d) {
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
  <header><span class="case-no">Case ${pad(i + 1)}</span><span class="case-repo"><i></i>${esc(p.repo)}</span></header>
  <h3>${rich(p.headline)}</h3>
  ${body}
  <footer>
    <ul class="tags">${tags.map((t) => `<li${t === 'silent failure' ? ' class="tag-silent"' : ''}>${esc(t)}</li>`).join('')}</ul>
    <a class="case-link" href="${esc(p.url)}" rel="noopener"><span>#${p.number}</span><span class="diff"><b>+${p.additions}</b> <s>−${p.deletions}</s></span>${arrow}</a>
  </footer>
</article>`;
    })
    .join('\n');
}

function ledger(d) {
  const rows = [...d.repos].sort((a, b) => b.merged - a.merged || b.stars - a.stars);
  return rows
    .map((r) => {
      const idx = d.repos.indexOf(r);
      const href = `https://github.com/${r.name}/pulls?q=${encodeURIComponent(`is:pr is:merged author:${d.site.github}`)}`;
      return `<li class="repo-row reveal" data-repo="${idx}" style="--c:${r.color}">
  <a href="${esc(href)}" rel="noopener">
    <span class="r-count">${pad(r.merged)}</span>
    <span class="r-name"><i></i><span class="r-owner">${esc(r.owner)}/</span>${esc(r.short)}</span>
    <span class="r-what">${esc(r.what)}</span>
    <span class="r-focus">${rich(r.focus)}</span>
    <span class="r-meta"><span>${esc(r.language)}</span><span>${compact(r.stars)} ★</span></span>
    ${arrow}
  </a>
</li>`;
    })
    .join('\n');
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
    <h2 class="reveal">${esc(d.site.blog.name)}<em>, a series on how things actually work.</em></h2></header>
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

export function renderPage(html, d) {
  const t = d.totals;
  const first = d.prs[0] ? date(d.prs[0].mergedAt).replace(/ \d+,/, '') : '';
  const parts = {
    title: `${d.site.name} · ${d.site.role}`,
    description: `${d.site.description} ${t.merged} merged pull requests across ${t.repos} open-source projects.`,
    url: d.site.url,
    name: d.site.name,
    role: d.site.role,
    location: d.site.location,
    availability: d.site.availability ?? '',
    merged: t.merged,
    repos: t.repos,
    open: t.open,
    since: first,
    email: d.site.links.email,
    github: d.site.links.github,
    synced: d.syncedAt ? date(d.syncedAt) : '',
    year: new Date().getUTCFullYear(),
    stats: stats(d),
    'timeline-list': timelineList(d),
    rail: rail(d),
    cases: cases(d),
    ledger: ledger(d),
    method: method(d),
    about: about(d),
    experience: experience(d),
    skills: skills(d),
    writing: writing(d),
    contact: contact(d),
    jsonld: jsonLd(d),
  };
  return html.replace(/<!--@([\w-]+)-->|%%([\w-]+)%%/g, (m, a, b) => {
    const key = a ?? b;
    if (!(key in parts)) return m;
    // %%key%% is used inside attributes and text, so it is always escaped.
    return b ? esc(parts[key]) : String(parts[key]);
  });
}
