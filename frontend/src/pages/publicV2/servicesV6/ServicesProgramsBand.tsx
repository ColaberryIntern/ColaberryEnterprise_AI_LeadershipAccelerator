import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { SERVICE_SHAPES } from '../../../config/v2Pricing';
import type { ServiceShape } from '../../../config/v2Pricing';
import { css, ICON_BOX } from '../homeV6/homeV6Css';
import { SectionHead, ServicesArt } from './servicesOverviewArt';
import { SERVICE_ICON, serviceHref } from './servicesV6Links';

/**
 * "Three services. One question each." (kit src/pages/services.html, second section): one
 * `b-program` card per service, Aleem's markup, filled from the live SERVICE_SHAPES
 * (config/v2Pricing.ts), the same source /pricing and the live cards read, so the two pages
 * cannot describe two different offers. The featured service (Guide) is his dark card.
 *
 * No figure: SERVICE_SHAPES carries Build's Pilot price, and the Services pages leave it out
 * (ServiceShape.pilotPrice; ServicesV2.test asserts no currency figure renders here).
 *
 * TWO TERMS LINES ARE WORDED AS ON HOME. The live Home's Build/Guide/Train cards (Release 1,
 * homeV6/ServicesBand.tsx) already carry Aleem's wording of two terms lines: "Starts with a
 * pilot" and "A Forward Deployed Engineer (FDE) assigned to your account". The same cards here
 * say the same thing, so Home and /services read alike and the page matches his dist/ (the
 * longer Train line wraps to two lines on a phone; SERVICE_SHAPES' shorter one shifted the whole
 * page 22 px). Same facts, no new claim; SERVICE_SHAPES is unchanged and still feeds /pricing
 * and the service pages' heroes. ServicesV2.test.tsx holds these to what Home renders.
 */

const S = {
  program: css('gap: var(--space-4); padding: var(--space-8)'),
  programDark: css('gap: var(--space-4); padding: var(--space-8); color: var(--fg); box-shadow: var(--shadow-overlay)'),
  meta: css('justify-content: space-between; align-items: center'),
  verb: css('margin: 0; font-size: 49px; letter-spacing: -0.03em'),
  dot: css('color: var(--accent)'),
  label: css('margin: 0'),
  body: css('flex: none'),
  terms: css('border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-4); background: var(--bg)'),
  termsK: css('margin: 0 0 6px; color: var(--fg-muted); text-transform: uppercase'),
  termsV: css('margin: 0; font-size: 16px'),
  list: css('flex: 1'),
  accent: css('color: var(--accent)'),
};

/** The two terms lines as the live Home words them (see above); everything else is SERVICE_SHAPES. */
export const HOME_WORDED_TERMS: Readonly<Record<string, { readonly termsLabel?: string; readonly terms?: string }>> = {
  build: { termsLabel: 'Starts with a pilot' },
  train: { terms: 'A Forward Deployed Engineer (FDE) assigned to your account' },
};

function Program({ s }: { readonly s: ServiceShape }): React.ReactElement {
  const dark = !!s.featured;
  const termsLabel = HOME_WORDED_TERMS[s.key]?.termsLabel ?? s.termsLabel;
  const terms = HOME_WORDED_TERMS[s.key]?.terms ?? s.terms;
  return (
    <article id={s.key} className="b-program" data-theme={dark ? 'dark' : undefined} style={dark ? S.programDark : S.program}>
      <div className="b-program__meta" style={S.meta}>
        <span className="b-feature__icon" style={ICON_BOX}><Ic name={SERVICE_ICON[s.key] || 'i-build'} /></span>
        <span className={dark ? 'b-badge' : 'b-badge b-badge--neutral'}>{s.badge}</span>
      </div>
      <h3 style={S.verb}>{s.verb}<span style={S.dot}>.</span></h3>
      <p className="label" style={S.label}>{s.promise}</p>
      <p className="b-program__body" style={S.body}>{s.blurb}</p>
      <div style={S.terms}>
        <p className="overline" style={S.termsK}>{termsLabel}</p>
        <p className="label" style={S.termsV}>{terms}</p>
      </div>
      <ul className="lp-list" style={S.list}>
        {s.includes.map((n) => <li key={n}><Ic name="i-ok" />{n}</li>)}
      </ul>
      <ChromeLink className={dark ? 'b-btn b-btn--block' : 'b-btn b-btn--secondary b-btn--block'} href={serviceHref(s.key)}>
        See how {s.verb} works<Ic name="i-arrow" cls="b-icon b-icon--trail" />
      </ChromeLink>
    </article>
  );
}

export default function ServicesProgramsBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Services">
      <div className="b-section__inner">
        <SectionHead eyebrow="Choose by what you need" art={<ServicesArt />}>
          Three services. <span style={S.accent}>One question each.</span>
        </SectionHead>
        <div className="b-programs">
          {SERVICE_SHAPES.map((s) => <Program s={s} key={s.key} />)}
        </div>
      </div>
    </section>
  );
}
