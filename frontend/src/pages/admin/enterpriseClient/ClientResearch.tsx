import React, { useState } from 'react';
import api from '../../../utils/api';
import { SectionCard } from '../../../components/admin/shell';
import ClientDossier, { DOSSIER_SECTIONS, FactList, sourceIndex } from './ClientDossier';
import ClientGlance from './ClientGlance';
import { centralTime, factTotal } from './clientStages';
import { errorOf, type ClientDetail } from './clientTypes';

/**
 * The Research tab (2026-12-22 redesign): a side menu, the summary and at-a-glance strip, one card per
 * dossier section, an "Ask in the meeting" list of what the research could not confirm, and the sources.
 * "Research again" asks the backend once and shows a refusal in its own words.
 */

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

function SideMenu({ c, busy, onRerun }: { c: ClientDetail; busy: boolean; onRerun: () => void }): React.ReactElement {
  const d = c.research?.dossier;
  const askCount = (d?.sections.unknowns?.length || 0) + (c.research?.open_questions?.length || 0);
  return (
    <aside className="ecp-rnav" aria-label="Research sections">
      <button type="button" onClick={() => jump('ecp-r-summary')}>Summary</button>
      {d ? DOSSIER_SECTIONS.filter(([k]) => d.sections[k]?.length).map(([k, label]) => (
        <button key={k} type="button" onClick={() => jump(`ecp-r-${k}`)}>{label}<span>{d.sections[k]!.length}</span></button>
      )) : null}
      {askCount ? <button type="button" onClick={() => jump('ecp-r-ask')}>Ask in the meeting<span>{askCount}</span></button> : null}
      {d ? <button type="button" onClick={() => jump('ecp-r-sources')}>Sources<span>{d.sources.length}</span></button> : null}
      <hr />
      {d ? (
        <div className="ecp-rnav__meta">
          Researched {centralTime(d.generated_at)}<br />
          {factTotal(d)} facts, {d.dropped || 0} dropped as unsourced
          {typeof d.cost_usd === 'number' ? <><br />Cost ${d.cost_usd.toFixed(2)}</> : null}
        </div>
      ) : null}
      {c.interviewedAt ? (
        <div className="px-2 pt-1">
          <button type="button" className="btn btn-outline-secondary btn-sm w-100 justify-content-center" disabled={busy} onClick={onRerun}>
            {busy ? 'Starting...' : 'Research again'}
          </button>
        </div>
      ) : null}
    </aside>
  );
}

function AskList({ c }: { c: ClientDetail }): React.ReactElement | null {
  const d = c.research?.dossier;
  const unknowns = d?.sections.unknowns || [];
  const open = (c.research?.open_questions || []).map((q) => ({ text: q, source: 'interview' }));
  const all = [...unknowns, ...open];
  if (!all.length) return null;
  return (
    <div id="ecp-r-ask">
      <SectionCard title="Ask in the meeting" subtitle="What the research and the interview could not confirm" actions={<span className="ecp-count">{all.length}</span>}>
        <FactList facts={all} index={d ? sourceIndex(d) : new Map()} testId="ask-list" />
      </SectionCard>
    </div>
  );
}

function Sources({ c }: { c: ClientDetail }): React.ReactElement | null {
  const d = c.research?.dossier;
  if (!d?.sources.length) return null;
  return (
    <div id="ecp-r-sources">
      <SectionCard>
        <details className="ecp-sources small">
          <summary className="fw-semibold">All {d.sources.length} sources</summary>
          <ol>{d.sources.map((u, n) => <li key={n}>{/^https?:\/\//i.test(u) ? <a href={u} target="_blank" rel="noopener noreferrer">{u}</a> : u}</li>)}</ol>
        </details>
      </SectionCard>
    </div>
  );
}

export default function ClientResearch({ c, reload }: { c: ClientDetail; reload?: () => void | Promise<void> }): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const rerun = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.post(`/api/admin/enterprise-clients/${c.id}/research/rerun`, {});
      setNote('Researching again. This takes a few minutes; reload the page to see it.');
      if (reload) await reload();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };

  const r = c.research;
  return (
    <div className="ecp-rgrid" data-testid="tab-research">
      <SideMenu c={c} busy={busy} onRerun={() => { rerun().catch(() => undefined); }} />
      <div>
        {note ? <div className="alert alert-info py-1 small" role="status">{note}</div> : null}
        {error ? <div className="alert alert-danger py-1 small" role="alert">{error}</div> : null}
        <div id="ecp-r-summary">
          <SectionCard title="Summary" icon="search-eye-line">
            {r ? (
              <>
                <p className="ecp-lead">{r.summary}</p>
                <ClientGlance c={c} />
                <p className="small text-muted fst-italic mt-3 mb-0">
                  {r.dossier
                    ? 'Every fact below links to the page it came from, or is marked Interview when the client said it. Facts with no source are dropped.'
                    : r.dossier === null ? 'The public web research could not be done for this run.' : 'Researched before the public dossier existed. Research again to add it.'}
                </p>
              </>
            ) : c.researchState === 'gave_up' ? (
              <p className="small text-danger mb-0" data-testid="research-gave-up">Research failed after {c.researchAttempts || 3} attempts and will not retry on its own. Use Research again.</p>
            ) : <p className="small text-muted mb-0">The AI researches the company a few minutes after the interview.</p>}
          </SectionCard>
        </div>
        {r?.dossier ? <ClientDossier d={r.dossier} /> : null}
        <AskList c={c} />
        <Sources c={c} />
      </div>
    </div>
  );
}
