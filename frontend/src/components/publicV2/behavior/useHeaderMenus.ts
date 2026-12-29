import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { shareListener } from './sharedListener';

/**
 * The header's menus, ported from Aleem's kit (src/js/site.js "Nav menu", the Escape handler and
 * the `.lp-navitem` block). Wired through his markup hooks, read from the DOM on every event, so
 * any markup carrying them works and no React state can drift from what is on screen:
 *
 *   [data-menu-toggle]            the phone menu button (aria-expanded, aria-label)
 *   .lp-if[data-if="menuOpen"]    the phone sheet (#site-menu), shown by removing `hidden`
 *   header.is-open                dims the page behind the open sheet; a tap on it closes the sheet
 *   .lp-navitem                   a wide menu (opens from CSS on hover and focus); Escape adds
 *                                 `is-shut` until the pointer or focus leaves it
 *
 * Opening and closing follow site.js exactly. Escape closes the phone menu and returns focus to
 * its button; choosing a link in it closes it; so does a route change (the router swaps the page
 * in place, where a static site would have loaded a new one with the menu shut).
 */

export function isMenuOpen(doc: Document): boolean {
  return !!doc.querySelector('[data-menu-toggle][aria-expanded="true"]');
}

/** site.js setMenu(). */
export function setMenu(doc: Document, open: boolean): void {
  doc.querySelectorAll('[data-menu-toggle]').forEach((t) => {
    t.setAttribute('aria-expanded', String(open));
    t.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  });
  doc.querySelectorAll<HTMLElement>('.lp-if[data-if="menuOpen"]').forEach((el) => { el.hidden = !open; });
  doc.querySelectorAll('header').forEach((hd) => {
    if (hd.querySelector('[data-menu-toggle]')) hd.classList.toggle('is-open', open);
  });
}

const asElement = (t: EventTarget | null): Element | null =>
  t && typeof (t as Element).closest === 'function' ? (t as Element) : null;

export function onMenuClick(e: Event): void {
  const target = asElement(e.target);
  if (!target) return;
  // A tap on the dimmed page (the open header's backdrop, its ::before) closes the menu.
  if (target.matches('header.is-open')) { setMenu(document, false); return; }
  const toggle = target.closest('[data-menu-toggle]');
  if (toggle) { setMenu(document, toggle.getAttribute('aria-expanded') !== 'true'); return; }
  if (target.closest('#site-menu a')) setMenu(document, false);
}

export function onMenuKeydown(e: Event): void {
  if ((e as KeyboardEvent).key !== 'Escape') return;
  const item = asElement(e.target)?.closest('.lp-navitem');
  if (item) {
    item.classList.add('is-shut');
    const link = item.querySelector<HTMLElement>('.b-nav__link');
    if (link) link.focus();
  }
  const open = document.querySelector<HTMLElement>('[data-menu-toggle][aria-expanded="true"]');
  if (open) { setMenu(document, false); open.focus(); }
}

/** `is-shut` lasts until the pointer or focus leaves the menu item (pointerleave, focusout). */
function onLeave(e: Event): void {
  const item = asElement(e.target)?.closest('.lp-navitem.is-shut');
  if (!item) return;
  const to = (e as FocusEvent | PointerEvent).relatedTarget as Node | null;
  if (!to || !item.contains(to)) item.classList.remove('is-shut');
}

export default function useHeaderMenus(): void {
  const { pathname, search } = useLocation();

  useEffect(() => {
    const releases = [
      shareListener('ent6-menu-click', document, 'click', onMenuClick),
      shareListener('ent6-menu-keydown', document, 'keydown', onMenuKeydown),
      shareListener('ent6-menu-pointerout', document, 'pointerout', onLeave),
      shareListener('ent6-menu-mouseout', document, 'mouseout', onLeave),
      shareListener('ent6-menu-focusout', document, 'focusout', onLeave),
    ];
    return () => releases.forEach((r) => r());
  }, []);

  useEffect(() => {
    if (isMenuOpen(document)) setMenu(document, false);
    document.querySelectorAll('.lp-navitem.is-shut').forEach((el) => el.classList.remove('is-shut'));
  }, [pathname, search]);
}
