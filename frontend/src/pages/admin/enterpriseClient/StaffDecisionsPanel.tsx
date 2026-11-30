import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP2.4 staff side of the Decision log: put a yes / no question to the client (one key per question, so a double
 * click asks once; a failed send keeps the text and its key), choose whether they see it, and read the answers with
 * who answered and when. An answered decision is a record and cannot be hidden again.
 */
interface Decision { id: string; question: string; context: string | null; clientVisible: boolean; answer: 'yes' | 'no' | null; answeredBy: string | null; answeredAt: string | null }
const newKey = () => `dq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export default function StaffDecisionsPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/decisions`;
  const [rows, setRows] = useState<Decision[] | null>(null);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const [context, setContext] = useState('');
  const [visible, setVisible] = useState(true);
  const [key, setKey] = useState(newKey);
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as { decisions?: unknown } | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (!Array.isArray(d?.decisions)) { setError('The decisions could not be loaded.'); return; }
      setRows(d!.decisions as Decision[]);
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const ask = async () => {
    setError('');
    try {
      await api.post(base, { question: question.trim(), context: context.trim() || null, clientVisible: visible, clientKey: key });
      setQuestion(''); setContext(''); setKey(newKey());
      await load();
    } catch (e) { setError(errorOf(e)); }
  };
  const toggle = (d: Decision) => { setError(''); api.patch(`${base}/${d.id}`, { clientVisible: !d.clientVisible }).then(load).catch((e) => setError(errorOf(e))); };
  return (
    <SectionCard title="Decisions" icon="flag-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      <div className="border rounded p-2 mb-3" data-testid="staff-new-decision">
        <input className="form-control form-control-sm mb-1" aria-label="Yes or no question" placeholder="A yes or no question for the client" maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <input className="form-control form-control-sm mb-1" aria-label="Context" placeholder="Context (optional), for example what it affects" maxLength={2000} value={context} onChange={(e) => setContext(e.target.value)} />
        <div className="d-flex gap-2 align-items-center">
          <div className="form-check mb-0"><input id="dq-visible" className="form-check-input" type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /><label className="form-check-label small" htmlFor="dq-visible">Client sees it</label></div>
          <button type="button" className="btn btn-primary btn-sm" disabled={!question.trim()} onClick={ask}>Ask the client</button>
        </div>
      </div>
      <ul className="list-unstyled mb-0">{(rows || []).map((d) => (
        <li key={d.id} className="d-flex flex-wrap gap-2 align-items-center mb-1" data-testid="staff-decision">
          <span className="fw-semibold">{d.question}</span>
          {d.answer ? <StatusBadge label={`${d.answer === 'yes' ? 'Yes' : 'No'} · ${d.answeredBy ?? ''}`} tone={d.answer === 'yes' ? 'success' : 'warning'} /> : <StatusBadge label="Waiting" tone="info" />}
          <div className="form-check mb-0">
            <input id={`dv-${d.id}`} className="form-check-input" type="checkbox" checked={d.clientVisible} disabled={Boolean(d.answer)} onChange={() => toggle(d)} />
            <label className="form-check-label small" htmlFor={`dv-${d.id}`}>Client sees it</label>
          </div>
        </li>
      ))}</ul>
    </SectionCard>
  );
}
