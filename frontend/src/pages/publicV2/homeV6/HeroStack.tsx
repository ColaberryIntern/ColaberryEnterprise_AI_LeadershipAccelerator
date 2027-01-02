import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css } from './homeV6Css';

/**
 * The card stack beside the Home headline (kit src/pages/index.html, `.lp-stack`). Decorative:
 * the whole stack is aria-hidden, and the same words are on the page as real content below
 * (the rollout board and the three steps). The motion layer fans it out (showcaseHero.ts);
 * without motion it is the finished still. Markup and classes are Aleem's, unchanged.
 */

const SPACE_BETWEEN = css('justify-content: space-between');
const STRONG_FG = css('color: var(--fg)');

const CARD_A_ROWS = ['Invoice matching', 'Month-end close prep', 'Expense review'];
const CARD_B_ROWS: readonly [string, string][] = [['Process described', 'Done'], ['Demo built', 'Ready to view'], ['Meeting', 'Next']];
const CARD_C_ROWS: readonly [string, string][] = [['01', 'We prove it.'], ['02', 'We measure it.'], ['03', 'We grow it.']];

export default function HeroStack(): React.ReactElement {
  return (
    <div className="lp-stack" aria-hidden="true">
      <div className="lp-stack__tilt">
        <div className="lp-stack__card lp-stack__a">
          <p className="overline">Finance · CFO</p>
          {CARD_A_ROWS.map((row) => (
            <p className="lp-stack__row" key={row}><Ic name="i-ok" cls="b-icon b-icon--sm" />{row}</p>
          ))}
          <span className="lp-stack__bar"><i /></span>
          <span className="lp-stack__pill">Automating</span>
        </div>
        <div className="lp-stack__card lp-stack__b" data-theme="dark">
          <p className="overline">Your AI project</p>
          <p className="lp-stack__t">Invoice matching</p>
          <span className="lp-stack__pill">Demo pilot</span>
          {CARD_B_ROWS.map(([what, state]) => (
            <p className="lp-stack__row" style={SPACE_BETWEEN} key={what}>{what}<span>{state}</span></p>
          ))}
        </div>
        <div className="lp-stack__card lp-stack__c">
          {CARD_C_ROWS.map(([n, line]) => (
            <p className="lp-stack__row" key={n}><span className="lp-stack__n">{n}</span><strong style={STRONG_FG}>{line}</strong></p>
          ))}
        </div>
        <div className="lp-stack__card lp-stack__d">
          <Ic name="i-cycle" />
          {/* Straight apostrophes here, curly in the board below: as Aleem wrote them. */}
          <span>{"Finance's savings help fund Operations' pilot"}</span>
        </div>
      </div>
    </div>
  );
}
