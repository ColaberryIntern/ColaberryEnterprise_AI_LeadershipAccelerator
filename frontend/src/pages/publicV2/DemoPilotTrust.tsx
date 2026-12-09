import React from 'react';
import './demoPilotTrust.css';

/**
 * DemoPilotTrust - the two things /demo-pilot shows before it asks for anything (W50).
 *
 * Ali, 2026-12-09 (Q1 A on the Demo Pilot growth research): fix the form before adding channels.
 * The research behind it: most B2B buyers now prefer to find out without a rep (Gartner 2026, 67%),
 * the best-performing demos put no form in front of the example (Navattic 2025), and data privacy
 * is the first worry about AI for IT leaders (Cloudera 2025, 53%), with integration second.
 *
 * 1. SampleDemo: one screen of a demo our demo engine builds, for a sample process, shown with no
 *    form in front of it. The image is the engine's own output and carries its own banner
 *    ("Simulated, not live. Sample data only"), and the caption says so again, so it can never be
 *    read as a client's work. It claims no figure and no client.
 * 2. PrivacyNote: what the interview needs and does not need, stated as facts about the process:
 *    it is a conversation in plain words, it asks for no system access, and files are optional.
 *    It makes no claim about model training or certification; those would need the Claim Registry.
 */

export const SAMPLE_DEMO_SRC = '/images/demo-pilot/sample-demo-shift-coverage.png';

export const PRIVACY_POINTS: readonly string[] = [
  'No data, logins or system access needed. You describe the process in plain words.',
  'No integration to set up. The demo runs on sample data.',
  'Uploading your own documents is optional.',
];

export function SampleDemo({ onOpen }: { onOpen?: () => void }): React.ReactElement {
  return (
    <figure className="cbv2-dpx-sample" aria-labelledby="cbv2-dpx-sample-cap">
      <p className="cbv2-dpx-sample__k">What you get back</p>
      <a href={SAMPLE_DEMO_SRC} target="_blank" rel="noopener noreferrer" onClick={onOpen} className="cbv2-dpx-sample__img">
        <img
          src={SAMPLE_DEMO_SRC}
          width={1280}
          height={860}
          loading="lazy"
          alt="Sample demo: a Coverage console showing open and filled shift gaps, a timeline of work in progress, and two cover requests waiting for approval. Banner reads Simulated, not live, sample data only."
        />
      </a>
      <figcaption id="cbv2-dpx-sample-cap">
        <strong>A working demo of one process, built for you.</strong> This example covers open shifts for an
        operations team. It is sample data, not a client&apos;s. Yours is built from your interview, on your process.
      </figcaption>
    </figure>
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
