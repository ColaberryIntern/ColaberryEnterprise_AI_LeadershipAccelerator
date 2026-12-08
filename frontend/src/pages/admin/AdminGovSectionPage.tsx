import React, { useCallback, useEffect, useState } from 'react';
import { EmptyState, PageHeader, SectionCard } from '../../components/admin/shell';
import { errorMessage } from '../../services/adminGovContractsApi';
import {
  answerGovSectionNeed, fetchGovSection,
  type GovSection, type GovSectionAnswer, type GovSectionNeed,
} from '../../services/adminGovSectionApi';

/**
 * AdminGovSectionPage (GV2.2) — the gov proposals lead's "Gov Contracts" section (Sharath). Four lists from
 * GET /api/admin/gov-contracts/my-section: needs waiting on him (oldest first, answered in place), packages to
 * review, filings due this week (Central) and results to record. Gated `gov_contracts` (nav + API agree).
 * Answering a need twice is one answer; the list is read again after every answer.
 */
type State = { k: 'loading' } | { k: 'ready'; data: GovSection } | { k: 'error'; message: string };

const ANSWERABLE = new Set(['fact', 'decision', 'setting', 'record', 'confirm_rule']);

function NeedRow({ need, onAnswered }: { need: GovSectionNeed; onAnswered: (msg: string) => void }) {
  const [value, setValue] = useState('');
  const [record, setRecord] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const id = `need-${need.projectId}-${need.key}`.replace(/[^A-Za-z0-9_-]/g, '_');

  const submission = (): GovSectionAnswer | null => {
    if (need.kind === 'confirm_rule') return { approve: true };
    if (need.kind === 'record') {
      const filled = Object.fromEntries(Object.entries(record).filter(([, v]) => v.trim()));
      return Object.keys(filled).length ? { record: filled } : null;
    }
    return value.trim() ? { value: value.trim() } : null;
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = submission();
    if (!s) { setErr('Type an answer first.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await answerGovSectionNeed(need.projectId, need.key, s);
      onAnswered(r.already ? `"${need.ask}" was already answered.` : `Answered "${need.ask}" for ${need.contract}.`);
    } catch (ex) {
      setErr(errorMessage(ex, 'That answer could not be saved. Try again.'));
    } finally { setBusy(false); }
  };

  return (
    <li className="list-group-item">
      <div className="d-flex flex-wrap justify-content-between gap-2">
        <div>
          <div className="fw-semibold">{need.ask}</div>
          <div className="small text-muted">{need.contract} · {need.why}</div>
        </div>
        <div className="small text-muted text-nowrap">
          {need.blocking === 'fatal' && <span className="badge bg-danger me-2">Blocks the package</span>}
          {need.waitingSinceCt ? `Waiting since ${need.waitingSinceCt}` : 'Waiting'}
        </div>
      </div>
      {!ANSWERABLE.has(need.kind) ? (
        <p className="small text-muted mb-0 mt-2">This one needs a file. Send it to the intern on this contract.</p>
      ) : (
        <form className="mt-2" onSubmit={send}>
          {need.kind === 'record' ? (
            <div className="row g-2">
              {need.recordFields.map((f) => (
                <div className="col-sm-6" key={f}>
                  <label className="form-label small mb-0" htmlFor={`${id}-${f}`}>{f}</label>
                  <input id={`${id}-${f}`} className="form-control form-control-sm" value={record[f] ?? ''}
                    onChange={(e) => setRecord({ ...record, [f]: e.target.value })} />
                </div>
              ))}
            </div>
          ) : need.kind === 'confirm_rule' ? null : need.options.length ? (
            <>
              <label className="visually-hidden" htmlFor={id}>Answer</label>
              <select id={id} className="form-select form-select-sm" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">Choose...</option>
                {need.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </>
          ) : (
            <>
              <label className="visually-hidden" htmlFor={id}>Answer</label>
              <textarea id={id} className="form-control form-control-sm" rows={2} value={value} placeholder={need.example ?? need.format}
                onChange={(e) => setValue(e.target.value)} />
            </>
          )}
          <div className="d-flex align-items-center gap-2 mt-2">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Saving...' : need.kind === 'confirm_rule' ? 'Confirm' : 'Answer'}
            </button>
            {err && <span className="small text-danger" role="alert">{err}</span>}
          </div>
        </form>
      )}
    </li>
  );
}

const AdminGovSectionPage: React.FC = () => {
  const [state, setState] = useState<State>({ k: 'loading' });
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    fetchGovSection()
      .then((data) => setState({ k: 'ready', data }))
      .catch((e: unknown) => setState({ k: 'error', message: errorMessage(e, 'Could not load your Gov Contracts section.') }));
  }, []);
  useEffect(() => { load(); }, [load]);

  const answered = (msg: string) => { setNotice(msg); load(); };

  if (state.k === 'loading') return <div className="p-4 text-muted">Loading your Gov Contracts...</div>;
  if (state.k === 'error') return <div className="p-4"><div className="alert alert-danger">{state.message}</div></div>;
  const d = state.data;

  return (
    <div>
      <PageHeader title="Gov Contracts" icon="government-line"
        subtitle={`Everything waiting on you across the live gov contracts. Updated ${d.generatedAtCt}.`} />
      {notice && <div className="alert alert-success py-2" role="status">{notice}</div>}
      {d.problems.map((p) => <div key={p} className="alert alert-warning py-2">{p}</div>)}

      <SectionCard title={`Needs waiting on you (${d.needs.length})`} subtitle="Oldest first. Each answer goes straight into the draft.">
        {d.needs.length === 0 ? <EmptyState title="No needs are waiting on you." tone="quiet" /> : (
          <ul className="list-group list-group-flush">
            {d.needs.map((n) => <NeedRow key={`${n.projectId}:${n.key}`} need={n} onAnswered={answered} />)}
          </ul>
        )}
      </SectionCard>

      <SectionCard title={`Packages to review (${d.packages.length})`} subtitle="Every document passes its checks; your facts review comes before Ali's gold gate.">
        {d.packages.length === 0 ? <EmptyState title="No package has reached review." tone="quiet" /> : (
          <ul className="list-group list-group-flush">
            {d.packages.map((p) => (
              <li key={p.projectId} className="list-group-item d-flex flex-wrap justify-content-between gap-2">
                <span><span className="fw-semibold">{p.contract}</span> <span className="small text-muted">{p.agency ?? ''} · {p.documents} documents</span></span>
                <span className="small text-muted">{p.readySinceCt ? `Ready ${p.readySinceCt}` : ''}{p.closeDateCt ? ` · closes ${p.closeDateCt}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title={`Filings due this week (${d.filings.length})`} subtitle="Close dates from today through Sunday, Central time, not filed yet.">
        {d.filings.length === 0 ? <EmptyState title="Nothing is due this week." tone="quiet" /> : (
          <ul className="list-group list-group-flush">
            {d.filings.map((f) => (
              <li key={f.projectId} className="list-group-item d-flex flex-wrap justify-content-between gap-2">
                <span><span className="fw-semibold">{f.contract}</span> <span className="small text-muted">{f.agency ?? ''}</span></span>
                <span className={`small ${f.daysLeft <= 1 ? 'text-danger fw-semibold' : 'text-muted'}`}>
                  Due {f.closeDateCt} ({f.daysLeft === 0 ? 'today' : `${f.daysLeft} day${f.daysLeft === 1 ? '' : 's'}`})
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title={`Results to record (${d.results.length})`} subtitle="Filed, with no result yet: won, lost or no award.">
        {d.results.length === 0 ? <EmptyState title="No filed contract is waiting on a result." tone="quiet" /> : (
          <ul className="list-group list-group-flush">
            {d.results.map((r) => (
              <li key={r.projectId} className="list-group-item d-flex flex-wrap justify-content-between gap-2">
                <span><span className="fw-semibold">{r.contract}</span> <span className="small text-muted">{r.agency ?? ''}{r.externalRef ? ` · ${r.externalRef}` : ''}</span></span>
                <span className="small text-muted">{r.submittedAtCt ? `Filed ${r.submittedAtCt}` : 'Filed'}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
};

export default AdminGovSectionPage;
