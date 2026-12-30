import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { ENTERPRISE_PILOT_PRICE } from '../../../config/claimsRegistry';
import { css, ICON_BOX } from './homeV6Css';
import { HOME_LINKS } from './homeV6Links';
import { ServicesHeadArt, BuildArt, CompareArt } from './homeV6Art';

/**
 * "Build. Guide. Train." (kit src/pages/index.html, `#services`): the three services as a bento,
 * plus the "Not sure which one fits?" cell. Aleem's copy and classes.
 *
 * THE ONE FIGURE is Build's Pilot price. It is read from the claims registry
 * (ENTERPRISE_PILOT_PRICE, `pricing.enterprisePilot`), the same value the live Home and /pricing
 * show, never typed here: prices on Aleem's pages ship only once Ali confirms them (M1), and the
 * registry value is the live one. If that claim were ever withdrawn the line reads "Priced from
 * your business case", never a zero.
 */

const S = {
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-16); justify-content: space-between; align-items: center; margin-bottom: var(--space-12)'),
  headText: css('max-width: 720px; margin: 0'),
  strong: css('color: var(--fg)'),
  program: css('gap: var(--space-4); padding: var(--space-8)'),
  programDark: css('gap: var(--space-4); padding: var(--space-8); color: var(--fg); box-shadow: var(--shadow-overlay)'),
  meta: css('justify-content: space-between; align-items: center'),
  buildRow: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-8); flex: 1'),
  buildCol: css('flex: 1 1 300px; display: flex; flex-direction: column; gap: var(--space-4); min-width: 0'),
  verb: css('margin: 0; font-size: 49px; letter-spacing: -0.03em'),
  dot: css('color: var(--accent)'),
  label: css('margin: 0'),
  body: css('flex: none'),
  foot: css('margin-top: auto; display: flex; flex-direction: column; gap: var(--space-4)'),
  footMin: css('margin-top: auto; display: flex; flex-direction: column; gap: var(--space-4); min-width: 0'),
  terms: css('border-top: 1px solid var(--line); padding-top: var(--space-4)'),
  termsK: css('margin: 0 0 6px; color: var(--fg-muted); text-transform: uppercase'),
  termsV: css('margin: 0; font-size: 16px'),
  price: css('margin: 6px 0 0; color: var(--success)'),
  ghost: css('align-self: flex-start'),
  artCol: css('flex: 1 1 240px; min-width: 0; display: flex; align-items: center; justify-content: center'),
  cell: css('flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-4) var(--space-6)'),
  cellText: css('flex: 1 1 260px; min-width: 0'),
  cellEyebrow: css('margin: 0 0 var(--space-2)'),
  cellH: css('margin: 0 0 var(--space-6); font-size: 31px; letter-spacing: -0.02em; line-height: 1.1'),
};

function Verb({ word }: { readonly word: string }): React.ReactElement {
  return <h3 style={S.verb}>{word}<span style={S.dot}>.</span></h3>;
}

function Terms({ k, v, price }: { readonly k: string; readonly v: string; readonly price?: string }): React.ReactElement {
  return (
    <div style={S.terms}>
      <p className="overline" style={S.termsK}>{k}</p>
      <p className="label" style={S.termsV}>{v}</p>
      {price ? <p className="label" style={S.price}>Pilot: {price}</p> : null}
    </div>
  );
}

function Arrow(): React.ReactElement {
  return <Ic name="i-arrow" cls="b-icon b-icon--trail" />;
}

export default function ServicesBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec" id="services" aria-labelledby="s-t">
      <div className="b-section__inner">
        <div style={S.head}>
          <div className="b-section__head" style={S.headText}>
            <p className="b-eyebrow">Three ways to work with us</p>
            <h2 className="b-section__title" id="s-t">Build. Guide. Train.</h2>
            <p className="b-section__lead">All three use Claude Code. Choose by what you need: <strong style={S.strong}>a custom application built for you</strong>, <strong style={S.strong}>workflows your team builds in the systems you already have</strong>, or <strong style={S.strong}>people trained to do it themselves</strong>.</p>
          </div>
          <ServicesHeadArt />
        </div>
        <div className="lp-bento">
          <article className="b-program lp-c7" style={S.program}>
            <div className="b-program__meta" style={S.meta}><span className="b-feature__icon" style={ICON_BOX}><Ic name="i-build" /></span><span className="b-badge b-badge--neutral">Custom application</span></div>
            <div style={S.buildRow}>
              <div style={S.buildCol}>
                <Verb word="Build" />
                <p className="label" style={S.label}>A custom application, designed for your business.</p>
                <p className="b-program__body" style={S.body}>We work with your business experts, the people who know how your industry actually runs, to design and build an application around the way you work.</p>
                <div style={S.foot}>
                  <Terms k="Starts with a pilot" v="A Pilot first, then a monthly plan that grows with you" price={ENTERPRISE_PILOT_PRICE} />
                  <ChromeLink className="b-btn b-btn--ghost" style={S.ghost} href={HOME_LINKS.build}>See how Build works<Arrow /></ChromeLink>
                </div>
              </div>
              <div style={S.artCol}><BuildArt /></div>
            </div>
          </article>
          <article className="b-program lp-c5" data-theme="dark" style={S.programDark}>
            <div className="b-program__meta" style={S.meta}><span className="b-feature__icon" style={ICON_BOX}><Ic name="i-guide" /></span><span className="b-badge">Cohort</span></div>
            <Verb word="Guide" />
            <p className="label" style={S.label}>Your team automates your workflows. We guide every step.</p>
            <p className="b-program__body" style={S.body}>No new tool to log into. Your people build workflows that run locally, in your own environment, against the systems you already have.</p>
            <div style={S.footMin}>
              <Terms k="Cohort" v="A 6-month cohort, training and guided building together" />
              <ChromeLink className="b-btn b-btn--block" href={HOME_LINKS.guide}>See how Guide works<Arrow /></ChromeLink>
            </div>
          </article>
          <article className="b-program lp-c7" style={S.program}>
            <div className="b-program__meta" style={S.meta}><span className="b-feature__icon" style={ICON_BOX}><Ic name="i-cap" /></span><span className="b-badge b-badge--neutral">Training</span></div>
            <Verb word="Train" />
            <p className="label" style={S.label}>Turn your people into Forward Deployed Engineers.</p>
            <p className="b-program__body" style={S.body}>Your team learns by building: a 12-week course, live sessions every week, and a community of other builders. An assigned FDE keeps it pointed at your own work.</p>
            <div style={S.footMin}>
              <Terms k="Training" v="A Forward Deployed Engineer (FDE) assigned to your account" />
              <ChromeLink className="b-btn b-btn--ghost" style={S.ghost} href={HOME_LINKS.train}>See how Train works<Arrow /></ChromeLink>
            </div>
          </article>
          <div className="lp-cell lp-cell--soft lp-c5" style={S.cell}>
            <div style={S.cellText}>
              <p className="b-eyebrow" style={S.cellEyebrow}>Choosing</p>
              <h3 style={S.cellH}>Not sure which one fits?</h3>
              <ChromeLink className="b-btn b-btn--secondary" href={HOME_LINKS.servicesCompare}>Compare the three side by side<Arrow /></ChromeLink>
            </div>
            <CompareArt />
          </div>
        </div>
      </div>
    </section>
  );
}
