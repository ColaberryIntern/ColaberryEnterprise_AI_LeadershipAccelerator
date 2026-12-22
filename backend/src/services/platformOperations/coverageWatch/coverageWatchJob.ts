import { randomUUID } from 'crypto';
import { getFleetPanels } from '../fleetService';
import type { FleetPanels } from '../fleetTypes';
import { addDays, centralDate, diffSince, renderWeeklyEmail, toSnapshotItems } from './coverageWatchRules';
import * as store from './coverageWatchStore';
import type { CoverageNewSince } from './coverageWatchTypes';

/**
 * The coverage watch (board request 3c247412, Basecamp 10624044500, Ali approved 2026-12-21).
 *
 * Two jobs and one read:
 *  - runDailyCoverageSnapshot: once a day, record which timers are watched by nothing and which registry
 *    jobs are silent past their schedule, exactly as the Fleet tab computes them. Read only: nothing is
 *    enabled, disabled or re-run.
 *  - runWeeklyCoverageEmail: Monday morning, email Kes what changed in the last seven days. It goes out
 *    even when nothing changed, so a missing email shows this job has stopped.
 *  - getCoverageNewSince: the Fleet tab's "New since last look" panel.
 *
 * Failure modes, handled:
 *  - The Fleet read fails: the snapshot throws, instrumentCronJob records the failure, nothing is written,
 *    and tomorrow's run records tomorrow. The missed day reads "on or before" in first-seen dates.
 *  - Three scheduler instances fire at once: the snapshot's primary key keeps one day's rows, and the
 *    weekly claim row lets exactly one instance send.
 *  - The email send fails: the claim is released and the error rethrown, so a rerun the same day can send.
 *  - Monday's snapshot has not run yet: the email job takes it first, so the email is never a day stale.
 * Not handled: a send that succeeds at the mail server but times out here is not retried (no duplicate).
 *
 * Kill switches: FLEET_COVERAGE_WEEKLY_ENABLED=false stops the email (the snapshot keeps running), and
 * Admin > Agents can pause either job by its registry name with no deploy.
 */
export const weeklyEnabled = (env: NodeJS.ProcessEnv = process.env) => env.FLEET_COVERAGE_WEEKLY_ENABLED !== 'false';
export const weeklyRecipient = (env: NodeJS.ProcessEnv = process.env) => env.FLEET_COVERAGE_WEEKLY_TO || 'kes@colaberry.com';

/** How far back the panel may look. The history read stays bounded on a page opened when things are unwell. */
export const MAX_LOOKBACK_DAYS = 400;

const log = (level: 'info' | 'error', event: string, fields: Record<string, unknown>) =>
  (level === 'info' ? console.log : console.error)(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'platform-operations', event: `coverage_watch.${event}`, ...fields,
  }));

interface SnapshotDeps { now: Date; readPanels: () => Promise<FleetPanels> }

export interface SnapshotResult { date: string; written: boolean; items: number }

export async function runDailyCoverageSnapshot(partial: Partial<SnapshotDeps> = {}): Promise<SnapshotResult> {
  const deps: SnapshotDeps = { now: new Date(), readPanels: () => getFleetPanels(), ...partial };
  const correlation_id = randomUUID();
  const started = Date.now();
  const date = centralDate(deps.now);
  const { items, totals } = toSnapshotItems(await deps.readPanels());
  const written = await store.writeSnapshot(date, items, totals);
  log('info', 'snapshot', { correlation_id, outcome: 'success', duration_ms: Date.now() - started, context: { date, written, items: items.length, ...totals } });
  return { date, written, items: items.length };
}

export async function getCoverageNewSince(since: string): Promise<CoverageNewSince> {
  const { rows, totalsByDate } = await store.readHistory(since);
  return diffSince(rows, since, totalsByDate);
}

interface WeeklyDeps {
  now: Date;
  env: NodeJS.ProcessEnv;
  send: (to: string, subject: string, text: string) => Promise<void>;
  snapshot: (now: Date) => Promise<SnapshotResult>;
}

export interface WeeklyResult { ran: boolean; reason?: string; to?: string; subject?: string }

async function sendCoverageEmail(to: string, subject: string, text: string): Promise<void> {
  const { guardedSendMail, resolveDeliveryAddress, emailHeaders } = await import('../../emailService');
  const { env } = await import('../../../config/env');
  await guardedSendMail({
    from: `"Cory - AI Operations" <${env.emailFrom}>`,
    to: await resolveDeliveryAddress(to),
    subject,
    text,
    headers: emailHeaders('fleet-coverage-weekly'),
  }, 'staff');
}

export async function runWeeklyCoverageEmail(partial: Partial<WeeklyDeps> = {}): Promise<WeeklyResult> {
  const deps: WeeklyDeps = {
    now: new Date(), env: process.env, send: sendCoverageEmail,
    snapshot: (now) => runDailyCoverageSnapshot({ now }), ...partial,
  };
  const correlation_id = randomUUID();
  if (!weeklyEnabled(deps.env)) {
    log('info', 'weekly_skipped', { correlation_id, outcome: 'success', context: { reason: 'FLEET_COVERAGE_WEEKLY_ENABLED is false' } });
    return { ran: false, reason: 'disabled' };
  }
  const today = centralDate(deps.now);
  if (!(await store.hasSnapshot(today))) await deps.snapshot(deps.now);

  const to = weeklyRecipient(deps.env);
  if (!(await store.claimWeeklySend(today, to))) {
    log('info', 'weekly_skipped', { correlation_id, outcome: 'success', context: { reason: 'already sent this week', week_of: today } });
    return { ran: false, reason: 'already sent' };
  }

  const { env } = await import('../../../config/env');
  const diff = await getCoverageNewSince(addDays(today, -7));
  const { subject, text } = renderWeeklyEmail(diff, `${env.frontendUrl}/admin/system/operations`);
  try {
    await deps.send(to, subject, text);
  } catch (err) {
    await store.releaseWeeklySend(today);
    log('error', 'weekly_send_failed', { correlation_id, outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown', context: { week_of: today } });
    throw err;
  }
  log('info', 'weekly_sent', {
    correlation_id, outcome: 'success',
    context: { week_of: today, new_unwatched: diff.new_unwatched.length, new_silent: diff.new_silent.length, recovered: diff.recovered.length },
  });
  return { ran: true, to, subject };
}
