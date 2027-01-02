import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css, ICON_BOX } from '../homeV6/homeV6Css';
import { SERVICES_LINKS } from './servicesV6Links';

/**
 * The Services hero (kit src/pages/services.html, first section): the crumbs, "Build. Guide.
 * Train.", the lead and the demo-pilot button, and the dark "Where Build and Guide begin" card
 * with the demo pilot's four moves. Aleem's copy, classes and inline styles (kept inline for the
 * reason homeV6Css.ts gives: moved into a stylesheet they would lose to his class rules).
 */

const S = {
  hero: css('padding-top: var(--space-8)'),
  crumbs: css('margin: 0 0 var(--space-8)'),
  row: css('display: flex; flex-wrap: wrap; gap: var(--space-8) var(--space-16); align-items: flex-start'),
  title: css('flex: 999 1 560px; min-width: 0; margin: 0'),
  accent: css('color: var(--accent)'),
  side: css('flex: 1 1 340px; min-width: 0; padding-top: var(--space-2)'),
  lead: css('margin: 0 0 var(--space-6); font-size: 17px; max-width: 480px'),
  strong: css('color: var(--fg)'),
  card: css('margin-top: var(--space-16); background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 20px; padding: clamp(20px, 3.4cqw, 40px); box-shadow: var(--shadow-overlay)'),
  cardHead: css('max-width: 620px; margin-bottom: var(--space-8)'),
  cardLead: css('font-size: 16px'),
  moves: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: var(--space-4)'),
  move: css('padding: var(--space-6); display: flex; flex-direction: column; gap: var(--space-3)'),
  moveTop: css('display: flex; justify-content: space-between; align-items: flex-start'),
  n: css('color: var(--fg-muted)'),
  moveT: css('margin: 0'),
  moveS: css('margin: 0; color: var(--fg-muted)'),
};

/** The demo pilot's four moves, as the live chooser listed them, with his icons. */
export const PILOT_MOVES: readonly { readonly icon: string; readonly t: string; readonly s: string }[] = [
  { icon: 'i-grid', t: 'We map your processes', s: 'With the leader and the people who run the work.' },
  { icon: 'i-trend', t: 'We rank them by ROI', s: 'What each would return if it were automated.' },
  { icon: 'i-term', t: 'We build the best one', s: 'A working Claude Code demo on your real workflow.' },
  { icon: 'i-ok', t: 'You decide what is next', s: 'Scale it, take it to the next leader, or stop.' },
];

export default function ServicesHeroBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero" style={S.hero}>
      <div className="b-section__inner">
        <p className="b-crumbs" style={S.crumbs}>
          <ChromeLink href={SERVICES_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Services</span>
        </p>
        <div style={S.row}>
          <h1 className="b-hero__title" style={S.title}>Build. Guide. <span style={S.accent}>Train.</span></h1>
          <div style={S.side}>
            <p className="b-hero__lead" style={S.lead}>Three ways to move your company to AI with Claude Code. <strong style={S.strong}>We build you a custom application, we guide your team to automate your workflows, or we train your people</strong>, department by department, or company-wide.</p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={SERVICES_LINKS.demoPilot}>Book a demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
            </div>
          </div>
        </div>
        <div data-theme="dark" style={S.card}>
          <div style={S.cardHead}>
            <p className="b-eyebrow">Where Build and Guide begin</p>
            <h2 className="b-section__title">The demo pilot.</h2>
            <p className="b-section__lead" style={S.cardLead}>Before you commit, you see AI running on one of your own processes, with the ROI case beside it.</p>
          </div>
          <ol style={S.moves}>
            {PILOT_MOVES.map((m, i) => (
              <li className="b-card lp-lift" style={S.move} key={m.t}>
                <div style={S.moveTop}>
                  <span className="b-feature__icon" style={ICON_BOX}><Ic name={m.icon} /></span>
                  <span className="caption b-tabular" style={S.n}>{String(i + 1).padStart(2, '0')}</span>
                </div>
                <h3 className="h4" style={S.moveT}>{m.t}</h3>
                <p className="body-sm" style={S.moveS}>{m.s}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
