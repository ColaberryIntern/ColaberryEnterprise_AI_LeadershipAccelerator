/* Site chrome behavior for the static /government/ page (WS1.3).
   The header and footer here are the React site's, rendered to static markup by
   scripts/enterpriseV6/buildGovChrome.js; this file gives them the same behavior the React site
   gets from frontend/src/components/publicV2/behavior/, which is a port of Aleem's kit
   src/js/site.js. Plain script, no build step, no dependencies. Keep the two in step.

     [data-theme-toggle]          light and dark theme (saved under ce-theme; first visit follows
                                  the device); the page body keeps its own light design, only
                                  the chrome follows the theme. LOCKED LIGHT while the page body
                                  is not ported to v6 (WS3.3): the head boot marks <html>
                                  data-ce-theme-lock="light", and then this file keeps the page
                                  light, never touches the saved choice, hides every theme
                                  button and ignores clicks on them (see buildGovChrome.js and
                                  components/publicV2/behavior/v6PortedRoutes.ts)
     [data-menu-toggle]           the phone sheet (#site-menu); Escape closes it and returns focus,
                                  a link in it or a tap on the dimmed page closes it
     .lp-navitem                  Escape shuts a wide menu until the pointer or focus leaves
     header.is-stuck, --read      the bar's shadow after 8px of scroll, and its reading line
     [data-top]                   the back-to-top ring, if the page has one

   The page's own scripts (GOV_RENDER, gnFillGov, gnApplyFamily) are untouched: this file only
   listens for clicks on the elements above and reads nothing they write. */
(function () {
  'use strict';
  var doc = document, root = doc.documentElement, KEY = 'ce-theme';
  var all = function (sel) { return Array.prototype.slice.call(doc.querySelectorAll(sel)); };
  var locked = root.getAttribute('data-ce-theme-lock') === 'light';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Theme ---------- */
  function saved() { try { var t = localStorage.getItem(KEY); return t === 'dark' || t === 'light' ? t : null; } catch (e) { return null; } }
  function system() { try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch (e) { return 'light'; } }
  function setTheme(theme, save) {
    root.setAttribute('data-theme', theme);
    all('[data-theme-toggle]').forEach(function (b) { b.setAttribute('aria-pressed', String(theme === 'dark')); });
    if (save) { try { localStorage.setItem(KEY, theme); } catch (e) { /* private mode: theme lasts for this page only */ } }
  }
  function switchTheme(theme) {
    if (!reduce && doc.startViewTransition) doc.startViewTransition(function () { setTheme(theme, true); });
    else setTheme(theme, true);
  }
  if (locked) {
    setTheme('light', false);
    all('[data-theme-toggle]').forEach(function (b) { b.hidden = true; });
  } else setTheme(saved() || system(), false);

  /* ---------- Menus ---------- */
  function setMenu(open) {
    all('[data-menu-toggle]').forEach(function (t) {
      t.setAttribute('aria-expanded', String(open));
      t.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
    all('.lp-if[data-if="menuOpen"]').forEach(function (el) { el.hidden = !open; });
    all('header').forEach(function (hd) { if (hd.querySelector('[data-menu-toggle]')) hd.classList.toggle('is-open', open); });
  }
  doc.addEventListener('click', function (e) {
    var t = e.target; if (!t || !t.closest) return;
    if (t.matches('header.is-open')) { setMenu(false); return; }
    var theme = t.closest('[data-theme-toggle]');
    if (theme) { if (!locked) switchTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); return; }
    var toggle = t.closest('[data-menu-toggle]');
    if (toggle) { setMenu(toggle.getAttribute('aria-expanded') !== 'true'); return; }
    if (t.closest('#site-menu a')) setMenu(false);
  });
  doc.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var item = e.target && e.target.closest && e.target.closest('.lp-navitem');
    if (item) { item.classList.add('is-shut'); var a = item.querySelector('.b-nav__link'); if (a) a.focus(); }
    var open = doc.querySelector('[data-menu-toggle][aria-expanded="true"]');
    if (open) { setMenu(false); open.focus(); }
  });
  function leave(e) {
    var item = e.target && e.target.closest && e.target.closest('.lp-navitem.is-shut'); if (!item) return;
    if (!e.relatedTarget || !item.contains(e.relatedTarget)) item.classList.remove('is-shut');
  }
  doc.addEventListener('mouseout', leave);
  doc.addEventListener('focusout', leave);

  /* ---------- Header shadow, reading line, back to top ---------- */
  var queued = false;
  function place() {
    queued = false;
    var y = window.scrollY || 0, max = root.scrollHeight - window.innerHeight;
    var read = max > 0 ? Math.min(1, y / max).toFixed(4) : '0';
    all('header').forEach(function (hd) {
      if (!hd.querySelector('.b-nav')) return;
      hd.classList.toggle('is-stuck', y > 8); hd.style.setProperty('--read', read);
    });
    all('[data-top]').forEach(function (up) { up.classList.toggle('is-on', y > window.innerHeight * 0.8); up.style.setProperty('--read', read); });
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(place); } }
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue, { passive: true });
  place();
})();
