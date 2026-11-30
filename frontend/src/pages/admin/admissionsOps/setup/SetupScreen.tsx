import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard, TrustBadge, levelMeta, type TrustLevel, type TrustSignal } from '../../../../components/admin/shell';
import { checkSystems, getSystems, type SourceStatus, type SystemFreshness, type SystemsPayload } from '../../../../services/admissionsOpsApi';
import { AGENT_NAME } from '../agentConfig';
import { useAgentSurface } from '../agent/agentSurface';
import { STATUS_LABEL, centralTime } from '../today/todayFormat';
import AuditLogPanel from './AuditLogPanel';
import TargetPanel from './TargetPanel';
import AlertSettingsPanel from './AlertSettingsPanel';
import AgentControlPanel from './AgentControlPanel';

/**
 * Setup, Connected systems (AO3.4, kit SPEC 4.x Setup). Every system: what it is the record for, how it connects, what
 * the agent can read, last sync, status, and for a system that is not connected, what is needed. Reads
 * GET /api/admin/admissions-ops/systems (the same stored state Today's card reads). "Check now" runs the read-only
 * health check. Down means down: a failed last check says so, with the last good pull, never as current.
 * Below it, the audit log (AO4.3), which loads on its own so a systems failure never hides it.
 */
const TRUST: Record<SourceStatus, TrustLevel> = { ok: 'live', stale: 'stale', down: 'error', not_connected: 'unverified' };

export function setupSignal(systems: SystemFreshness[], generatedAt: string): TrustSignal {
  const live = systems.filter((s) => s.connection === 'live');
  const down = live.filter((s) => s.status === 'down');
  const stale = live.filter((s) => s.status === 'stale');
  const level: TrustLevel = down.length ? 'error' : stale.length ? 'stale' : live.length ? 'live' : 'unverified';
  const parts = [`${live.length} of ${systems.length} connected`, down.length ? `${down.length} down` : null, stale.length ? `${stale.length} stale` : null];
  return { level, source: 'Source sync state', updatedAt: generatedAt, summary: parts.filter(Boolean).join(', ') };
}

export function lastSync(s: SystemFreshness, now: Date): string {
  if (s.connection !== 'live') return 'Not connected';
  return s.synced_at ? centralTime(s.synced_at, now) : 'Never synced';
}

function StatusChip({ s }: { s: SystemFreshness }): React.ReactElement {
  const meta = levelMeta(TRUST[s.status]);
  // A stale system with no successful check has no age to report: it says never synced, not "over N min".
  const staleWhy = s.synced_at ? ` (over ${s.stale_after_min} min)` : ' (never synced)';
  const why = s.status === 'down' && s.error_class ? ` (${s.error_class})` : s.status === 'stale' && s.connection === 'live' ? staleWhy : '';
  return (
    <span className="ops-status-chip" data-testid={`setup-status-${s.id}`} data-status={s.status} style={{ color: meta.color, background: meta.bg }}>
      <i className={`ri-${meta.icon}`} aria-hidden="true" /> {STATUS_LABEL[s.status]}{why}
    </span>
  );
}

export function SetupView({ data, now, onCheck, checking }: { data: SystemsPayload; now: Date; onCheck: () => void; checking: boolean }): React.ReactElement {
  return (
    <div data-testid="ops-setup">
      <SectionCard title="Connected systems" icon="plug-line" actions={<>
        <TrustBadge signal={setupSignal(data.systems, data.generated_at)} compact />
        <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={onCheck} disabled={checking} data-testid="setup-check">
          {checking ? 'Checking' : 'Check now'}
        </button>
      </>}>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0" data-testid="setup-systems">
            <thead><tr><th scope="col">System</th><th scope="col">Record for</th><th scope="col">How it connects</th><th scope="col">What {AGENT_NAME} can read</th><th scope="col">Last sync</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {data.systems.map((s) => (
                <tr key={s.id} data-testid={`setup-system-${s.id}`}>
                  <th scope="row">{s.name}</th>
                  <td>{s.record_for}</td>
                  <td>{s.connects_via}{s.needed && <div className="ops-muted small" data-testid={`setup-needed-${s.id}`}>Needed: {s.needed}</div>}</td>
                  <td>{s.agent_reads}</td>
                  <td data-testid={`setup-sync-${s.id}`}>{lastSync(s, now)}</td>
                  <td><StatusChip s={s} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}

export default function SetupScreen(): React.ReactElement {
  const [data, setData] = useState<SystemsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const load = useCallback(() => { setFailed(false); getSystems().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('setup', () => ({ sources: (data?.systems ?? []).map((s) => ({ name: s.name, syncedAt: s.synced_at, status: s.status })) }));
  const onCheck = () => {
    setChecking(true);
    checkSystems().then(setData).catch(() => setFailed(true)).finally(() => setChecking(false));
  };
  const systems = failed ? (
    <div className="alert alert-warning d-flex align-items-center justify-content-between" role="alert" data-testid="setup-error">
      <span>Connected systems did not load. Nothing here is current until it does.</span>
      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={load}>Try again</button>
    </div>
  ) : !data ? <p className="ops-muted" role="status" data-testid="setup-loading">Loading connected systems.</p>
    : <SetupView data={data} now={new Date()} onCheck={onCheck} checking={checking} />;
  return <>{systems}<div className="mt-3"><TargetPanel /></div><div className="mt-3"><AlertSettingsPanel /></div><div className="mt-3"><AgentControlPanel /></div><div className="mt-3"><AuditLogPanel /></div></>;
}
