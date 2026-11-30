import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, SectionCard } from '../../../../components/admin/shell';
import { decideApproval, listApprovals, type ApprovalItem, type ApprovalStatus } from '../../../../services/admissionsOpsApprovalsApi';
import { AGENT_NAME } from '../agentConfig';
import { useAgentSurface } from '../agent/agentSurface';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';
import { SCREENS } from '../screens';

const screenName = (id: string) => SCREENS.find((x) => x.id === id)?.title ?? id;

/**
 * Approvals (AO5.3, kit demo/Approvals.html): one queue for everything prepared at level 3 or 5. Each item shows
 * what kind it is, the channel, what and why, the draft, the records behind it, where it came from and who prepared
 * it. Approve and Hold record the person and the time. NOTHING IS SENT (M0 Q6): an approved item offers its text to
 * copy and a link to the record. The server refuses the agent and anyone not allowed to decide a level-5 item; this
 * screen shows the server's answer.
 */
const TABS: Array<{ id: ApprovalStatus; label: string }> = [{ id: 'open', label: 'Waiting' }, { id: 'approved', label: 'Approved' }, { id: 'held', label: 'Held' }];
const refusal = (err: unknown) => {
  const r = (err as { response?: { status?: number; data?: { reason?: string } } })?.response;
  if (r?.status === 403) return r.data?.reason === 'level_5_needs_a_leadership_approver' ? 'A level 5 item needs a leadership approver.' : 'You cannot decide this item.';
  return 'The decision was not recorded.';
};

function Item({ item, onDecide, busy }: { item: ApprovalItem; onDecide: (d: 'approve' | 'hold') => void; busy: boolean }): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const preparer = item.prepared_by_kind === 'agent' ? `${AGENT_NAME} (${item.prepared_by}) for ${item.on_behalf_of}` : item.prepared_by;
  return (
    <li className="ops-approval" data-testid={`approval-${item.id}`} data-level={item.level}>
      <div className="d-flex justify-content-between gap-2 flex-wrap">
        <strong>{item.kind}{item.channel ? `, ${item.channel}` : ''}</strong>
        <span className="ops-status-chip">Level {item.level}</span>
      </div>
      <p className="mb-1">{item.what}</p>
      {item.why && <p className="ops-muted small mb-1">Why: {item.why}</p>}
      {item.draft && <blockquote className="ops-draft small mb-2" data-testid={`approval-draft-${item.id}`}>{item.draft}</blockquote>}
      {item.records.length > 0 && (
        <p className="small mb-1">Records: {item.records.map((r, i) => (
          <span key={`${r.system}-${r.ref}`}>{i > 0 ? ', ' : ''}{r.href ? <Link to={r.href}>{SOURCE_NAME[r.system] ?? r.system} {r.ref}</Link> : `${r.system} ${r.ref}`}</span>
        ))}</p>
      )}
      <p className="ops-muted small mb-2">From {screenName(item.screen)}. Prepared by {preparer}, {centralTime(item.created_at)}.</p>
      {item.status === 'open' ? (
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onDecide('approve')} data-testid={`approve-${item.id}`}>Approve</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => onDecide('hold')} data-testid={`hold-${item.id}`}>Hold</button>
        </div>
      ) : (
        <p className="small mb-0" data-testid={`decided-${item.id}`}>
          {item.status === 'approved' ? 'Approved' : 'Held'} by {item.decided_by}{item.decided_at ? `, ${centralTime(item.decided_at)}` : ''}. Nothing was sent.
        </p>
      )}
      {item.status === 'approved' && (item.copy_text || item.deep_link) && (
        <div className="d-flex gap-2 align-items-center mt-2">
          {item.copy_text && (
            <button type="button" className="btn btn-sm btn-outline-primary" data-testid={`copy-${item.id}`}
              onClick={() => { void navigator.clipboard?.writeText(item.copy_text as string).then(() => setCopied(true)).catch(() => setCopied(false)); }}>
              {copied ? 'Copied' : 'Copy the text'}
            </button>
          )}
          {item.deep_link && <Link className="small" to={item.deep_link}>Open the record</Link>}
        </div>
      )}
    </li>
  );
}

export default function ApprovalsScreen(): React.ReactElement {
  const [tab, setTab] = useState<ApprovalStatus>('open');
  const [items, setItems] = useState<ApprovalItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(() => { setFailed(false); setItems(null); listApprovals(tab).then(setItems).catch(() => setFailed(true)); }, [tab]);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('approvals', () => ({ sources: [] }));
  const decide = (item: ApprovalItem, d: 'approve' | 'hold') => {
    setBusy(item.id); setMessage(null);
    decideApproval(item.id, d)
      .then((r) => { setMessage(r.already ? `Already ${r.decision} by ${r.decided_by}; that decision stands.` : `${r.decision === 'approved' ? 'Approved' : 'Held'}. Nothing was sent.`); load(); })
      .catch((err) => setMessage(refusal(err)))
      .finally(() => setBusy(null));
  };
  return (
    <div className="ops-approvals" data-testid="ops-approvals">
      <div className="d-flex gap-2 mb-3" role="group" aria-label="Which approvals">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`btn btn-sm ${tab === t.id ? 'btn-primary' : 'btn-outline-secondary'}`} aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)} data-testid={`approvals-tab-${t.id}`}>{t.label}</button>
        ))}
      </div>
      {message && <p className="small" role="status" data-testid="approvals-message">{message}</p>}
      <SectionCard title="Approvals" subtitle="Everything prepared at level 3 or 5 waits here for a person. Approving records your decision; nothing is sent." icon="checkbox-circle-line">
        {failed ? (
          <div className="alert alert-warning d-flex align-items-center justify-content-between mb-0" role="alert" data-testid="approvals-error">
            <span>Approvals did not load.</span><button type="button" className="btn btn-sm btn-outline-secondary" onClick={load}>Try again</button>
          </div>
        ) : !items ? <p className="ops-muted mb-0" role="status">Loading approvals.</p>
          : items.length === 0 ? <EmptyState icon="checkbox-circle-line" title="Nothing here" description={tab === 'open' ? 'Nothing is waiting for a decision.' : 'No items with this decision yet.'} tone="quiet" />
            : <ul className="list-unstyled mb-0" data-testid="approvals-list">{items.map((i) => <Item key={i.id} item={i} busy={busy === i.id} onDecide={(d) => decide(i, d)} />)}</ul>}
      </SectionCard>
      <SectionCard title="Why these wait" icon="question-line">
        <p className="small mb-1" data-testid="approvals-why">Anything that writes to a student, touches money, a contract or a status, or goes to many people is prepared, never done on its own (levels 3 and 5).</p>
        <p className="small mb-0">Approving records your decision. In this release nothing is sent or applied: copy the text into the channel yourself, from the record link.</p>
      </SectionCard>
    </div>
  );
}
