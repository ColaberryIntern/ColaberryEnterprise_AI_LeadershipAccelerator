import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { PRICING_FIGURES, TIER_FIGURE } from '../../../config/pricingFigures';
import { PRICING_TIERS, SERVICES_PRICING_NOTE } from '../../../config/v2Pricing';
import type { PricingTier } from '../../../config/v2Pricing';
import { css } from '../homeV6/homeV6Css';
import { HowHead } from '../howItWorksV6/howV6Parts';
import { ACCENT, Fig, LEAD, PRICING_LINKS } from './pricingV6Parts';

/**
 * "Inside Train: Platform licenses" (kit src/pages/pricing.html, sixth section): three plan
 * cards and the line that Build and Guide are scoped on a call.
 *
 * Every word on a card is the live PRICING_TIERS (badge, name, unit, blurb, list, button and
 * its destination); every figure is config/pricingFigures.ts (TIER_FIGURE names which one a plan
 * shows), each the claims registry's approved wording for /pricing. A plan whose figure is not
 * publishable shows no figure rather than a stale one. "Scoped on a call" is the registry's
 * pricing.services wording, lower-cased to sit after the colon as his line has it.
 */

const S = {
  program: css('gap: var(--space-4); padding: var(--space-8)'),
  programLead: css('gap: var(--space-4); padding: var(--space-8); border-color: var(--accent)'),
  badge: css('align-self: flex-start'),
  name: css('margin: 0'),
  priceRow: css('margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2)'),
  price: css('font: 700 49px/1 var(--font-heading); letter-spacing: -0.03em'),
  unit: css('color: var(--fg-muted)'),
  alt: css('margin: 0; color: var(--success)'),
  body: css('flex: none'),
  list: css('flex: 1'),
  note: css('margin: var(--space-6) 0 0; color: var(--fg-muted); max-width: 760px'),
};

function Plan({ t }: { readonly t: PricingTier }): React.ReactElement {
  const fig = TIER_FIGURE[t.key];
  const lead = !!t.featured;
  return (
    <article className="b-program" style={lead ? S.programLead : S.program} data-plan={t.key}>
      <span className={lead ? 'b-badge' : 'b-badge b-badge--neutral'} style={S.badge}>{t.badge}</span>
      <h3 style={S.name}>{t.name}</h3>
      {fig && PRICING_FIGURES[fig.price] ? (
        <p style={S.priceRow}>
          <Fig k={fig.price} style={S.price} />
          {t.unit ? <span className="body-sm" style={S.unit}>{t.unit}</span> : null}
        </p>
      ) : null}
      {fig?.alt && PRICING_FIGURES[fig.alt] ? <p className="label" style={S.alt}><Fig k={fig.alt} /></p> : null}
      <p className="b-program__body" style={S.body}>{t.blurb}</p>
      <ul className="lp-list" style={S.list}>
        {t.includes.map((x) => <li key={x}><Ic name="i-ok" />{x}</li>)}
      </ul>
      <ChromeLink className={lead ? 'b-btn b-btn--block' : 'b-btn b-btn--secondary b-btn--block'} href={t.ctaRoute}>
        {t.ctaLabel}<Ic name="i-arrow" cls="b-icon b-icon--trail" />
      </ChromeLink>
    </article>
  );
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

export default function PricingLicensesBand({ className }: { readonly className: string }): React.ReactElement {
  const scoped = PRICING_FIGURES.services;
  return (
    <section className={className} aria-label="Platform licenses">
      <div className="b-section__inner">
        <HowHead
          eyebrow="Inside Train"
          title={<>Platform licenses, <span style={ACCENT}>if your people are learning.</span></>}
          side={<p className="b-section__lead" style={LEAD}>Train runs on the platform, so this is what a seat on it costs. Build and Guide are scoped engagements and are priced on the call, not here.</p>}
          gap={12}
        />
        <div className="b-programs">
          {PRICING_TIERS.map((t) => <Plan t={t} key={t.key} />)}
        </div>
        <p className="body-sm" style={S.note}>
          Build and Guide are priced separately{scoped ? `: ${lowerFirst(scoped)}` : ''}. {SERVICES_PRICING_NOTE}{' '}
          <ChromeLink href={PRICING_LINKS.services}>See the three services they are delivered through</ChromeLink>.
        </p>
      </div>
    </section>
  );
}
