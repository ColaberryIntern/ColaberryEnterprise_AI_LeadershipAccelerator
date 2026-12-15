import { randomUUID } from 'crypto';
import { guardedSendMail, resolveEmailRecipient } from '../../emailService';
import { RECAP_FROM } from '../recap/recapSendService';
import { runBuzzCheck, type BuzzRequest, type BuzzResult } from '../shorts/buzzCheck';
import { centralDate, changeOf, dropAlert, isDue, type Change, type Watch } from './buzzWatchRules';
import * as store from './buzzWatchStore';

/**
 * The nightly buzz watch (WL9.2). For every watch whose Short has not posted yet, re-run the buzz check
 * once, keep the result, and email Ali once if a pass has turned into a fail.
 *
 * Failure modes, handled:
 *  - YouTube over quota, key missing or rejecting (a 403 or NotConfigured): stop the run, keep every
 *    watch's last result, log "quota". Tomorrow's run tries again. Nothing loops.
 *  - YouTube down or a bad reply for one watch: keep that watch's last result, log its error_class,
 *    go on to the next. It is still due tomorrow.
 *  - The alert email fails: give the alert claim back and do NOT store tonight's result, so the next
 *    run sees the same pass-to-fail change and tries the email again.
 *  - Two runs in one night: the second finds nothing due (last_checked_on is today) and sends nothing.
 * Not handled: a watch added after tonight's run waits for tomorrow's (or a manual --once run).
 *
 * Kill switch: WEEKLY_LIVE_BUZZ_WATCH_ENABLED must be "true", or the run does nothing at all. Admin >
 * Agents can also pause the WeeklyLiveBuzzWatch job.
 */
export const enabled = () => process.env.WEEKLY_LIVE_BUZZ_WATCH_ENABLED === 'true';
const alertTo = () => process.env.WEEKLY_LIVE_ALERT_TO || 'ali@colaberry.com';

export interface WatchOutcome { id: string; slot: string; topic: string; outcome: Change | 'already_checked' | 'youtube_failed' | 'alert_failed'; pass?: boolean; alerted?: boolean; error_class?: string }
export interface RunSummary { ran: boolean; reason?: string; date: string; checked: number; stoppedForQuota: boolean; outcomes: WatchOutcome[] }

interface Deps {
  check: (req: BuzzRequest) => Promise<BuzzResult>;
  send: (to: string, subject: string, html: string) => Promise<void>;
  now: Date;
  isEnabled: () => boolean;
}

async function sendAlert(to: string, subject: string, html: string): Promise<void> {
  const r = await resolveEmailRecipient(to, subject);
  await guardedSendMail({ from: RECAP_FROM, to: r.to, subject: r.subject, html, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }, 'staff');
}

const isQuota = (e: unknown) => {
  const x = e as { status?: number; name?: string; message?: string };
  return x?.status === 403 || x?.name === 'NotConfigured' || /quota/i.test(String(x?.message || ''));
};
const log = (level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown>) =>
  (level === 'info' ? console.log : console.error)(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event: `weekly_live.buzz_watch.${event}`, ...fields }));

export async function runBuzzWatch(partial: Partial<Deps> = {}): Promise<RunSummary> {
  const deps: Deps = { check: (req) => runBuzzCheck(req), send: sendAlert, now: new Date(), isEnabled: enabled, ...partial };
  const date = centralDate(deps.now);
  const correlation_id = randomUUID();
  const started = Date.now();
  if (!deps.isEnabled()) {
    log('info', 'skipped', { correlation_id, outcome: 'success', context: { reason: 'WEEKLY_LIVE_BUZZ_WATCH_ENABLED is not true' } });
    return { ran: false, reason: 'disabled', date, checked: 0, stoppedForQuota: false, outcomes: [] };
  }
  const outcomes: WatchOutcome[] = [];
  let stoppedForQuota = false;
  // isDue again here, on top of the SQL filter: a row already checked tonight or past its post date is never re-checked.
  for (const w of (await store.dueWatches(date)).filter((x) => isDue(x, date))) {
    const base = { id: w.id, slot: w.slot, topic: w.topic };
    let r: BuzzResult;
    try {
      r = await deps.check({ topic: w.topic, names: w.names, likeOursQueries: w.queries });
    } catch (e) {
      const error_class = e instanceof Error ? e.name : 'Unknown';
      outcomes.push({ ...base, outcome: 'youtube_failed', error_class });
      if (isQuota(e)) { stoppedForQuota = true; log('warn', 'quota', { correlation_id, outcome: 'partial', error_class, context: { watch: w.id } }); break; }
      log('error', 'check_failed', { correlation_id, outcome: 'failure', error_class, context: { watch: w.id } });
      continue;
    }
    const change = changeOf(w.last_pass, r.pass);
    let alerted = false;
    if (change === 'dropped' && await store.claimAlert(w.id, date)) {
      const { subject, html } = dropAlert(w as Watch, r);
      try {
        await deps.send(alertTo(), subject, html);
        alerted = true;
      } catch (e) {
        await store.releaseAlert(w.id, date);
        outcomes.push({ ...base, outcome: 'alert_failed', pass: r.pass, error_class: e instanceof Error ? e.name : 'Unknown' });
        log('error', 'alert_failed', { correlation_id, outcome: 'failure', error_class: e instanceof Error ? e.name : 'Unknown', context: { watch: w.id } });
        continue;
      }
    }
    const stored = await store.saveResult(w.id, date, r);
    outcomes.push({ ...base, outcome: stored ? change : 'already_checked', pass: r.pass, alerted });
  }
  const summary: RunSummary = { ran: true, date, checked: outcomes.filter((o) => o.pass !== undefined).length, stoppedForQuota, outcomes };
  log('info', 'run', { correlation_id, duration_ms: Date.now() - started, outcome: stoppedForQuota ? 'partial' : 'success', context: { date, checked: summary.checked, outcomes: outcomes.map((o) => o.outcome) } });
  return summary;
}
