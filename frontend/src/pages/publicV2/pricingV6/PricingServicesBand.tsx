import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { SERVICE_SHAPES } from '../../../config/v2Pricing';
import type { ServiceShape } from '../../../config/v2Pricing';
import { css, ICON_BOX } from '../homeV6/homeV6Css';
import { HowHead } from '../howItWorksV6/howV6Parts';
import { HOME_WORDED_TERMS } from '../servicesV6/ServicesProgramsBand';
import { SERVICE_ICON } from '../servicesV6/servicesV6Links';
import { Fig, Figures, LEAD, PRICING_LINKS } from './pricingV6Parts';

/**
 * "Build. Guide. Train." (kit src/pages/pricing.html, second section): three `b-program` cards in
 * his bento, then "Bring two figures to the first call."
 *
 * Filled from the live SERVICE_SHAPES (badge, verb, promise, terms, button), with the two terms
 * lines Home and /services already word as he does (HOME_WORDED_TERMS). The one price is Build's
 * Pilot and the one length is Guide's cohort, both from config/pricingFigures.ts. The featured
 * service (Guide) is his dark card. Buttons keep the live destinations.
 */

const S = {
  program: css('gap: var(--space-4); padding: var(--space-8)'),
  programDark: css('gap: var(--space-4); padding: var(--space-8); color: var(--fg); box-shadow: var(--shadow-overlay)'),
  meta: css('justify-content: space-between; align-items: center'),
  verb: css('margin: 0; font-size: 49px; letter-spacing: -0.03em'),
  dot: css('color: var(--accent)'),
  label: css('margin: 0'),
  terms: css('border-top: 1px solid var(--line); padding-top: var(--space-4); margin-top: auto'),
  termsK: css('margin: 0 0 6px; color: var(--fg-muted); text-transform: uppercase'),
  termsV: css('margin: 0; font-size: 20px; line-height: 1.3'),
  price: css('margin: 6px 0 0; color: var(--success)'),
  ask: css('display: flex; flex-wrap: wrap; gap: var(--space-6); justify-content: space-between; align-items: center; margin-top: var(--space-6); padding: var(--space-8); border-radius: calc(var(--radius) + 4px); background: var(--accent-soft)'),
  askText: css('flex: 1 1 420px; max-width: 720px'),
  askH: css('margin: 0 0 var(--space-2)'),
  askP: css('margin: 0; color: var(--fg-muted)'),
};

function Program({ s }: { readonly s: ServiceShape }): React.ReactElement {
  const dark = !!s.featured;
  const termsLabel = HOME_WORDED_TERMS[s.key]?.termsLabel ?? s.termsLabel;
  const terms = HOME_WORDED_TERMS[s.key]?.terms ?? s.terms;
  return (
    <article className="b-program lp-c4" data-theme={dark ? 'dark' : undefined} style={dark ? S.programDark : S.program}>
      <div className="b-program__meta" style={S.meta}>
        <span className="b-feature__icon" style={ICON_BOX}><Ic name={SERVICE_ICON[s.key] || 'i-build'} /></span>
        <span className={dark ? 'b-badge' : 'b-badge b-badge--neutral'}>{s.badge}</span>
      </div>
      <h3 style={S.verb}>{s.verb}<span style={S.dot}>.</span></h3>
      <p className="label" style={S.label}>{s.promise}</p>
      <div style={S.terms}>
        <p className="overline" style={S.termsK}>{termsLabel}</p>
        <p className="label" style={S.termsV}><Figures text={terms} /></p>
        {s.pilotPrice ? <p className="label" style={S.price}>Pilot: <Fig k="pilot" /></p> : null}
      </div>
      <ChromeLink className={dark ? 'b-btn b-btn--block' : 'b-btn b-btn--secondary b-btn--block'} href={s.ctaRoute}>
        {s.ctaLabel}<Ic name="i-arrow" cls="b-icon b-icon--trail" />
      </ChromeLink>
    </article>
  );
}

export default function PricingServicesBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Services and terms">
      <div className="b-section__inner">
        <HowHead
          eyebrow="Three ways to work with us"
          title="Build. Guide. Train."
          side={<p className="b-section__lead" style={LEAD}>All three use Claude Code. Choose by what you need: a custom application built for you, workflows your team builds in the systems you already have, or people trained to do it themselves.</p>}
          gap={12}
        />
        <div className="lp-bento">
          {SERVICE_SHAPES.map((s) => <Program s={s} key={s.key} />)}
        </div>
        <div style={S.ask}>
          <div style={S.askText}>
            <h3 style={S.askH}>Bring two figures to the first call.</h3>
            <p style={S.askP}>What the process costs you today in your people’s time, and what you need AI to return. That is how we pick the demo pilot, and how you will judge it.</p>
          </div>
          <ChromeLink className="b-btn" href={PRICING_LINKS.demoPilot}>Book a demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
        </div>
      </div>
    </section>
  );
}
