import '@fontsource-variable/bricolage-grotesque/opsz.css';
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '@fontsource/instrument-serif/400-italic.css';
import 'lenis/dist/lenis.css';
import './styles.css';

import Lenis from 'lenis';
import data from 'virtual:site-data';
import { createScene } from './scene.js';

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

const { prs, repos } = data;
const N = prs.length;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── 3D scene (the page works without it) ────────────────────────────────
let scene = null;
try {
  if (!N) throw new Error('no data');
  scene = createScene({
    canvas: $('#gl'),
    prs,
    repos,
    labelsEl: $('#labels'),
    onSelect: (i) => goTo(i + 1),
  });
} catch (err) {
  console.warn('3D scene unavailable:', err);
  root.classList.add('no-gl', 'static');
}
if (import.meta.env.DEV) Object.assign(window, { __scene: scene, __goTo: (j) => window.scrollTo(0, document.querySelector('#line').offsetTop + j * (window.__seg?.() ?? 300)) });
const flying = Boolean(scene) && !reduceMotion;
if (!flying) root.classList.add('static');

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
  content: $('.content'),
  top: $('#topbar'),
  intro: $('#hud-intro'),
  card: $('#hud-card'),
  outro: $('#hud-outro'),
  rail: $('#rail'),
  date: $('#hud-date'),
  hint: $('#hint'),
};
const ticks = $$('.tick', el.rail);
const m = { vh: 1, seg: 300, flightTop: 0, flightEnd: 0, docEnd: 1 };

function measure() {
  m.vh = window.innerHeight;
  if (flying) {
    m.seg = clamp(m.vh * 0.3, 210, 320);
    el.flight.style.height = `${Math.round((N + 1) * m.seg + m.vh)}px`;
  }
  m.flightTop = el.flight.offsetTop;
  m.flightEnd = m.flightTop + (N + 1) * m.seg;
  m.docEnd = Math.max(document.documentElement.scrollHeight - m.vh, m.flightEnd + 1);
}

if (import.meta.env.DEV) window.__seg = () => m.seg;

/** Scroll to stop j of the flight: 0 = intro, 1..N = pull requests, N+1 = outro. */
function goTo(j) {
  scrollTo(m.flightTop + clamp(j, 0, N + 1) * m.seg);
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
};
const KIND = { fix: 'Fix', feature: 'Feature', docs: 'Docs' };
const fmtDate = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
};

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
  if (scene) scene.state.active = isPr ? j - 1 : -1;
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

  const heroT = clamp(y / Math.max(m.flightTop, 1));
  const f = clamp((y - m.flightTop) / m.seg, 0, N + 1);
  const L = scene.layout;
  const s = scene.state;

  // focus point on the trunk: piecewise between intro, each merge, outro
  const anchor = (j) => (j <= 0 ? L.start : j > N ? L.end : L.um[j - 1]);
  const j0 = Math.floor(f);
  s.uTarget = anchor(j0) + (anchor(j0 + 1) - anchor(j0)) * (f - j0);

  s.a = smooth(0, 1, heroT * 0.28 + clamp(f / 0.85) * 0.72);
  s.b = smooth(N + 0.25, N + 1, f);
  s.back = clamp((y - m.flightEnd) / (m.docEnd - m.flightEnd));
  s.lit = y <= m.flightTop ? 1 : Math.max(1 - smooth(0, 0.6, f), smooth(N + 0.15, N + 0.85, f));
  s.labels = smooth(0.45, 0.95, f) * (1 - smooth(N + 0.15, N + 0.6, f));

  setStop(Math.round(f));
  root.style.setProperty('--scrim', (smooth(m.flightEnd + m.vh * 0.05, m.flightEnd + m.vh * 0.8, y) * 0.86).toFixed(3));
}

if (lenis) lenis.on('scroll', ({ scroll }) => onScroll(scroll));
else window.addEventListener('scroll', () => onScroll(window.scrollY), { passive: true });

window.addEventListener('resize', () => {
  measure();
  onScroll(window.scrollY);
  if (scene && !flying) scene.still();
});

// ── Controls ────────────────────────────────────────────────────────────
ticks.forEach((t, i) => t.addEventListener('click', () => goTo(i + 1)));

window.addEventListener('keydown', (e) => {
  if (!flying || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) return;
  const y = window.scrollY;
  if (y < m.flightTop - m.vh * 0.5 || y > m.flightEnd + m.vh * 0.2) return;
  const cur = Math.round(clamp((y - m.flightTop) / m.seg, 0, N + 1));
  if (e.key === 'ArrowRight' || e.key === 'j') goTo(cur + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'k') goTo(cur - 1);
  else return;
  e.preventDefault();
});

// in-page links without Lenis (reduced motion) fall back to the browser default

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

// Case cards: pointer-tracked glow and a slight tilt
if (window.matchMedia('(hover: hover)').matches) {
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

function boot() {
  measure();
  onScroll(window.scrollY);
  if (scene) flying ? scene.start() : scene.still();

  const n = $('#loader-n');
  const bar = $('#loader-bar');
  const done = () => {
    root.classList.add('ready');
    $$('.stat dd').forEach((dd, i) => countUp(dd, 1500, 800 + i * 90));
    setTimeout(() => el.top.classList.add('settled'), 1400);
  };
  if (reduceMotion || !n) return done();
  const t0 = performance.now();
  const ms = 1150;
  const step = (now) => {
    const t = clamp((now - t0) / ms);
    const e = 1 - Math.pow(1 - t, 3);
    n.textContent = pad(Math.round(e * N));
    bar.style.transform = `scaleX(${e})`;
    if (t < 1) requestAnimationFrame(step);
    else setTimeout(done, 140);
  };
  requestAnimationFrame(step);
}

if (document.fonts?.ready) {
  Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1800))]).then(boot);
} else {
  boot();
}
// fonts and images can shift layout after boot
window.addEventListener('load', () => {
  measure();
  onScroll(window.scrollY);
});
