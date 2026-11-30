import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { screenHref } from '../screens';
import type { TodayPayload } from '../../../../services/admissionsOpsApi';
import { AGENT_NAME } from '../agentConfig';
import { STATUS_LABEL, centralTime, systemNames } from './todayFormat';

const whole = (n: number) => n.toLocaleString('en-US');

/** The enrollment target card: confirmed paid against target, the daily requirement, prospects at the assumed rate. */
export function TargetCard({ data, now }: { data: TodayPayload; now: Date }): React.ReactElement {
  const t = data.target;
  // AO5.2: no target covers today. Say so rather than show a number nobody set.
  if (!t) {
    return (
      <SectionCard title="Enrollment target" icon="flag-line">
        <p className="mb-2" data-testid="today-target-none">No enrollment target covers today.</p>
        <Link className="small" to={screenHref('setup')}>Leadership sets one in Setup</Link>
        {data.funnel && <FunnelLine data={data} now={now} />}
      </SectionCard>
    );
  }
  const pct = Math.min(100, Math.round((t.confirmed_paid / t.target) * 100));
  // A figure is never shown as current when its source is down or stale.
  const status = data.systems.find((s) => s.id === t.source)?.status ?? 'not_connected';
  // AO3.4: when the card is live but the figures are still invented, no pull happened, so there is no "last pull" to
  // call not current; the source line says they are sample figures instead.
  const inventedOverLive = data.sample && data.systems_source === 'live';
  const notCurrent = !inventedOverLive && status !== 'ok';
  return (
    <SectionCard title="Enrollment target" icon="flag-line">
      <div data-testid="today-target" data-current={notCurrent ? 'no' : 'yes'} className={notCurrent ? 'ops-not-current' : undefined}>
        {notCurrent && (
          <p className="ops-down mb-2" role="note" data-testid="today-target-not-current">
            {systemNames([t.source], data.systems)} is {status === 'not_connected' ? 'not connected' : status}. These figures are from the last pull and are not current.
          </p>
        )}
        <p className="ops-big mb-1"><strong>{whole(t.confirmed_paid)}</strong> confirmed paid of {whole(t.target)}</p>
        <div className="ops-bar" role="img" aria-label={`${t.confirmed_paid} of ${t.target} confirmed paid`}><div style={{ width: `${pct}%` }} /></div>
        <dl className="ops-target-grid">
          <div><dt>{whole(t.daily_required)} a day</dt><dd>needed to close {whole(t.remaining)} remaining in {whole(t.days_left)} days</dd></div>
          <div><dt>{whole(t.prospects_needed)}</dt><dd>qualified prospects at an assumed {Math.round(t.assumed_rate * 1000) / 10}%</dd></div>
        </dl>
        {!data.sample && t.set_by && (
          <p className="ops-muted small mb-1" data-testid="today-target-set-by">
            {t.period_label}, ends {t.ends_on}. Set by {t.set_by}{t.set_at ? ` on ${centralTime(t.set_at, now)}` : ''}.
          </p>
        )}
        {data.funnel && <FunnelLine data={data} now={now} />}
        <p className="ops-source mb-0" data-testid="today-target-source">
          {data.sample
            ? `Sample figures. Nothing was pulled from ${systemNames([t.source], data.systems)}. A planning scenario, not a forecast.`
            : `Counts paid enrollments only, from ${systemNames([t.source], data.systems)}, pulled ${centralTime(t.pulled_at, now)}. A planning scenario, not a forecast.`}
        </p>
      </div>
    </SectionCard>
  );
}

/** AO5.2: registrations, confirmed paid, activated and engaged for the period: four counts, each its own query. */
function FunnelLine({ data }: { data: TodayPayload; now: Date }): React.ReactElement | null {
  const f = data.funnel;
  if (!f) return null;
  const items: Array<[string, number]> = [['Registered', f.registrations], ['Confirmed paid', f.confirmed_paid], ['Activated', f.activated], ['Engaged this week', f.engaged]];
  return (
    <dl className="ops-funnel" data-testid="today-funnel">
      {items.map(([label, n]) => <div key={label}><dt>{whole(n)}</dt><dd>{label}</dd></div>)}
    </dl>
  );
}

/** AO5.2: triggers that checked nothing today, and why. Shown so an empty queue is never read as "all clear". */
export function ChecksPanel({ data }: { data: TodayPayload }): React.ReactElement | null {
  if (data.sample || !data.checks.length) return null;
  const why = { suppressed: 'Not checked', needs_system: 'Waiting', not_run: 'Not run yet' } as const;
  return (
    <SectionCard title="Not checked today" icon="eye-off-line">
      <ul className="list-unstyled small mb-0" data-testid="today-checks">
        {data.checks.map((c) => (
          <li key={c.trigger} className="mb-1" data-outcome={c.outcome}><strong>{c.label}</strong>: {why[c.outcome]}, {c.detail}.</li>
        ))}
      </ul>
    </SectionCard>
  );
}

/** What the agent may do (the five levels) and the connected systems with their freshness. */
export function SidePanels({ data, now }: { data: TodayPayload; now: Date }): React.ReactElement {
  return (
    <>
      <ChecksPanel data={data} />
      <SectionCard title={`What ${AGENT_NAME} may do`} icon="shield-check-line">
        <ol className="ops-levels" data-testid="today-may-do">
          {data.may_do.map((m) => <li key={m.level}><strong>{m.name}.</strong> {m.rule}</li>)}
        </ol>
      </SectionCard>
      <SectionCard title="Connected systems" icon="plug-line">
        <ul className="ops-systems" data-testid="today-systems">
          {data.systems.map((s) => (
            <li key={s.id} data-testid={`today-system-${s.id}`} data-status={s.status}>
              <span className={`ops-dot ops-dot-${s.status}`} aria-hidden="true" />
              <span className="ops-system-name">{s.name}</span>
              <span className="ops-muted">{STATUS_LABEL[s.status]}{s.status === 'not_connected' ? '' : `, last pull ${centralTime(s.synced_at, now)}`}</span>
            </li>
          ))}
        </ul>
      </SectionCard>
    </>
  );
}
