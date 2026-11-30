import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDocuments, getLetter, logRequest, type ComplianceDocument, type Gated } from '../../../../services/admissionsOpsComplianceApi';

/**
 * Compliance panels (AO7.3): the documents per student and the verification letter, both for named staff only (a 403
 * shows the rule, not an error), and the form that logs an agency request. A letter missing a record is refused with
 * the fields named; it is never shown with blanks.
 */
const KIND: Record<string, string> = { signed_enrollment_form: 'Signed enrollment form', eligibility_letter: 'Eligibility letter', attendance_signoff: 'Attendance sign-off', training_plan: 'Training plan', other: 'Other document' };

export function DocumentsPanel({ rule }: { rule: string }): React.ReactElement {
  const [r, setR] = useState<Gated<{ documents: ComplianceDocument[] }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { getDocuments().then(setR).catch(() => setFailed(true)); }, []);
  if (failed) return <p className="text-danger small mb-0" data-testid="docs-failed">The documents did not load.</p>;
  if (!r) return <p className="ops-muted small mb-0" role="status">Loading documents.</p>;
  if (!r.ok) return <p className="ops-muted small mb-0" data-testid="docs-locked">{rule} {r.error}</p>;
  const open = r.data.documents.filter((d) => d.state !== 'received');
  return !open.length ? <p className="ops-muted small mb-0" data-testid="docs-none">No document is missing.</p> : (
    <ul className="list-unstyled small mb-0" data-testid="docs-list">
      {open.map((d) => <li key={d.id}>{KIND[d.kind] ?? d.kind}{d.period ? `, ${d.period}` : ''}: <Link to={d.link}>{d.name}</Link> <span className="ops-muted">({d.state}{d.note ? `; ${d.note}` : ''})</span></li>)}
    </ul>
  );
}

export function LetterPanel({ students }: { students: Array<{ enrollment_id: string; name: string }> }): React.ReactElement {
  const [pick, setPick] = useState(students[0]?.enrollment_id ?? '');
  const [r, setR] = useState<Awaited<ReturnType<typeof getLetter>> | null>(null);
  const [failed, setFailed] = useState(false);
  const build = async () => { setR(null); setFailed(false); try { setR(await getLetter(pick)); } catch { setFailed(true); } };
  if (!students.length) return <p className="ops-muted small mb-0" data-testid="letter-none">No request names a student yet.</p>;
  return (
    <div className="small" data-testid="letter-panel">
      <label className="form-label" htmlFor="letter-student">Student</label>
      <select id="letter-student" className="form-select form-select-sm mb-2" value={pick} onChange={(e) => { setPick(e.target.value); setR(null); }}>
        {students.map((s) => <option key={s.enrollment_id} value={s.enrollment_id}>{s.name}</option>)}
      </select>
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={build}>Build the letter from records</button>
      <div aria-live="polite" className="mt-2">
        {failed && <p className="text-danger mb-0" data-testid="letter-failed">The letter did not build.</p>}
        {r && !r.ok && <p className={r.status === 403 ? 'ops-muted mb-0' : 'text-danger mb-0'} data-testid="letter-refused">{r.error}</p>}
        {r && r.ok && (
          <div data-testid="letter-text">
            <p className="mb-1" style={{ whiteSpace: 'pre-wrap' }}>{r.data.text}</p>
            <p className="ops-muted mb-0">Every field came from app.colaberry records{r.data.template ? `, on template ${r.data.template.doc_key} version ${r.data.template.version}` : ''}. Nothing was typed.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function RequestForm({ onLogged }: { onLogged: () => void }): React.ReactElement {
  const [f, setF] = useState({ agency: '', subject_label: '', asked: '', received_on: '', due_on: '' });
  const [student, setStudent] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const ready = Object.values(f).every((v) => v.trim());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await logRequest({ ...f, enrollment_id: student.trim() || null });
      setMsg(r.created ? 'Logged.' : 'This request is already logged. Nothing was added.');
      if (r.created) onLogged();
    } catch { setMsg('The request was not saved. Check the dates: the due date cannot be before it was received.'); }
  };
  const field = (k: keyof typeof f, label: string, type = 'text') => (
    <div className="col-sm-6"><label className="form-label" htmlFor={`req-${k}`}>{label}</label><input id={`req-${k}`} type={type} className="form-control form-control-sm" value={f[k]} onChange={set(k)} /></div>
  );
  return (
    <form className="small" onSubmit={submit} data-testid="request-form">
      <div className="row g-2">{field('agency', 'Agency')}{field('subject_label', 'Student or subject')}{field('asked', 'What they asked for')}{field('received_on', 'Received', 'date')}{field('due_on', 'Due', 'date')}
        <div className="col-sm-6"><label className="form-label" htmlFor="req-student">Student record id (optional, from the student's page address)</label><input id="req-student" className="form-control form-control-sm" value={student} onChange={(e) => setStudent(e.target.value)} /></div>
      </div>
      <button type="submit" className="btn btn-sm btn-primary mt-2" disabled={!ready}>Log the request</button>
      {msg && <p className="mt-2 mb-0" aria-live="polite" data-testid="request-msg">{msg}</p>}
    </form>
  );
}
