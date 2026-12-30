import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { canShow } from '../../../components/publicV2/Claim';
import { css } from './homeV6Css';
import { HOME_LINKS } from './homeV6Links';
import { BerryPattern } from './homeV6Art';

/**
 * "Every department's AI work, in one place." (kit src/pages/index.html, `#platform`): a drawn
 * client AI project page, labeled "Sample data", and three facts about the platform.
 *
 * GOVERNED. The card depicts a live product surface, the client's AI project page. The registry
 * licenses showing it on '/' (`surface.client.project`, requiresSampleLabel). If that claim is not
 * publishable here, the band is left out rather than showing an unlicensed surface.
 */

export const PLATFORM_CLAIM = 'surface.client.project';
const ROUTE = '/';

const S = {
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-16); justify-content: space-between; align-items: flex-end; margin-bottom: var(--space-12)'),
  headText: css('flex: 999 1 520px; min-width: 0; max-width: 720px'),
  accent: css('color: var(--accent)'),
  card: css('display: flex; flex-direction: column; gap: var(--space-4); box-shadow: var(--shadow-overlay)'),
  cardTop: css('display: flex; justify-content: space-between; align-items: center; gap: var(--space-3)'),
  overline: css('margin: 0; color: var(--fg-muted); text-transform: uppercase'),
  cardT: css('margin: 2px 0 0'),
  demo: css('border-radius: var(--radius); background: var(--accent-soft); padding: var(--space-6); display: flex; align-items: center; justify-content: space-between; gap: var(--space-4)'),
  demoK: css('margin: 0; color: var(--accent)'),
  demoT: css('margin: 2px 0 0'),
  pattern: css('width: 132px; height: 76px; flex-shrink: 0'),
  meet: css('display: flex; gap: var(--space-3); align-items: center; padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius)'),
  meetIcon: css('color: var(--accent)'),
  standsK: css('margin: 0 0 var(--space-3)'),
  stands: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-2)'),
  standOn: css('border-top: 3px solid var(--accent); padding-top: var(--space-2); font-size: 13px; line-height: 1.4'),
  standOff: css('border-top: 3px solid var(--line); padding-top: var(--space-2); font-size: 13px; line-height: 1.4'),
  standName: css('display: block'),
  standState: css('color: var(--fg-muted)'),
  caption: css('display: flex; gap: var(--space-3); align-items: center; margin-top: var(--space-4); font-size: 13px; color: var(--fg-muted)'),
  fact: css('flex-direction: row; align-items: center; justify-content: flex-start'),
  factIcon: css('margin: 0; flex-shrink: 0'),
  factText: css('color: var(--fg-muted)'),
  factName: css('display: block; color: var(--fg); font-size: 16px'),
};

const STANDS: readonly [string, string, boolean][] = [['Process described', 'Done', true], ['Demo built', 'Ready to view', true], ['Meeting', 'Next', false]];
const FACTS: readonly [string, string, string][] = [
  ['i-grid', 'Every project, by department', 'Owner, status, and what it is waiting on.'],
  ['i-commit', 'Confirmed from the work', 'Progress read from commits, not self-reported.'],
  ['i-cap', 'Your people’s growth', 'Training and readiness, earned from what they ship.'],
];

export default function PlatformBand(): React.ReactElement | null {
  if (!canShow(PLATFORM_CLAIM, ROUTE)) return null;
  return (
    <section className="b-section lp-sec" id="platform" aria-labelledby="p-t">
      <div className="b-section__inner">
        <div style={S.head}>
          <div style={S.headText}>
            <p className="b-eyebrow">The platform</p>
            <h2 className="b-section__title" id="p-t">Every department’s AI work, <span style={S.accent}>in one place.</span></h2>
            <p className="b-section__lead">Which processes are automated, which are in pilot, who is building what, and what each leader’s department has shipped, without anyone writing a status report.</p>
          </div>
          <ChromeLink className="b-btn b-btn--secondary" href={HOME_LINKS.platform}>Tour the platform<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
        </div>
        <div className="lp-bento">
          <figure className="lp-c7 lp-r3">
            <div className="b-card" style={S.card}>
              <div style={S.cardTop}>
                <div><p className="overline" style={S.overline}>Your AI project</p><p className="h4" style={S.cardT}>Invoice matching</p></div>
                <span className="b-badge"><Ic name="i-flask" />Demo pilot</span>
              </div>
              <div style={S.demo}>
                <div><p className="label" style={S.demoK}>Your demo</p><p className="body-sm" style={S.demoT}>A working preview of the process you described.</p></div>
                <BerryPattern style={S.pattern} />
              </div>
              <div style={S.meet}>
                <svg className="b-icon" aria-hidden="true" style={S.meetIcon}><use href="#i-cal" /></svg>
                <span className="body-sm"><strong>Your meeting</strong> is booked with Business Development</span>
              </div>
              <div>
                <p className="label" style={S.standsK}>Where it stands</p>
                <ol style={S.stands}>
                  {STANDS.map(([what, state, on]) => (
                    <li style={on ? S.standOn : S.standOff} key={what}><strong style={S.standName}>{what}</strong><span style={S.standState}>{state}</span></li>
                  ))}
                </ol>
              </div>
            </div>
            <figcaption style={S.caption}><span className="b-badge b-badge--neutral">Sample data</span>Your AI project page: your demo, your meeting, and where it stands.</figcaption>
          </figure>
          {FACTS.map(([icon, name, text]) => (
            <div className="lp-cell lp-c5" style={S.fact} key={name}>
              <span className="b-feature__icon" style={S.factIcon}><Ic name={icon} /></span>
              <span className="body-sm" style={S.factText}><strong style={S.factName}>{name}</strong>{text}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
