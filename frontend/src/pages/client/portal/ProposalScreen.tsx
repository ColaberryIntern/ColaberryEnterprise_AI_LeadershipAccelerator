import React, { useCallback, useEffect, useState } from 'react';
import { card, h2, muted } from '../../portal/company/companyUi';
import { getProposal, type ClientProposalScreen } from '../../../services/clientProposalApi';
import { downloadClientFile } from '../../../services/clientPortalApi';
import { fmtAgo } from './clientPortalFormat';
import { Threads, AskForm, Acceptance } from './proposalParts';
import DecisionsCard from './DecisionsCard';

/**
 * EP2.2 Proposal room: the current proposal with its history and documents, your questions on each section with our
 * replies, and acceptance in the portal (name, title, time and version recorded). Proposals used to go out as several
 * documents with numbered clarification areas answered by email. Internal pricing notes never reach this screen.
 */
const pill: React.CSSProperties = { fontSize: 'var(--fs-caption, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 'var(--radius-pill)', background: 'var(--blue-50, #EAF2F6)', color: 'var(--blue-700, #2B6A86)', whiteSpace: 'nowrap' };
const docRow: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'center', justifyContent: 'space-between', padding: 'var(--space-3) 0', borderTop: 'var(--border-1) solid var(--border-subtle)' };
const linkBtn: React.CSSProperties = { background: 'none', border: 'none', padding: 0, minHeight: 44, cursor: 'pointer', color: 'var(--text-link)', fontWeight: 700, font: 'inherit' };

export default function ProposalScreen({ company = null }: { company?: string | null }): React.ReactElement {
  const [data, setData] = useState<ClientProposalScreen | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { getProposal().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <p role="alert" style={muted} data-testid="proposal-error">We could not load your proposal just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  const p = data.proposal;
  if (!p) {
    // Decisions (EP2.4) can be asked before any proposal is shared, so they show here too.
    return <div data-testid="client-proposal" style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'minmax(0, 1fr)' }}><section style={card} data-testid="proposal-empty"><p style={muted}>Your proposal will appear here when your Colaberry team shares it.</p></section><DecisionsCard /></div>;
  }
  return (
    <div data-testid="client-proposal" style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <p style={muted}>The current proposal with its history, your questions on each section, and every yes or no on record.</p>
      <section style={card} data-testid="proposal-card">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 'var(--space-2)', alignItems: 'baseline' }}>
          <h2 style={h2}>{p.title}</h2><span style={pill}>v{p.version} · current</span>
        </div>
        {p.summary ? <p style={{ ...muted, marginTop: 'var(--space-2)', whiteSpace: 'pre-wrap' }}>{p.summary}</p> : null}
        <div style={{ marginTop: 'var(--space-4)' }}>
          {p.documents.map((d) => (
            <div key={d.fileId} style={docRow} data-testid="proposal-doc">
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{d.label}</b><span style={{ ...muted, display: 'block' }}>{d.name}</span></span>
              <button type="button" style={linkBtn} onClick={() => downloadClientFile(d.fileId, d.name)} aria-label={`Download ${d.label}`}>Download</button>
            </div>
          ))}
        </div>
        {data.history.length > 1 ? <p style={{ ...muted, marginTop: 'var(--space-3)' }} data-testid="proposal-history">{data.history.slice().reverse().map((h) => `v${h.version} ${fmtAgo(h.at)}`).join(' · ')}</p> : null}
      </section>
      <section style={card} data-testid="proposal-questions">
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Questions on the proposal</h2>
        <Threads p={p} />
        {/* Keyed on the version: a new version brings its own sections, never a stale one. */}
        {data.canComment ? <AskForm key={p.id} p={p} onDone={load} /> : null}
      </section>
      <Acceptance p={p} canAccept={data.canAccept} company={company} onDone={load} />
      <DecisionsCard />
    </div>
  );
}
