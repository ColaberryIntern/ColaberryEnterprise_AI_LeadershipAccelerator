import React, { useCallback, useEffect, useState } from 'react';
import api from '../../utils/api';
import { PageHeader } from '../../components/admin/shell';

/**
 * The pending Lead Intelligence queue, read-only (change request 6f942dff).
 *
 * For scoring a few prospects by hand and comparing with the app's score. It calls one GET
 * (/api/admin/lead-queue). Approving and rejecting stay on the campaign's Lead Intelligence tab.
 */

interface QueueCampaign { id: string; name: string; status: string | null; pending: number }
interface QueueItem {
  id: string; name: string | null; title: string | null; company: string | null; industry: string | null;
  employee_count: number | null; linkedin_url: string | null; target_industries: string[];
  app_score: number; app_reasoning: string; created_at: string;
}
interface QueueView { campaigns: QueueCampaign[]; items: QueueItem[]; total: number; page: number; total_pages: number }

const MISSING = 'Not recorded';

export default function LeadQueuePage(): React.ReactElement {
  const [view, setView] = useState<QueueView | null>(null);
  const [campaignId, setCampaignId] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const load = useCallback(async (isCurrent: () => boolean) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/admin/lead-queue', { params: { page, ...(campaignId ? { campaign_id: campaignId } : {}) } });
      if (isCurrent()) setView(res.data as QueueView);
    } catch {
      if (isCurrent()) { setView(null); setError('Could not load the lead queue. Press Refresh to try again.'); }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [campaignId, page]);

  // A slow earlier answer must not overwrite the page the viewer has since moved to.
  useEffect(() => {
    let current = true;
    load(() => current);
    return () => { current = false; };
  }, [load, reload]);

  return (
    <div>
      <PageHeader
        title="Lead Queue"
        subtitle="Prospects waiting for review, with the app's fit score. Read-only."
        actions={(
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setReload((n) => n + 1)} disabled={loading}>
            {loading ? 'Loading...' : 'Refresh'}
          </button>
        )}
      />
      <p className="text-muted small">
        The app also adds up to 15 points for a company's technology, which is not saved with the prospect. A score you
        work out by hand from this page can be up to 15 points lower for that reason.
      </p>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {view && (
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white d-flex flex-wrap gap-2 align-items-center">
            <label htmlFor="lead-queue-campaign" className="small fw-semibold mb-0">Campaign</label>
            <select id="lead-queue-campaign" className="form-select form-select-sm" style={{ width: 'auto' }} value={campaignId}
              onChange={(e) => { setCampaignId(e.target.value); setPage(1); }}>
              <option value="">All campaigns</option>
              {view.campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.status ? ` (${c.status})` : ''}: {c.pending} pending</option>
              ))}
            </select>
            <span className="small text-muted" aria-live="polite">{view.total} pending</span>
          </div>
          {view.items.length === 0 ? <p className="text-muted small p-3 mb-0">No prospects are waiting for review.</p> : (
            <div className="table-responsive">
              <table className="table table-hover mb-0 small">
                <thead className="table-light">
                  <tr>
                    <th scope="col">Name</th><th scope="col">Title</th><th scope="col">Company</th><th scope="col">Industry</th>
                    <th scope="col">Employees</th><th scope="col">Target industries</th><th scope="col">App score</th><th scope="col">App reasoning</th>
                  </tr>
                </thead>
                <tbody>
                  {view.items.map((r) => (
                    <tr key={r.id}>
                      <td>{r.linkedin_url
                        ? <a href={r.linkedin_url} target="_blank" rel="noopener noreferrer">{r.name || 'LinkedIn profile'}</a>
                        : (r.name || MISSING)}</td>
                      <td>{r.title || MISSING}</td>
                      <td>{r.company || MISSING}</td>
                      <td>{r.industry || MISSING}</td>
                      <td>{r.employee_count != null ? r.employee_count.toLocaleString('en-US') : MISSING}</td>
                      <td>{r.target_industries.length ? r.target_industries.join(', ') : MISSING}</td>
                      <td>{r.app_score}/100</td>
                      <td>{r.app_reasoning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {view.total_pages > 1 && (
            <div className="card-footer bg-white d-flex justify-content-center gap-2">
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={loading || page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
              <span className="small align-self-center text-muted">Page {page} of {view.total_pages}</span>
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={loading || page >= view.total_pages} onClick={() => setPage((p) => p + 1)}>Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
