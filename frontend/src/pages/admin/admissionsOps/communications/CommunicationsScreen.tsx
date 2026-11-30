import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getInbox, getThread, type InboxFilter, type InboxPayload, type ThreadPayload } from '../../../../services/admissionsOpsCommunicationsApi';
import { useAgentSurface } from '../agent/agentSurface';
import { centralTime } from '../today/todayFormat';
import BeforeYouSendPanel from './BeforeYouSendPanel';

/**
 * Communications (AO7.2, kit demo/Communications.html). One inbox over the channels this platform can read (what it
 * sent by email, text and call, and the mentor and curriculum chats), a thread in time order across channels, and the
 * before-you-send panel. Channels it cannot read are named with what each needs. Drafts go to Approvals; anything to
 * more than one person is level 5.
 */
const FILTERS: Array<{ id: InboxFilter; label: string }> = [
  { id: 'all', label: 'All' }, { id: 'unanswered', label: 'Unanswered' }, { id: 'email', label: 'Email' }, { id: 'sms', label: 'Text' }, { id: 'voice', label: 'Calls' }, { id: 'dm', label: 'Chats' },
];
const CHANNEL: Record<string, string> = { email: 'Email', sms: 'Text', voice: 'Call', dm: 'Chat' };

export function ThreadView({ thread }: { thread: ThreadPayload }): React.ReactElement {
  return (
    <div data-testid="comms-thread">
      <div className="d-flex justify-content-between align-items-baseline">
        <h3 className="h6 mb-1">{thread.name}</h3>
        {thread.profile && <Link className="small" to={thread.profile}>Open full profile</Link>}
      </div>
      {!thread.messages.length ? <p className="ops-muted small" data-testid="comms-thread-empty">No message in the last {thread.window_days} days.</p> : (
        <ol className="list-unstyled small" data-testid="comms-messages">
          {thread.messages.map((m, i) => (
            <li key={i} className="ops-approval" data-direction={m.direction}>
              <strong>{CHANNEL[m.channel] ?? m.channel}, {m.direction === 'inbound' ? `from ${thread.name}` : `sent (${m.source})`}</strong> <span className="ops-muted">{centralTime(m.at)}</span>
              {m.subject && <span className="d-block">{m.subject}</span>}
              <span className="d-block">{m.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function CommunicationsScreen(): React.ReactElement {
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [inbox, setInbox] = useState<InboxPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadPayload | null>(null);
  const [threadFailed, setThreadFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getInbox(filter).then(setInbox).catch(() => setFailed(true)); }, [filter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!selected) return;
    setThread(null); setThreadFailed(false);
    getThread(selected).then(setThread).catch(() => setThreadFailed(true));
  }, [selected]);
  useAgentSurface('communications', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="comms-error">Communications did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!inbox) return <p className="ops-muted" role="status" data-testid="comms-loading">Loading communications.</p>;
  return (
    <div className="ops-comms" data-testid="ops-communications">
      <p className="small mb-2">One inbox over what this platform can read. Every draft is checked against what was already said, and waits in Approvals.</p>
      <div className="alert alert-secondary small" role="note" data-testid="comms-not-read">
        Not read here: {inbox.not_read.map((n) => `${n.channel} (${n.needs})`).join('; ')}.
      </div>
      <p className="small" data-testid="comms-rule">{inbox.rule}</p>
      <div className="ops-students-grid">
        <SectionCard title="Inbox" subtitle={`${inbox.counts.all} people in the last ${inbox.window_days} days, ${inbox.counts.unanswered} unanswered. ${centralTime(inbox.generated_at)}.`} icon="inbox-line">
          <div className="btn-group btn-group-sm flex-wrap mb-2" role="group" aria-label="Filter the inbox">
            {FILTERS.map((f) => <button key={f.id} type="button" className={`btn ${filter === f.id ? 'btn-primary' : 'btn-outline-secondary'}`} aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setSelected(null); }}>{f.label}</button>)}
          </div>
          {!inbox.threads.length ? <p className="ops-muted small mb-0" data-testid="comms-empty">{filter === 'unanswered' ? 'Nothing unanswered.' : 'No conversation here.'}</p> : (
            <ul className="list-unstyled small mb-0" data-testid="comms-inbox">
              {inbox.threads.map((t) => (
                <li key={t.ref}>
                  <button type="button" className={`btn btn-link btn-sm p-0 text-start${selected === t.ref ? ' fw-bold' : ''}`} onClick={() => setSelected(t.ref)} data-testid={`thread-${t.ref}`}>
                    {t.name}</button> <span className="ops-muted">{t.channels.join(', ')}, {t.messages} message{t.messages === 1 ? '' : 's'}, last {centralTime(t.last_at)}{t.unanswered ? `, unanswered ${t.days_since} days` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <SectionCard title="Conversation" icon="chat-3-line">
          {!selected ? <p className="ops-muted small mb-0" data-testid="comms-pick">Pick a person to read the conversation.</p>
            : threadFailed ? <p className="text-danger small mb-0" data-testid="comms-thread-error">The conversation did not load.</p>
              : !thread ? <p className="ops-muted small mb-0" role="status">Loading the conversation.</p>
                : <><ThreadView thread={thread} /><BeforeYouSendPanel thread={thread} /></>}
        </SectionCard>
      </div>
    </div>
  );
}
