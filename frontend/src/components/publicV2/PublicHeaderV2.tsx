import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import MegaMenu from './chrome/MegaMenu';
import PhoneSheet from './chrome/PhoneSheet';
import { isV6Ported } from './behavior/v6PortedRoutes';
import { BrandLink, ChromeLink, Ic, SunMoon } from './chrome/chromeParts';
import { NavItem, PORTAL_LOGIN, PRIMARY_CTA, V2_NAV, currentNavKey } from './chrome/chromeNav';
import { useNavMenus } from './navMenus';

export { V2_NAV } from './chrome/chromeNav';
export type { NavItem } from './chrome/chromeNav';

/**
 * PublicHeaderV2: the enterprise site v6 header, ported from Aleem's kit
 * (src/partials/header.html, built by tools/components.py header()). Markup and class names
 * are his, kept exactly; they are the contract with his CSS (styles/enterpriseV6) and motion.
 *
 * One floating bar, sticky at every width (RULES 4.5). Five places on the bar (V2_NAV);
 * Services, Who it's for and Proof open wide menus on hover and keyboard focus from CSS alone,
 * so their links are real markup that works without JavaScript. Log in, the one primary action
 * and the theme switch sit on the right. Below 1090px of bar width the links move into the
 * phone sheet (#site-menu).
 *
 * Proof and the Government column are built from live data (navMenus.ts).
 *
 * Behavior lives in behavior/ (WS1.3), wired through these data- attributes from the layout, the
 * way Aleem's site.js is: the phone sheet ([data-menu-toggle], #site-menu) and Escape on a wide
 * menu (.lp-navitem is-shut) in useHeaderMenus, the theme switch ([data-theme-toggle]) in
 * useEnterpriseTheme, the is-stuck shadow and the --read line in useScrollChrome. /government/
 * gets the same from public/government/ent6-behavior.js.
 */

export interface PublicHeaderV2Props {
  /** Overridable so tests and future IA changes do not require editing markup. */
  navItems?: readonly NavItem[];
}

function PublicHeaderV2({ navItems = V2_NAV }: PublicHeaderV2Props): React.ReactElement {
  const location = useLocation();
  const headerRef = useRef<HTMLElement | null>(null);
  const menus = useNavMenus();
  const current = currentNavKey(location.pathname);
  // Dark only on pages already ported to v6; elsewhere the theme buttons are hidden
  // (behavior/v6PortedRoutes.ts). useEnterpriseTheme keeps the same rule on the live DOM.
  const themeHidden = !isV6Ported(location.pathname);

  /*
     A menu stays open while focus is inside it (:focus-within). On a static site a click loads
     a new page, which drops focus; here the router swaps the page in place, so the link just
     clicked would keep its menu open over the new page. Release focus on navigation.
  */
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && headerRef.current?.contains(active)) active.blur();
  }, [location.pathname, location.search]);

  const top = (item: NavItem): React.ReactElement => {
    const link = (
      <ChromeLink
        className="b-nav__link"
        data-nav={item.key}
        aria-current={current === item.key ? 'page' : undefined}
        href={item.to}
      >
        <Ic name={item.icon} cls="b-icon b-icon--sm lp-ni" />
        {item.label}
        {item.menu ? <Ic name="i-chev" cls="b-icon b-icon--sm lp-caret" /> : null}
      </ChromeLink>
    );
    if (!item.menu) return <React.Fragment key={item.key}>{link}</React.Fragment>;
    return (
      <span key={item.key} className="lp-navitem lp-navitem--wide">
        {link}
        <MegaMenu name={item.menu} mega={menus[item.menu]} />
      </span>
    );
  };

  return (
    <header
      data-v6=""
      ref={headerRef}
      style={{ position: 'sticky', top: 0, zIndex: 20, padding: '14px var(--page-padding)', background: 'var(--bg)' }}
    >
      <nav className="b-nav" aria-label="Main" style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <BrandLink />
        <div className="b-nav__links">
          <span className="lp-navmain">{navItems.map(top)}</span>
          <ChromeLink className="b-nav__link lp-login" href={PORTAL_LOGIN}>
            <Ic name="i-login" cls="b-icon b-icon--sm" />
            Log in
          </ChromeLink>
          <ChromeLink className="b-btn b-btn--sm" href={PRIMARY_CTA.to}>
            {PRIMARY_CTA.label}
            <Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" />
          </ChromeLink>
        </div>
        <ChromeLink className="b-btn b-btn--sm lp-bar-cta" href={PRIMARY_CTA.to}>
          {PRIMARY_CTA.label}
        </ChromeLink>
        <button
          className="b-btn b-btn--ghost b-btn--icon lp-theme"
          type="button"
          aria-label="Dark theme"
          aria-pressed="false"
          data-theme-toggle=""
          hidden={themeHidden}
        >
          <SunMoon />
        </button>
        <button
          className="b-btn b-btn--ghost b-btn--icon b-nav__menu"
          type="button"
          aria-label="Open menu"
          aria-expanded="false"
          aria-controls="site-menu"
          data-menu-toggle=""
        >
          <span className="lp-burger" aria-hidden="true">
            <i />
            <i />
          </span>
        </button>
        <PhoneSheet items={navItems} current={current} themeHidden={themeHidden} />
      </nav>
    </header>
  );
}

export default PublicHeaderV2;
