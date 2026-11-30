import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDocuments, getLetter, getStaff, logRequest, recordDocument, saveStaff, type ComplianceDocument, type Gated } from '../../../../services/admissionsOpsComplianceApi';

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
  return (
    <>
      {!open.length ? <p className="ops-muted small" data-testid="docs-none">No document is missing.</p> : (
        <ul className="list-unstyled small" data-testid="docs-list">
          {open.map((d) => <li key={d.id}>{KIND[d.kind] ?? d.kind}{d.period ? `, ${d.period}` : ''}: <Link to={d.link}>{d.name}</Link> <span className="ops-muted">({d.state}{d.note ? `; ${d.note}` : ''})</span></li>)}
        </ul>
      )}
      <DocumentForm onSaved={() => getDocuments().then(setR).catch(() => setFailed(true))} />
    </>
  );
}

/** Record where one document stands (named staff only; the same student, kind and period again updates the one row). */
export function DocumentForm({ onSaved }: { onSaved: () => void }): React.ReactElement {
  const [f, setF] = useState({ enrollment_id: '', kind: 'signed_enrollment_form', period: '', state: 'missing', note: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await recordDocument({ enrollment_id: f.enrollment_id.trim(), kind: f.kind, period: f.period.trim() || null, state: f.state, note: f.note.trim() || null });
      setMsg(r.created ? 'Recorded.' : 'Updated.'); onSaved();
    } catch { setMsg('Not saved. Check the student record id (from the student page address) and the month (YYYY-MM).'); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="small" onSubmit={submit} data-testid="doc-form">
      <div className="row g-2">
        <div className="col-sm-6"><label className="form-label" htmlFor="doc-student">Student record id</label><input id="doc-student" className="form-control form-control-sm" value={f.enrollment_id} onChange={set('enrollment_id')} /></div>
        <div className="col-sm-6"><label className="form-label" htmlFor="doc-kind">Document</label><select id="doc-kind" className="form-select form-select-sm" value={f.kind} onChange={set('kind')}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="col-sm-4"><label className="form-label" htmlFor="doc-period">Month (optional)</label><input id="doc-period" placeholder="2026-10" className="form-control form-control-sm" value={f.period} onChange={set('period')} /></div>
        <div className="col-sm-4"><label className="form-label" htmlFor="doc-state">Where it stands</label><select id="doc-state" className="form-select form-select-sm" value={f.state} onChange={set('state')}><option value="missing">Missing</option><option value="requested">Requested</option><option value="received">Received</option></select></div>
        <div className="col-sm-4"><label className="form-label" htmlFor="doc-note">Note</label><input id="doc-note" className="form-control form-control-sm" value={f.note} onChange={set('note')} /></div>
      </div>
      <button type="submit" className="btn btn-sm btn-outline-primary mt-2" disabled={!f.enrollment_id.trim()}>Record</button>
      {msg && <p className="mt-2 mb-0" aria-live="polite" data-testid="doc-msg">{msg}</p>}
    </form>
  );
}

/** The named-staff list: shown to named staff and editors; owners and admins edit it. Hidden from everyone else. */
export function StaffPanel(): React.ReactElement {
  const [r, setR] = useState<Gated<{ emails: string[]; may_edit: boolean }> | null>(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { getStaff().then((x) => { setR(x); if (x.ok) setText(x.data.emails.join('\n')); }).catch(() => setMsg('The list did not load.')); }, []);
  if (msg && !r) return <p className="text-danger small mb-0">{msg}</p>;
  if (!r) return <p className="ops-muted small mb-0" role="status">Loading.</p>;
  if (!r.ok) return <p className="ops-muted small mb-0" data-testid="staff-locked">Only named compliance staff, owners and admins see this list.</p>;
  if (!r.data.may_edit) return <p className="small mb-0" data-testid="staff-list">{r.data.emails.join(', ') || 'Nobody is named yet.'}</p>;
  const save = async () => {
    try { const s2 = await saveStaff(text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)); setText(s2.emails.join('\n')); setMsg(`Saved: ${s2.emails.length} named.`); }
    catch { setMsg('Not saved. Each line must be an email address.'); }
  };
  return (
    <div className="small" data-testid="staff-edit">
      <label className="form-label" htmlFor="staff-emails">One email per line</label>
      <textarea id="staff-emails" rows={3} className="form-control form-control-sm mb-2" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={save}>Save the list</button>
      {msg && <p className="mt-2 mb-0" aria-live="polite" data-testid="staff-msg">{msg}</p>}
    </div>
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
