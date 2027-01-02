import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import type { ServiceShape } from '../../../config/v2Pricing';
import type { ServicePage } from '../../../config/v2ServicePages';
import { SERVICES_LINKS } from './servicesV6Links';

/**
 * A service page's hero (kit src/content/services-*.json `hero`, drawn by tools/components.py):
 * crumbs, the verb, the promise, the lead and two buttons, beside the accent panel that states
 * the commercial shape. Every word comes from the live data: the copy and buttons from
 * v2ServicePages.ts, the panel's label and headline from SERVICE_SHAPES (v2Pricing.ts), so this
 * page and /pricing cannot disagree. Terms only, never a figure.
 */
export default function ServiceDetailHero({ page, shape }: {
  readonly page: ServicePage;
  readonly shape: ServiceShape;
}): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero c-heroSec">
      <div className="b-section__inner">
        <p className="b-crumbs">
          <ChromeLink href={SERVICES_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <ChromeLink href={SERVICES_LINKS.services}>Services</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{page.verb}</span>
        </p>
        <div className="c-hero">
          <div>
            <h1 className="b-hero__title c-hero__title">{page.verb}.</h1>
            <p className="c-hero__sub">{page.promise}</p>
            <p className="c-hero__lead">{page.heroLede}</p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={page.ctaRoute}>{page.ctaLabel}<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
              <ChromeLink className="b-btn b-btn--secondary" href={page.secondaryRoute}>{page.secondaryLabel}</ChromeLink>
            </div>
          </div>
          <div className="c-hero__aside">
            <div className="c-panel c-panel--accent">
              <p className="c-label">{shape.termsLabel}</p>
              <h2 className="c-h3">{shape.terms}</h2>
              <p className="c-muted">{page.termsNote}</p>
              <ul className="lp-list">
                {page.heroList.map((n) => <li key={n}><Ic name="i-ok" cls="b-icon b-icon--sm" />{n}</li>)}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
