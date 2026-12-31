import React from 'react';
import SeoV2 from '../../components/publicV2/SeoV2';
import CtaV6 from '../../components/publicV2/v6/CtaV6';
import { surfaceClasses } from '../../components/publicV2/motion/surfaces';
import PlatformHeroBand from './platformV6/PlatformHeroBand';
import RoleViewBand from './platformV6/RoleViewBand';
import PlatformTrioBand from './platformV6/PlatformTrioBand';
import ReadinessArt from './platformV6/ReadinessArt';
import { CommitsArt, RolloutArt, ScheduleArt } from './platformV6/platformArt';
import { PLATFORM_ROUTE, ROLE_VIEWS } from './platformV6/platformV6Data';

/**
 * PlatformV2 (/platform): Aleem's v6 Platform page (WS2.3; kit src/pages/platform.html), band
 * for band, in his order, on the live address:
 *   hero (with the sketched Command Center), the four role views (#inside: leaders, project
 *   tracking, proof, your people), "Whoever builds it, you see it", the closing band.
 *
 * THE WORDS ARE THE LIVE PAGE'S; his copy is the live copy almost word for word. THE FIGURES ARE
 * HIS, AND EACH ONE IS LABELED SAMPLE (Ali, 2026-12-29, Q3 A): every picture holding a figure is
 * a card with a visible "Sample data" badge (platformV6/platformArt.tsx). The one set of real
 * figures, the Engineer gate thresholds in the boundary note, says it is real and sits outside
 * the cards. PlatformV2.test.tsx fails on any figure that is neither.
 *
 * CLAIM BOUNDARIES, settled with Ali on 2026-08-19 and still in force (PlatformV2.test.tsx):
 * Claude Code is not claimed as an embedded runtime, and "production-grade" is not used.
 *
 * `data-v6` marks the page root. Section backgrounds come from surfaceClasses(), the port of his
 * build.py surfaces(); the leaders view holds a wide table so it keeps its own plain surface, as
 * in his dist/. '/platform' is in V6_PORTED_ROUTES (dark theme, motion layer via `.lp-hero`).
 */

const PLAIN = 'b-section lp-sec';
const ALT = 'b-section b-section--alt lp-sec';
const ART = [<RolloutArt key="r" />, <ScheduleArt key="s" />, <CommitsArt key="c" />, <ReadinessArt key="p" />];

export default function PlatformV2(): React.ReactElement {
  const [, leaders, tracking, proof, people] = surfaceClasses([
    { className: 'b-section lp-sec lp-hero c-heroSec' },
    { className: PLAIN, id: 'inside', holdsStickyColumn: true },
    { className: ALT },
    { className: PLAIN },
    { className: ALT },
  ]);
  const classes = [leaders, tracking, proof, people];
  return (
    <>
      <SeoV2
        title="See your company move to AI, department by department."
        description={
          'One place for every leader’s projects, every workflow, every application '
          + 'release and every person learning, whether we build it, guide it or train it.'
        }
        route={PLATFORM_ROUTE}
      />
      <div data-v6="">
        <PlatformHeroBand />
        {ROLE_VIEWS.map((v, i) => (
          <RoleViewBand view={v} className={classes[i]} id={i === 0 ? 'inside' : undefined} flip={i % 2 === 1} key={v.n}>
            <div>{ART[i]}</div>
          </RoleViewBand>
        ))}
        <PlatformTrioBand />
        <CtaV6 />
      </div>
    </>
  );
}
