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
 * 1. SampleBuild: THE DEMO ONLY. History: on 2026-12-09 Ali had the Command Center shown first
 *    ("that's how you imagine the business"). On 2026-12-10 the client emails moved to "no command
 *    center talk, just demo": the demo is a presentation of how the finished product will look and
 *    work, shown inside the client's account in presentation view. On 2026-12-11 Ali approved the
 *    same for this page ("go with your recommendation"), so it shows one sample and says exactly
 *    what the client gets. The image is real platform output for a FICTIONAL company with sample
 *    data; the caption says so, names no client and states no figure. The Command Center stays an
 *    internal and admin tool.
 * 2. PrivacyNote: what the interview needs and does not need, stated as facts about the process.
 *    No claim about model training or certification; those would need the Claim Registry.
 */

export const SAMPLE_DEMO_SRC = '/images/demo-pilot/sample-demo-shift-coverage.png';

export const PRIVACY_POINTS: readonly string[] = [
  'No data, logins or system access needed. You describe the process in plain words.',
  'No integration to set up. Your demo is built from what you describe, with sample data.',
  'Uploading your own documents is optional.',
];

export function SampleBuild({ onOpen }: { onOpen?: (which: 'demo') => void }): React.ReactElement {
  return (
    <div className="cbv2-dpx-sample" aria-labelledby="cbv2-dpx-sample-k">
      <p className="cbv2-dpx-sample__k" id="cbv2-dpx-sample-k">What you get back</p>
      <figure>
        <a href={SAMPLE_DEMO_SRC} target="_blank" rel="noopener noreferrer" onClick={() => onOpen?.('demo')} className="cbv2-dpx-sample__img">
          <img
            src={SAMPLE_DEMO_SRC}
            width={1280}
            height={860}
            loading="lazy"
            alt="Sample demo screen: a Coverage console showing open and filled shift gaps and cover requests waiting for approval. Banner reads Simulated, not live, sample data only."
          />
        </a>
        <figcaption>
          <strong>Your demo: how your finished product will look and work.</strong> We build it from your AI
          interview, around the process you describe. You see it by signing in to your AI project page, and it
          opens in presentation view. This sample screen is for a fictional company. Sample data, not a client&apos;s.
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
