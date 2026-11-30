import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP1.3 the client portal's per-client switch and the pilot stage the client sees on Home.
 * Off by default; opening it for a real client is milestone M3 (Ali). Until the client has a business
 * account there is no company to open, and the API answers 409, shown here as a plain note.
 */
export const PORTAL_STAGES = [
  { key: 'discover', label: 'Discover' }, { key: 'proposal', label: 'Proposal' }, { key: 'build', label: 'Build' },
  { key: 'test', label: 'Test' }, { key: 'live', label: 'Go live' },
] as const;

interface PortalState { enabled: boolean; stage: string }

/** The switch and the stage picker; each change saves at once. */
function SwitchControls({ clientId, state, busy, save }: { clientId: string; state: PortalState; busy: boolean; save: (path: string, body: Record<string, unknown>) => Promise<void> }): React.ReactElement {
  return (
    <div className="d-flex flex-wrap gap-3 align-items-center" data-testid="portal-switch">
      <div className="form-check form-switch mb-0">
        <input id={`portal-on-${clientId}`} className="form-check-input" type="checkbox" checked={state.enabled} disabled={busy}
          onChange={(e) => save('', { enabled: e.target.checked })} />
        <label className="form-check-label small" htmlFor={`portal-on-${clientId}`}>
          <span className="fw-medium">Client can use the portal</span>
        </label>
      </div>
      <StatusBadge label={state.enabled ? 'Open' : 'Closed'} tone={state.enabled ? 'success' : 'neutral'} />
      <label className="small d-flex align-items-center gap-2 mb-0">
        Pilot stage
        <select className="form-select form-select-sm" style={{ width: 'auto' }} value={state.stage} disabled={busy}
          onChange={(e) => save('/stage', { stage: e.target.value })} aria-label="Pilot stage">
          {PORTAL_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </label>
    </div>
  );
}

export default function PortalSwitchCard({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal`;
  const [state, setState] = useState<PortalState | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get(base);
      setState({ enabled: r.data.enabled, stage: r.data.stage });
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 409) setNote('The client portal opens once this client has a business account.');
      else setError(errorOf(e));
    }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const save = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      await api.put(`${base}${path}`, body);
      await load();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="Client portal" icon="door-open-line">
      {note ? <p className="small text-muted mb-0" data-testid="portal-note">{note}</p> : null}
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {state ? (
        <SwitchControls clientId={clientId} state={state} busy={busy} save={save} />
      ) : null}
    </SectionCard>
  );
}
