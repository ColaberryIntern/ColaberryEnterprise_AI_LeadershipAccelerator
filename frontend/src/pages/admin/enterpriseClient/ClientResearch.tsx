import React, { useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import ClientDossier from './ClientDossier';
import { errorOf, type ClientDetail } from './clientTypes';

/**
 * The AI research and pilot options. Moved verbatim in EP1.3; 2026-12-22 adds the sourced public
 * dossier, the systems list, and "Research again" (Ali: the research was "half assed").
 */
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

  const action = c.interviewedAt ? (
    <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy} onClick={() => rerun().catch(() => undefined)}>
      {busy ? 'Starting...' : 'Research again'}
    </button>
  ) : undefined;

  return (
    <SectionCard title="Research and pilot options (AI)" icon="search-eye-line" actions={action}>
      {note ? <div className="alert alert-info py-1 small mb-2" role="status">{note}</div> : null}
      {error ? <div className="alert alert-danger py-1 small mb-2" role="alert">{error}</div> : null}
      {c.research ? (
        <div className="small">
          <p className="mb-2">{c.research.summary}</p>
          {c.research.dossier ? (
            <ClientDossier d={c.research.dossier} />
          ) : (
            <p className="text-muted mb-2">
              {c.research.dossier === null ? 'The public web research could not be done for this run.' : 'Researched before the public dossier existed. Research again to add it.'}
            </p>
          )}
          {c.research.systems?.length ? (
            <>
              <div className="fw-semibold">Systems named</div>
              <ul>
                {c.research.systems.map((s, n) => (
                  <li key={n}>{s}</li>
                ))}
              </ul>
            </>
          ) : null}
          {c.research.open_questions?.length ? (
            <>
              <div className="fw-semibold">Still to learn</div>
              <ul>
                {c.research.open_questions.map((q, n) => (
                  <li key={n}>{q}</li>
                ))}
              </ul>
            </>
          ) : null}
          <ol className="mb-0" data-testid="options">
            {(c.pilotOptions || []).map((o, n) => (
              <li key={n} className="mb-2">
                <strong>{o.title}</strong> <StatusBadge label={o.service} tone="teal" />
                <div>{o.what_it_does}</div>
                <div className="text-muted">Why it fits: {o.why_this_fits}</div>
                <div className="text-muted">Success: {o.success_measure}</div>
                {o.roi ? <div className="text-muted">Potential return (internal): {o.roi.hours_high !== null ? `about ${o.roi.hours_low} to ${o.roi.hours_high} hours a year` : 'no hours given'}, {o.roi.share_low}-{o.roi.share_high}%</div> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="small text-muted mb-0">The AI researches the company a few minutes after the interview.</p>
      )}
    </SectionCard>
  );
}
