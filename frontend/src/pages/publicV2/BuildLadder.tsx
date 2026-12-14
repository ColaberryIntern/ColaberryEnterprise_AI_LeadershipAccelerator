import React from 'react';
import { BUILD_LADDER } from '../../config/v2Pricing';
import './growth.css';

/**
 * BuildLadder: "Inside Build: after the pilot" on /pricing (Ali, 2026-12-13).
 *
 * Five steps, Pilot to Department. Only the Pilot shows a figure (read through the
 * claims registry in BUILD_LADDER); every other step says it is priced from the
 * business case. The two notes underneath keep both routes open: grow step by step
 * and let value help fund it, or skip ahead with a budget. Neither is pushed.
 */
function BuildLadder(): React.ReactElement {
  return (
    <section className="cbv2-section" aria-labelledby="cbv2-ladder-title">
      <div className="cbv2-wrap">
        <div className="cbv2-section__head">
          <p className="cbv2-eyebrow">Inside Build: after the pilot</p>
          <h2 id="cbv2-ladder-title">
            Grow one step at a time, <span className="cbv2-it">or jump ahead.</span>
          </h2>
          <p className="cbv2-lede">
            Everyone starts with a Pilot. From there, take the next step when the numbers say
            so, or go straight to the size of partnership you&rsquo;re ready for.
          </p>
        </div>

        <ol className="cbv2-ladder">
          {BUILD_LADDER.map((s, i) => (
            <li key={s.key} className={`cbv2-rung cbv2-rung--${i + 1}`}>
              <span className="cbv2-rung__em" aria-hidden="true">{s.emoji}</span>
              <span className="cbv2-rung__n">Step {i + 1}</span>
              <h3 className="cbv2-rung__h">{s.name}</h3>
              <p className={`cbv2-rung__pr${i === 0 ? '' : ' cbv2-rung__pr--soft'}`}>{s.price}</p>
              <p className="cbv2-rung__when">
                <b>Right when</b>
                {s.rightWhen}
              </p>
            </li>
          ))}
        </ol>

        <p className="cbv2-climb" aria-hidden="true">
          🧪 PILOT<span className="cbv2-climb__ln" />🏢 DEPARTMENT
        </p>

        <div className="cbv2-pace2">
          <p className="cbv2-pace2__a">
            🌱 <b>Watching cash?</b> Move up one step at a time, and let part of the value each
            step returns help pay for the next.
          </p>
          <p className="cbv2-pace2__b">
            🚀 <b>Have a budget?</b> Skip ahead to System Build, Application Build or
            Department as soon as the Pilot shows we&rsquo;re the right partner.
          </p>
        </div>
      </div>
    </section>
  );
}

export default BuildLadder;
