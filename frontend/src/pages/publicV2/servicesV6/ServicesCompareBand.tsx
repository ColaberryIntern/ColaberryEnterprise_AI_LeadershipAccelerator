import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { COMPARE_ROWS, SERVICE_SHAPES } from '../../../config/v2Pricing';
import { publicClaim } from '../../../config/claimsRegistry';
import { css } from '../homeV6/homeV6Css';
import { CompareArt, SectionHead } from './servicesOverviewArt';
import { SERVICE_ICON } from './servicesV6Links';

/**
 * "Which one fits?" (kit src/pages/services.html, `#compare`): the comparison, new on the live
 * /services in this design. Aleem's `b-table-wrap` / `b-table` markup, filled from the live
 * COMPARE_ROWS (config/v2Pricing.ts), the same rows /pricing reads; the columns follow
 * SERVICE_SHAPES, so the table and the cards above it cannot drift apart.
 *
 * Two display rules, both his design and both tested:
 *   - A cell is shown without the pictograph some live rows open with: his table has none, and
 *     the site's typography rule allows no emoji in copy. The row data is not edited (/pricing
 *     still reads it as it is until its own port).
 *   - The commercial-terms row is bold, as he draws it.
 *
 * The pricing note reads its wording from the claims registry (`pricing.services`, "Scoped on a
 * call"), lower-cased to sit inside his sentence. If the claim were withdrawn the note is left
 * out rather than shown without it.
 */

export const COMPARE_ROUTE = '/services';
const TERMS_ROW = 'Commercial terms';
const LEADING_PICTOGRAPH = /^\p{Extended_Pictographic}\uFE0F?\s*/u;

const S = {
  table: css('min-width: 720px; font-size: 15px'),
  th: css('display: inline-flex; align-items: center; gap: 6px'),
  row: css('background: none; text-transform: none; letter-spacing: 0; font-size: 14px; color: var(--fg); white-space: normal; border-top: 1px solid var(--line); width: 22%'),
  note: css('margin: var(--space-6) 0 0; color: var(--fg-muted); max-width: 760px'),
};

/** A live cell as his table shows it: without a leading pictograph. */
export function cellText(value: string): string {
  return value.replace(LEADING_PICTOGRAPH, '');
}

type Col = 'build' | 'guide' | 'train';
const COLS: readonly Col[] = ['build', 'guide', 'train'];

export default function ServicesCompareBand({ className }: { readonly className: string }): React.ReactElement {
  const scoped = publicClaim('pricing.services', COMPARE_ROUTE);
  return (
    <section className={className} id="compare" aria-label="Comparison">
      <div className="b-section__inner">
        <SectionHead eyebrow="Side by side" art={<CompareArt />}>Which one fits?</SectionHead>
        <div className="b-table-wrap" tabIndex={0} role="region" aria-label="Comparison of Build, Guide and Train">
          <table className="b-table" style={S.table}>
            <caption className="b-sr">The three services compared across {COMPARE_ROWS.length} dimensions.</caption>
            <thead>
              <tr>
                <th scope="col">Compare</th>
                {SERVICE_SHAPES.map((s) => (
                  <th scope="col" key={s.key}>
                    <span style={S.th}><Ic name={SERVICE_ICON[s.key] || 'i-build'} cls="b-icon b-icon--sm" />{s.verb}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARE_ROWS.map((r) => (
                <tr key={r.label}>
                  <th scope="row" style={S.row}>{r.label}</th>
                  {COLS.map((c) => (
                    <td key={c}>{r.label === TERMS_ROW ? <strong>{cellText(r[c])}</strong> : cellText(r[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {scoped ? (
          <p className="body-sm" style={S.note}>Engagement pricing is {scoped.charAt(0).toLowerCase() + scoped.slice(1)}, so the scope is agreed with a person who can qualify the work, rather than anchored on a number before anyone has seen your systems.</p>
        ) : null}
      </div>
    </section>
  );
}
