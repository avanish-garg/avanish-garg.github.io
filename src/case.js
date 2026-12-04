// Script for the static case pages (case/<slug>/): fonts, styles, reveal
// animations, the command palette, and keyboard navigation between cases.

import '@fontsource-variable/bricolage-grotesque/opsz.css';
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';

import data from 'virtual:site-data';
import { initPalette } from './palette.js';

const home = document.body.dataset.home || '../../';
initPalette({ data, home });

// reveal on scroll, with a small stagger between siblings
const io = new IntersectionObserver(
  (entries) => {
    let k = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.style.setProperty('--d', `${Math.min(k++ * 0.08, 0.4)}s`);
      e.target.classList.add('in');
      io.unobserve(e.target);
    }
  },
  { rootMargin: '0px 0px -6% 0px', threshold: 0.05 },
);
for (const n of document.querySelectorAll('.reveal')) io.observe(n);

// copy the link to this case
for (const btn of document.querySelectorAll('[data-copy]')) {
  btn.addEventListener('click', async () => {
    const label = btn.querySelector('span');
    try {
      await navigator.clipboard.writeText(window.location.href.split('#')[0]);
      label.textContent = 'Link copied';
    } catch {
      label.textContent = 'Copy failed';
    }
    setTimeout(() => (label.textContent = 'Copy link'), 1800);
  });
}

// ← / → move between cases
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) return;
  const rel = e.key === 'ArrowLeft' ? 'prev' : e.key === 'ArrowRight' ? 'next' : null;
  const link = rel && document.querySelector(`a[rel="${rel}"]`);
  if (link) window.location.href = link.href;
});
