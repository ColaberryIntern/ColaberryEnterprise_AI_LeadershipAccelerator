import React from 'react';
import { SampleBuild } from '../DemoPilotTrust';
import { WHAT_HAPPENS } from '../demoPilotModel';
import { DP } from './demoPilotStyles';

/**
 * The left column under the intro (kit demo-pilot.html, `lp-demo__more`): "What you get back",
 * then "What happens after you send this" with his numbered nodes.
 *
 * "What you get back" keeps the live sample product demo (SampleBuild, four real slides in a
 * presentation viewer) in place of his line drawing: Ali asked for the customer demo here on
 * 2026-12-13 and for the updated deck on 2026-12-14 (DemoPilotTrust.tsx), and W50 pins it.
 */
export default function DemoPilotMoreBand({ onOpenSample }: { onOpenSample: (which: 'demo') => void }): React.ReactElement {
  return (
    <div className="lp-demo__more">
      <SampleBuild onOpen={onOpenSample} />
      <h2 className="h3" id="cbv2-dp-next" style={DP.nextTitle}>What happens after you send this</h2>
      <ol style={DP.steps} aria-labelledby="cbv2-dp-next">
        {WHAT_HAPPENS.map((s) => (
          <li key={s.n} style={DP.step}>
            <span className="lp-node" style={DP.node} aria-hidden="true">{s.n}</span>
            <p style={DP.stepText}>
              <strong style={DP.stepTitle}>{s.title}</strong>
              {s.body}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
