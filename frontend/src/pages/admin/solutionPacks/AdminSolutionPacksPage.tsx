import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  getPack, issuesOf, listPacks, purgeDemos, savePack, statusOf,
  type PackListRow, type PackRecord, type PackSourceRow,
} from '../../../services/solutionPackApi';

/**
 * Solution Packs admin (SP1.1): /admin/card-performance/packs lists the packs; /admin/card-performance/packs/:slug edits
 * one. The record is edited whole as JSON and validated whole by the server (the 400 lists every issue), the same
 * contract the seed script uses. Codes are minted by script (backend/src/scripts/mintSolutionPackSources.ts); this page
 * lists them and links the flyer sheet. "Purge now" deletes demo knowledge older than 30 days.
 */
export const PACKS_PATH = '/admin/card-performance/packs';

function loadError(err: unknown): string {
  const s = statusOf(err);
  if (s === 401) return 'Sign in again.';
  if (s === 403) return 'Your account does not have access to Synapse Connect.';
  if (s === 404) return 'No pack with that slug.';
  return 'Could not load. Try again.';
}

function PurgeButton() {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { setMsg(`Purged ${await purgeDemos()} demo record(s) older than 30 days.`); } catch (err) { setMsg(loadError(err)); }
    finally { setBusy(false); }
  };
  return (
    <span className="d-inline-flex align-items-center gap-2">
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={run} disabled={busy}>{busy ? 'Purging...' : 'Purge demo data now'}</button>
      {msg && <span className="small text-muted" role="status">{msg}</span>}
    </span>
  );
}

function PackList() {
  const [rows, setRows] = useState<PackListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listPacks().then(setRows).catch((err) => setError(loadError(err))); }, []);
  return (
    <div className="container-fluid py-3">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h1 className="h4 mb-0">Solution packs</h1>
        <span className="d-flex align-items-center gap-2">
          <Link className="btn btn-outline-primary btn-sm" to="/admin/card-performance/partners">Referral partners</Link>
          <PurgeButton />
        </span>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {!rows && !error && <p className="text-muted">Loading...</p>}
      {rows && rows.length === 0 && <p className="text-muted">No packs yet. Load one with the seed script (backend/src/scripts/seedSolutionPack.ts).</p>}
      {rows && rows.length > 0 && (
        <table className="table table-sm align-middle">
          <thead><tr><th>Pack</th><th>Industry</th><th>Status</th><th className="text-end">Codes</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.slug}>
                <td><Link to={`${PACKS_PATH}/${r.slug}`}>{r.card_label}</Link><br /><code className="small">{r.slug}</code></td>
                <td>{r.industry}</td>
                <td><span className={`badge ${r.status === 'live' ? 'bg-success' : 'bg-secondary'}`}>{r.status}</span></td>
                <td className="text-end">{r.codes}</td>
                <td className="text-end"><a href={`/solutions/${r.slug}`} target="_blank" rel="noreferrer">Open page</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PackEditor({ slug }: { slug: string }) {
  const [text, setText] = useState('');
  const [pack, setPack] = useState<PackRecord | null>(null);
  const [sources, setSources] = useState<PackSourceRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await getPack(slug);
      setPack(r.pack);
      setSources(r.sources);
      const { id: _id, created_at: _c, updated_at: _u, ...record } = r.pack as PackRecord & { id?: unknown; created_at?: unknown; updated_at?: unknown };
      setText(JSON.stringify(record, null, 2));
    } catch (err) { setError(loadError(err)); }
  }, [slug]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setIssues([]);
    setSaved(null);
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { setIssues(['The text is not valid JSON.']); return; }
    setBusy(true);
    try { const p = await savePack(slug, parsed); setPack(p); setSaved(`Saved. Status: ${p.status}.`); }
    catch (err) { const list = issuesOf(err); setIssues(list.length ? list : [loadError(err)]); }
    finally { setBusy(false); }
  };

  if (error) return <div className="container-fluid py-3"><div className="alert alert-danger">{error}</div><Link to={PACKS_PATH}>All packs</Link></div>;
  if (!pack) return <div className="container-fluid py-3"><p className="text-muted">Loading...</p></div>;
  return (
    <div className="container-fluid py-3">
      <p className="mb-1"><Link to={PACKS_PATH}>All packs</Link></p>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <h1 className="h4 mb-0">{slug} <span className={`badge ${pack.status === 'live' ? 'bg-success' : 'bg-secondary'}`}>{pack.status}</span></h1>
        <span className="d-flex gap-2">
          <a className="btn btn-outline-primary btn-sm" href={`/solutions/${slug}`} target="_blank" rel="noreferrer">{pack.status === 'live' ? 'Open page' : 'Preview page'}</a>
          <a className="btn btn-outline-primary btn-sm" href={`${PACKS_PATH}/${slug}/flyer`} target="_blank" rel="noreferrer">Flyers ({sources.length})</a>
        </span>
      </div>
      <div className="row g-3">
        <div className="col-lg-8">
          <label htmlFor="pack-json" className="form-label fw-semibold">Pack record (JSON). Set "status" to "live" to publish.</label>
          <textarea id="pack-json" className="form-control font-monospace small" rows={28} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          <div className="mt-2 d-flex align-items-center gap-2">
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
            {saved && <span className="text-success small" role="status">{saved}</span>}
          </div>
          {issues.length > 0 && <div className="alert alert-danger mt-2" role="alert"><ul className="mb-0">{issues.map((i) => <li key={i}>{i}</li>)}</ul></div>}
        </div>
        <div className="col-lg-4">
          <h2 className="h6">Codes</h2>
          {sources.length === 0
            ? <p className="text-muted small">No codes yet. Mint them with backend/src/scripts/mintSolutionPackSources.ts (dry run first).</p>
            : <ul className="list-unstyled small">{sources.map((s) => <li key={s.id}><code>{s.code}</code> {s.name}</li>)}</ul>}
          <PurgeButton />
        </div>
      </div>
    </div>
  );
}

export default function AdminSolutionPacksPage() {
  const { slug } = useParams();
  return slug ? <PackEditor slug={slug} /> : <PackList />;
}
