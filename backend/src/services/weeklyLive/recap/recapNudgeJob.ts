import { randomUUID } from 'crypto';
import { guardedSendMail, resolveEmailRecipient } from '../../emailService';
import { centralDate } from '../buzzWatch/buzzWatchRules';
import { RECAP_FROM } from './recapSendService';
import { dueClasses, nudgeEmail, skipReason, type SkipReason, type UnsentClass } from './recapNudgeRules';
import * as store from './recapNudgeStore';

/**
 * The recap nudge (WL1.4, Ali 2026-12-10). Once a night: find every class whose guests never got a
 * recap, send Ali one email listing them, and record that it was said so it is not said again
 * tomorrow. See recapNudgeRules.ts for why a class is on the list and when it drops off.
 *
 * Failure modes, handled:
 *  - Nothing is due: no email at all. A quiet night is silence, not an all clear message.
 *  - A second run the same day: every claim is already taken, so nothing is claimed and nothing is
 *    sent. Safe against a restart, a double tick, or a manual rerun.
 *  - The email throws: every claim taken this run is given back, so tomorrow's run says the same
 *    thing again rather than swallowing it.
 *  - The database throws while listing: the run ends with ran=false and an error_class in the log.
 *    Nothing is claimed, so nothing is lost.
 * Not handled: a recap sent through some path that never writes weekly_live_recap_sends would still
 * read as unsent here. No such path exists today; recapSendService is the only sender.
 *
 * Kill switch: WEEKLY_LIVE_RECAP_NUDGE_ENABLED must be "true", or the run does nothing at all.
 * Admin > Agents can also pause the WeeklyLiveRecapNudge job.
 */
export const enabled = (): boolean => process.env.WEEKLY_LIVE_RECAP_NUDGE_ENABLED === 'true';
const nudgeTo = (): string => process.env.WEEKLY_LIVE_ALERT_TO || 'ali@colaberry.com';
const appUrl = (): string => (process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, '');

export const studioUrl = (sessionId: string): string => `${appUrl()}/admin/live/studio/${sessionId}`;

export interface RunSummary {
  ran: boolean;
  reason?: string;
  date: string;
  /** Classes that had no recap delivered, before the chase rules were applied. */
  unsent: number;
  /** Classes named in this run's email. */
  chased: number;
  peopleWaiting: number;
  emailed: boolean;
  skipped: Array<{ sessionId: string; reason: SkipReason }>;
}

interface Deps {
  list: (today: string) => Promise<UnsentClass[]>;
  claim: (sessionIds: string[], today: string) => Promise<string[]>;
  release: (sessionIds: string[], today: string) => Promise<void>;
  send: (to: string, subject: string, html: string, text: string) => Promise<void>;
  now: Date;
  isEnabled: () => boolean;
  url: (sessionId: string) => string;
}

async function sendNudge(to: string, subject: string, html: string, text: string): Promise<void> {
  const r = await resolveEmailRecipient(to, subject);
  await guardedSendMail({ from: RECAP_FROM, to: r.to, subject: r.subject, html, text }, 'staff');
}

const log = (level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown>) =>
  (level === 'info' ? console.log : console.error)(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'backend', event: `weekly_live.recap_nudge.${event}`, ...fields,
  }));

export async function runRecapNudge(partial: Partial<Deps> = {}): Promise<RunSummary> {
  const deps: Deps = {
    list: store.unsentClasses,
    claim: store.claimNudges,
    release: store.releaseNudges,
    send: sendNudge,
    now: new Date(),
    isEnabled: enabled,
    url: studioUrl,
    ...partial,
  };
  const date = centralDate(deps.now);
  const correlation_id = randomUUID();
  const started = Date.now();
  const empty: RunSummary = { ran: false, date, unsent: 0, chased: 0, peopleWaiting: 0, emailed: false, skipped: [] };

  if (!deps.isEnabled()) {
    log('info', 'skipped', { correlation_id, outcome: 'success', context: { reason: 'WEEKLY_LIVE_RECAP_NUDGE_ENABLED is not true' } });
    return { ...empty, reason: 'disabled' };
  }

  let unsent: UnsentClass[];
  try {
    unsent = await deps.list(date);
  } catch (e) {
    const error_class = e instanceof Error ? e.name : 'Unknown';
    log('error', 'list_failed', { correlation_id, outcome: 'failure', error_class });
    return { ...empty, reason: 'list_failed' };
  }

  const skipped = unsent
    .map((c) => ({ sessionId: c.sessionId, reason: skipReason(c, date) }))
    .filter((x): x is { sessionId: string; reason: SkipReason } => x.reason !== null);
  const due = dueClasses(unsent, date);

  if (due.length === 0) {
    log('info', 'run', {
      correlation_id, duration_ms: Date.now() - started, outcome: 'success',
      context: { date, unsent: unsent.length, chased: 0, emailed: false, skipped: skipped.map((s) => s.reason) },
    });
    return { ...empty, ran: true, unsent: unsent.length, skipped };
  }

  // Claim first: whoever takes the row owns today's email. A rerun claims nothing and sends nothing.
  const claimed = await deps.claim(due.map((c) => c.sessionId), date);
  if (claimed.length === 0) {
    log('info', 'already_sent', { correlation_id, outcome: 'success', context: { date, unsent: unsent.length, due: due.length } });
    return { ...empty, ran: true, unsent: unsent.length, skipped };
  }

  // Mail only what this run actually claimed, so a partially claimed night never names a class twice.
  const claimedSet = new Set(claimed);
  const mailing = due.filter((c) => claimedSet.has(c.sessionId));
  const { subject, html, text } = nudgeEmail(mailing, date, deps.url);
  try {
    await deps.send(nudgeTo(), subject, html, text);
  } catch (e) {
    await deps.release(claimed, date).catch((releaseErr: unknown) => log('error', 'release_failed', {
      correlation_id, outcome: 'failure', error_class: releaseErr instanceof Error ? releaseErr.name : 'Unknown',
    }));
    const error_class = e instanceof Error ? e.name : 'Unknown';
    log('error', 'email_failed', { correlation_id, outcome: 'failure', error_class, context: { date, due: mailing.length } });
    return { ...empty, ran: true, reason: 'email_failed', unsent: unsent.length, skipped };
  }

  const peopleWaiting = mailing.reduce((n, c) => n + c.attendees, 0);
  log('info', 'run', {
    correlation_id, duration_ms: Date.now() - started, outcome: 'success',
    context: { date, unsent: unsent.length, chased: mailing.length, peopleWaiting, emailed: true, skipped: skipped.map((s) => s.reason) },
  });
  return { ran: true, date, unsent: unsent.length, chased: mailing.length, peopleWaiting, emailed: true, skipped };
}
