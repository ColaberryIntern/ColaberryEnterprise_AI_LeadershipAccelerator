import React, { useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf, type Engagement } from './clientTypes';

/**
 * EV1.1 (Ali, 2026-12-04, Q1 A): what this client signed up for. It starts as their form answer; an admin can change
 * it here after the scoping call. The client portal's screens follow it (EV1.2).
 */
export const ENGAGEMENT_CHOICES: Array<{ key: Engagement; label: string; detail: string }> = [
  { key: 'build', label: 'Build', detail: 'We build it for them: Command Center, demo, the pilot.' },
  { key: 'guide', label: 'Guide', detail: 'Their people build, we lead the work through SYNAPSE.' },
  { key: 'train', label: 'Train', detail: 'Training only: seats and progress.' },
];

export const engagementLabel = (e: string | null | undefined): string => ENGAGEMENT_CHOICES.find((c) => c.key === e)?.label || 'Build';

export default function EngagementCard({ clientId, engagement, override, service, reload }: {
  clientId: string; engagement: Engagement; override: Engagement | null; service: string; reload: () => Promise<void>;
}): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (value: Engagement | null) => {
    setBusy(true);
    setError('');
    try {
      await api.put(`/api/admin/enterprise-clients/${clientId}/engagement`, { engagement: value });
      await reload();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const current = ENGAGEMENT_CHOICES.find((c) => c.key === engagement) || ENGAGEMENT_CHOICES[0];
  return (
    <SectionCard title="What they signed up for" icon="compass-3-line">
      <div className="d-flex flex-wrap gap-2 align-items-center" data-testid="engagement-card">
        <StatusBadge label={current.label} tone="info" />
        <label className="small d-flex align-items-center gap-2 mb-0">
          Engagement
          <select className="form-select form-select-sm" style={{ width: 'auto' }} value={engagement} disabled={busy} aria-label="Engagement"
            onChange={(e) => save(e.target.value as Engagement)}>
            {ENGAGEMENT_CHOICES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        {override ? (
          <button type="button" className="btn btn-link btn-sm p-0" disabled={busy} onClick={() => save(null)}>
            Use their form answer ({service || 'not stated'})
          </button>
        ) : <span className="small text-muted">From their form answer</span>}
      </div>
      <p className="small text-muted mb-0 mt-2">{current.detail} The client portal shows the screens for this choice.</p>
      {error ? <div className="alert alert-danger py-1 px-2 small mt-2 mb-0" role="alert">{error}</div> : null}
    </SectionCard>
  );
}
