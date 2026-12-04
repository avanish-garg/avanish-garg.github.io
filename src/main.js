import '@fontsource-variable/bricolage-grotesque/opsz.css';
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '@fontsource/instrument-serif/400-italic.css';
import 'lenis/dist/lenis.css';
import './styles.css';

import Lenis from 'lenis';
import data from 'virtual:site-data';
import { initPalette } from './palette.js';

const root = document.documentElement;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const pad = (n) => String(n).padStart(2, '0');
const esc = (s = '') => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rich = (s = '') => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const { prs, repos, open } = data;
const N = prs.length;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const hasGL = (() => {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
})();

// The flight needs WebGL and motion. Without either, the page shows the
// complete list instead, and everything else works the same.
let flying = hasGL && !reduceMotion && N > 0;
if (!flying) root.classList.add('static');
if (!hasGL) root.classList.add('no-gl');
let scene = null;
const fontsReady = document.fonts?.ready
  ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1800))])
  : Promise.resolve();

// ── Smooth scroll ───────────────────────────────────────────────────────
const lenis = reduceMotion ? null : new Lenis({ lerp: 0.11, wheelMultiplier: 1, anchors: { offset: 0 } });
if (lenis) {
  const tick = (t) => {
    lenis.raf(t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const scrollTo = (y, opts = {}) => {
  if (lenis) lenis.scrollTo(y, { duration: 1.1, ...opts });
  else window.scrollTo({ top: y, behavior: 'auto' });
};

// ── Layout metrics ──────────────────────────────────────────────────────
const el = {
  flight: $('#line'),
  top: $('#topbar'),
  intro: $('#hud-intro'),
  card: $('#hud-card'),
  outro: $('#hud-outro'),
  rail: $('#rail'),
  date: $('#hud-date'),
  hint: $('#hint'),
  play: $('#hud-play'),
};
const ticks = $$('.tick', el.rail);
const m = { vh: 1, seg: 300, flightTop: 0, flightEnd: 0, docEnd: 1 };
const scroll = { heroT: 0, f: 0, back: 0 };

// The scroll distance per pull request is fixed for a given width. Phones
// change the viewport height all the time (the address bar hides and comes
// back), and that must not move the flight to another pull request.
let segWidth = -1;
function measure() {
  m.vh = window.innerHeight;
  if (flying) {
    if (window.innerWidth !== segWidth) {
      segWidth = window.innerWidth;
      m.seg = clamp(m.vh * 0.3, 210, 320);
    }
    el.flight.style.height = `${Math.round((N + 1) * m.seg + m.vh)}px`;
  } else {
    el.flight.style.height = '';
  }
  // Lenis caches the page height; without this it would clamp a jump made
  // right after the flight is laid out to the old, shorter page.
  lenis?.resize();
  m.flightTop = el.flight.offsetTop;
  m.flightEnd = m.flightTop + (N + 1) * m.seg;
  m.docEnd = Math.max(document.documentElement.scrollHeight - m.vh, m.flightEnd + 1);
}

/** Re-measure, keeping the flight on the pull request it is showing. */
function remeasure() {
  const f = scroll.f;
  const inFlight = flying && f > 0 && f < N + 1;
  measure();
  if (inFlight) {
    const y = m.flightTop + f * m.seg;
    if (Math.abs(y - window.scrollY) > 2) lenis ? lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y);
  }
  onScroll(window.scrollY);
}

/** Scroll to stop j of the flight: 0 = intro, 1..N = pull requests, N+1 = outro. */
function goTo(j, opts) {
  scrollTo(m.flightTop + clamp(j, 0, N + 1) * m.seg, opts);
}

// ── HUD ─────────────────────────────────────────────────────────────────
const c = {
  i: $('#c-i'),
  repo: $('#c-repo'),
  kind: $('#c-kind'),
  head: $('#c-head'),
  ba: $('.hud-ba', el.card),
  before: $('#c-before'),
  after: $('#c-after'),
  date: $('#c-date'),
  add: $('#c-add'),
  del: $('#c-del'),
  files: $('#c-files'),
  days: $('#c-days'),
  link: $('#c-link'),
  caseLink: $('#c-case'),
};
const KIND = { fix: 'Fix', feature: 'Feature', docs: 'Docs' };
const fmtDate = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};

// Keep the address in step with the pull request in view, so a reload or a
// shared link comes back to the same place.
let hashTimer = 0;
function syncHash(j) {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const want = j >= 1 && j <= N ? `#pr-${j}` : '';
    const has = /^#pr-\d+$/.test(location.hash) ? location.hash : '';
    if (want === has) return;
    try {
      history.replaceState(null, '', want || location.pathname + location.search);
    } catch {
      /* some browsers rate-limit replaceState */
    }
  }, 450);
}

let stop = -1;
function setStop(j) {
  if (j === stop) return;
  stop = j;
  const isPr = j >= 1 && j <= N;
  el.intro.classList.toggle('off', j !== 0);
  el.outro.hidden = false;
  el.outro.classList.toggle('off', j !== N + 1);
  el.card.hidden = false;
  el.card.classList.toggle('off', !isPr);
  el.rail.classList.toggle('off', j === N + 1);
  el.hint.style.opacity = j > 2 ? 0 : 1;
  ticks.forEach((t, i) => {
    t.classList.toggle('on', i === j - 1);
    t.classList.toggle('done', i < j - 1);
  });
  scene?.setActive(isPr ? j - 1 : -1);
  syncHash(j);
  if (!isPr) {
    el.date.textContent = '';
    return;
  }

  const p = prs[j - 1];
  const r = repos[p.repoIndex];
  el.card.style.setProperty('--c', r.color);
  c.i.textContent = pad(j);
  c.repo.textContent = p.repo;
  c.kind.textContent = p.silent ? 'Silent failure' : KIND[p.kind] ?? 'Fix';
  c.kind.classList.toggle('silent', p.silent);
  c.head.innerHTML = rich(p.headline);
  c.ba.style.display = p.symptom ? '' : 'none';
  c.before.innerHTML = rich(p.symptom);
  c.after.innerHTML = rich(p.fix);
  c.date.textContent = `Merged ${fmtDate(p.mergedAt)}`;
  c.add.textContent = `+${p.additions}`;
  c.del.textContent = `−${p.deletions}`;
  c.files.textContent = `${p.files} file${p.files === 1 ? '' : 's'}`;
  c.days.textContent = p.days === 0 ? 'same-day merge' : `${p.days} day${p.days === 1 ? '' : 's'} in review`;
  c.link.href = p.url;
  c.link.setAttribute('aria-label', `Pull request ${p.repo} #${p.number} on GitHub`);
  c.caseLink.href = `./case/${p.slug}/`;
  const d = new Date(p.mergedAt);
  el.date.textContent = `${d.getUTCFullYear()} · ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCDate())}`;

  el.card.classList.remove('swap');
  void el.card.offsetWidth;
  el.card.classList.add('swap');
}

// ── Scroll -> scene ─────────────────────────────────────────────────────
let lastY = 0;
function onScroll(y) {
  // top bar: hide going down, show going up
  const down = y > lastY + 2;
  const up = y < lastY - 2;
  if (y < 80 || up) el.top.classList.remove('hide');
  else if (down) el.top.classList.add('hide');
  lastY = y;

  if (!flying) {
    root.style.setProperty('--scrim', smooth(m.vh * 0.2, m.vh * 0.9, y) * 0.86);
    return;
  }
  scroll.heroT = clamp(y / Math.max(m.flightTop, 1));
  scroll.f = clamp((y - m.flightTop) / m.seg, 0, N + 1);
  scroll.back = clamp((y - m.flightEnd) / (m.docEnd - m.flightEnd));
  scene?.setScroll(scroll.heroT, scroll.f, scroll.back);
  setStop(Math.round(scroll.f));
  root.style.setProperty('--scrim', (smooth(m.flightEnd + m.vh * 0.05, m.flightEnd + m.vh * 0.8, y) * 0.86).toFixed(3));
}

if (lenis) lenis.on('scroll', ({ scroll: y }) => onScroll(y));
else window.addEventListener('scroll', () => onScroll(window.scrollY), { passive: true });

window.addEventListener('resize', () => {
  remeasure();
  if (scene && !flying) scene.still();
});

// ── Autoplay ────────────────────────────────────────────────────────────
let playing = false;
let playY = 0;
let playLast = 0;
function setPlaying(on) {
  if (on === playing || (on && !flying)) return;
  playing = on;
  el.play.classList.toggle('on', on);
  el.play.setAttribute('aria-pressed', String(on));
  $('span', el.play).textContent = on ? 'Pause' : 'Play';
  if (!on) return;
  // start from the first pull request if the flight has not begun or is over
  if (window.scrollY < m.flightTop + m.seg * 0.5 || window.scrollY >= m.flightEnd - 2) {
    playY = m.flightTop + m.seg * 0.5;
    lenis ? lenis.scrollTo(playY, { immediate: true }) : window.scrollTo(0, playY);
  } else {
    playY = window.scrollY;
  }
  playLast = performance.now();
  requestAnimationFrame(playTick);
}
function playTick(now) {
  if (!playing) return;
  const dt = Math.min(now - playLast, 100);
  playLast = now;
  playY += (m.seg / 2800) * dt; // one pull request every 2.8 s
  if (playY >= m.flightEnd) {
    playY = m.flightEnd;
    setPlaying(false);
  }
  lenis ? lenis.scrollTo(playY, { immediate: true }) : window.scrollTo(0, playY);
  if (playing) requestAnimationFrame(playTick);
}
el.play?.addEventListener('click', () => setPlaying(!playing));
for (const type of ['wheel', 'touchstart']) window.addEventListener(type, () => setPlaying(false), { passive: true });

// ── Controls ────────────────────────────────────────────────────────────
ticks.forEach((t, i) =>
  t.addEventListener('click', () => {
    setPlaying(false);
    goTo(i + 1);
  }),
);

window.addEventListener('keydown', (e) => {
  if (!flying || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(document.activeElement?.tagName ?? '') && e.code === 'Space') return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) return;
  const y = window.scrollY;
  if (y < m.flightTop - m.vh * 0.5 || y > m.flightEnd + m.vh * 0.2) return;
  const cur = Math.round(clamp((y - m.flightTop) / m.seg, 0, N + 1));
  if (e.key === 'ArrowRight' || e.key === 'j') {
    setPlaying(false);
    goTo(cur + 1);
  } else if (e.key === 'ArrowLeft' || e.key === 'k') {
    setPlaying(false);
    goTo(cur - 1);
  } else if (e.code === 'Space') {
    setPlaying(!playing);
  } else {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) setPlaying(false);
    return;
  }
  e.preventDefault();
});

// Pointing at a merge in the 3D graph lights its branch; clicking flies there.
const INTERACTIVE = 'a, button, input, dialog, .hud-card, .case, .repo-row, .top, .rail';
let pointerFree = false;
if (finePointer) {
  window.addEventListener(
    'pointermove',
    (e) => {
      pointerFree = flying && e.pointerType !== 'touch' && !e.target.closest?.(INTERACTIVE) && window.scrollY < m.flightEnd + m.vh * 0.3;
      scene?.setPointer(e.clientX, e.clientY, pointerFree);
    },
    { passive: true },
  );
  document.addEventListener('pointerleave', () => scene?.setPointer(-1, -1, false));
  window.addEventListener('click', (e) => {
    const hover = scene?.state.hover ?? -1;
    if (hover < 0 || e.target.closest?.(INTERACTIVE) || window.getSelection()?.toString()) return;
    setPlaying(false);
    goTo(hover + 1);
  });
}

// Projects ledger: hovering a row lights that project's branches in the scene
$$('.repo-row').forEach((row) => {
  const idx = Number(row.dataset.repo);
  const on = () => {
    scene?.highlightRepo(idx);
    root.classList.add('peek');
  };
  const off = () => {
    scene?.highlightRepo(-1);
    root.classList.remove('peek');
  };
  row.addEventListener('pointerenter', on);
  row.addEventListener('pointerleave', off);
  row.addEventListener('focusin', on);
  row.addEventListener('focusout', off);
});

if (finePointer) {
  // Case cards: pointer-tracked glow and a slight tilt
  $$('.case').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      if (!reduceMotion) {
        card.style.setProperty('--ry', `${((x - 0.5) * 4).toFixed(2)}deg`);
        card.style.setProperty('--rx', `${((0.5 - y) * 4).toFixed(2)}deg`);
      }
    });
  });
  // Buttons lean towards the pointer
  if (!reduceMotion) {
    $$('.btn, .nav-cta, .hud-play').forEach((btn) => {
      btn.addEventListener('pointermove', (e) => {
        const r = btn.getBoundingClientRect();
        btn.style.setProperty('--tx', `${(((e.clientX - r.left) / r.width - 0.5) * 8).toFixed(1)}px`);
        btn.style.setProperty('--ty', `${(((e.clientY - r.top) / r.height - 0.5) * 6).toFixed(1)}px`);
      });
      btn.addEventListener('pointerleave', () => {
        btn.style.setProperty('--tx', '0px');
        btn.style.setProperty('--ty', '0px');
      });
    });
  }
}

// Headings rise in word by word
for (const h of $$('.split-words')) {
  h.setAttribute('aria-label', h.textContent.replace(/\s+/g, ' ').trim());
  let i = 0;
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of child.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) frag.append(' ');
          else {
            const w = document.createElement('span');
            w.className = 'w';
            w.setAttribute('aria-hidden', 'true');
            w.innerHTML = `<span style="--i:${i++}">${esc(part)}</span>`;
            frag.append(w);
          }
        }
        child.replaceWith(frag);
      } else if (child.nodeType === 1) {
        walk(child);
      }
    }
  };
  walk(h);
}

// Reveal on scroll, with a small stagger between siblings
const io = new IntersectionObserver(
  (entries) => {
    let k = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.style.setProperty('--d', `${Math.min(k++ * 0.07, 0.35)}s`);
      e.target.classList.add('in');
      io.unobserve(e.target);
    }
  },
  { rootMargin: '0px 0px -8% 0px', threshold: 0.06 },
);
$$('.reveal').forEach((n) => io.observe(n));

// Command palette
initPalette({
  data,
  home: './',
  onHome: true,
  actions: {
    section: (id) => {
      setPlaying(false);
      const target = document.getElementById(id);
      if (target) scrollTo(target, { duration: 1.4 });
    },
    play: () => setPlaying(true),
  },
});

// ── 3D scene: loaded after the page is readable ─────────────────────────
async function loadScene() {
  if (!hasGL || !N) return;
  try {
    await fontsReady;
    const { createScene } = await import('./scene.js');
    scene = createScene({
      canvas: $('#gl'),
      prs,
      repos,
      open,
      labelsEl: $('#labels'),
      onSelect: (i) => {
        setPlaying(false);
        goTo(i + 1);
      },
      onHover: (i) => root.classList.toggle('node-hover', i >= 0),
    });
    if (import.meta.env.DEV) Object.assign(window, { __scene: scene, __goTo: (j) => window.scrollTo(0, m.flightTop + j * m.seg) });
    scene.setScroll(scroll.heroT, scroll.f, scroll.back);
    scene.setActive(stop >= 1 && stop <= N ? stop - 1 : -1);
    if (flying) scene.start();
    else scene.still();
    requestAnimationFrame(() => root.classList.add('gl-on'));
  } catch (err) {
    console.warn('3D scene unavailable:', err);
    root.classList.add('no-gl', 'static');
    flying = false;
    measure();
    onScroll(window.scrollY);
  }
}

// ── Boot ────────────────────────────────────────────────────────────────
function countUp(node, ms, delay = 0) {
  const raw = node.dataset.count ?? node.textContent;
  const match = raw.match(/^(\D*)([\d.]+)(.*)$/);
  if (!match || reduceMotion) return;
  const [, pre, num, post] = match;
  const target = parseFloat(num);
  const decimals = (num.split('.')[1] ?? '').length;
  const t0 = performance.now() + delay;
  node.textContent = `${pre}${(0).toFixed(decimals)}${post}`;
  const step = (now) => {
    const t = clamp((now - t0) / ms);
    const v = target * (1 - Math.pow(1 - t, 4));
    node.textContent = `${pre}${v.toFixed(decimals)}${post}`;
    if (t < 1) requestAnimationFrame(step);
    else node.textContent = raw;
  };
  requestAnimationFrame(step);
}

async function boot() {
  measure();
  // a link to one pull request (#pr-12) opens the flight at that stop
  const deep = location.hash.match(/^#pr-(\d+)$/);
  if (deep && flying) {
    const y = m.flightTop + clamp(Number(deep[1]), 1, N) * m.seg;
    lenis ? lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y);
  }
  onScroll(window.scrollY);

  const sceneReady = loadScene();
  const done = () => {
    root.classList.add('ready');
    $$('.stat dd').forEach((dd, i) => countUp(dd, 1500, 800 + i * 90));
    setTimeout(() => el.top.classList.add('settled'), 1400);
  };
  const n = $('#loader-n');
  const bar = $('#loader-bar');
  if (reduceMotion || !n) return done();

  // the counter runs while the scene loads, and never waits long for it
  const counted = new Promise((resolve) => {
    const t0 = performance.now();
    const step = (now) => {
      const t = clamp((now - t0) / 1150);
      const e = 1 - Math.pow(1 - t, 3);
      n.textContent = pad(Math.round(e * N));
      bar.style.transform = `scaleX(${e})`;
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
  await Promise.all([counted, Promise.race([sceneReady, new Promise((r) => setTimeout(r, 3200))])]);
  setTimeout(done, 120);
}

fontsReady.then(boot);
// fonts and images can shift layout after boot
window.addEventListener('load', remeasure);
// a #pr-N link followed while already on the page
window.addEventListener('hashchange', () => {
  const deep = location.hash.match(/^#pr-(\d+)$/);
  if (!deep || !flying) return;
  setPlaying(false);
  goTo(clamp(Number(deep[1]), 1, N));
});
