import React from 'react';
import './demoPilotTrust.css';

/**
 * DemoPilotTrust - what /demo-pilot shows before it asks for anything (W50).
 *
 * Ali, 2026-12-09 (Q1 A on the Demo Pilot growth research): fix the form before adding channels.
 * The research behind it: most B2B buyers now prefer to find out without a rep (Gartner 2026, 67%),
 * the best-performing demos put no form in front of the example (Navattic 2025), and data privacy
 * is the first worry about AI for IT leaders (Cloudera 2025, 53%), with integration second.
 *
 * 1. SampleBuild: THE COMMAND CENTER FIRST, then the demo. Ali, 2026-12-09: "The demo is not the
 *    eye catcher here... the command center should be shown 1st because that's how you imagine the
 *    business and then the demo is actually how it runs. They won't understand the demo without
 *    understanding the CC 1st." So the Command Center is the large image and the demo a smaller
 *    second step. Both are real platform output for a FICTIONAL company (an internal test intake,
 *    "Millwork Quoting System"); the caption says so, and names no client and states no figure.
 *    Screenshots, not live links: a Command Center view link expires after 12 hours by design.
 * 2. PrivacyNote: what the interview needs and does not need, stated as facts about the process.
 *    No claim about model training or certification; those would need the Claim Registry.
 */

export const SAMPLE_CC_SRC = '/images/demo-pilot/sample-command-center.png';
export const SAMPLE_DEMO_SRC = '/images/demo-pilot/sample-demo-shift-coverage.png';

export const PRIVACY_POINTS: readonly string[] = [
  'No data, logins or system access needed. You describe the process in plain words.',
  'No integration to set up. The demo runs on sample data.',
  'Uploading your own documents is optional.',
];

export function SampleBuild({ onOpen }: { onOpen?: (which: 'command_center' | 'demo') => void }): React.ReactElement {
  return (
    <div className="cbv2-dpx-sample" aria-labelledby="cbv2-dpx-sample-k">
      <p className="cbv2-dpx-sample__k" id="cbv2-dpx-sample-k">What you get back</p>
      <figure className="cbv2-dpx-sample__cc">
        <a href={SAMPLE_CC_SRC} target="_blank" rel="noopener noreferrer" onClick={() => onOpen?.('command_center')} className="cbv2-dpx-sample__img">
          <img
            src={SAMPLE_CC_SRC}
            width={1424}
            height={1030}
            loading="lazy"
            alt="Sample Command Center for a fictional company's Millwork Quoting System: the project overview, a five-release track from initial setup to integration, and the next story to build."
          />
        </a>
        <figcaption>
          <strong>1. Your Command Center: how AI would run your process.</strong> The plan for your business, step by
          step: the outcomes, the people, the AI agents, the guardrails and the releases. This one is for a fictional
          millwork company.
        </figcaption>
      </figure>
      <figure className="cbv2-dpx-sample__demo">
        <a href={SAMPLE_DEMO_SRC} target="_blank" rel="noopener noreferrer" onClick={() => onOpen?.('demo')} className="cbv2-dpx-sample__img">
          <img
            src={SAMPLE_DEMO_SRC}
            width={1280}
            height={860}
            loading="lazy"
            alt="Sample demo: a Coverage console showing open and filled shift gaps and cover requests waiting for approval. Banner reads Simulated, not live, sample data only."
          />
        </a>
        <figcaption>
          <strong>2. Then the demo: watch it run.</strong> Every Command Center opens a working demo of the process.
          Sample data, not a client&apos;s.
        </figcaption>
      </figure>
    </div>
  );
}

export function PrivacyNote(): React.ReactElement {
  return (
    <div className="cbv2-dpx-privacy" role="note" aria-label="What the interview needs">
      <ul>
        {PRIVACY_POINTS.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}
