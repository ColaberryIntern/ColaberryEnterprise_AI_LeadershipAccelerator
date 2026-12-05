import React from 'react';
import { Link } from 'react-router-dom';
import { card, h2, muted, pillBtn } from '../../portal/company/companyUi';
import type { ClientDemo, ClientHome, PortalStage } from '../../../services/clientPortalApi';
import { fmtAgo, fmtDay, fmtInstant, TEAM_ROLE_LABEL } from './clientPortalFormat';

/**
 * The Home cards (EP1.2), one per question a client asked us by email: what do you need from me and by
 * when, when do we meet next, where does the pilot stand, where is the demo, who is on my team, what
 * changed. Every card has its own empty state, so a client with nothing posted yet sees a calm page.
 */

const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' };
const head: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 'var(--space-3)', flexWrap: 'wrap', marginBottom: 'var(--space-3)' };
const linkBtn: React.CSSProperties = { ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 };
const lineBtn: React.CSSProperties = { ...linkBtn, background: 'transparent', color: 'var(--text-link)', border: 'var(--border-1) solid var(--border-default)' };
const pill: React.CSSProperties = { fontSize: 'var(--fs-caption, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 'var(--radius-pill)', background: 'var(--surface-subtle, #EEF2F6)', color: 'var(--text-body)' };

export function NeededCard({ needed }: { needed: ClientHome['needed'] }): React.ReactElement {
  return (
    <section style={card} data-testid="card-needed" aria-labelledby="needed-h">
      <div style={head}><h2 id="needed-h" style={h2}>Needed from you</h2>{needed.length > 0 && <span style={pill}>{needed.length} open</span>}</div>
      {needed.length === 0 ? <p style={muted}>Nothing needed from you right now.</p> : (
        <ul style={list}>
          {needed.map((n) => (
            <li key={n.id} data-testid="needed-item">
              <div style={{ fontWeight: 700, color: 'var(--text-strong)' }}>{n.title}</div>
              <div style={muted}>
                {[n.dueOn ? `Due ${fmtDay(n.dueOn)}` : 'No due date', n.ownerName ? `owner: ${n.ownerName}` : null, n.status === 'submitted' ? 'sent, waiting on us' : null].filter(Boolean).join(' · ')}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MeetingCard({ meeting }: { meeting: ClientHome['nextMeeting'] }): React.ReactElement {
  return (
    <section style={card} data-testid="card-meeting" aria-labelledby="meeting-h">
      <h2 id="meeting-h" style={{ ...h2, marginBottom: 'var(--space-3)' }}>Next meeting</h2>
      {!meeting ? <p style={muted}>No meeting booked yet.</p> : (
        <>
          <div style={{ fontWeight: 700, color: 'var(--text-strong)' }} data-testid="meeting-when">{fmtInstant(meeting.startsAt)}</div>
          {meeting.link && <div style={{ marginTop: 'var(--space-4)' }}><a href={meeting.link} target="_blank" rel="noopener noreferrer" style={linkBtn}>Join</a></div>}
        </>
      )}
      {/* EP1.6: book, move, and read recaps on the Meetings screen. */}
      <div style={{ marginTop: 'var(--space-3)' }}><Link to="/ai-project/meetings" data-testid="home-meetings-link">{meeting ? 'Reschedule or see recaps' : 'Book a meeting'}</Link></div>
    </section>
  );
}

const STAGES: Array<{ key: PortalStage; label: string }> = [
  { key: 'discover', label: 'Discover' }, { key: 'proposal', label: 'Proposal' }, { key: 'build', label: 'Build' }, { key: 'test', label: 'Test' }, { key: 'live', label: 'Go live' },
];

export function StageCard({ stage, title = 'Where your pilot stands' }: { stage: PortalStage; title?: string }): React.ReactElement {
  const at = Math.max(0, STAGES.findIndex((s) => s.key === stage));
  return (
    <section style={card} data-testid="card-stage" aria-labelledby="stage-h">
      <h2 id="stage-h" style={{ ...h2, marginBottom: 'var(--space-4)' }}>{title}</h2>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 'var(--space-2)' }}>
        {STAGES.map((s, i) => (
          <li key={s.key} data-state={i < at ? 'done' : i === at ? 'current' : 'next'} aria-current={i === at ? 'step' : undefined} style={{ minWidth: 0 }}>
            <div style={{ height: 6, borderRadius: 3, background: i <= at ? 'var(--brand-accent)' : 'var(--border-default)', opacity: i < at ? 0.55 : 1 }} />
            {/* Labels shrink on a phone instead of splitting mid-word ("Discov / er" at 390 px, seen in the EP1.2 layout check). */}
            <div style={{ ...muted, marginTop: 'var(--space-2)', fontWeight: i === at ? 700 : 500, color: i === at ? 'var(--text-strong)' : 'var(--text-muted)', fontSize: 'clamp(11px, 2.9vw, var(--fs-body-sm))', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.label}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function DemoCard({ demo }: { demo: ClientDemo }): React.ReactElement {
  return (
    <section style={card} data-testid="card-demo" aria-labelledby="demo-h">
      <h2 id="demo-h" style={h2}>Your Command Center and demo</h2>
      <p style={{ ...muted, marginBottom: 'var(--space-4)' }}>{demo.message}</p>
      {demo.state === 'ready' && (demo.commandCenterUrl || demo.demoUrl) && (
        <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
          {demo.commandCenterUrl && <a href={demo.commandCenterUrl} target="_blank" rel="noopener noreferrer" style={linkBtn}>Open Command Center</a>}
          {demo.demoUrl && <a href={demo.demoUrl} target="_blank" rel="noopener noreferrer" style={lineBtn}>Open demo</a>}
        </div>
      )}
    </section>
  );
}

export function TeamCard({ team }: { team: ClientHome['team'] }): React.ReactElement {
  return (
    <section style={card} data-testid="card-team" aria-labelledby="team-h">
      <h2 id="team-h" style={{ ...h2, marginBottom: 'var(--space-3)' }}>Your Colaberry team</h2>
      {team.length === 0 ? <p style={muted}>Your team will appear here.</p> : (
        <ul style={list}>
          {team.map((t) => (
            <li key={`${t.name}-${t.role}`}><div style={{ fontWeight: 700, color: 'var(--text-strong)' }}>{t.name}</div><div style={muted}>{TEAM_ROLE_LABEL[t.role] || 'Colaberry team'}</div></li>
          ))}
        </ul>
      )}
    </section>
  );
}

const KIND_WORD: Record<ClientHome['activity'][number]['kind'], string> = { milestone: 'Milestone', request: 'Request', file: 'File' };

export function ActivityCard({ activity }: { activity: ClientHome['activity'] }): React.ReactElement {
  return (
    <section style={card} data-testid="card-activity" aria-labelledby="activity-h">
      <h2 id="activity-h" style={{ ...h2, marginBottom: 'var(--space-3)' }}>Recent activity</h2>
      {activity.length === 0 ? <p style={muted}>Nothing yet.</p> : (
        <ul style={list}>
          {activity.map((a, i) => (
            <li key={`${a.kind}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{KIND_WORD[a.kind]}: <b>{a.title}</b></span>
              <span style={{ ...muted, whiteSpace: 'nowrap' }}>{fmtAgo(a.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
