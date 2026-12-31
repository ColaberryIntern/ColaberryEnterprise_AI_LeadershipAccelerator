import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { SERVICE_PAGES } from '../../../config/v2ServicePages';
import type { ServiceContrastSide, ServicePage } from '../../../config/v2ServicePages';
import { css } from '../homeV6/homeV6Css';
import AccordionV6 from './AccordionV6';
import ServiceDetailArt from './serviceDetailArt';
import { SERVICE_ICON, SERVICES_LINKS, serviceHref } from './servicesV6Links';

/**
 * The bands of a service page below the hero, in Aleem's order (kit tools/components.py, the
 * `service` template): what it is, how it runs, what it is and is not, questions, the other two
 * services. His markup and classes; the words are the live data (v2ServicePages.ts) except the
 * "What it is" picture (serviceDetailArt.tsx) and the "Compare before you choose." heading,
 * which the live data has no field for.
 */

const S = {
  island: css('background: var(--bg); color: var(--fg)'),
  grid: css('--min: 340px'),
};

interface BandProps {
  readonly page: ServicePage;
  readonly className: string;
}

export function WhatBand({ page, className }: BandProps): React.ReactElement {
  return (
    <section className={className} id="what">
      <div className="b-section__inner">
        <div className="c-split">
          <div>
            <p className="b-eyebrow">What it is</p>
            <h2 className="c-h2">{page.promise}</h2>
            <p className="c-muted">{page.lede}</p>
            <ServiceDetailArt slug={page.slug} />
            {/* The live Train page has no "choose when" note; neither has his. */}
            {page.slug === 'train' ? null : (
              <div className="c-when">
                <p className="c-label">Choose {page.verb} when</p>
                <p>{page.chooseWhen}</p>
              </div>
            )}
          </div>
          <div>
            <p className="c-label">What is included</p>
            <ul className="c-feat">
              {page.includes.map((inc) => (
                <li key={inc.title}><Ic name="i-ok" /><span><strong>{inc.title}</strong>{inc.body}</span></li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Build's five steps, Guide's week, Train's twelve weeks, as his ledger. */
export function ProcessBand({ page, className }: BandProps): React.ReactElement {
  const title = page.stepsAccent ? `${page.stepsHeading} ${page.stepsAccent}` : page.stepsHeading;
  return (
    <section className={className} id="process">
      <div className="b-section__inner">
        <div className="c-head">
          <div>
            <p className="b-eyebrow">{page.stepsEyebrow}</p>
            <h2 className="b-section__title">{title}</h2>
          </div>
          {page.stepsLede ? <p className="b-section__lead">{page.stepsLede}</p> : null}
        </div>
        <ol className="lp-ledger">
          {page.steps.map((st) => (
            <li key={st.n + st.title}><span className="lp-ledger__n">{st.n}</span><h3>{st.title}</h3><p>{st.body}</p><span /></li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function ListPanel({ side, yes }: { readonly side: ServiceContrastSide; readonly yes: boolean }): React.ReactElement {
  return (
    <div className={yes ? 'c-panel c-panel--accent' : 'c-panel'}>
      <p className={yes ? 'c-label' : 'c-label c-label--muted'}>{side.label}</p>
      <h3>{side.heading}</h3>
      <ul className={yes ? 'c-x c-x--yes' : 'c-x'}>
        {(side.items || []).map((n) => <li key={n}><Ic name={yes ? 'i-ok' : 'i-lock'} cls="b-icon b-icon--sm" />{n}</li>)}
      </ul>
    </div>
  );
}

function NotePanel({ side }: { readonly side: ServiceContrastSide }): React.ReactElement {
  return (
    <div className="c-panel">
      <p className="c-label">{side.label}</p>
      <h3>{side.heading}</h3>
      {side.body ? <p className="c-muted">{side.body}</p> : null}
      {side.action ? (
        <div className="b-btn-row"><ChromeLink className="b-btn b-btn--secondary" href={side.action.to}>{side.action.label}</ChromeLink></div>
      ) : null}
    </div>
  );
}

/**
 * The contrast pair. Lists (Build, Guide) are his dark island; notes (Train) are two panels on
 * the page's own surface. Train's second note carries the page's own call to action, as the live
 * page did.
 */
export function ContrastBand({ page, className }: BandProps): React.ReactElement {
  const label = `What ${page.verb} is, and is not`;
  if (page.contrastNo.items && page.contrastYes.items) {
    return (
      <section className="b-section lp-sec lp-island" aria-label={label} data-theme="dark" style={S.island}>
        <div className="b-section__inner">
          <div className="c-split">
            <ListPanel side={page.contrastNo} yes={false} />
            <ListPanel side={page.contrastYes} yes />
          </div>
        </div>
      </section>
    );
  }
  const yes = page.contrastYes.action
    ? page.contrastYes
    : { ...page.contrastYes, action: { label: page.ctaLabel, to: page.ctaRoute } };
  return (
    <section className={className} aria-label={label}>
      <div className="b-section__inner">
        <div className="c-grid" style={S.grid}>
          <NotePanel side={page.contrastNo} />
          <NotePanel side={yes} />
        </div>
      </div>
    </section>
  );
}

export function FaqBand({ page, className }: BandProps): React.ReactElement | null {
  if (!page.faqs.length) return null;
  return (
    <section className={className} id="questions">
      <div className="b-section__inner">
        <div className="c-head"><div><p className="b-eyebrow">Questions</p><h2 className="b-section__title">Before you ask.</h2></div></div>
        <AccordionV6 items={page.faqs} generated />
      </div>
    </section>
  );
}

export function OthersBand({ page, className }: BandProps): React.ReactElement {
  const others = SERVICE_PAGES.filter((s) => s.slug !== page.slug);
  return (
    <section className={className}>
      <div className="b-section__inner">
        <div className="c-head"><div><p className="b-eyebrow">The other two services</p><h2 className="b-section__title">Compare before you choose.</h2></div></div>
        <div className="c-grid" style={S.grid}>
          {others.map((o) => (
            <article className="b-card lp-lift c-rowcard" key={o.slug}>
              <span className="b-feature__icon"><Ic name={SERVICE_ICON[o.slug] || 'i-build'} /></span>
              <div><h3>{o.verb}.</h3><p>{o.short}</p></div>
              <ChromeLink className="b-btn b-btn--ghost b-btn--sm" href={serviceHref(o.slug)}>See {o.verb}<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
            </article>
          ))}
        </div>
        <p className="c-after"><ChromeLink className="b-btn b-btn--ghost" href={SERVICES_LINKS.compare}>Compare all three side by side</ChromeLink></p>
      </div>
    </section>
  );
}
