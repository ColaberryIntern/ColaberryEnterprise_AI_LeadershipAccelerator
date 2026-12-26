import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard, StatusBadge } from '../shell';
import {
  autoApproveErrorMessage, flagAutoSent, getAutoApprove, updateAutoApprove,
  type AutoApproveStatus, type AutoApproveUpdate,
} from '../../../services/mayaAutoApproveApi';
import { when } from './outboundTime';
import { useScrollToHash } from './useScrollToHash';
import MayaAutoApproveSchedule from './MayaAutoApproveSchedule';

/** `#maya-auto-approve` on the Outbound tab (or on `/admin/outbound-approvals`) jumps here. */
export const MAYA_AUTO_APPROVE_ANCHOR = 'maya-auto-approve';
const anchorStyle: React.CSSProperties = { scrollMarginTop: 72 };

/**
 * Explorer Growth auto-approval: the switch and its dials.
 *
 * Ali, 2026-12-21: "Can we add some gauges that can allow me to turn this on and it work by itself
 * under the rules. It can start by bcc'ing me on the email and then I can adjust those controls at
 * my discretion. Add all the rules so I can't accidentally burn myself." He chose to keep the
 * evidence floor (20 decisions, 5 rejections) as the lock on the switch, so until it is met the
 * switch is drawn disabled with the count that unlocks it.
 *
 * Every rule below is enforced by the server on every 1-minute tick; nothing here is the check.
 */

const RULES: string[] = [
  'Only Explorer Growth email. Nothing else Maya writes is ever auto-approved.',
  'Only inside your sending window, which can never reach outside 8:00 AM to 7:00 PM Central, and only on your chosen days.',
  'Spread evenly, the day\'s sends open in turn across the window: a cap of 3 over 8 AM to 7 PM opens at 8:00, 11:40 and 3:20.',
  'At least your gap apart (never under 1 minute), and one message per 1-minute tick at most. Your own clicks keep the 5-minute gap.',
  'Never the same person twice within your per-person days (never under 3), and never past your daily cap or the 660-a-day ceiling.',
  'The person who has waited longest goes first. Anyone who has written to us since joining is paused for a person to answer.',
  'Whatever has not sent by 7 PM is withdrawn at 7:05 and that person is drafted again on their next turn. While it is on, each night writes only as many drafts as the cap can send (plus 15%).',
  'Only messages younger than the max age, whose quality check found nothing and fixed nothing.',
  'Never a message that names today\'s date or one already past, or says "tomorrow" or a weekday after the day it was written.',
  'Never anyone unsubscribed, bounced, suppressed or otherwise blocked by the send guards.',
  'The kill switch stops it at once. Failed sends or recipients who become unsendable reaching your trip percentage of the last 7 days\' sends (never fewer than 1), or your Flag, switch it off.',
];

const TRIP_TEXT: Record<string, string> = {
  auto_send_failed: 'an automatic send failed',
  recipient_became_unsendable: 'someone it emailed became unsendable (unsubscribed or bounced)',
  flagged_by_reviewer: 'a reviewer flagged an automatic send',
};

/** 13 -> "1 PM". Central hours on the window dials. */
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;

interface DialProps {
  id: string; label: string; hint: string; value: number; disabled: boolean;
  range: { min: number; max: number }; onChange: (n: number) => void;
}

function Dial({ id, label, hint, value, disabled, range, onChange }: DialProps): React.ReactElement {
  return (
    <div className="col-md-3">
      <label className="form-label small fw-medium" htmlFor={id}>{label}</label>
      <input id={id} type="range" className="form-range" min={range.min} max={range.max} value={value}
        disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <div className="form-text">{hint}</div>
    </div>
  );
}

function Progress({ label, have, need }: { label: string; have: number; need: number }): React.ReactElement {
  const pct = Math.min(100, Math.round((have / Math.max(1, need)) * 100));
  return (
    <div className="mb-2">
      <div className="d-flex justify-content-between small"><span>{label}</span><span className="fw-medium">{have} of {need}</span></div>
      <div className="progress" style={{ height: 6 }} role="progressbar" aria-label={label} aria-valuenow={have} aria-valuemin={0} aria-valuemax={need}>
        <div className={`progress-bar ${pct >= 100 ? 'bg-success' : ''}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function MayaAutoApprovePanel(): React.ReactElement {
  const [status, setStatus] = useState<AutoApproveStatus | null>(null);
  const [draft, setDraft] = useState<AutoApproveUpdate>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await getAutoApprove();
      setStatus(s);
      setDraft({});
      setError(null);
    } catch (e) {
      setError(autoApproveErrorMessage(e, 'Could not read auto-approval.'));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useScrollToHash(MAYA_AUTO_APPROVE_ANCHOR, status !== null || error !== null);

  const save = async (update: AutoApproveUpdate, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await updateAutoApprove(update);
      setNotice(done);
      await load();
    } catch (e) {
      setError(autoApproveErrorMessage(e, 'Nothing was changed.'));
    } finally {
      setBusy(false);
    }
  };

  const flag = async (id: string) => {
    if (!window.confirm('Flag this message? Auto-approval switches off until you turn it back on.')) return;
    setBusy(true);
    try {
      await flagAutoSent(id);
      setNotice('Flagged. Auto-approval is off.');
      await load();
    } catch (e) {
      setError(autoApproveErrorMessage(e, 'Could not flag it.'));
    } finally {
      setBusy(false);
    }
  };

  if (!status) {
    return (
      <div id={MAYA_AUTO_APPROVE_ANCHOR} style={anchorStyle}>
        <SectionCard title="Explorer auto-approval" icon="robot-2-line" className="mt-4">
          {error ? <div className="alert alert-danger mb-0" role="alert">{error}</div> : <p className="text-muted mb-0">Reading auto-approval...</p>}
        </SectionCard>
      </div>
    );
  }

  const s = status.settings;
  const v = { ...s, ...draft };
  // JSON, because the days are an array and a fresh array is never === the saved one.
  const dirty = Object.keys(draft).some((k) => JSON.stringify((draft as Record<string, unknown>)[k]) !== JSON.stringify((s as unknown as Record<string, unknown>)[k]));
  const lockedOn = !s.enabled && status.locked_reason !== null;

  const toggle = () => {
    if (s.enabled) { void save({ enabled: false }, 'Auto-approval is off. Nothing more will send without a click.'); return; }
    const ok = window.confirm(`Turn on auto-approval? Up to ${v.dailyCap} Explorer emails a day will send without a click, each one only if it passes every rule${v.copyToReviewer ? `, with a copy to ${v.copyTo}` : ''}.`);
    if (ok) void save({ ...draft, enabled: true }, 'Auto-approval is on. The next tick runs within 5 minutes.');
  };

  return (
    <div id={MAYA_AUTO_APPROVE_ANCHOR} style={anchorStyle}>
    <SectionCard
      title="Explorer auto-approval"
      icon="robot-2-line"
      className="mt-4"
      subtitle="Lets Explorer Growth email send without a click, one at a time, only when every rule passes."
      actions={s.enabled ? <StatusBadge label="on" tone="success" /> : s.tripped ? <StatusBadge label="switched off by a tripwire" tone="danger" /> : lockedOn ? <StatusBadge label="locked" tone="warning" /> : <StatusBadge label="off" tone="neutral" />}
    >
      {error && <div className="alert alert-danger small" role="alert">{error}</div>}
      {notice && <div className="alert alert-success small" role="status">{notice}</div>}

      {s.tripped && !s.enabled && (
        <div className="alert alert-danger small" role="alert">
          Switched off {when(s.tripped.at)} because {TRIP_TEXT[s.tripped.reason] ?? s.tripped.reason} ({s.tripped.detail}). It stays off until you turn it back on.
        </div>
      )}

      {lockedOn && (
        <div className="border rounded p-3 mb-3 bg-light">
          <div className="small fw-medium mb-2">{status.locked_reason}</div>
          <Progress label="Decisions" have={status.standing.decisions} need={status.standing.floor.decisions} />
          <Progress label="Rejections" have={status.standing.rejections} need={status.standing.floor.rejections} />
        </div>
      )}

      <div className="d-flex align-items-center gap-3 mb-3">
        <div className="form-check form-switch mb-0">
          <input
            id="maya-auto-approve-switch" className="form-check-input" type="checkbox" role="switch"
            checked={s.enabled} disabled={busy || lockedOn} onChange={toggle}
          />
          <label className="form-check-label fw-medium" htmlFor="maya-auto-approve-switch">
            {s.enabled ? 'On: sending by itself under the rules' : 'Off: every message waits for a click'}
          </label>
        </div>
        <span className="small text-muted ms-auto">Sent automatically today: <strong>{status.auto_sent_today}</strong> of {s.dailyCap}</span>
      </div>

      <div className="row g-3">
        <div className="col-md-4">
          <label className="form-label small fw-medium" htmlFor="maya-auto-cap">Daily cap: {v.dailyCap}</label>
          <input id="maya-auto-cap" type="range" className="form-range" min={status.limits.dailyCap.min} max={status.limits.dailyCap.max}
            value={v.dailyCap} disabled={busy} onChange={(e) => setDraft({ ...draft, dailyCap: Number(e.target.value) })} />
          <div className="form-text">Most automatic sends in one Central day.</div>
        </div>
        <div className="col-md-4">
          <label className="form-label small fw-medium" htmlFor="maya-auto-age">Max message age: {v.maxAgeHours} hours</label>
          <input id="maya-auto-age" type="range" className="form-range" min={status.limits.maxAgeHours.min} max={status.limits.maxAgeHours.max}
            value={v.maxAgeHours} disabled={busy} onChange={(e) => setDraft({ ...draft, maxAgeHours: Number(e.target.value) })} />
          <div className="form-text">Older messages wait for you. Fresher messages name fewer stale dates.</div>
        </div>
        <div className="col-md-4">
          <label className="form-label small fw-medium" htmlFor="maya-auto-score">Minimum confidence: {v.minScore === 0 ? 'none' : `${v.minScore}%`}</label>
          <input id="maya-auto-score" type="range" className="form-range" min={status.limits.minScore.min} max={status.limits.minScore.max}
            value={v.minScore} disabled={busy} onChange={(e) => setDraft({ ...draft, minScore: Number(e.target.value) })} />
          <div className="form-text">Scores today run about 31% to 53%, so anything above 50 will stop almost everything.</div>
        </div>
      </div>

      {status.limits.minGapMinutes && status.limits.perPersonDays && status.limits.windowStartHour && status.limits.windowEndHour && (
        <>
          <h6 className="small fw-medium text-muted mt-3 mb-2">Pacing: these can only be made stricter than the agreed rules</h6>
          <div className="row g-3">
            <Dial id="maya-auto-gap" label={`Gap between sends: ${v.minGapMinutes} min`} hint="Never under 5 minutes."
              value={v.minGapMinutes} range={status.limits.minGapMinutes} disabled={busy}
              onChange={(n) => setDraft({ ...draft, minGapMinutes: n })} />
            <Dial id="maya-auto-person" label={`Same person at most every ${v.perPersonDays} days`} hint="Never under 3 days. Replies to people who wrote in are never auto-sent."
              value={v.perPersonDays} range={status.limits.perPersonDays} disabled={busy}
              onChange={(n) => setDraft({ ...draft, perPersonDays: n })} />
            <Dial id="maya-auto-start" label={`Window opens: ${hourLabel(v.windowStartHour)}`} hint="Central. Never before 8 AM."
              value={v.windowStartHour} range={status.limits.windowStartHour} disabled={busy}
              onChange={(n) => setDraft({ ...draft, windowStartHour: n, windowEndHour: Math.max(v.windowEndHour, n + 1) })} />
            <Dial id="maya-auto-end" label={`Window closes: ${hourLabel(v.windowEndHour)}`} hint="Central. Never after 7 PM."
              value={v.windowEndHour} range={status.limits.windowEndHour} disabled={busy}
              onChange={(n) => setDraft({ ...draft, windowEndHour: n, windowStartHour: Math.min(v.windowStartHour, n - 1) })} />
          </div>
        </>
      )}

      {status.limits.checkEveryMinutes && v.activeDays && v.checkEveryMinutes !== undefined && v.spreadEvenly !== undefined && (
        <MayaAutoApproveSchedule
          activeDays={v.activeDays} checkEveryMinutes={v.checkEveryMinutes} spreadEvenly={v.spreadEvenly}
          range={status.limits.checkEveryMinutes} plan={status.planned_send_times} dirty={dirty} busy={busy}
          onChange={(u) => setDraft({ ...draft, ...u })} />
      )}

      <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
        <div className="form-check mb-0">
          <input id="maya-auto-copy" className="form-check-input" type="checkbox" checked={v.copyToReviewer} disabled={busy}
            onChange={(e) => setDraft({ ...draft, copyToReviewer: e.target.checked })} />
          <label className="form-check-label small" htmlFor="maya-auto-copy">Send me</label>
        </div>
        <select aria-label="Copy mode" className="form-select form-select-sm" style={{ maxWidth: 260 }} value={v.copyMode ?? 'each'}
          disabled={busy || !v.copyToReviewer} onChange={(e) => setDraft({ ...draft, copyMode: e.target.value as 'each' | 'digest' })}>
          <option value="each">a copy of every automatic email</option>
          <option value="digest">one daily digest (totals and 10 samples)</option>
        </select>
        <span className="small">to</span>
        <input aria-label="Copy address" type="email" className="form-control form-control-sm" style={{ maxWidth: 260 }}
          value={v.copyTo} disabled={busy || !v.copyToReviewer} onChange={(e) => setDraft({ ...draft, copyTo: e.target.value })} />
        <button type="button" className="btn btn-primary btn-sm ms-auto" disabled={busy || !dirty}
          onClick={() => void save(draft, 'Saved.')}>Save dials</button>
        {dirty && <button type="button" className="btn btn-link btn-sm" disabled={busy} onClick={() => setDraft({})}>Undo</button>}
      </div>
      <div className="form-text">Anyone can make it stricter or switch it off. Only Ali can make it looser.</div>

      <details className="mt-3">
        <summary className="small fw-medium">Every rule a message must pass</summary>
        <ul className="small mt-2 mb-0">{RULES.map((r) => <li key={r}>{r}</li>)}</ul>
      </details>

      <h6 className="mt-4 mb-2">Recent automatic sends</h6>
      {status.recent.length === 0 ? (
        <p className="small text-muted mb-0">None yet.</p>
      ) : (
        <div className="list-group list-group-flush">
          {status.recent.map((r) => (
            <div className="list-group-item px-0 d-flex align-items-center gap-2" key={r.id}>
              <div className="flex-grow-1">
                <div className="small fw-medium">{r.subject || '(no subject)'}</div>
                <div className="small text-muted">{r.recipient_ref} · {r.status} · {r.decided_at ? when(r.decided_at) : ''}</div>
              </div>
              <button type="button" className="btn btn-outline-danger btn-sm" disabled={busy} onClick={() => void flag(r.id)}>Flag</button>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
    </div>
  );
}
