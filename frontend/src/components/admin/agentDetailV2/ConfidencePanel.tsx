import React from 'react';
import type { MayaOutboundConfidence } from '../../../services/mayaConsoleApi';

/**
 * The confidence percentage, with every input that produced it.
 *
 * Ali, 2026-12-04: *"Also add a % Confidence score to the record."* Offered a single number or a
 * composed one with its inputs visible, he chose composed. So the number is the headline and the
 * inputs are printed under it, each with its weight, what was measured, and whether it was
 * recorded at all.
 *
 * ## THE TWO THINGS THIS PANEL MUST NOT DO
 *
 * **It must not show a confident number built on nothing.** When no input was recorded the server
 * returns `percent: null`, and this renders "no score" in words rather than 0%. A zero would be a
 * claim about the learner; a null is a statement about our data, and they are different facts.
 *
 * **It must not colour a low score as a problem with the person.** The tone is about how much we
 * know, so a thin score reads grey and amber rather than red: as of 2026-12-04 every message in
 * this queue scores low because the Governor picked people with almost no recorded engagement,
 * which is a finding about the system and not a verdict on the recipient.
 */

/** Grey when there is nothing to say, then amber, then green. Never red: see above. */
function tone(percent: number | null): { bar: string; text: string; label: string } {
  if (percent === null) return { bar: 'bg-secondary', text: 'text-muted', label: 'no score' };
  if (percent < 35) return { bar: 'bg-secondary', text: 'text-muted', label: 'low' };
  if (percent < 65) return { bar: 'bg-warning', text: 'text-warning-emphasis', label: 'moderate' };
  return { bar: 'bg-success', text: 'text-success-emphasis', label: 'high' };
}

export default function ConfidencePanel({ confidence }: { confidence: MayaOutboundConfidence }): React.ReactElement {
  const t = tone(confidence.percent);

  return (
    <div className="border rounded p-3 mt-2">
      <div className="d-flex align-items-baseline gap-2 mb-1">
        <div className="small fw-semibold">Confidence</div>
        <div className={`fs-4 fw-bold ${t.text}`}>
          {confidence.percent === null ? 'no score' : `${confidence.percent}%`}
        </div>
        <span className="badge bg-light text-dark border">{t.label}</span>
        <span className="small text-muted ms-auto">
          built from {confidence.coverage}% of the inputs
        </span>
      </div>

      {confidence.percent !== null && (
        <div className="progress mb-3" style={{ height: 6 }} role="img"
          aria-label={`Confidence ${confidence.percent} per cent, ${t.label}`}
        >
          <div className={`progress-bar ${t.bar}`} style={{ width: `${confidence.percent}%` }} />
        </div>
      )}

      <div className="table-responsive">
        <table className="table table-sm align-middle mb-2">
          <thead className="table-light">
            <tr>
              <th scope="col">Input</th>
              <th scope="col">What was measured</th>
              <th scope="col" className="text-end">Weight</th>
              <th scope="col" className="text-end">Reading</th>
            </tr>
          </thead>
          <tbody>
            {confidence.inputs.map((input) => (
              <tr key={input.key} className={input.recorded ? undefined : 'text-muted'}>
                <td>
                  <div className="fw-medium">{input.label}</div>
                  <div className="small text-muted">{input.why}</div>
                </td>
                <td className="small">{input.measured}</td>
                <td className="text-end small">{input.weight}</td>
                <td className="text-end small">
                  {/* "not recorded" in words, never a dash and never 0%: an absent reading and a
                      reading of zero are different facts about the person. */}
                  {input.recorded && input.normalized !== null
                    ? `${Math.round(input.normalized * 100)}%`
                    : <span className="fst-italic">not recorded</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {confidence.caveats.length > 0 && (
        <ul className="small text-muted mb-0 ps-3">
          {confidence.caveats.map((c) => <li key={c}>{c}</li>)}
        </ul>
      )}
    </div>
  );
}
