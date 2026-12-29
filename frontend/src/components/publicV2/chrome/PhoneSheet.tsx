import React from 'react';
import { NAV_MORE, NavItem, NavKey, PORTAL_LOGIN, PRIMARY_CTA } from './chromeNav';
import { ChromeLink, Ic, SunMoon } from './chromeParts';

/**
 * The phone sheet (#site-menu): under 1090px of bar width the links move here. The five places
 * are rows with an icon tile, a label and one line; the pages that live inside menus follow as
 * a small list. Rendered `hidden`; opening it ([data-menu-toggle]) and the theme switch
 * ([data-theme-toggle]) are wired by the behavior layer (behavior/useHeaderMenus.ts and
 * behavior/useEnterpriseTheme.ts), not here.
 */
export default function PhoneSheet({ items, current, themeHidden = false }: {
  readonly items: readonly NavItem[];
  readonly current: NavKey | null;
  /** Hide the theme button: the page is not ported to v6 yet (behavior/v6PortedRoutes.ts). */
  readonly themeHidden?: boolean;
}): React.ReactElement {
  return (
    <div className="lp-if" id="site-menu" data-if="menuOpen" hidden>
      <div className="lp-menu b-drawer__nav" style={{ flexBasis: '100%' }}>
        {items.map((item) => (
          <ChromeLink
            key={item.key}
            data-nav={item.key}
            aria-current={current === item.key ? 'page' : undefined}
            href={item.to}
          >
            <span className="lp-mi">
              <Ic name={item.icon} />
            </span>
            <span className="lp-mt">
              {item.label}
              <small>{item.blurb}</small>
            </span>
            <Ic name="i-chev" cls="b-icon b-icon--sm lp-mc" />
          </ChromeLink>
        ))}
        <p className="lp-more">
          {NAV_MORE.map((m) => (
            <ChromeLink key={m.to} href={m.to}>
              <Ic name={m.icon} cls="b-icon b-icon--sm" />
              {m.label}
            </ChromeLink>
          ))}
          <ChromeLink href={PORTAL_LOGIN}>
            <Ic name="i-login" cls="b-icon b-icon--sm" />
            Log in
          </ChromeLink>
        </p>
        <button className="b-btn b-btn--secondary b-btn--block" type="button" aria-pressed="false" data-theme-toggle="" hidden={themeHidden}>
          <SunMoon />
          Dark theme
        </button>
        <ChromeLink className="b-btn b-btn--block" href={PRIMARY_CTA.to}>
          {PRIMARY_CTA.label}
        </ChromeLink>
      </div>
    </div>
  );
}
