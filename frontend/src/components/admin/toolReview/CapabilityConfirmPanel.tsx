import React, { useEffect, useState } from 'react';
import { errorMessage } from '../../../services/agentDomainApi';
import {
  confirmCapability,
  fetchConfirmation,
  type ConfirmationEvidence,
  type ConfirmedCapability,
} from '../../../services/capabilityConfirmationApi';
import { decisionRefusals, type DecisionIssue } from '../../../services/toolRequestReviewApi';

/**
 * AF12.24 — confirming a capability, as its own step with its own button.
 *
 * ## Why this is not a verb on the decision panel
 *
 * `DecisionPanel`'s own header carries AF11.3's sharpest warning: a console that grants a tool and
 * lifts an autonomy level in one action means nobody separately decided the agent may act more
 * freely. Confirming a capability and settling a tool request are two decisions about two
 * different things — whether the capability is real, and whether this agent may hold a tool for
 * it — so they get two controls. Folding confirm into Approve would record one click as both.
 *
 * ## What it does, and the much larger thing it does not do
 *
 * A confirmation makes a capability ELIGIBLE for a tool grant. It does not grant one, does not
 * touch an agent row, does not promote a capability live, does not lift an autonomy level and
 * sends nothing. The controller's blast-radius test asserts that server-side; this panel says it
 * on the screen, because a button that reads "Confirm" beside a grant queue will otherwise be
 * read as the thing that turns the agent on.
 *
 * ## The role check is the server's, on purpose
 *
 * Only a Super Admin may confirm (`CONFIRMING_ROLE`). This panel does not hide its button behind
 * a client-side role guess, for the same reason the page around it asks the server rather than
 * reading a role off the token: a screen that hides a control cannot drift out of agreement with
 * the rule, but it also cannot explain itself. A non-Super-Admin gets the contract's own sentence
 * back as a 409 and reads why. That is `confirmer_not_super_admin`, and it is not a login problem.
 *
 * ## Three states and a failure, never two states
 *
 * Recorded, not recorded, no capability named, and could-not-read. A failed read is rendered as a
 * failure and never as "not confirmed", the same rule `InstructionsInForce` follows: showing an
 * unreadable record as an empty one invites somebody to confirm something that already is.
 */

const FIELD_MAX = 500;
const SUMMARY_MAX = 4000;

/** Mirrors `EVIDENCE_FIELD_MAX`/`EVIDENCE_SUMMARY_MAX` so the box stops where the contract does. */
const FIELDS: Array<{
  key: keyof ConfirmationEvidence;
  label: string;
  hint: string;
  long?: boolean;
}> = [
  { key: 'kind', label: 'Kind of evidence', hint: 'For example a manual test, a log review, a screenshot.' },
  { key: 'source', label: 'Where it is', hint: 'A URL, a ticket link or a commit SHA.' },
  { key: 'observed_at', label: 'When it was observed', hint: 'The date you saw it, not today by default.' },
  { key: 'evaluated_by', label: 'Who evaluated it', hint: 'The person who looked, if it was not you.' },
  { key: 'summary', label: 'What you saw', hint: 'What makes this capability real, in your own words.', long: true },
];

function Evidence({ e }: { e: ConfirmationEvidence }) {
  const rows: Array<[string, string]> = [
    ['Kind', e.kind],
    ['Source', e.source],
    ['Observed', e.observed_at],
    ['Evaluated by', e.evaluated_by],
  ];
  return (
    <>
      <dl className="row mb-0 mt-2" style={{ fontSize: '0.78rem' }}>
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="col-4 col-sm-3 text-muted fw-normal">{k}</dt>
            <dd className="col-8 col-sm-9 mb-1">{v || <span className="text-muted">not recorded</span>}</dd>
          </React.Fragment>
        ))}
      </dl>
      {e.summary ? (
        <div className="mt-1" style={{ whiteSpace: 'pre-wrap', fontSize: '0.82rem' }}>{e.summary}</div>
      ) : null}
    </>
  );
}

export default function CapabilityConfirmPanel({ capabilityId }: { capabilityId: string | null }) {
  const [confirmation, setConfirmation] = useState<ConfirmedCapability | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState('');

  const [draft, setDraft] = useState<Partial<ConfirmationEvidence>>({});
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<DecisionIssue[]>([]);
  const [submitProblem, setSubmitProblem] = useState('');
  const [justRecorded, setJustRecorded] = useState(false);

  useEffect(() => {
    if (!capabilityId) {
      setConfirmation(null);
      setProblem('');
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setProblem('');
    setConfirmation(null);
    setIssues([]);
    setSubmitProblem('');
    setJustRecorded(false);
    (async () => {
      try {
        const c = await fetchConfirmation(capabilityId);
        if (alive) setConfirmation(c);
      } catch (e) {
        // A read that failed is a failure, never "not confirmed".
        if (alive) setProblem(errorMessage(e, 'Could not read whether this capability is confirmed.'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [capabilityId]);

  async function onSubmit() {
    if (!capabilityId) return;
    setIssues([]);
    setSubmitProblem('');
    setBusy(true);
    try {
      const recorded = await confirmCapability(capabilityId, draft);
      setConfirmation(recorded);
      setJustRecorded(true);
    } catch (e) {
      // Every reason at once. The contract returns the whole list so a body can be fixed in one
      // round trip instead of one field per attempt.
      setIssues(decisionRefusals(e));
      setSubmitProblem(errorMessage(e, 'Could not record that confirmation.'));
    } finally {
      setBusy(false);
    }
  }

  if (!capabilityId) {
    return (
      <div className="form-text mb-0" data-testid="confirm-no-capability">
        This request does not name a capability, so there is nothing to confirm. A tool request
        without a capability cannot be granted either; send it back rather than deciding it.
      </div>
    );
  }

  if (loading) {
    return (
      <div className="text-muted small mb-0" data-testid="confirm-loading">
        <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
        Reading whether this capability is confirmed…
      </div>
    );
  }

  if (problem) {
    return (
      <div className="alert alert-danger small mb-0" role="alert" data-testid="confirm-problem">
        {problem} Do not confirm it again on the strength of this screen: a read that failed is not
        the same as a capability nobody has confirmed.
      </div>
    );
  }

  if (confirmation) {
    return (
      <div className="alert alert-success small mb-0" data-testid="confirm-recorded">
        <div className="fw-semibold">
          <i className="ri-shield-check-line me-1" aria-hidden="true" />
          {justRecorded ? 'Confirmation recorded' : 'This capability is confirmed'}
        </div>
        <div className="mt-1">
          <code>{confirmation.capability_id}</code>
          {confirmation.confirmed_by_identity ? ` confirmed by ${confirmation.confirmed_by_identity}` : ' confirmed by an identity that was not recorded'}
          {'. '}
          <span className="fw-semibold">This grants nothing.</span>
          {' It makes the capability eligible for a tool grant, and nothing else moved.'}
        </div>
        <Evidence e={confirmation.evidence} />
        {justRecorded ? (
          <div className="mt-2 pt-2 border-top">
            If a grant on this request was already refused because the capability was not confirmed,
            decide the request again. Confirming does not retry it.
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div data-testid="confirm-form">
      <div className="alert alert-warning small">
        <div className="fw-semibold">
          <i className="ri-error-warning-line me-1" aria-hidden="true" />
          No confirmation has been recorded for this capability
        </div>
        <div className="mt-1">
          Until one is, every tool grant for it is refused with <code>capability_not_confirmed</code>.
          Confirming records what you looked at. It does not grant the tool, enable the agent or
          change an autonomy level.
        </div>
      </div>

      {FIELDS.map((f) => (
        <div className="mb-2" key={f.key}>
          <label className="form-label small fw-medium mb-1" htmlFor={`confirm-${f.key}`}>
            {f.label}
          </label>
          {f.long ? (
            <textarea
              id={`confirm-${f.key}`}
              className="form-control form-control-sm"
              rows={3}
              maxLength={SUMMARY_MAX}
              value={draft[f.key] ?? ''}
              disabled={busy}
              onChange={(ev) => setDraft((d) => ({ ...d, [f.key]: ev.target.value }))}
            />
          ) : (
            <input
              id={`confirm-${f.key}`}
              className="form-control form-control-sm"
              type="text"
              maxLength={FIELD_MAX}
              value={draft[f.key] ?? ''}
              disabled={busy}
              onChange={(ev) => setDraft((d) => ({ ...d, [f.key]: ev.target.value }))}
            />
          )}
          <div className="form-text" style={{ fontSize: '0.72rem' }}>{f.hint}</div>
        </div>
      ))}

      {issues.length > 0 && (
        <div className="alert alert-danger small" role="alert" data-testid="confirm-refusals">
          <div className="fw-semibold">That confirmation cannot stand</div>
          <ul className="mb-0 mt-1 ps-3">
            {issues.map((i, n) => (
              <li key={`${i.rule}-${n}`}>
                {i.detail}
                {i.rule ? <span className="text-muted"> ({i.rule})</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {submitProblem && issues.length === 0 && (
        <div className="alert alert-danger small" role="alert" data-testid="confirm-submit-problem">
          {submitProblem}
        </div>
      )}

      <button
        type="button"
        className="btn btn-primary btn-sm"
        data-testid="confirm-submit"
        disabled={busy}
        onClick={() => { void onSubmit(); }}
      >
        {busy ? 'Recording…' : 'Confirm this capability'}
      </button>
      <div className="form-text" style={{ fontSize: '0.72rem' }}>
        Only a Super Admin may confirm. If you are not one, this comes back with the reason rather
        than failing silently.
      </div>
    </div>
  );
}
