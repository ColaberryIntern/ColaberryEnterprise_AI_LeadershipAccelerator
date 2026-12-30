import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { publicClaim } from '../../../config/claimsRegistry';
import { SampleTag } from '../platformV6/platformArt';
import { FREE_WORKSPACE_ROUTE, FW_CRUMB, FW_OPEN } from './freeWorkspaceCopy';
import { DUO_LEARNER, DUO_MANAGER, FW_LINKS } from './workspacePreviewData';

/**
 * The /free-workspace hero (kit dist/free-workspace.html, first section): crumbs, the title with
 * its accent word, the lead, the button to the real workspace, and his two-card picture (the
 * manager view on sample data behind the learner menu). His markup and classes.
 *
 * Not rendered from his hero: the kicker (a "Free" badge and a "Start free" eyebrow) between the
 * crumbs and the title. W19 (Ali, 2026-11-17): a page with a breadcrumb shows one small line
 * above its title, the breadcrumb (heroSingleLabel.test.ts).
 *
 * The lead is the registry claim `surface.free.workspace`, which is his lead word for word. The
 * picture's figures are sample data: its back card carries his "Sample data" badge, and the
 * accessible name says so too.
 */

const DUO_LABEL = 'Two views of one account, on sample data: the manager view with average engineer readiness at 63 percent, and the learner view with its menu: Today, Path, Schedule, Projects, Classroom, Cert Prep and Community.';

function WorkspaceDuoArt(): React.ReactElement {
  return (
    <div className="c-duo" role="img" aria-label={DUO_LABEL} data-sample-scope="">
      <div className="c-duo__card c-duo__card--back">
        <p className="c-mock__bar"><span>Your company</span><SampleTag /></p>
        <div className="c-duo__pad">
          <p className="c-big">{DUO_MANAGER.value} <span>{DUO_MANAGER.label}</span></p>
          <svg className="c-duo__spark" viewBox="0 0 240 56" aria-hidden="true">
            <path className="c-traj__area" d="M2 46 C 60 44, 100 36, 140 26 S 215 8, 238 6 L238 54 L2 54 Z" />
            <path className="c-traj__line" d="M2 46 C 60 44, 100 36, 140 26 S 215 8, 238 6" />
          </svg>
          <div className="c-stats">
            {DUO_MANAGER.stats.map(([value, label]) => (
              <div className="b-stat" key={label}><p className="b-stat__label">{label}</p><p className="b-stat__value">{value}</p></div>
            ))}
          </div>
        </div>
      </div>
      <div className="c-duo__card c-duo__card--front">
        <p className="c-mock__bar"><span>Learner view</span></p>
        <ul className="c-duo__nav">
          {DUO_LEARNER.map(([label, icon], i) => (
            <li className={i === 0 ? 'is-on' : undefined} key={label}><Ic name={icon} cls="b-icon b-icon--sm" />{label}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function FreeWorkspaceHeroBand(): React.ReactElement {
  const lead = publicClaim('surface.free.workspace', FREE_WORKSPACE_ROUTE);
  return (
    <section className="b-section lp-sec lp-hero c-heroSec">
      <div className="b-section__inner">
        <p className="b-crumbs">
          <ChromeLink href={FW_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <ChromeLink href={FW_LINKS.platform}>Platform</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{FW_CRUMB}</span>
        </p>
        <div className="c-hero">
          <div>
            <h1 className="b-hero__title c-hero__title">See it with your own eyes <span className="c-accent">first.</span></h1>
            {lead ? <p className="c-hero__lead">{lead}</p> : null}
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={FW_LINKS.workspace}>{FW_OPEN}<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
            </div>
          </div>
          <div className="c-hero__aside"><WorkspaceDuoArt /></div>
        </div>
      </div>
    </section>
  );
}
