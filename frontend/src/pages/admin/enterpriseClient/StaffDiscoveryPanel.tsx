import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP2.1 staff side of Discovery questions: start the client's questionnaire from the standard template, send it
 * (the client sees nothing until "Client sees it" is ticked), hand each section to one of their people, read the
 * answers as they arrive, and close it when discovery is done.
 */
interface Section { id: string; title: string; assignee: { enrollmentId: string; name: string } | null; questions: Array<{ id: string; text: string; answer: string }>; answered: number; total: number }
interface Questionnaire { id: string; title: string; status: 'open' | 'closed'; clientVisible: boolean; sections: Section[] }
interface Overview { questionnaires: Questionnaire[]; people: Array<{ enrollmentId: string; name: string }> }
type Run = (fn: () => Promise<unknown>) => void;

function SectionRow({ s, base, people, run }: { s: Section; base: string; people: Overview['people']; run: Run }): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <li className="mb-2" data-testid="staff-discovery-section">
      <div className="d-flex flex-wrap gap-2 align-items-center">
        <span className="fw-semibold">{s.title}</span><span className="small text-muted">{s.answered} of {s.total} answered</span>
        <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label={`Who answers ${s.title}`} value={s.assignee?.enrollmentId ?? ''}
          onChange={(e) => run(() => api.put(`${base}/sections/${s.id}/assignee`, { enrollmentId: e.target.value || null }))}>
          <option value="">Nobody yet</option>{people.map((p) => <option key={p.enrollmentId} value={p.enrollmentId}>{p.name}</option>)}
        </select>
        <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide answers' : 'Read answers'}</button>
      </div>
      {open ? (
        <ol className="small mt-2 mb-0">{s.questions.map((q) => <li key={q.id} className="mb-1"><div className="fw-semibold">{q.text}</div><div className={q.answer ? '' : 'text-muted'} style={{ whiteSpace: 'pre-wrap' }}>{q.answer || 'Not answered yet.'}</div></li>)}</ol>
      ) : null}
    </li>
  );
}

function QuestionnaireBlock({ q, base, people, run }: { q: Questionnaire; base: string; people: Overview['people']; run: Run }): React.ReactElement {
  return (
    <div className="mb-3" data-testid="staff-questionnaire">
      <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
        <span className="fw-semibold">{q.title}</span>
        <StatusBadge label={q.clientVisible ? 'Client sees it' : 'Internal'} tone={q.clientVisible ? 'success' : 'neutral'} />
        <StatusBadge label={q.status === 'open' ? 'Open' : 'Closed'} tone={q.status === 'open' ? 'info' : 'neutral'} />
        <div className="form-check mb-0">
          <input id={`dq-visible-${q.id}`} className="form-check-input" type="checkbox" checked={q.clientVisible} onChange={(e) => run(() => api.patch(`${base}/${q.id}`, { clientVisible: e.target.checked }))} />
          <label className="form-check-label small" htmlFor={`dq-visible-${q.id}`}>Client sees it</label>
        </div>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => run(() => api.patch(`${base}/${q.id}`, { status: q.status === 'open' ? 'closed' : 'open' }))}>{q.status === 'open' ? 'Close it' : 'Reopen'}</button>
      </div>
      <ul className="list-unstyled mb-0">{q.sections.map((s) => <SectionRow key={s.id} s={s} base={`${base}`} people={people} run={run} />)}</ul>
    </div>
  );
}

export default function StaffDiscoveryPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/questionnaires`;
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as Partial<Overview> | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (!Array.isArray(d?.questionnaires) || !Array.isArray(d?.people)) { setError('The discovery questions could not be loaded.'); return; }
      setO(d as Overview);
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const run: Run = (fn) => { setError(''); fn().then(load).catch((e) => setError(errorOf(e))); };
  return (
    <SectionCard title="Discovery questions" icon="question-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {o && o.questionnaires.length === 0 ? (
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <span className="small text-muted">No questionnaire yet. It starts internal; tick "Client sees it" to send it.</span>
          {/* A fixed key: a double click (or two staff at once) still makes one questionnaire. */}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => run(() => api.post(base, { template: 'standard', clientKey: 'discovery-standard' }))}>Start discovery questions</button>
        </div>
      ) : null}
      {o?.questionnaires.map((q) => <QuestionnaireBlock key={q.id} q={q} base={base} people={o.people} run={run} />)}
    </SectionCard>
  );
}
