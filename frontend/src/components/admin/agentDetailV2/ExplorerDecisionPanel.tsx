import React from 'react';
import type {
  DecisionCandidate,
  ExplorerDecisionContext,
} from '../../../services/mayaConsoleApi';

/**
 * Why this message exists, beside the message itself.
 *
 * The reviewer is about to send a real email to a real learner. The copy tells them what would be
 * said; this tells them why this person was chosen, how strong the signal was, what else the
 * Governor could have done, and what it deliberately did not do. Ali, 2026-12-04: "include the
 * decision details so we can understand why they choose that email ... Everything needed to make
 * the decision should be there."
 *
 * ## THE COLOURS MEAN SOMETHING, AND THEY ARE NOT FLATTERING BY DEFAULT
 *
 * Tone is derived from the decision, never chosen to make a screen look calm:
 *
 *   danger   something that should stop a send
 *   warning  something to weigh before approving
 *   info     context that explains the choice
 *   success  a check that passed
 *
 * DORMANT is amber rather than grey because a re-engagement email to someone who went quiet is
 * the most costly kind to get wrong. A zero engagement score is amber because it means nothing
 * the learner did drove this; state and campaign rules did. `mode: shadow` is amber because the
 * decision was recorded without being marked executed, which is easy to miss and changes what
 * approving means. None of these block a send, and none of them are hidden either.
 */

const OVERLAY_TONE: Record<string, string> = {
  DORMANT: 'warning',
  AT_RISK: 'danger',
  EVENT_READY: 'info',
  ENGAGED: 'success',
};

const OVERLAY_WHY: Record<string, string> = {
  DORMANT: 'Quiet for more than 14 days. Re-engagement is the point, and also the easiest to get wrong.',
  AT_RISK: 'Showing the signals that precede leaving.',
  EVENT_READY: 'There is a real upcoming event this person could be pointed at.',
  ENGAGED: 'Active recently.',
};

function Chip({ tone, label, title }: { tone: string; label: string; title?: string }): React.ReactElement {
  return (
    <span className={`badge bg-${tone}${tone === 'warning' ? ' text-dark' : ''} me-1 mb-1`} title={title}>
      {label}
    </span>
  );
}

/**
 * A score with the reading that matters: a measured zero engagement is not a neutral number.
 * A missing score is shown as a dash and never highlighted, because there is nothing to report.
 */
function Score({ label, value, zeroWarns }: { label: string; value: number | null; zeroWarns?: boolean }): React.ReactElement {
  const warn = zeroWarns === true && value === 0;
  return (
    <span className="me-3">
      <span className="text-muted small text-uppercase">{label} </span>
      <strong className={warn ? 'text-warning' : ''}>{value ?? 'not scored'}</strong>
    </span>
  );
}

function CandidateRow({ c }: { c: DecisionCandidate }): React.ReactElement {
  return (
    <tr className={c.chosen ? 'table-success' : ''}>
      <td>{c.chosen ? <strong>chosen</strong> : <span className="text-muted">considered</span>}</td>
      <td>{c.action_type}</td>
      <td><code>{c.campaign_key ?? '-'}</code></td>
      <td className="text-end">{c.priority_tier ?? '-'}</td>
      <td className="text-end">{c.intra_tier_score ?? '-'}</td>
      <td className="small">{c.rationale.join(' · ')}</td>
    </tr>
  );
}

export interface ExplorerDecisionPanelProps {
  decision: ExplorerDecisionContext;
}

export default function ExplorerDecisionPanel({ decision: d }: ExplorerDecisionPanelProps): React.ReactElement {
  const flags: Array<{ tone: string; label: string; why: string }> = [];

  for (const o of d.overlays) {
    flags.push({
      tone: OVERLAY_TONE[o] ?? 'info',
      label: o.toLowerCase().replace(/_/g, ' '),
      why: OVERLAY_WHY[o] ?? 'Overlay recorded on the decision.',
    });
  }
  // A measured zero and a missing measurement are different facts about the learner, and only the
  // first says anything about them. Collapsing them would put an amber claim on the screen that
  // the data does not support.
  if (d.e_score === 0) {
    flags.push({
      tone: 'warning',
      label: 'no engagement signal',
      why: 'Engagement scored 0, so nothing this person did drove the choice. State and campaign rules did.',
    });
  } else if (d.e_score === null) {
    flags.push({
      tone: 'info',
      label: 'engagement not scored',
      why: 'No engagement score was recorded on this decision. That is an absence in the data, not a zero.',
    });
  }
  if (d.mode !== 'live') {
    flags.push({
      tone: 'warning',
      label: `decision mode: ${d.mode}`,
      why: 'Recorded without being marked executed. The draft is real and queued; the decision row is not.',
    });
  }
  const consent = /consent:\s*([a-z_]+)/.exec(d.reason)?.[1];
  if (consent) {
    flags.push({
      tone: consent === 'express_opt_in' ? 'success' : 'warning',
      label: `consent: ${consent.replace(/_/g, ' ')}`,
      why: consent === 'can_spam_opt_out'
        ? 'Lawful on an opt-out basis rather than an explicit opt-in. The unsubscribe link is present and signed.'
        : 'Consent basis recorded on the decision.',
    });
  }
  if (/asset gaps:/.test(d.reason)) {
    flags.push({
      tone: 'warning',
      label: 'content gap',
      why: 'No library asset matched the intended purpose, so the email leans on the brain piece instead.',
    });
  }
  if (d.ai_involved) {
    flags.push({ tone: 'info', label: 'a model took part', why: d.ai_rationale ?? 'No rationale recorded.' });
  }

  return (
    <div className="border rounded p-3 mt-2">
      <div className="small fw-semibold mb-2">Why this person, and why this message</div>

      <div className="mb-2">
        {flags.map((f) => <Chip key={f.label} tone={f.tone} label={f.label} title={f.why} />)}
      </div>

      <div className="mb-2 small">
        <span className="me-3">
          <span className="text-muted text-uppercase">state </span>
          <strong>{d.primary_state ?? 'unknown'}</strong>
        </span>
        <Score label="engagement" value={d.e_score} zeroWarns />
        <Score label="intent" value={d.i_score} />
        <Score label="friction" value={d.f_score} />
        <span className="text-muted">decided {d.decision_date}</span>
      </div>

      <div
        className="border rounded p-2 mb-2 font-monospace"
        style={{ fontSize: '0.78rem', wordBreak: 'break-word', background: 'var(--color-bg-alt)' }}
      >
        {d.reason}
      </div>

      {d.candidates.length > 0 && (
        <div className="table-responsive mb-2">
          <table className="table table-sm align-middle mb-0">
            <thead className="table-light">
              <tr>
                <th />
                <th>Action</th>
                <th>Campaign</th>
                <th className="text-end">Tier</th>
                <th className="text-end">Score</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              {d.candidates.map((c, i) => <CandidateRow key={`${c.action_type}-${c.campaign_key}-${i}`} c={c} />)}
              {d.suppressed.map((x, i) => (
                <tr key={`sup-${x.action_type}-${i}`} className="text-muted">
                  <td><span className="small">passed over</span></td>
                  <td>{x.action_type}</td>
                  <td><code>{x.campaign_key ?? '-'}</code></td>
                  <td colSpan={3} className="small">{x.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {d.assets.length > 0 ? (
        <div className="small">
          <span className="text-muted text-uppercase">asset </span>
          {d.assets.map((a, i) => (
            <span key={`${a.url ?? a.title ?? 'asset'}-${i}`} className="me-2">
              {a.title ?? 'untitled'}
              {a.asset_type ? <span className="text-muted"> ({a.asset_type})</span> : null}
            </span>
          ))}
        </div>
      ) : (
        <div className="small"><Chip tone="warning" label="no library asset matched" /></div>
      )}

      <div className="small text-muted mt-2">
        ruleset {d.ruleset_version || 'unrecorded'} · decision <span className="font-monospace">{d.decision_id}</span>
      </div>
    </div>
  );
}
