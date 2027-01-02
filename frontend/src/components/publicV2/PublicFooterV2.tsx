import React from 'react';
import { Claim, canShow } from './Claim';
import { BrandLink, ChromeLink, isRouterHref } from './chrome/chromeParts';
import { FOOTER_GROUPS } from './chrome/chromeNav';

/**
 * PublicFooterV2: the enterprise site v6 footer, ported from Aleem's kit
 * (src/partials/footer.html, tools/components.py footer() and FOOTER). Class names are his.
 *
 * The two brand lines resolve through the claims registry, so nothing unverified can be added
 * here by editing markup. The data notice ("What we collect") is linked and resolves; there is
 * no Terms link because no terms page exists.
 */

/** Router destinations; each must be a declared route (consentAndSeo.test.tsx). */
export const FOOTER_LINKS: readonly string[] = FOOTER_GROUPS.flatMap((g) => g.links.map((l) => l.to)).filter(isRouterHref);
/** Pages served as static files (the government page); each must exist under public/. */
export const FOOTER_STATIC_LINKS: readonly string[] = FOOTER_GROUPS.flatMap((g) => g.links.map((l) => l.to)).filter(
  (to) => !isRouterHref(to),
);

function PublicFooterV2(): React.ReactElement {
  const year = new Date().getFullYear();

  return (
    <footer className="b-footer" data-v6="">
      <div className="b-footer__inner lp-foot">
        <div>
          <BrandLink />
          <p className="b-footer__blurb">
            <Claim claimKey="positioning.primary" />
          </p>
          {canShow('anthropic.capability') ? (
            <p className="b-footer__blurb" style={{ marginTop: 'var(--space-2)' }}>
              <Claim claimKey="anthropic.capability" />
            </p>
          ) : null}
        </div>
        {FOOTER_GROUPS.map((group) => (
          <nav key={group.heading} aria-label={group.heading}>
            <h2>{group.heading}</h2>
            <ul>
              {group.links.map((link) => (
                <li key={`${link.to}|${link.label}`}>
                  <ChromeLink href={link.to}>{link.label}</ChromeLink>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="b-footer__legal">
        <span>&copy; {year} Colaberry Inc. All rights reserved.</span>
        <a href="mailto:info@colaberry.com" style={{ color: 'inherit' }}>
          info@colaberry.com
        </a>
      </div>
    </footer>
  );
}

export default PublicFooterV2;
