import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { SERVICE_SHAPES } from '../../../config/v2Pricing';
import { css } from '../homeV6/homeV6Css';
import { SERVICE_ICON, serviceHref } from '../servicesV6/servicesV6Links';

/**
 * "Whoever builds it, you see it." (kit platform.json `trio`): his dark island, three cards, one
 * per service, each linking to the live service page (his services-build.html and so on). The
 * service names come from SERVICE_SHAPES; the card words are his, the same as the V2 page's.
 */

const S = {
  island: css('background: var(--bg); color: var(--fg)'),
  grid: css('--min: 280px'),
};

const WHAT_YOU_SEE: Readonly<Record<string, readonly [string, string]>> = {
  build: ['Watch your application take shape', 'Every release of your custom application, with its owner, its progress and its ROI case.'],
  guide: ['Run your cohort', 'Every workflow your team is automating, the weekly scrum, and each builder’s progress.'],
  train: ['Track your learners', 'Your assigned FDE and your managers see the same view of who is ready, and why.'],
};

export default function PlatformTrioBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-island" data-theme="dark" style={S.island}>
      <div className="b-section__inner">
        <div className="c-head"><div><p className="b-eyebrow">One platform, three services</p><h2 className="b-section__title">Whoever builds it, you see it.</h2></div></div>
        <div className="c-grid" style={S.grid}>
          {SERVICE_SHAPES.map((s) => (
            <article className="b-card lp-lift c-card" key={s.key}>
              <span className="b-feature__icon"><Ic name={SERVICE_ICON[s.key] || 'i-build'} /></span>
              <p className="c-label">{s.verb}</p>
              <h3>{WHAT_YOU_SEE[s.key][0]}</h3>
              <p>{WHAT_YOU_SEE[s.key][1]}</p>
              <ChromeLink className="b-btn b-btn--ghost b-btn--sm c-card__link" href={serviceHref(s.key)}>See {s.verb}<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
