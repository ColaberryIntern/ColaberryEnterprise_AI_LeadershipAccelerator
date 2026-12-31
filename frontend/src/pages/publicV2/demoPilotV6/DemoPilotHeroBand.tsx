import React from 'react';
import { ChromeLink } from '../../../components/publicV2/chrome/chromeParts';
import { DP } from './demoPilotStyles';

/**
 * The one section of /demo-pilot (kit demo-pilot.html): crumbs, then his `lp-demo` grid of the
 * intro (title with its accent phrase, lead), the "more" column and the form card.
 *
 * DOM ORDER: intro, more, form. His markup has intro, form, more and places them with grid areas.
 * W50 (Ali, 2026-12-09, demoPilotConverts.test.tsx) puts the sample demo before any ask, so the
 * "more" column (the demo) comes before the form in the document; at 1440 his grid areas place
 * them exactly as his page does. On a phone (one column) the page keeps the same order, demo then
 * form (demoPilotV6.css), so the screen order and the reading order agree.
 *
 * W19: the breadcrumb is the only small line above the title (heroSingleLabel.test.ts).
 */
export default function DemoPilotHeroBand({ more, form }: { more: React.ReactNode; form: React.ReactNode }): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero" style={DP.hero} aria-labelledby="cbv2-dp-title">
      <div className="b-section__inner">
        <p className="b-crumbs" style={DP.crumbs}>
          <ChromeLink href="/">Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Book a demo pilot</span>
        </p>
        <div className="lp-demo dp6-demo">
          <div className="lp-demo__intro">
            <h1 className="b-hero__title" id="cbv2-dp-title" style={DP.title}>See AI run on one of <span style={DP.accent}>your processes.</span></h1>
            <p className="b-hero__lead" style={DP.lead}>
              Tell us about one process and two numbers. Then talk to our AI for 10 minutes, so our first meeting starts with your pilot options.
            </p>
          </div>
          {more}
          <div className="lp-demo__form">{form}</div>
        </div>
      </div>
    </section>
  );
}
