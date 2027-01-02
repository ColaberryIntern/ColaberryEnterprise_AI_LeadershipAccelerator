import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { ARRIVAL_NOTE, FREE_INCLUDES, PAID_BOUNDARIES } from '../../../config/v2Try';
import { css } from '../homeV6/homeV6Css';
import { FW_BOUNDARY_EYEBROW } from './freeWorkspaceCopy';
import { PREVIEW_BANNER } from './workspacePreviewData';

/**
 * His second and third sections of free-workspace.html: "A working account, not a slide deck"
 * (three cards, the banner the workspace shows, the line under it) and "The honest boundary"
 * (the two paid things, each linking where live does). The card words are live's (config
 * v2Try.ts), which his copy matches word for word.
 */

const S = {
  includes: css('--min: 280px'),
  boundary: css('--min: 340px'),
};

/** His icon for each of the three cards, in order. */
const INCLUDE_ICONS = ['i-users', 'i-dash', 'i-cycle'];

export function FreeWorkspaceIncludesBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className}>
      <div className="b-section__inner">
        <div className="c-head"><div><p className="b-eyebrow">What you get</p><h2 className="b-section__title">A working account, not a slide deck</h2></div></div>
        <div className="c-grid" style={S.includes}>
          {FREE_INCLUDES.map((f, i) => (
            <article className="b-card lp-lift c-card" key={f.title}>
              <span className="b-feature__icon"><Ic name={INCLUDE_ICONS[i] || 'i-ok'} /></span>
              <h3>{f.title}</h3>
              <p>{f.detail}</p>
            </article>
          ))}
        </div>
        <div className="c-banner"><span className="b-badge c-badge--accent">{PREVIEW_BANNER.badge}</span><p>{PREVIEW_BANNER.text}</p></div>
        <p className="c-fine">{ARRIVAL_NOTE}</p>
      </div>
    </section>
  );
}

export function FreeWorkspaceBoundaryBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className}>
      <div className="b-section__inner">
        <div className="c-head">
          <div><p className="b-eyebrow">{FW_BOUNDARY_EYEBROW}</p><h2 className="b-section__title">The honest boundary</h2></div>
          <p className="b-section__lead">Two things are paid. Everything above is not.</p>
        </div>
        <div className="c-grid" style={S.boundary}>
          {PAID_BOUNDARIES.map((b) => (
            <article className="b-card lp-lift c-card" key={b.title}>
              <h3>{b.title}</h3>
              <p>{b.detail}</p>
              <ChromeLink className="b-btn b-btn--ghost b-btn--sm c-card__link" href={b.href}>{b.linkLabel}<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
