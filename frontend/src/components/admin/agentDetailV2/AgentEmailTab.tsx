import React, { useCallback, useEffect, useState } from 'react';
import {
  getAgentEmailInbox, approveAgentEmailDraft, discardAgentEmailDraft,
  type AgentEmailInbox, type AgentEmailDraft,
} from '../../../services/agentEmailApi';
import AgentEmailExplorerPreview from './AgentEmailExplorerPreview';
import { CallsSection, IdentityLine, InboundSection, PendingRepliesSection } from './AgentEmailSections';
import { showsExplorerPreview } from './explorerPreviewAgents';

/**
 * The agent's own email, on her dashboard (Ali, 2026-10-26).
 *
 * ── WHY THE "WHY" COLUMN IS THE IMPORTANT ONE ───────────────────────────────
 *
 * `agentEmailTool` fails closed: every uncertainty becomes a draft. So a row here does not mean
 * "the agent wants to send this" - it means "something stopped it", and the reason is the
 * difference between waiting on a DECISION (`autonomy_insufficient`, which a human resolves by
 * approving) and waiting on CONFIGURATION (`tool_not_granted`, `no_brand_scope`,
 * `transport_not_wired`, which approving will not fix). Showing the queue without the reason would
 * invite a reviewer to approve their way through a configuration problem.
 *
 * ── APPROVAL DOES NOT SEND, AND THE SCREEN SAYS SO ──────────────────────────
 *
 * Stated on the surface rather than only in the API, because "Approve" on a queue of emails reads
 * as "send it" to anybody who has used any other mail client. The repo's own precedent is explicit
 * (`approvalApply.ts`: "APPROVAL NEVER SENDS"), and a UI that implies otherwise would be the
 * weakest link in a chain that is otherwise careful.
 *
 * ── ABSENCE IS NOT EMPTINESS ────────────────────────────────────────────────
 *
 * The inbound panel renders its `reason` when it has one. An empty list would read as "nobody has
 * replied"; the truth today is "she has no address to be replied to". Opposite actions.
 *
 * ── AGENT COMMS (2026-11-22): replies and calls live in AgentEmailSections.tsx ──
 *
 * Once an agent has an address, mail sent to it and the replies she drafts appear here. Approving
 * a REPLY sends it (the opposite of the drafts above), so that panel says so on its own button.
 */

const REASON_LABEL: Record<string, string> = {
  tool_not_granted: 'Not granted the email tool',
  autonomy_unknown: 'Autonomy level unrecognised',
  agent_disabled: 'Agent disabled',
  agent_paused: 'Agent paused',
  agent_not_found: 'Agent record missing',
  agent_lookup_failed: 'Agent record unreadable',
  no_brand_scope: 'No brand campaign, so consent was never checked',
  transport_not_wired: 'Cleared every check; sending is not switched on yet',
  send_evaluation_failed: 'Safety check could not be evaluated',
};

/** Reasons a human can actually clear by approving. Everything else needs configuration. */
function isDecisionReason(reason: string | null): boolean {
  return Boolean(reason && reason.startsWith('autonomy_insufficient'));
}

/**
 * Split the draft queue into the two groups the "why" column already names per row.
 *
 * Agent workspace R3 (2026-12-03). The two NAMES already existed - every row has carried a
 * "Needs a decision" / "Needs configuration" badge since this tab shipped. What did not exist
 * was any ORDER: the rows arrive in whatever order the API returns and intermix, so the rows a
 * human can actually clear by approving sit among rows that approving will never fix. Same
 * correction as R2 made to the work list: the actionable thing goes first.
 *
 * Stable within each group - `filter` preserves the server's order among equals, so this adds an
 * order where there was none and never reshuffles one the server meant.
 */
export function splitDraftsByWhy(drafts: AgentEmailDraft[]): {
  decisions: AgentEmailDraft[];
  configuration: AgentEmailDraft[];
} {
  return {
    decisions: drafts.filter((d) => isDecisionReason(d.draftReason)),
    configuration: drafts.filter((d) => !isDecisionReason(d.draftReason)),
  };
}

export type DraftGroupHeading = { heading: string; count: number };

/**
 * The draft rows in display order, with a group heading before each group.
 *
 * A pure function and not inline in the table, so the rule below is testable without a DOM:
 * this working copy has no react-dom, and a rule this easy to get wrong should not be provable
 * only in CI.
 *
 * A heading is emitted ONLY when both groups have rows. With one group the table already reads
 * as that group - every row carries its own badge - and a lone heading would add a word without
 * adding information. Worse, a "Needs a decision" heading above a queue where nothing needs a
 * decision is the exact class of lie R1 and R2 were spent removing from this page.
 * AgentEmailTab.test.tsx already pins it: its configuration-only case asserts that the words
 * 'Needs a decision' appear NOWHERE on the screen.
 */
export function orderDraftsForDisplay(
  drafts: AgentEmailDraft[],
): Array<AgentEmailDraft | DraftGroupHeading> {
  const { decisions, configuration } = splitDraftsByWhy(drafts);
  if (decisions.length === 0 || configuration.length === 0) {
    return [...decisions, ...configuration];
  }
  return [
    { heading: 'Needs a decision', count: decisions.length },
    ...decisions,
    { heading: 'Needs configuration', count: configuration.length },
    ...configuration,
  ];
}

function reasonText(reason: string | null): string {
  if (!reason) return 'Unknown';
  if (reason.startsWith('autonomy_insufficient:')) {
    return `Autonomy is "${reason.split(':')[1]}" — only "communicate" may send`;
  }
  return REASON_LABEL[reason] ?? reason;
}

function fmt(iso: string | null): string {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago' }); } catch { return iso; }
}

export default function AgentEmailTab({ agentId }: { agentId: string }) {
  const [inbox, setInbox] = useState<AgentEmailInbox | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInbox(await getAgentEmailInbox(agentId));
    } catch {
      setError('Could not load this agent’s email.');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => { void load(); }, [load]);

  const act = async (draftId: string, action: 'approve' | 'discard') => {
    setBusyId(draftId);
    try {
      if (action === 'approve') await approveAgentEmailDraft(agentId, draftId);
      else await discardAgentEmailDraft(agentId, draftId);
      await load();
    } catch {
      setError('That action did not go through. Nothing was changed.');
    } finally {
      setBusyId(null);
    }
  };

  // `&hellip;` and not `…`: JSX TEXT does not process JS escape sequences, so the escape
  // would render as the literal characters. JSX does process HTML entities.
  if (loading) return <div className="text-muted p-3">Loading email&hellip;</div>;
  if (error) return <div className="alert alert-danger" role="alert">{error}</div>;
  if (!inbox) return <div className="text-muted p-3">No email for this agent.</div>;

  const awaiting = inbox.drafts.filter((d) => d.status === 'agent_draft');
  const approved = inbox.drafts.filter((d) => d.status !== 'agent_draft');

  return (
    <div>
      <IdentityLine identity={inbox.identity} />

      <div className="alert alert-info py-2 small" role="note">
        <strong>Approving does not send.</strong> For the drafts below, it records that a human said
        yes; sending them is a separate step and is not switched on yet. Replies to people who wrote
        to {inbox.agentName} are different: approving one sends it.
      </div>

      {(inbox.pendingReplies?.items.length ?? 0) > 0 && (
        <PendingRepliesSection items={inbox.pendingReplies?.items ?? []} agentName={inbox.agentName} onDecided={() => { void load(); }} />
      )}

      {/* The UPSTREAM of this queue, for the agents whose journey produces it. It sits above the
          drafts deliberately: the draft queue is structurally empty today, and an empty queue with
          no context reads as "nothing is happening" when the truth is "the journey decided a great
          many things and executed none of them". Which agents see it is `explorerPreviewAgents`,
          declared as data - not a name comparison written inline, which is the defect that left
          Maya's Overview blank in the first place. */}
      {showsExplorerPreview(inbox.agentName) && (
        <AgentEmailExplorerPreview agentName={inbox.agentName} />
      )}

      <DraftTable
        title={`Awaiting a decision (${awaiting.length})`}
        drafts={awaiting}
        busyId={busyId}
        onAct={act}
      />

      {approved.length > 0 && (
        <DraftTable
          title={`Approved, not sent (${approved.length})`}
          drafts={approved}
          busyId={busyId}
          onAct={act}
          readOnly
        />
      )}

      <InboundSection inbound={inbox.inbound} />

      <CallsSection calls={inbox.calls ?? []} />

      <div className="card border-0 shadow-sm">
        <div className="card-header bg-white fw-semibold">Sent ({inbox.sent.length})</div>
        <div className="card-body p-0">
          {inbox.sent.length === 0 ? (
            <p className="text-muted small m-3">Nothing sent yet.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-hover table-sm mb-0 align-middle">
                <thead className="table-light">
                  <tr><th>To</th><th>Subject</th><th>Status</th><th>When</th></tr>
                </thead>
                <tbody>
                  {inbox.sent.map((s) => (
                    <tr key={s.id}>
                      <td>{s.toAddress}</td>
                      <td>{s.subject ?? '—'}</td>
                      <td>
                        <span className={`badge ${s.status === 'sent' ? 'bg-success' : 'bg-secondary'}`}>
                          {s.status}
                        </span>
                        {s.errorMessage && (
                          <div className="text-danger small mt-1">{s.errorMessage}</div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmt(s.sentAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DraftTable({ title, drafts, busyId, onAct, readOnly }: {
  title: string;
  drafts: AgentEmailDraft[];
  busyId: string | null;
  onAct: (id: string, action: 'approve' | 'discard') => void;
  readOnly?: boolean;
}) {
  // Agent workspace R3 (2026-12-03) - the rows a human can clear by approving go first.
  // The rule itself lives in orderDraftsForDisplay above, where it is unit-testable.
  const ordered = orderDraftsForDisplay(drafts);
  const cols = readOnly ? 4 : 5;

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-header bg-white fw-semibold">{title}</div>
      <div className="card-body p-0">
        {drafts.length === 0 ? (
          <p className="text-muted small m-3">Nothing here.</p>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover table-sm mb-0 align-middle">
              <thead className="table-light">
                <tr>
                  <th>To</th>
                  <th>Subject</th>
                  <th>Why it is not sent</th>
                  <th>Created</th>
                  {!readOnly && <th className="text-end">Decision</th>}
                </tr>
              </thead>
              <tbody>
                {ordered.map((d) => ('heading' in d ? (
                  <tr key={`group-${d.heading}`} className="table-light">
                    <th colSpan={cols} className="small fw-semibold py-1" style={{ color: 'var(--text-muted)' }}>
                      {d.heading} ({d.count})
                    </th>
                  </tr>
                ) : (
                  <tr key={d.id}>
                    <td>{d.toEmail}</td>
                    <td>
                      <div className="fw-medium">{d.subject}</div>
                      <div className="text-muted small">{d.body.slice(0, 120)}</div>
                    </td>
                    <td>
                      <span className={`badge ${isDecisionReason(d.draftReason) ? 'bg-warning text-dark' : 'bg-light text-muted border'}`}>
                        {isDecisionReason(d.draftReason) ? 'Needs a decision' : 'Needs configuration'}
                      </span>
                      <div className="text-muted small mt-1">{reasonText(d.draftReason)}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmt(d.createdAt)}</td>
                    {!readOnly && (
                      <td className="text-end" style={{ whiteSpace: 'nowrap' }}>
                        <button
                          className="btn btn-sm btn-outline-primary me-2"
                          disabled={busyId === d.id}
                          onClick={() => onAct(d.id, 'approve')}
                        >
                          Approve
                        </button>
                        <button
                          className="btn btn-sm btn-outline-danger"
                          disabled={busyId === d.id}
                          onClick={() => onAct(d.id, 'discard')}
                        >
                          Discard
                        </button>
                      </td>
                    )}
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
