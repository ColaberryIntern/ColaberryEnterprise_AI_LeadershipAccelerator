import React, { useCallback, useEffect, useState } from 'react';
import { editErrorText, getLinkedInStatus, saveProgram, type LinkedInStatus } from '../../../services/brandContentApi';

/**
 * The brand's LinkedIn member account on the Content program tab (BE1.5, BCE-04): which account the
 * engine posts as, a banner when access ends within 7 days or needs reconnecting, and a select to bind
 * the program to one account when the brand has more than one. The same 7-day rule drives the daily
 * reconnect email (backend services/brandContent/linkedInHealthJob.ts).
 */

const TONE: Record<LinkedInStatus['verdict']['kind'], string> = {
  ok: 'alert-success',
  expiring: 'alert-warning',
  expired: 'alert-danger',
  needs_reconnect: 'alert-danger',
  no_account: 'alert-secondary',
};

export default function ProgramLinkedIn({ brandId, onBound }: { brandId: string; onBound?: () => void }) {
  const [status, setStatus] = useState<LinkedInStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setStatus(await getLinkedInStatus(brandId)); } catch { setError('Could not check the LinkedIn account.'); }
  }, [brandId]);

  useEffect(() => { load(); }, [load]);

  const bind = async (id: string) => {
    setBusy(true);
    try {
      await saveProgram(brandId, { channel_account_id: id || null });
      await load();
      onBound?.();
    } catch (err) {
      setError(editErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (error && !status) return <div className="alert alert-danger small py-2" role="alert" data-testid="linkedin-error">{error}</div>;
  if (!status) return null;

  const reconnect = status.verdict.kind !== 'ok';
  return (
    <section className="mb-3" data-testid="program-linkedin">
      <div className={`alert ${TONE[status.verdict.kind]} small py-2 d-flex align-items-center gap-2 mb-2`} role="status" data-testid="linkedin-banner">
        <span>{status.line}</span>
        {reconnect && (
          <a className="btn btn-sm btn-outline-dark ms-auto" href={`/admin/marketing/brands?brand=${brandId}&tab=channels`}>
            {status.verdict.kind === 'no_account' ? 'Connect LinkedIn' : 'Reconnect'}
          </a>
        )}
      </div>
      {status.choices.length > 1 && (
        <div className="small">
          <label className="form-label mb-1" htmlFor="cp-li-account">Post as</label>
          <select id="cp-li-account" className="form-select form-select-sm" disabled={busy}
            value={status.bound && status.account ? status.account.id : ''} onChange={(e) => bind(e.target.value)}>
            <option value="">Choose the LinkedIn account</option>
            {status.choices.map((c) => <option key={c.id} value={c.id}>{c.display_name ?? c.id}</option>)}
          </select>
        </div>
      )}
      {error && <div className="text-danger small mt-1" role="alert">{error}</div>}
    </section>
  );
}
