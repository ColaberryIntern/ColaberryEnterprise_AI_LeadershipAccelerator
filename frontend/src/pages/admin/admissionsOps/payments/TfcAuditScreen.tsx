import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getTfcAudit, uploadTfcExport, type TfcAuditPayload, type TfcUploadResult } from '../../../../services/admissionsOpsTfcApi';
import { useAgentSurface } from '../agent/agentSurface';
import { screenHref } from '../screens';
import { centralTime } from '../today/todayFormat';

/**
 * The TFC contract audit (AO6.4, kit demo/TFCAudit.html). Built from the TFC export Taiwo uploads as CSV (M0 Q5 A):
 * each upload is a dated, validated snapshot, and the same file twice keeps one. Contract status, academic status and
 * money stay in separate columns. Charge-off is shown as confirmed only when TFC's confirmation date is in the export.
 * The notice is always shown. Nothing here is sent to TFC; the inquiry is drafted to Approvals.
 */
/** FileReader rather than File.text(): the same in every browser the admin runs and in the test environment. */
const readText = (f: File) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result ?? '')); r.onerror = () => reject(r.error); r.readAsText(f); });

export function UploadPanel({ onStored }: { onStored: () => void }): React.ReactElement {
  const [asOf, setAsOf] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TfcUploadResult | null>(null);
  const [failed, setFailed] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !asOf) return;
    setBusy(true); setFailed(false); setResult(null);
    try {
      const r = await uploadTfcExport({ file_name: file.name, as_of: asOf, csv: await readText(file) });
      setResult(r);
      if (r.ok) onStored();
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} data-testid="tfc-upload" className="small">
      <div className="row g-2 align-items-end">
        <div className="col-sm-5"><label className="form-label" htmlFor="tfc-file">TFC export (CSV)</label>
          <input id="tfc-file" type="file" accept=".csv,text/csv" className="form-control form-control-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        <div className="col-sm-4"><label className="form-label" htmlFor="tfc-as-of">Export date</label>
          <input id="tfc-as-of" type="date" className="form-control form-control-sm" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></div>
        <div className="col-sm-3"><button type="submit" className="btn btn-sm btn-primary w-100" disabled={!file || !asOf || busy}>{busy ? 'Checking the file' : 'Upload'}</button></div>
      </div>
      <div aria-live="polite">
        {failed && <p className="text-danger mt-2 mb-0" data-testid="tfc-upload-failed">The upload did not go through. Nothing was stored.</p>}
        {result?.ok && <p className="mt-2 mb-0" data-testid="tfc-upload-ok">{result.created ? `Stored: ${result.snapshot.row_count} accounts as of ${result.snapshot.as_of}.` : `This file is already stored (uploaded ${centralTime(result.snapshot.uploaded_at)} as ${result.snapshot.file_name}). Nothing was added.`}</p>}
        {result && !result.ok && (
          <div className="mt-2" data-testid="tfc-upload-errors">
            <p className="text-danger mb-1">{result.error}{result.total_errors > result.errors.length ? ` (${result.total_errors} problems, the first ${result.errors.length} listed)` : ''}</p>
            <ul className="mb-0 ps-3">{result.errors.map((x, i) => <li key={i}>{x.row === null ? 'The file' : `Row ${x.row}`}{x.column ? `, ${x.column}` : ''}: {x.message}</li>)}</ul>
          </div>
        )}
      </div>
    </form>
  );
}

export function TfcAuditView({ data, onStored }: { data: TfcAuditPayload; onStored: () => void }): React.ReactElement {
  const s = data.snapshot;
  const total = data.exceptions.reduce((a, e) => a + e.n, 0);
  return (
    <div className="ops-tfc" data-testid="ops-tfc-audit">
      <p className="small mb-2">A preliminary audit from the TFC export. Contract status, academic status and money are kept apart. <Link to={screenHref('payments')}>Back to Payments</Link></p>
      <div className="alert alert-warning small" role="note" data-testid="tfc-notice">{data.notice}</div>
      {!s ? (
        <SectionCard title="No TFC export yet" subtitle="Upload the export to build the audit." icon="upload-2-line">
          <p className="small" data-testid="tfc-empty">Columns: {data.columns.required}. Optional: {data.columns.optional}.</p>
          <UploadPanel onStored={onStored} />
        </SectionCard>
      ) : (
        <>
          <div className="ops-students-grid">
            <SectionCard title={`${s.row_count} accounts`} subtitle={`${s.source}, export dated ${s.as_of}, uploaded ${centralTime(s.uploaded_at)} by ${s.uploaded_by}`} icon="file-list-3-line">
              <ul className="list-unstyled small mb-0" data-testid="tfc-categories">{data.categories.map((c) => <li key={c.label}>{c.label}: {c.n} ({c.share}%)</li>)}</ul>
            </SectionCard>
            <SectionCard title="Exceptions to resolve" subtitle={total ? undefined : 'None in this export'} icon="error-warning-line">
              <ul className="list-unstyled small mb-0" data-testid="tfc-exceptions">{data.exceptions.map((e) => <li key={e.id}><strong>{e.n} {e.label.toLowerCase()}</strong>. {e.detail}</li>)}</ul>
            </SectionCard>
          </div>
          <SectionCard title="Accounts" subtitle={`${data.accounts.length} accounts, exceptions first`} icon="table-line">
            <div className="table-responsive">
              <table className="table table-sm mb-0" data-testid="tfc-accounts">
                <thead><tr><th scope="col">Student</th><th scope="col">Contract status</th><th scope="col">Started by</th><th scope="col">Reason on record</th><th scope="col">Academic status</th><th scope="col">Payment history</th><th scope="col">Charge-off</th><th scope="col">Exception</th></tr></thead>
                <tbody>
                  {data.accounts.map((a) => (
                    <tr key={a.row} data-testid={`tfc-row-${a.row}`}>
                      <th scope="row">{a.student}</th><td>{a.contract_status}</td><td>{a.initiated_by}</td><td>{a.reason}</td><td>{a.academic_status}</td><td>{a.payment_history}</td>
                      <td data-state={a.charge_off.state}>{a.charge_off.text}{a.charge_off.state === 'not_confirmed' && a.charge_off.file_says ? <small className="d-block ops-muted">Export says: {a.charge_off.file_says}</small> : null}</td>
                      <td>{a.exceptions.length ? a.exceptions.map((e) => e.label).join('; ') : 'None'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
          <div className="ops-students-grid mt-3">
            <SectionCard title="Upload a newer export" icon="upload-2-line"><UploadPanel onStored={onStored} /></SectionCard>
            <SectionCard title="Snapshots" subtitle="Each upload is kept as it was" icon="history-line">
              <ul className="list-unstyled small mb-0" data-testid="tfc-history">{data.history.map((h) => <li key={h.id}>{h.as_of}: {h.file_name}, {h.row_count} accounts, uploaded by {h.uploaded_by}</li>)}</ul>
            </SectionCard>
          </div>
        </>
      )}
    </div>
  );
}

export default function TfcAuditScreen(): React.ReactElement {
  const [data, setData] = useState<TfcAuditPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getTfcAudit().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('tfcAudit', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="tfc-error">The TFC audit did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status" data-testid="tfc-loading">Loading the TFC audit.</p>;
  return <TfcAuditView data={data} onStored={load} />;
}
