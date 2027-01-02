import React from 'react';
import { css } from '../homeV6/homeV6Css';

/**
 * The section heads of Aleem's Services page (kit src/pages/services.html): eyebrow and title on
 * the left, a small decorative illustration on the right. The three drawings are his, point for
 * point; they are aria-hidden and carry no information.
 */

const S = {
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-16); justify-content: space-between; align-items: flex-end; margin-bottom: var(--space-12)'),
  text: css('flex: 999 1 520px; min-width: 0; max-width: 800px'),
  title: css('margin: 0'),
  thick: css('stroke-width:11'),
};

export function SectionHead({ eyebrow, children, art }: {
  readonly eyebrow: string;
  readonly children: React.ReactNode;
  readonly art: React.ReactNode;
}): React.ReactElement {
  return (
    <div style={S.head}>
      <div style={S.text}>
        <p className="b-eyebrow">{eyebrow}</p>
        <h2 className="b-section__title" style={S.title}>{children}</h2>
      </div>
      {art}
    </div>
  );
}

/** "Three services. One question each.": three cards, one per service. */
export function ServicesArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--head" viewBox="0 0 320 140" aria-hidden="true" focusable="false">
      <rect className="i-p" x="6" y="12" width="92" height="116" rx="12" />
      <rect className="i-a" x="114" y="12" width="92" height="116" rx="12" />
      <rect className="i-p" x="222" y="12" width="92" height="116" rx="12" />
      <rect className="i-m" x="22" y="88" width="28" height="24" rx="5" />
      <rect className="i-m" x="54" y="88" width="28" height="24" rx="5" />
      <rect className="i-a" x="38" y="60" width="28" height="24" rx="5" />
      <circle className="i-k" cx="52" cy="42" r="10" />
      <path className="i-lc" d="M132 108 C152 102 148 72 166 66 S188 52 188 40" />
      <circle className="i-c" cx="132" cy="108" r="6" />
      <circle className="i-c" cx="162" cy="69" r="4.5" />
      <circle className="i-c" cx="188" cy="36" r="10" />
      <path className="i-l" d="M236 112 H300" />
      <circle className="i-m" cx="244" cy="100" r="6" />
      <circle className="i-m" cx="263" cy="92" r="9" />
      <circle className="i-a" cx="287" cy="78" r="14" />
      <path className="i-la" d="M287 62 C287 50 294 42 302 38" />
    </svg>
  );
}

/** "Which one fits?": one start, three paths, one ticked. */
export function CompareArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--head" viewBox="0 0 320 140" aria-hidden="true" focusable="false">
      <path className="i-l" d="M52 70 C150 70 150 24 264 24" />
      <path className="i-l" d="M52 70 C150 70 150 116 264 116" />
      <path className="i-la" d="M52 70 H264" />
      <circle className="i-k" cx="40" cy="70" r="14" />
      <circle className="i-p" cx="278" cy="24" r="13" />
      <circle className="i-p" cx="278" cy="116" r="13" />
      <circle className="i-a" cx="278" cy="70" r="15" />
      <path className="i-lc" d="M271 70 l5 5 l9 -10" />
    </svg>
  );
}

/** "Common questions.": a question bubble and an answer bubble. */
export function FaqArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--head lp-ill--faq" viewBox="0 0 280 250" aria-hidden="true" focusable="false">
      <path className="i-p" d="M40 16 H190 a20 20 0 0 1 20 20 V126 a20 20 0 0 1 -20 20 H96 L62 176 V146 H40 a20 20 0 0 1 -20 -20 V36 a20 20 0 0 1 20 -20 Z" />
      <path className="i-la" style={S.thick} d="M92 64 C92 38 138 38 138 64 C138 82 115 80 115 100" />
      <circle className="i-a" cx="115" cy="122" r="7.5" />
      <path className="i-a" d="M136 158 H244 a16 16 0 0 1 16 16 V206 a16 16 0 0 1 -16 16 V242 L222 222 H136 a16 16 0 0 1 -16 -16 V174 a16 16 0 0 1 16 -16 Z" />
      <rect className="i-c" x="140" y="178" width="100" height="8" rx="4" />
      <rect className="i-c" opacity=".7" x="140" y="196" width="64" height="8" rx="4" />
    </svg>
  );
}
