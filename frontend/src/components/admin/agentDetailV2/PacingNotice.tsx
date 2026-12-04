import React from 'react';
import type { MayaOutboundPacing } from '../../../services/mayaConsoleApi';

/**
 * Whether the pacing rules would let this message leave right now, and the whole schedule behind
 * that answer.
 *
 * Ali, 2026-12-04: *"I would like to know the schedule of how she sends out her messages. I don't
 * want her sending out messages less than 5 minutes a part. No jumbo sending"*. The first half of
 * that sentence is a request to SEE the schedule, which is what this is, and the second half is
 * the rule, which lives in `outboundPacing.ts`.
 *
 * ## THIS IS NOT THE GATE, AND IT SAYS SO
 *
 * The verdict shown here was measured when the message was opened and can be seconds stale. The
 * decision is re-measured inside `approveOutbound` at the moment of the click, and that one
 * decides. A screen must never be the gate: a reviewer who leaves this tab open for an hour would
 * otherwise be looking at a permission that expired.
 *
 * So a blocked message still renders its Approve button rather than disabling it. The button is
 * disabled only by things that cannot change on their own, and a clock is not one of them;
 * disabling it here would make a reviewer think the message was broken rather than early.
 */
export default function PacingNotice({ pacing }: { pacing: MayaOutboundPacing }): React.ReactElement {
  const failing = pacing.checks.filter((c) => !c.passed);

  return (
    <div className={`border rounded p-3 mt-2 ${pacing.allowed ? '' : 'border-warning bg-warning-subtle'}`}>
      <div className="d-flex align-items-baseline gap-2 mb-2">
        <div className="small fw-semibold">Sending schedule</div>
        {pacing.allowed
          ? <span className="badge bg-success">clear to send now</span>
          : <span className="badge bg-warning text-dark">not yet</span>}
      </div>

      {!pacing.allowed && pacing.message && (
        // The server's own sentence, verbatim. It already says what happened, that nothing
        // changed, and the clock time at which the same click will work.
        <p className="small mb-2">{pacing.message}</p>
      )}

      <ul className="list-unstyled small mb-0">
        {pacing.checks.map((check) => (
          <li key={check.rule} className="d-flex gap-2 align-items-start">
            <span aria-hidden="true">
              {check.exempt ? '-' : check.passed ? 'ok' : '!'}
            </span>
            <span className={check.passed ? 'text-muted' : 'fw-medium'}>
              {/* The rule name as a sentence, then what was actually measured, because a rule
                  without its measurement is not something a reviewer can check. */}
              {label(check.rule)}: {check.detail}
            </span>
          </li>
        ))}
      </ul>

      {pacing.allowed && failing.length === 0 && (
        <p className="small text-muted mb-0 mt-2">
          Measured when you opened this message. It is checked again when you click, and that
          check is the one that counts.
        </p>
      )}
    </div>
  );
}

function label(rule: string): string {
  switch (rule) {
    case 'sending_too_soon': return 'Gap since the last send';
    case 'person_contacted_too_recently': return 'This person\'s own cadence';
    case 'daily_ceiling_reached': return 'Today\'s total';
    case 'outside_send_window': return 'Hours messages may go out';
    default: return rule.replace(/_/g, ' ');
  }
}
