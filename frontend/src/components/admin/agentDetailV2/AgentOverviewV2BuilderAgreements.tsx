import React, { useCallback, useEffect, useState } from 'react';
import { getAgentBuilderAgreements, AgentBuilderAgreements } from '../../../services/agentBuilderAgreementsApi';
import { timeAgo } from '../shell/trust';

// Agent workspace R4, the builder strip (2026-12-03).
//
// The accepted redesign asked for three answers here: is the builder present, is a repo attached,
// and has anything been agreed. Re-derived against main, all three plan claims were wrong. Presence
// and linked-repo are NOT reads of endpoints that already exist: both board endpoints are scoped to
// the signed-in board itself (one of them is a POST that checks the caller in), and neither can be
// asked about another person. Both need the same missing thing, and it is not an endpoint: they are
// keyed by EMAIL, and a domain's builder is stored as a plain NAME that the registry says nothing
// may follow to a person automatically. Ali's call on 2026-12-03 was to ship the half that needs no
// person key and leave that assignment decision separate, so this strip answers the third question
// and says nothing it cannot support.
//
// The third claim was wrong in the opposite direction: the agreement record was said to have nowhere
// to live, and it has three homes. agent_one_on_ones and agent_goals are purpose-built and empty;
// agent_domain_change_requests carries real rows and is what this reads.
//
// This is a SIXTH decision block above the grid. R3 left the five there untouched and said so; this
// one is added deliberately, because an open change request is a thing a manager owes an answer on
// and there was no surface anywhere that showed it next to the agent it concerns.

/** Reads as a sentence next to the builder's name. Unknown values fall back to their own raw
 *  string rather than rendering blank, the same posture AgentOverviewV2WorkExplained takes. */
const BUILDER_STATE_LABEL: Record<string, string> = {
  verified_active: 'verified active',
  unassigned: 'unassigned',
};

interface Props {
  agentId: string;
}

export default function AgentOverviewV2BuilderAgreements({ agentId }: Props) {
  const [data, setData] = useState<AgentBuilderAgreements | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      setData(await getAgentBuilderAgreements(agentId));
    } catch (err: any) {
      // This endpoint is manager-gated while the rest of the Overview is readable by the domain's
      // builder, so a builder loading this page is refused this one call. That is a boundary, not a
      // failure, and rendering "Failed to load" for it would be untrue. The block removes itself.
      if (err?.response?.status === 403) setForbidden(true);
      else setError(err?.response?.data?.error || 'Failed to load builder and agreements');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  if (forbidden) return null;

  const pad = { padding: '14px 18px' } as const;

  return (
    <section className="adv2-card">
      <h2>
        Builder and agreements{' '}
        <span className="adv2-hint">Who builds this agent&apos;s domain, and what the manager has decided.</span>
      </h2>

      {loading && (
        <div style={pad} className="adv2-muted">
          <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
          Loading&hellip;
        </div>
      )}

      {error && (
        <div style={pad}>
          <div className="alert alert-warning py-2 mb-0 small">{error}</div>
        </div>
      )}

      {!loading && !error && data && data.linkState !== 'linked' && (
        <p className="adv2-muted" style={{ ...pad, margin: 0 }}>
          {data.linkState === 'not_linked'
            ? 'This agent is not linked to an agent-domain project, so it has no recorded builder or agreements.'
            : 'More than one domain project names this agent, so the link cannot be resolved. Nothing is shown rather than guessing which one.'}
        </p>
      )}

      {!loading && !error && data && data.linkState === 'linked' && (
        <>
          <div style={{ ...pad, borderTop: '1px solid var(--adv2-rule)' }}>
            <div className="small text-muted" style={{ letterSpacing: '0.04em', textTransform: 'uppercase', fontSize: '0.68rem' }}>
              Builder
            </div>
            <div className="mt-1">
              {data.builderNameVisibility === 'shown' && (
                <span className="fw-semibold">{data.builderName}</span>
              )}
              {data.builderNameVisibility === 'withheld' && (
                <span className="fw-semibold">A builder is assigned</span>
              )}
              {data.builderNameVisibility === 'none' && (
                <span className="adv2-muted">No builder is assigned to this domain yet</span>
              )}
              {data.builderState && (
                <span className="ms-2 small text-muted">
                  {BUILDER_STATE_LABEL[data.builderState] || data.builderState}
                </span>
              )}
            </div>
            {data.builderNameVisibility === 'withheld' && (
              <div className="small text-muted mt-1">
                Their name is applicant data and needs the internship section, which this page does not grant.
              </div>
            )}
          </div>

          <div style={{ ...pad, borderTop: '1px solid var(--adv2-rule)' }}>
            <div className="small text-muted" style={{ letterSpacing: '0.04em', textTransform: 'uppercase', fontSize: '0.68rem' }}>
              Agreed with the manager
            </div>

            {data.counts.approved + data.counts.submitted + data.counts.declined + data.counts.withdrawn === 0 ? (
              <p className="adv2-muted mb-0 mt-1">
                Nothing has been requested or agreed on this domain yet.
              </p>
            ) : (
              <>
                <div className="mt-1 small" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  <span className="fw-semibold">{data.counts.approved}</span> approved
                  <span className="text-muted">, </span>
                  <span className="fw-semibold">{data.counts.submitted}</span> waiting on a decision
                  <span className="text-muted">, </span>
                  <span className="fw-semibold">{data.counts.declined}</span> declined
                  {data.counts.withdrawn > 0 && (
                    <>
                      <span className="text-muted">, </span>
                      <span className="fw-semibold">{data.counts.withdrawn}</span> withdrawn
                    </>
                  )}
                </div>

                {data.latestApproved && (
                  <div className="mt-2 small">
                    <span className="text-muted">Last approved: </span>
                    <span>{data.latestApproved.title}</span>
                    <span className="text-muted">
                      {' '}by {data.latestApproved.approvedBy}, {timeAgo(data.latestApproved.approvedAt)}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {data.openRequests.length > 0 && (
            <div style={{ borderTop: '1px solid var(--adv2-rule)' }}>
              <div style={{ padding: '12px 18px 4px' }} className="small text-muted">
                Waiting on a decision from the manager
              </div>
              <ul className="list-unstyled mb-0">
                {data.openRequests.map((r) => (
                  <li
                    key={`${r.requestedAt}:${r.title}`}
                    className="d-flex gap-3"
                    style={{ padding: '8px 18px' }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8, height: 8, borderRadius: '50%',
                        background: 'var(--adv2-warn, #9a6700)', marginTop: 6, flexShrink: 0,
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <span className="small">{r.title}</span>
                      <span className="ms-2 small text-muted">{timeAgo(r.requestedAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div style={{ height: 10 }} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
