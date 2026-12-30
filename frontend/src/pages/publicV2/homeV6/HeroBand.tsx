import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css } from './homeV6Css';
import { HOME_LINKS } from './homeV6Links';
import HeroStack from './HeroStack';
import RolloutBoard from './RolloutBoard';

/**
 * The Home hero (kit src/pages/index.html, first section): the card stack, the headline, the two
 * calls to action, the rollout board and the prove / measure / grow steps. `.lp-hero` is the hook
 * the motion layer looks for (contour background, headline word by word); without motion every
 * part is already in its finished place.
 *
 * Calls to action keep the live Home's destinations: "Book a demo pilot" -> /demo-pilot and
 * "Compare the three services" -> /services (the live hero's two buttons).
 */

const S = {
  section: css('padding-top: var(--space-12)'),
  kicker: css('display: flex; align-items: center; gap: var(--space-3); margin: 0 0 var(--space-6); flex-wrap: wrap'),
  eyebrow: css('margin: 0'),
  row: css('display: flex; flex-wrap: wrap; gap: var(--space-8) var(--space-16); align-items: flex-start'),
  title: css('flex: 999 1 560px; min-width: 0; margin: 0; font-size: clamp(40px, 6.6cqw, 80px); line-height: 0.98; letter-spacing: -0.035em'),
  accent: css('color: var(--accent)'),
  side: css('flex: 1 1 340px; min-width: 0; padding-top: var(--space-2)'),
  lead: css('margin: 0 0 var(--space-6); font-size: 17px; max-width: 480px'),
  strong: css('color: var(--fg)'),
  steps: css('list-style: none; margin: var(--space-16) 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--space-8) var(--space-12)'),
  step: css('display: flex; gap: var(--space-4); align-items: flex-start'),
  stepN: css('font: 700 49px/0.9 var(--font-heading); letter-spacing: -0.03em; color: var(--accent)'),
  stepBody: css('border-left: 1px solid var(--line); padding-left: var(--space-4)'),
  stepEyebrow: css('margin-bottom: 4px'),
  stepH: css('margin: 0 0 var(--space-2)'),
  stepLink: css('color: var(--fg); text-decoration: none'),
  stepText: css('margin: 0; color: var(--fg-muted)'),
};

const STEPS: readonly { n: string; eyebrow: string; title: string; to: string; text: string }[] = [
  { n: '01', eyebrow: 'Prove', title: 'We prove it.', to: HOME_LINKS.demoPilot, text: 'One of your workflows, built with Claude Code, with a value estimate you agree to before we start.' },
  { n: '02', eyebrow: 'Measure', title: 'We measure it.', to: HOME_LINKS.howItWorks, text: 'Once it’s running, we compare what it returns with what we estimated: savings, added profit, and time that turned into money.' },
  { n: '03', eyebrow: 'Expand', title: 'We grow it.', to: HOME_LINKS.pricing, text: 'Go bigger whenever you’re ready. If you’d rather, let the value it proves fund the next workflow.' },
];

export default function HeroBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero lp-hero--stack" aria-labelledby="h-t" style={S.section}>
      <HeroStack />
      <div className="b-section__inner">
        <p style={S.kicker}><span className="b-badge">Claude Code</span><span className="b-eyebrow" style={S.eyebrow}>Colaberry Enterprise AI</span></p>
        <div style={S.row}>
          <h1 className="b-hero__title" id="h-t" style={S.title}>We build, guide and train your company <span className="lp-swoosh" style={S.accent}>into AI.</span></h1>
          <div style={S.side}>
            <p className="b-hero__lead" style={S.lead}>We design a custom application around your business, or guide your team to automate its own workflows. We find where the return is, <strong style={S.strong}>prove it with a pilot</strong>, then keep going, one department at a time or company-wide. <strong style={S.strong}>Each win can help pay for the next.</strong></p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={HOME_LINKS.demoPilot}>Book a demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
              <ChromeLink className="b-btn b-btn--secondary" href={HOME_LINKS.services}>Compare the three services</ChromeLink>
            </div>
          </div>
        </div>
        <RolloutBoard />
        <ol style={S.steps}>
          {STEPS.map((s) => (
            <li style={S.step} key={s.n}>
              <span className="b-tabular" style={S.stepN}>{s.n}</span>
              <div style={S.stepBody}>
                <p className="b-eyebrow" style={S.stepEyebrow}>{s.eyebrow}</p>
                <h3 style={S.stepH}><ChromeLink href={s.to} style={S.stepLink}>{s.title}</ChromeLink></h3>
                <p className="body-sm" style={S.stepText}>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
