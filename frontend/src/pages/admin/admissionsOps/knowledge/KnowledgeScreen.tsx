import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getKnowledge, getVersions, searchKnowledge, type KnowledgeOverview, type SearchResult, type Version } from '../../../../services/admissionsOpsKnowledgeApi';
import { AGENT_NAME } from '../agentConfig';
import { useAgentSurface } from '../agent/agentSurface';
import { OPS_BASE } from '../screens';
import KnowledgeForm from './KnowledgeForm';

/**
 * Knowledge (AO5.4, kit demo/Knowledge.html): the approved policies, procedures, leadership decisions and templates
 * the agent answers from, versioned with effective dates; and the saved findings. Current approved policy wins: a
 * newer draft or a version not yet in effect is shown as such and never answers. Effective dates are calendar dates.
 */
const KIND_TITLE: Record<string, string> = { policy: 'Policies', procedure: 'Procedures', decision: 'Leadership decisions', template: 'Approved templates' };
const STATUS: Record<string, string> = { draft: 'Draft', under_review: 'Under review', approved: 'Approved', retired: 'Retired' };
export const showDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });

/** What a row says about its versions: current in effect, and any newer version that does not answer yet. */
export function versionNote(d: KnowledgeOverview['documents'][number], today: string): string {
  const cur = d.current ? `v${d.current.version}, in effect from ${showDate(d.current.effective_on)}` : 'No approved version in effect';
  if (!d.current || d.latest.version > d.current.version) {
    const pending = d.latest.status === 'approved' && d.latest.effective_on > today ? `takes effect ${showDate(d.latest.effective_on)}` : STATUS[d.latest.status] ?? d.latest.status;
    return `${cur}. v${d.latest.version}: ${pending}.`;
  }
  return `${cur}.`;
}

export default function KnowledgeScreen(): React.ReactElement {
  const [data, setData] = useState<KnowledgeOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ key: string; versions: Version[] | null } | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<SearchResult | null>(null);
  const [adding, setAdding] = useState<{ docKey?: string; title?: string } | null>(null);
  const load = useCallback(() => { setFailed(false); getKnowledge().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('knowledge', () => ({ sources: [] }));
  const show = (key: string) => { setOpen({ key, versions: null }); getVersions(key).then((v) => setOpen({ key, versions: v })).catch(() => setOpen({ key, versions: [] })); };
  const ask = (e: React.FormEvent) => { e.preventDefault(); if (q.trim()) searchKnowledge(q).then(setFound).catch(() => setFound(null)); };

  if (failed) return <div className="alert alert-warning" role="alert" data-testid="knowledge-error">Knowledge did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status">Loading knowledge.</p>;
  const kinds = ['policy', 'procedure', 'decision', 'template'];
  return (
    <div className="ops-knowledge" data-testid="ops-knowledge">
      <p className="mb-2">The approved policies, procedures and templates {AGENT_NAME} answers from. If it is not here, {AGENT_NAME} says it does not know. Current policy wins: every answer cites the version and the date it took effect.</p>
      <form className="d-flex flex-wrap gap-2 mb-2" onSubmit={ask} data-testid="knowledge-search">
        <input className="form-control form-control-sm" maxLength={200} placeholder="Ask what the current policy says" value={q} onChange={(e) => setQ(e.target.value)} data-testid="knowledge-q" />
        <button type="submit" className="btn btn-sm btn-outline-primary">Look it up</button>
        <button type="button" className="btn btn-sm btn-primary text-nowrap" onClick={() => setAdding({})} data-testid="knowledge-add">Add a document</button>
      </form>
      {found && (found.known
        ? <ul className="small mb-3" data-testid="knowledge-found">{found.matches.map((m) => <li key={m.doc_key}><strong>{m.title}</strong>, v{m.version}, in effect from {showDate(m.effective_on)}: {m.excerpt}</li>)}</ul>
        : <p className="small mb-3" data-testid="knowledge-not-known">Not known: no current approved document says this.</p>)}
      {adding && <KnowledgeForm docKey={adding.docKey} title={adding.title} onDone={() => { setAdding(null); load(); }} onCancel={() => setAdding(null)} />}
      {kinds.map((k) => {
        const docs = data.documents.filter((d) => d.kind === k);
        return (
          <SectionCard key={k} title={KIND_TITLE[k]} icon="book-2-line">
            {!docs.length ? <p className="ops-muted small mb-0">None yet.</p> : (
              <ul className="list-unstyled mb-0" data-testid={`knowledge-${k}`}>
                {docs.map((d) => (
                  <li key={d.doc_key} className="ops-approval" data-testid={`doc-${d.doc_key}`}>
                    <div className="d-flex justify-content-between gap-2 flex-wrap">
                      <strong>{d.title}</strong><span className="ops-muted small">{d.area}{d.channel ? `, ${d.channel}` : ''}</span>
                    </div>
                    <p className="small mb-1" data-testid={`doc-note-${d.doc_key}`}>{versionNote(d, data.today)}</p>
                    <span className="d-flex gap-2">
                      <button type="button" className="btn btn-sm btn-link p-0" onClick={() => show(d.doc_key)}>History</button>
                      <button type="button" className="btn btn-sm btn-link p-0" onClick={() => setAdding({ docKey: d.doc_key, title: d.title })} data-testid={`new-version-${d.doc_key}`}>New version</button>
                    </span>
                    {open?.key === d.doc_key && (
                      <ol className="small mt-2" reversed data-testid={`history-${d.doc_key}`}>
                        {(open.versions ?? []).map((v) => <li key={v.version}>v{v.version}, {STATUS[v.status] ?? v.status}, from {showDate(v.effective_on)}, by {v.created_by}<div className="ops-draft mt-1">{v.body}</div></li>)}
                      </ol>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        );
      })}
      <SectionCard title="Saved findings" subtitle="Kept so the same account is not investigated twice." icon="file-search-line">
        {!data.findings.length ? <p className="ops-muted small mb-0">None yet.</p> : (
          <ul className="list-unstyled small mb-0" data-testid="knowledge-findings">
            {data.findings.map((f) => (
              <li key={f.id} className="mb-2"><Link to={`${OPS_BASE}/students/${encodeURIComponent(f.enterprise_ref)}`}>{f.subject_label}</Link>: {f.conclusion}
                {f.open_questions.length > 0 && <span className="d-block ops-muted">Open questions: {f.open_questions.join('; ')}</span>}</li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
