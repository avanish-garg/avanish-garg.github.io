// Command palette (⌘K or /): jump to any section, case file, project or link.
// Shared by the home page and the case pages.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const plain = (s = '') => String(s).replace(/`/g, '');
const day = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};

/**
 * @param {object} opts
 * @param {object} opts.data     the site data object
 * @param {string} opts.home     path prefix back to the site root ('./' on the home page)
 * @param {boolean} opts.onHome  true on the home page (sections scroll instead of navigating)
 * @param {object} opts.actions  { section(id), play() } handlers available on the home page
 */
export function initPalette({ data, home = './', onHome = false, actions = {} }) {
  const { prs, repos, open, site } = data;
  const go = (url) => () => (window.location.href = url);
  const out = (url) => () => window.open(url, '_blank', 'noopener');

  const sections = [
    ['line', 'The merge line', 'Fly through every merged pull request'],
    ['cases', 'Case files', 'The ones worth reading'],
    ['ledger', 'Projects', `${repos.length} codebases`],
    ['about', 'How I work', 'Method, experience, toolbox'],
    ['contact', 'Contact', site.links.email],
  ].map(([id, title, sub]) => ({
    group: 'Go to',
    title,
    sub,
    run: onHome && actions.section ? () => actions.section(id) : go(`${home}#${id}`),
  }));

  const commands = onHome && actions.play ? [{ group: 'Go to', title: 'Play the merge line', sub: 'Fly it automatically', keys: 'autoplay start', run: actions.play }] : [];

  const caseItems = [...prs].reverse().map((p) => ({
    group: 'Case files',
    title: plain(p.headline),
    sub: `${p.repo} #${p.number} · merged ${day(p.mergedAt)}`,
    keys: `${p.tags.join(' ')} ${p.area} ${p.silent ? 'silent failure' : ''} ${p.kind} ${plain(p.title)}`,
    color: repos[p.repoIndex].color,
    run: go(`${home}case/${p.slug}/`),
    alt: out(p.url),
  }));

  const openItems = open.map((o) => ({
    group: 'In review',
    title: o.headline,
    sub: `${o.repo} #${o.number} · open`,
    color: o.color,
    run: out(o.url),
  }));

  const repoItems = [...repos]
    .sort((a, b) => b.merged - a.merged)
    .map((r) => ({
      group: 'Projects',
      title: r.name,
      sub: `${r.merged} merged · ${r.what}`,
      keys: `${r.language} ${plain(r.focus)}`,
      color: r.color,
      run: out(`https://github.com/${r.name}/pulls?q=${encodeURIComponent(`is:pr is:merged author:${site.github}`)}`),
    }));

  const links = [
    ['Email', `mailto:${site.links.email}`, site.links.email],
    ['GitHub', site.links.github, `@${site.github}`],
    ['LinkedIn', site.links.linkedin, 'Profile'],
    ['X', site.links.x, 'Profile'],
    ['Blog', site.blog?.url, site.blog?.name],
  ]
    .filter(([, url]) => url)
    .map(([title, url, sub]) => ({ group: 'Links', title, sub, run: url.startsWith('mailto:') ? go(url) : out(url) }));

  const all = [...sections, ...commands, ...caseItems, ...openItems, ...repoItems, ...links].map((it) => ({
    ...it,
    hay: `${it.title} ${it.sub ?? ''} ${it.keys ?? ''}`.toLowerCase(),
    low: it.title.toLowerCase(),
  }));

  let dlg = null;
  let input = null;
  let list = null;
  let results = [];
  let sel = 0;

  function search(q) {
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) {
      const of = (group, max = 99) => all.filter((it) => it.group === group).slice(0, max);
      return [...of('Go to'), ...of('Case files', 6), ...of('In review', 3), ...of('Links')];
    }
    const scored = [];
    all.forEach((it, order) => {
      let score = 0;
      for (const t of tokens) {
        const at = it.hay.indexOf(t);
        if (at < 0) return;
        const inTitle = it.low.indexOf(t);
        score += inTitle === 0 ? 0 : inTitle > 0 ? 2 + inTitle / 100 : 6;
      }
      scored.push({ it, score, order });
    });
    return scored
      .sort((a, b) => a.score - b.score || a.order - b.order)
      .slice(0, 40)
      .map((s) => s.it);
  }

  function render() {
    results = search(input.value);
    sel = Math.min(sel, Math.max(results.length - 1, 0));
    if (!results.length) {
      list.innerHTML = '<li class="kbar-empty">Nothing matches. Try a project name, a function, or "silent".</li>';
      return;
    }
    // keep items grouped, in order of each group's best result
    const groups = [];
    for (const it of results) {
      let g = groups.find((x) => x.name === it.group);
      if (!g) groups.push((g = { name: it.group, items: [] }));
      g.items.push(it);
    }
    results = groups.flatMap((g) => g.items);
    let i = 0;
    list.innerHTML = groups
      .map(
        (g) =>
          `<li class="kbar-group" role="presentation">${esc(g.name)}</li>` +
          g.items
            .map((it) => {
              const idx = i++;
              return `<li class="kbar-item${idx === sel ? ' on' : ''}" role="option" id="kbar-${idx}" data-i="${idx}" aria-selected="${idx === sel}"${it.color ? ` style="--c:${it.color}"` : ''}><i></i><span class="kbar-title">${esc(it.title)}</span><span class="kbar-sub">${esc(it.sub ?? '')}</span></li>`;
            })
            .join(''),
      )
      .join('');
    input.setAttribute('aria-activedescendant', `kbar-${sel}`);
  }

  function move(delta) {
    if (!results.length) return;
    sel = (sel + delta + results.length) % results.length;
    for (const el of list.querySelectorAll('.kbar-item')) {
      const on = Number(el.dataset.i) === sel;
      el.classList.toggle('on', on);
      el.setAttribute('aria-selected', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    }
    input.setAttribute('aria-activedescendant', `kbar-${sel}`);
  }

  function run(index, alt) {
    const it = results[index];
    if (!it) return;
    close();
    (alt && it.alt ? it.alt : it.run)();
  }

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'kbar';
    dlg.setAttribute('aria-label', 'Search');
    dlg.setAttribute('data-lenis-prevent', '');
    dlg.innerHTML = `<div class="kbar-box">
  <label class="kbar-field"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
    <input type="text" placeholder="Search ${prs.length} pull requests, projects, sections" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="kbar-list"><kbd>esc</kbd></label>
  <ul class="kbar-list" id="kbar-list" role="listbox"></ul>
  <p class="kbar-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>⌘</kbd><kbd>↵</kbd> open the pull request on GitHub</span></p>
</div>`;
    document.body.appendChild(dlg);
    input = dlg.querySelector('input');
    list = dlg.querySelector('.kbar-list');
    input.addEventListener('input', () => {
      sel = 0;
      render();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') move(1);
      else if (e.key === 'ArrowUp') move(-1);
      else if (e.key === 'Enter') run(sel, e.metaKey || e.ctrlKey);
      else return;
      e.preventDefault();
    });
    list.addEventListener('pointermove', (e) => {
      const el = e.target.closest('.kbar-item');
      if (el && Number(el.dataset.i) !== sel) move(Number(el.dataset.i) - sel);
    });
    list.addEventListener('click', (e) => {
      const el = e.target.closest('.kbar-item');
      if (el) run(Number(el.dataset.i), e.metaKey || e.ctrlKey);
    });
    // click on the backdrop closes
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) close();
    });
  }

  function openPalette() {
    if (!dlg) build();
    if (dlg.open) return;
    input.value = '';
    sel = 0;
    render();
    dlg.showModal();
    input.focus();
  }
  function close() {
    if (dlg?.open) dlg.close();
  }

  window.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
    if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      dlg?.open ? close() : openPalette();
    } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      openPalette();
    }
  });
  for (const btn of document.querySelectorAll('[data-kbar]')) btn.addEventListener('click', openPalette);
  // show the right modifier key
  if (!/Mac|iPhone|iPad/.test(navigator.platform ?? '')) {
    for (const k of document.querySelectorAll('[data-kbar] kbd')) k.textContent = 'Ctrl K';
  }

  return { open: openPalette, close };
}
