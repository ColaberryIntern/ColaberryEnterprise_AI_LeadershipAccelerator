import React from 'react';
import { css } from '../homeV6/homeV6Css';

/**
 * Pieces shared by the How it works bands (kit src/pages/how-it-works.html), with Aleem's
 * inline styles kept inline (homeV6Css.ts gives the reason).
 *
 * Every link on his page, rewritten from his flat file names to the live addresses (kit
 * docs/AGENT_BRIEF.md section 3). The hero's "Book a demo pilot" keeps the live destination and
 * its `source` tag, so the demo pilot intake still knows where the visitor came from.
 * linkIntegrity.test.tsx walks the rendered page and fails on an href that matches no route.
 */
export const HOW_LINKS = {
  home: '/',
  demoPilot: '/demo-pilot?source=how-it-works',
  services: '/services',
  proof: '/proof',
} as const;

const S = {
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-16); justify-content: space-between; align-items: flex-end'),
  text: css('flex: 999 1 520px; min-width: 0; max-width: 800px'),
  textNarrow: css('flex: 999 1 520px; min-width: 0'),
  title: css('margin: 0'),
};

export const ACCENT = css('color: var(--accent)');

/**
 * His section head: eyebrow and title on the left, a lead or a small drawing on the right.
 * `gap` is his margin under the head (space-12 or space-16); `wide` drops the 800 px cap the
 * three-steps head does not carry.
 */
export function HowHead({ eyebrow, title, titleId, side, gap, wide = false }: {
  readonly eyebrow: string;
  readonly title: React.ReactNode;
  readonly titleId?: string;
  readonly side: React.ReactNode;
  readonly gap: 12 | 16;
  readonly wide?: boolean;
}): React.ReactElement {
  return (
    <div style={{ ...S.head, marginBottom: `var(--space-${gap})` }}>
      <div style={wide ? S.textNarrow : S.text}>
        <p className="b-eyebrow">{eyebrow}</p>
        <h2 className="b-section__title" id={titleId} style={S.title}>{title}</h2>
      </div>
      {side}
    </div>
  );
}

/** One of his numbered rows (the funding cycle, how engagements grow): a node, a title, a line. */
export interface NumberedStep {
  readonly title: string;
  readonly body: string;
}

const N = {
  list: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: var(--space-12) var(--space-8)'),
  item: css('background: linear-gradient(var(--line-strong), var(--line-strong)) 0 27px / 100% 2px no-repeat; display: flex; flex-direction: column; gap: var(--space-2)'),
  h: css('margin: var(--space-3) 0 0'),
  p: css('margin: 0; color: var(--fg-muted)'),
};

export function NumberedSteps({ steps }: { readonly steps: readonly NumberedStep[] }): React.ReactElement {
  return (
    <ol style={N.list}>
      {steps.map((s, i) => (
        <li style={N.item} key={s.title}>
          <span className="lp-node">{i + 1}</span>
          <h3 className="h4" style={N.h}>{s.title}</h3>
          <p className="body-sm" style={N.p}>{s.body}</p>
        </li>
      ))}
    </ol>
  );
}
