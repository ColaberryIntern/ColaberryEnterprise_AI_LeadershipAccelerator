import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { getAlertSettings, saveSchedule, saveThresholds, type AlertSettings, type Thresholds } from '../../../../services/admissionsOpsBriefingApi';
import { centralTime } from '../today/todayFormat';

/**
 * Alert thresholds and the morning briefing schedule (AO8.3). Owners and admins edit; everyone with the section reads.
 * Every save is audited and the audit is shown here: who changed which setting, and when.
 */
const FIELDS: Array<[keyof Thresholds, string]> = [
  ['paid_window_days', 'Paid but not activated: look back (days)'], ['registered_window_days', 'Registered but unpaid: look back (days)'],
  ['inactive_days', 'Inactive after (days)'], ['long_idle_days', 'Grouped as long idle after (days)'],
  ['renewal_annual_days', 'Annual renewal warning (days ahead)'], ['renewal_monthly_days', 'Monthly renewal warning (days ahead)'],
];
const NAME: Record<string, string> = { admissions_ops_alert_thresholds: 'Alert thresholds', admissions_ops_briefing_schedule: 'Briefing schedule' };

export default function AlertSettingsPanel(): React.ReactElement {
  const [s, setS] = useState<AlertSettings | null>(null);
  const [t, setT] = useState<Thresholds | null>(null);
  const [time, setTime] = useState('');
  const [recipients, setRecipients] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    getAlertSettings().then((x) => { setS(x); setT(x.thresholds); setTime(x.schedule.time); setRecipients(x.schedule.recipients.join('\n')); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <SectionCard title="Alerts and the morning briefing" icon="settings-3-line"><p className="text-danger small mb-0" data-testid="alert-settings-error">The settings did not load.</p></SectionCard>;
  if (!s || !t) return <SectionCard title="Alerts and the morning briefing" icon="settings-3-line"><p className="ops-muted small mb-0" role="status">Loading.</p></SectionCard>;
  const save = async (what: 'thresholds' | 'schedule') => {
    try {
      if (what === 'thresholds') await saveThresholds(t);
      else await saveSchedule({ time, recipients: recipients.split(/[\s,;]+/).map((r) => r.trim()).filter(Boolean) });
      setMsg(`${what === 'thresholds' ? 'Thresholds' : 'Schedule'} saved. The change is in the audit below.`); load();
    } catch { setMsg(`Not saved. Check the values: ${what === 'thresholds' ? 'whole days in range, and long idle above inactive' : 'a time between 05:00 and 11:30 and email addresses'}.`); }
  };
  return (
    <SectionCard title="Alerts and the morning briefing" subtitle={s.may_edit ? 'Owners and admins edit these; every save is audited.' : 'Owners and admins edit these.'} icon="settings-3-line">
      <div className="row g-2 small" data-testid="threshold-fields">
        {FIELDS.map(([k, label]) => (
          <div key={k} className="col-sm-6"><label className="form-label" htmlFor={`th-${k}`}>{label} <span className="ops-muted">(default {s.defaults[k]})</span></label>
            <input id={`th-${k}`} type="number" className="form-control form-control-sm" value={t[k]} disabled={!s.may_edit} onChange={(e) => setT({ ...t, [k]: Number(e.target.value) })} /></div>
        ))}
      </div>
      {s.may_edit && <button type="button" className="btn btn-sm btn-primary mt-2" onClick={() => save('thresholds')}>Save thresholds</button>}
      <div className="row g-2 small mt-3">
        <div className="col-sm-4"><label className="form-label" htmlFor="brief-time">Briefing time (Central, 05:00 to 11:30; stored by the next quarter-hour run)</label>
          <input id="brief-time" type="time" min="05:00" max="11:30" step={900} className="form-control form-control-sm" value={time} disabled={!s.may_edit} onChange={(e) => setTime(e.target.value)} /></div>
        <div className="col-sm-8"><label className="form-label" htmlFor="brief-to">Who gets a briefing (one email per line; shown on Today, nothing is emailed)</label>
          <textarea id="brief-to" rows={2} className="form-control form-control-sm" value={recipients} disabled={!s.may_edit} onChange={(e) => setRecipients(e.target.value)} /></div>
      </div>
      {s.may_edit && <button type="button" className="btn btn-sm btn-primary mt-2" onClick={() => save('schedule')}>Save schedule</button>}
      {msg && <p className="small mt-2 mb-0" aria-live="polite" data-testid="alert-settings-msg">{msg}</p>}
      <p className="small fw-bold mt-3 mb-1">Changes</p>
      {!s.changes.length ? <p className="small ops-muted mb-0" data-testid="alert-settings-no-changes">No change yet: the defaults are in force.</p> : (
        <ul className="small mb-0" data-testid="alert-settings-changes">{s.changes.map((c) => <li key={c.id}>{NAME[c.setting] ?? c.setting} changed by {c.changed_by}, {centralTime(c.changed_at)}</li>)}</ul>
      )}
    </SectionCard>
  );
}
