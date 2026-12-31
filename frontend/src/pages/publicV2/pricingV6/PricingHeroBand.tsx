import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css, FG } from '../homeV6/homeV6Css';
import { ACCENT, ACCOUNT_LABEL, PRICING_LINKS } from './pricingV6Parts';

/**
 * The Pricing hero (kit src/pages/pricing.html, first section): crumbs, the title with its accent
 * phrase, the lead, two buttons, and the row of status badges and proof points under a rule.
 * His markup; the words are the live hero's (HeroPricingV8, now deleted), which his copy matches.
 * Both buttons keep the live destinations; the second keeps the live label.
 */

const S = {
  hero: css('padding-top: var(--space-8)'),
  crumbs: css('margin: 0 0 var(--space-8)'),
  row: css('display: flex; flex-wrap: wrap; gap: var(--space-8) var(--space-16); align-items: flex-start'),
  title: css('flex: 999 1 560px; min-width: 0; margin: 0'),
  side: css('flex: 1 1 340px; min-width: 0; padding-top: var(--space-2)'),
  lead: css('margin: 0 0 var(--space-6); font-size: 17px; max-width: 480px'),
  proof: css('list-style: none; margin: var(--space-12) 0 0; padding: var(--space-6) 0 0; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-6); align-items: center; font-size: 14px; color: var(--fg-muted)'),
};

const STATUS = ['Processes mapped', 'Demo pilot running', 'Return proven'];
const PROOF = ['Built on Claude & Claude Code', 'Certification path included', 'Three services, one shape each'];

export default function PricingHeroBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero" style={S.hero}>
      <div className="b-section__inner">
        <p className="b-crumbs" style={S.crumbs}>
          <ChromeLink href={PRICING_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Pricing</span>
        </p>
        <div style={S.row}>
          <h1 className="b-hero__title" style={S.title}>Three services. <span style={ACCENT}>Simple terms for each.</span></h1>
          <div style={S.side}>
            <p className="b-hero__lead" style={S.lead}>One commercial shape per service. <strong style={FG}>Agreed in writing before work starts.</strong> No license fees disguised as transformation. Every engagement starts the same way, with a <strong style={FG}>demo pilot on one of your own processes</strong>, so the decision comes after you have seen AI run on your real work, not before.</p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={PRICING_LINKS.enquire}>Book a demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
              <ChromeLink className="b-btn b-btn--secondary" href={PRICING_LINKS.account}>{ACCOUNT_LABEL}</ChromeLink>
            </div>
          </div>
        </div>
        <ul style={S.proof}>
          {STATUS.map((s) => <li className="b-badge b-badge--success" key={s}><Ic name="i-ok" />{s}</li>)}
          {PROOF.map((p) => <li key={p}>{p}</li>)}
        </ul>
      </div>
    </section>
  );
}
