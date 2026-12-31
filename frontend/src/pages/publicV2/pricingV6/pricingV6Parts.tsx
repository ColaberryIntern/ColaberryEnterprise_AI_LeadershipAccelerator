import React from 'react';
import { PRICING_FIGURES } from '../../../config/pricingFigures';
import type { PricingFigureKey } from '../../../config/pricingFigures';
import { SERVICE_SHAPES } from '../../../config/v2Pricing';
import { css } from '../homeV6/homeV6Css';

/**
 * Pieces shared by the Pricing bands (kit src/pages/pricing.html), with Aleem's inline styles
 * kept inline (homeV6Css.ts gives the reason).
 *
 * EVERY FIGURE GOES THROUGH <Fig> OR <Figures>. Both read config/pricingFigures.ts and mark the
 * figure with `data-figure="<key>"`. PricingV2.test.tsx walks the rendered page and fails on any
 * digit outside such a mark (other than a step number, the comparison count and the labeled
 * illustration, which carry `data-figure-kind`), so a price typed into the markup fails the build.
 *
 * Every link on his page, rewritten from his flat file names to the live addresses. The live
 * page's buttons keep their destinations: the hero and the closing band went to /contact (which
 * redirects to the demo pilot form, keeping the query), the "bring two figures" button and the
 * service cards to /demo-pilot, the account buttons to /try, the team plan to /contact. His
 * "Compare the three services" (services.html#compare) goes to /services, where the comparison
 * table is (a router link does not scroll to a hash), as on Home.
 */
export const PRICING_LINKS = {
  home: '/',
  enquire: '/contact',
  demoPilot: '/demo-pilot',
  account: '/try',
  compare: '/services',
  services: '/services',
} as const;

/** The live label of the account button (SERVICE_SHAPES' Train button, the live page's own words). */
export const ACCOUNT_LABEL: string = SERVICE_SHAPES.find((s) => s.key === 'train')?.ctaLabel ?? 'Create an account';

export const ACCENT = css('color: var(--accent)');
export const LEAD = css('flex: 1 1 300px; max-width: 420px');

/** One figure from the config, marked. Renders nothing when the figure is not publishable. */
export function Fig({ k, style, className }: {
  readonly k: PricingFigureKey;
  readonly style?: React.CSSProperties;
  readonly className?: string;
}): React.ReactElement | null {
  const value = PRICING_FIGURES[k];
  if (!value) return null;
  return <span className={className} style={style} data-figure={k}>{value}</span>;
}

/** The config figures that hold a digit, longest first, so "From $499/mo" wins over a shorter one. */
function digitFigures(): Array<[PricingFigureKey, string]> {
  return (Object.entries(PRICING_FIGURES) as Array<[PricingFigureKey, string | null]>)
    .filter((e): e is [PricingFigureKey, string] => !!e[1] && /\d/.test(e[1]))
    .sort((a, b) => b[1].length - a[1].length);
}

/**
 * A line of live copy that carries a figure (a terms line, a ladder price, a FAQ answer): each
 * config figure inside it is marked as <Fig> marks it. The copy itself builds the figure from
 * the config (v2Pricing.ts), so the figure is never typed twice.
 */
export function Figures({ text }: { readonly text: string }): React.ReactElement {
  const figures = digitFigures();
  const out: React.ReactNode[] = [];
  let rest = text;
  let n = 0;
  for (;;) {
    let best: { at: number; key: PricingFigureKey; value: string } | null = null;
    for (const [key, value] of figures) {
      const at = rest.indexOf(value);
      if (at >= 0 && (!best || at < best.at)) best = { at, key, value };
    }
    if (!best) break;
    if (best.at > 0) out.push(rest.slice(0, best.at));
    out.push(<span data-figure={best.key} key={n++}>{best.value}</span>);
    rest = rest.slice(best.at + best.value.length);
  }
  if (rest) out.push(rest);
  return <>{out}</>;
}
