import React from 'react';
import { css } from '../homeV6/homeV6Css';
import { ACCENT, HowHead, NumberedSteps } from './howV6Parts';
import type { NumberedStep } from './howV6Parts';

/**
 * "Optional: let it fund itself" (kit src/pages/how-it-works.html, fourth section): the
 * prove, measure, reinvest, expand cycle and the note for a buyer who already has a budget.
 * The self-funding model is Ali's (2026-12-13); the words are the live page's, less the emoji,
 * and match Aleem's. It stays optional: "Zero is fine."
 */

export const FUND_STEPS: readonly NumberedStep[] = [
  { title: 'Prove', body: 'A Pilot builds one workflow, with a value estimate you agree to first.' },
  { title: 'Measure', body: 'Once it runs, we compare what it returns with what we estimated.' },
  { title: 'Reinvest', body: 'You decide how much of that value goes toward the next build. Zero is fine.' },
  { title: 'Expand', body: 'The next workflow starts, and the cycle repeats.' },
];

const S = {
  note: css('margin: var(--space-12) 0 0; padding: var(--space-4) var(--space-6); border-radius: var(--radius); background: var(--accent-soft); max-width: 760px'),
};

/** Four growing circles on a rising path. Decorative. */
function FundArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--head" viewBox="0 0 320 140" aria-hidden="true" focusable="false">
      <path className="i-l i-dot" d="M36 92 Q68 50 100 80" />
      <path className="i-l i-dot" d="M108 80 Q146 36 180 64" />
      <path className="i-l i-dot" d="M194 64 Q236 14 270 44" />
      <circle className="i-a" opacity=".28" cx="36" cy="104" r="10" />
      <circle className="i-a" opacity=".5" cx="104" cy="98" r="16" />
      <circle className="i-a" opacity=".75" cx="186" cy="90" r="24" />
      <circle className="i-a" cx="278" cy="78" r="32" />
      <path className="i-l" d="M14 126 H306" />
    </svg>
  );
}

export default function HowFundBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Funding">
      <div className="b-section__inner">
        <HowHead
          eyebrow="Optional: let it fund itself"
          title={<>Each win can help pay <span style={ACCENT}>for the next.</span></>}
          side={<FundArt />}
          gap={16}
        />
        <NumberedSteps steps={FUND_STEPS} />
        <p style={S.note}><strong>Have a budget already?</strong> You can go straight to a larger partnership after the pilot.</p>
      </div>
    </section>
  );
}
