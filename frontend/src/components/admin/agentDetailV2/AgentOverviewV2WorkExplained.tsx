import React, { useEffect, useState, useCallback } from 'react';
import { getAgentExplainability, AgentExplainability } from '../../../services/agentExplainabilityApi';
import { timeAgo } from '../shell/trust';
import type { TabKey } from './AgentDetailV2Header';

// Dashboard redesign — "Work, explained": the Overview tab's narrative
// preview of the same real Decision Journal already on the Work &
// Decisions tab (AgentWorkDecisionsTab.tsx's getAgentExplainability()
// call) — no new backend data, no generated narrative, same real
// ai_events/ProposedAgentAction rows, just the most recent few surfaced
// where an "at a glance" reader lands first. "View full decision journal"
// hands off to the real tab via the same onNavigate(TabKey) mechanism
// AgentOverviewV2NeedsAli.tsx already uses.

const PREVIEW_COUNT = 6;

interface TimelineEntry {
  key: string;
  createdAt: string;
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  detail: string;
}

/** A run of consecutive entries that say exactly the same thing, collapsed to
 * one row. `count` is 1 for an ordinary single entry, so every row is a group
 * and there are no two shapes to render. */
interface TimelineGroup extends TimelineEntry {
  count: number;
  /** The oldest entry in the run — the run's start, since the list is
   * most-recent-first. Equal to `createdAt` when count is 1. */
  oldestCreatedAt: string;
}

/** Agent workspace R2 (2026-12-02) — an agent that runs the same authorization
 * check repeatedly produced a row per check, so this six-row preview could be
 * three identical "ALLOWED — Authorization check — ok" lines and show almost
 * nothing about what the agent actually did.
 *
 * Collapses only CONSECUTIVE runs of an identical (label, detail) pair, never
 * all matches across the whole list: a real alternation (allowed, blocked,
 * allowed) still reads as three rows in the order it happened, and no row ever
 * moves in time. A collapsed run counts as ONE entry against PREVIEW_COUNT,
 * which is the point — otherwise the repeats still eat the preview.
 *
 * No data is dropped. The count and the run's time span are both rendered, and
 * "View full decision journal" still reaches every individual row. */
export function groupConsecutive(entries: TimelineEntry[]): TimelineGroup[] {
  const groups: TimelineGroup[] = [];
  for (const entry of entries) {
    const last = groups.length > 0 ? groups[groups.length - 1] : null;
    if (last !== null && last.label === entry.label && last.detail === entry.detail) {
      last.count += 1;
      last.oldestCreatedAt = entry.createdAt;
      continue;
    }
    groups.push({ ...entry, count: 1, oldestCreatedAt: entry.createdAt });
  }
  return groups;
}

// Agent Detail polish round 5 (2026-09-30) — Ali, live: "We need more of a
// story narrative because right now the work explained leaves small
// comments that don't give much detail." The real data has no subject/
// headline field and no forward-looking "why kept open"/"what happens
// next" field anywhere (confirmed this round — neither ExplainabilityEvent
// nor ExplainabilityProposedAction carries one) — matching the mockup's
// exact invented wording would mean fabricating content this codebase
// doesn't have. This is the honest version instead: the same real raw
// enum values (verdict/outcome/status), relabeled into clearer verb-phrase
// headers — entry.detail (the real reason/eventType text) is UNCHANGED.
// Real enum sets, confirmed against the backend models (not the frontend
// type, which only declares `string`): verdict is
// agentAuthorizationService.ts's 'allow' | 'approval' | 'block'; proposal
// status is ProposedAgentAction.ts's ProposalStatus ('pending' | 'approved'
// | 'rejected' | 'expired' | 'applied'). An unmapped real value falls back
// to its own raw string, never renders blank.
const VERDICT_LABEL: Record<string, string> = {
  allow: 'ALLOWED', approval: 'AWAITING APPROVAL', block: 'BLOCKED',
};
const OUTCOME_LABEL: Record<string, string> = {
  success: 'COMPLETED', failure: 'FAILED',
};
const PROPOSAL_STATUS_LABEL: Record<string, string> = {
  pending: 'PENDING REVIEW', approved: 'APPROVED', rejected: 'REJECTED', expired: 'EXPIRED', applied: 'APPLIED',
};

function toTimelineEntries(data: AgentExplainability): TimelineEntry[] {
  const events: TimelineEntry[] = data.events.map((e, i) => {
    if (e.authorization) {
      const tone = e.authorization.verdict === 'block' ? 'danger' : e.authorization.verdict === 'approval' ? 'warning' : 'success';
      const label = VERDICT_LABEL[e.authorization.verdict] || e.authorization.verdict;
      return { key: `e${i}`, createdAt: e.createdAt, label, tone, detail: `Authorization check — ${e.authorization.reason}` };
    }
    const tone = e.outcome === 'success' ? 'success' : e.outcome === 'failure' ? 'danger' : 'neutral';
    const label = OUTCOME_LABEL[e.outcome] || e.outcome;
    return { key: `e${i}`, createdAt: e.createdAt, label, tone, detail: e.eventType };
  });
  const proposals: TimelineEntry[] = data.proposedActions.map((a, i) => {
    const tone = a.status === 'approved' || a.status === 'applied' ? 'success' : a.status === 'rejected' ? 'danger' : 'warning';
    const label = PROPOSAL_STATUS_LABEL[a.status] || a.status;
    return { key: `p${i}`, createdAt: a.createdAt, label, tone, detail: `${a.actionType} — "${a.reason}"` };
  });
  return [...events, ...proposals].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

const TONE_DOT: Record<TimelineEntry['tone'], string> = {
  success: 'var(--adv2-ok, #1a7f37)',
  warning: 'var(--adv2-warn, #9a6700)',
  danger: 'var(--adv2-bad, #cf222e)',
  neutral: 'var(--adv2-muted, #6e7781)',
};

interface Props {
  agentId: string;
  onNavigate: (tab: TabKey) => void;
}

export default function AgentOverviewV2WorkExplained({ agentId, onNavigate }: Props) {
  const [data, setData] = useState<AgentExplainability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getAgentExplainability(agentId));
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to load work history');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const entries = data ? groupConsecutive(toTimelineEntries(data)).slice(0, PREVIEW_COUNT) : [];

  return (
    <section className="adv2-card">
      <h2>
        Work, explained <span className="adv2-hint">Real recorded decisions, most recent first. Repeats of the same check are grouped with a count.</span>
      </h2>
      {loading && (
        <div style={{ padding: '16px 18px' }} className="adv2-muted">
          <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
          Loading…
        </div>
      )}
      {error && (
        <div style={{ padding: '16px 18px' }}>
          <div className="alert alert-warning py-2 mb-0 small">{error}</div>
        </div>
      )}
      {!loading && !error && entries.length === 0 && (
        <p className="adv2-muted" style={{ padding: '16px 18px', margin: 0 }}>
          No decisions or events recorded for this agent yet.
        </p>
      )}
      {!loading && !error && entries.length > 0 && (
        <ul className="list-unstyled mb-0">
          {entries.map((entry) => (
            <li key={entry.key} className="d-flex gap-3" style={{ padding: '10px 18px', borderTop: '1px solid var(--adv2-rule)' }}>
              <span
                aria-hidden="true"
                style={{ width: 8, height: 8, borderRadius: '50%', background: TONE_DOT[entry.tone], marginTop: 6, flexShrink: 0 }}
              />
              <div style={{ minWidth: 0 }}>
                <span className="text-muted small" style={{ fontFamily: 'monospace', fontSize: '0.72rem' }}>{timeAgo(entry.createdAt)}</span>
                <span className="ms-2 small fw-semibold" style={{ letterSpacing: '0.02em' }}>{entry.label}</span>
                {entry.count > 1 && (
                  <span
                    className="ms-2 small text-muted"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                    title={`${entry.count} identical entries, oldest ${timeAgo(entry.oldestCreatedAt)}`}
                  >
                    &times;{entry.count}
                  </span>
                )}
                <span className="ms-2 small text-muted">{entry.detail}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div style={{ padding: '12px 18px', borderTop: '1px solid var(--adv2-rule)' }}>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onNavigate('decisions')}>
          View full decision journal
        </button>
      </div>
    </section>
  );
}
