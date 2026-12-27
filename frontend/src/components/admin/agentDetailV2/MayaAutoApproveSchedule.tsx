import React from 'react';
import type { AutoApproveRange, AutoApproveUpdate } from '../../../services/mayaAutoApproveApi';

/**
 * The schedule dials of Explorer auto-approval: which days, how often it looks, and whether the
 * day's sends are spread across the window. Ali, 2026-12-22: "at 3 per day, when would it start
 * and end. Can that be in the settings. Days of the week etc... All should be configurable."
 *
 * Its own file because the panel is near the size target. Like every dial, the server enforces
 * these on every tick; this only edits them.
 */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A plan of hundreds of times is unreadable as a list: the first few, a count, and the last. */
export function compactPlan(plan: string[]): string {
  if (plan.length <= 12) return plan.join(', ');
  return `${plan.slice(0, 4).join(', ')} ... ${plan[plan.length - 1]} (${plan.length} sends)`;
}

export interface ScheduleProps {
  activeDays: number[];
  checkEveryMinutes: number;
  spreadEvenly: boolean;
  range: AutoApproveRange;
  /** The saved plan from the server: the earliest time each of the day's sends may go. */
  plan: string[] | undefined;
  dirty: boolean;
  busy: boolean;
  onChange: (u: AutoApproveUpdate) => void;
}

export default function MayaAutoApproveSchedule(p: ScheduleProps): React.ReactElement {
  const toggleDay = (d: number) => p.onChange({
    activeDays: p.activeDays.includes(d) ? p.activeDays.filter((x) => x !== d) : [...p.activeDays, d].sort((a, b) => a - b),
  });
  return (
    <>
      <h6 className="small fw-medium text-muted mt-3 mb-2">Schedule: which days, how often it looks, how the day is spread</h6>
      <div className="row g-3 align-items-start">
        <div className="col-md-5">
          <div className="form-label small fw-medium" id="maya-auto-days-label">Sends on</div>
          <div className="btn-group btn-group-sm flex-wrap" role="group" aria-labelledby="maya-auto-days-label">
            {DAYS.map((name, d) => {
              const on = p.activeDays.includes(d);
              return (
                <button key={name} type="button" aria-pressed={on} disabled={p.busy}
                  className={`btn ${on ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => toggleDay(d)}>{name}</button>
              );
            })}
          </div>
          <div className="form-text">{p.activeDays.length === 0 ? 'No days chosen: nothing will send.' : 'Central calendar days.'}</div>
        </div>
        <div className="col-md-3">
          <label className="form-label small fw-medium" htmlFor="maya-auto-check">Looks for a message every {p.checkEveryMinutes} min</label>
          <input id="maya-auto-check" type="range" className="form-range" min={p.range.min} max={p.range.max} step={p.range.min}
            value={p.checkEveryMinutes} disabled={p.busy} onChange={(e) => p.onChange({ checkEveryMinutes: Number(e.target.value) })} />
          <div className="form-text">Counted from the window opening. Never more often than every {p.range.min} min.</div>
        </div>
        <div className="col-md-4">
          <div className="form-check form-switch">
            <input id="maya-auto-spread" className="form-check-input" type="checkbox" role="switch" checked={p.spreadEvenly}
              disabled={p.busy} onChange={(e) => p.onChange({ spreadEvenly: e.target.checked })} />
            <label className="form-check-label small fw-medium" htmlFor="maya-auto-spread">Spread the day's sends across the window</label>
          </div>
          <div className="form-text">Off: they go one gap apart from the opening.</div>
          {p.plan && p.plan.length > 0 && (
            <div className="small mt-2" data-testid="maya-auto-plan">
              <span className="fw-medium">Each day's sends, earliest: </span>{compactPlan(p.plan)}
              {p.dirty && <span className="text-muted"> (saved dials; save to update)</span>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
