import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getWorkspace, type Workspace } from '../../../../services/admissionsOpsWorkspaceApi';
import { AGENT_NAME } from '../agentConfig';
import { screenHref, type ScreenId } from '../screens';
import { centralTime } from '../today/todayFormat';
import { useAgentSurface } from './agentSurface';
import { useGuide } from './guideContext';

/**
 * Ask AURA (AO9.2, kit demo/AskAura.html): what to ask by area, what the agent did in your last run (from the audit log,
 * never a story), the ten investigation steps marked only where the run really read that system, what it did today,
 * and the five levels of what it may do. The mode and Stop come from the Guide (AO9.1). Nothing here changes data.
 */
const OUTCOME: Record<string, string> = { done: 'Done', sent_to_approval: 'Waiting in Approvals', refused: 'Refused' };

export function WorkspaceView({ w }: { w: Workspace }): React.ReactElement {
  const g = useGuide();
  const [stopMsg, setStopMsg] = useState<string | null>(null);
  const stop = async () => { try { await g.stop(); setStopMsg(`${AGENT_NAME} stopped. You are in Answer mode.`); } catch { setStopMsg('Stop did not go through. Try again.'); } };
  return (
    <div className="ops-workspace" data-testid="ops-workspace">
      <p className="small mb-2" data-testid="workspace-mode">
        {g.enabled ? <>You are in <strong>{g.mode === 'guide' ? 'Guide' : 'Answer'}</strong> mode.</> : <>{AGENT_NAME} is <strong>off for everyone</strong>.</>}{' '}
        {g.mode === 'guide' && <button type="button" className="btn btn-sm btn-outline-danger ms-1" onClick={stop}>Stop</button>}
        {g.mayRaise && <> Guide is turned on per person in <Link to={screenHref('setup')}>Setup</Link>.</>}
        {stopMsg && <span className="ms-2" aria-live="polite" data-testid="workspace-stop-msg">{stopMsg}</span>}
      </p>
      <div className="ops-students-grid">
        <SectionCard title="What you can ask" subtitle={`Type any of these into the ${AGENT_NAME} box.`} icon="question-answer-line">
          <div data-testid="workspace-library">
            {w.library.map((a) => (
              <div key={a.area} className="mb-2">
                <h3 className="h6 mb-1">{a.area}</h3>
                <ul className="small mb-0">
                  {a.requests.map((r) => (
                    <li key={r.action + r.text} className={r.available ? '' : 'ops-muted'}>
                      {r.text} <Link to={screenHref(r.screen as ScreenId)}>open</Link>{r.level !== null && <span className="ops-muted"> (level {r.level})</span>}{!r.available && ' (not available yet)'}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </SectionCard>
        <SectionCard title="Your last run" subtitle={w.run_started ? `Started ${centralTime(w.run_started)}` : undefined} icon="route-line">
          {!w.trail.length ? <p className="small ops-muted mb-0" data-testid="workspace-no-run">{AGENT_NAME} has not done anything for you yet.</p> : (
            <ol className="small mb-0" data-testid="workspace-trail">
              {w.trail.map((t) => (
                <li key={t.n}>{t.label}: {OUTCOME[t.outcome] ?? t.outcome}{t.reason ? ` (${t.reason})` : ''}{t.records > 0 && `, ${t.records} record${t.records === 1 ? '' : 's'} read`} <span className="ops-muted">{centralTime(t.at)}</span></li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>
      <div className="ops-students-grid mt-3">
        <SectionCard title="The ten steps, for this run" subtitle="Checked only where the run read that system." icon="list-check-3">
          <ol className="small mb-0" data-testid="workspace-steps">
            {w.investigation.map((s) => (
              <li key={s.n} data-state={s.state}>{s.state === 'checked' ? 'Checked' : 'Not checked'}: {s.label}{s.note ? <span className="ops-muted"> ({s.note})</span> : ''}</li>
            ))}
          </ol>
        </SectionCard>
        <SectionCard title="Done today" icon="calendar-check-line">
          {!w.today.length ? <p className="small ops-muted mb-0" data-testid="workspace-none-today">Nothing yet today.</p> : (
            <ul className="small mb-0" data-testid="workspace-today">{w.today.map((d) => <li key={`${d.action}|${d.outcome}`}>{d.label} ({d.n}), first at {centralTime(d.first_at)}</li>)}</ul>
          )}
        </SectionCard>
      </div>
      <SectionCard title={`What ${AGENT_NAME} may do`} icon="shield-check-line">
        <ol className="small mb-0" data-testid="workspace-levels">{w.levels.map((l) => <li key={l.level}><strong>{l.name}.</strong> {l.what}</li>)}</ol>
      </SectionCard>
    </div>
  );
}

export default function AgentScreen(): React.ReactElement {
  const [w, setW] = useState<Workspace | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getWorkspace().then(setW).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('agent', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="workspace-error">The workspace did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!w) return <p className="ops-muted" role="status" data-testid="workspace-loading">Loading the workspace.</p>;
  return <WorkspaceView w={w} />;
}
