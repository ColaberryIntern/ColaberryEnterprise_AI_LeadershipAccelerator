/**
 * The alerts engine (AO5.1). Runs every trigger once, deterministically, and records:
 *   - one alert per (trigger, subject, Central day), inserted with ignoreDuplicates on the unique index, so running the
 *     evaluators twice in a day creates nothing new (idempotent; the first reason of the day stands);
 *   - one run row per (trigger, Central day), upserted: ok with the count, suppressed, or needs_system.
 *
 * Before a trigger's evaluator runs, every system it needs is checked:
 *   not connected (a fixture) -> outcome needs_system, "needs <System>", nothing evaluated, no alert;
 *   last health check down    -> outcome suppressed, "<System> did not answer", no alert (never guess from half the data);
 * and if the evaluator itself throws (a source failed mid-read) the trigger is suppressed with that error class.
 * Every alert lists the systems checked for it.
 *
 * Failure modes: a database write failing throws to the caller (the scheduler logs it and the next run retries the
 * whole day, which is safe because every write is idempotent). Not handled: an evaluator that returns wrong data.
 */
import AdmissionsOpsAlert, { type SystemChecked } from '../../../models/AdmissionsOpsAlert';
import AdmissionsOpsAlertRun, { type RunOutcome } from '../../../models/AdmissionsOpsAlertRun';
import { checkNow, readSystems } from '../sources/freshnessService';
import { SourceError, type SystemId } from '../sources/sourceTypes';
import type { TriggerDef } from './triggerTypes';
import { DEFAULT_THRESHOLDS, readThresholds, type Thresholds } from './thresholds';

/** The Central (America/Chicago) calendar day, YYYY-MM-DD: the day an alert belongs to. */
export function centralDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export interface TriggerRunResult { trigger: string; outcome: RunOutcome; detail: string | null; alerts_found: number; alerts_new: number }

type SystemView = { id: SystemId; name: string; connection: 'live' | 'fixture'; status: string };

/** What the systems a trigger needs say right now: the first not-connected one, else the first down one, else none. */
export function gate(needs: SystemId[], systems: SystemView[]): { outcome: 'needs_system' | 'suppressed'; detail: string; checked: SystemChecked[] } | { outcome: 'ok'; checked: SystemChecked[] } {
  const views = needs.map((id) => systems.find((s) => s.id === id) ?? { id, name: id, connection: 'fixture' as const, status: 'not_connected' });
  const checked: SystemChecked[] = views.map((v) => ({ system: v.id, state: v.connection !== 'live' ? 'not_connected' : v.status === 'down' ? 'down' : v.status === 'stale' ? 'stale' : 'ok' }));
  const missing = views.filter((v) => v.connection !== 'live');
  if (missing.length) return { outcome: 'needs_system', detail: `needs ${missing.map((m) => m.name).join(' and ')}`, checked };
  const down = views.filter((v) => v.status === 'down');
  if (down.length) return { outcome: 'suppressed', detail: `${down.map((d) => d.name).join(' and ')} did not answer, so this was not checked`, checked };
  return { outcome: 'ok', checked };
}

async function recordRun(trigger: string, day: string, outcome: RunOutcome, detail: string | null, checked: SystemChecked[], found: number, now: Date): Promise<void> {
  await AdmissionsOpsAlertRun.upsert({ trigger, run_day: day, outcome, detail, systems_checked: checked, alerts_found: found, ran_at: now });
}

export async function runTrigger(def: TriggerDef, systems: SystemView[], now: Date, t: Thresholds = DEFAULT_THRESHOLDS): Promise<TriggerRunResult> {
  const day = centralDay(now);
  const gated = gate(def.needs, systems);
  const g = gated.outcome === 'ok' && def.unavailable ? { outcome: 'needs_system' as const, detail: def.unavailable, checked: gated.checked } : gated;
  if (g.outcome !== 'ok') {
    await recordRun(def.id, day, g.outcome, g.detail, g.checked, 0, now);
    return { trigger: def.id, outcome: g.outcome, detail: g.detail, alerts_found: 0, alerts_new: 0 };
  }
  let found;
  try {
    found = await def.evaluate(now, t);
  } catch (err) {
    const cls = err instanceof SourceError ? err.error_class : 'UpstreamUnavailable';
    const sys = err instanceof SourceError ? systems.find((s) => s.id === err.system)?.name ?? err.system : 'a source';
    const detail = `${sys} failed (${cls}), so this was not checked`;
    console.warn(JSON.stringify({ timestamp: now.toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_trigger_suppressed', outcome: 'failure', error_class: cls, context: { trigger: def.id } }));
    await recordRun(def.id, day, 'suppressed', detail, g.checked, 0, now);
    return { trigger: def.id, outcome: 'suppressed', detail, alerts_found: 0, alerts_new: 0 };
  }
  const rows = found.map((c) => ({ trigger: def.id, section: def.section, subject_kind: c.subject_kind, subject_ref: c.subject_ref.slice(0, 128),
    subject_label: c.subject_label.slice(0, 200), alert_day: day, reason: c.reason, systems_checked: g.checked }));
  const before = rows.length ? await AdmissionsOpsAlert.count({ where: { trigger: def.id, alert_day: day } }) : 0;
  if (rows.length) await AdmissionsOpsAlert.bulkCreate(rows, { ignoreDuplicates: true });
  const after = rows.length ? await AdmissionsOpsAlert.count({ where: { trigger: def.id, alert_day: day } }) : 0;
  await recordRun(def.id, day, 'ok', null, g.checked, rows.length, now);
  return { trigger: def.id, outcome: 'ok', detail: null, alerts_found: rows.length, alerts_new: after - before };
}

/** Every trigger, one after another (they share the source rate limits). One trigger failing never stops the rest. */
export async function runAllTriggers(defs: TriggerDef[], now: Date = new Date()): Promise<TriggerRunResult[]> {
  // Check the sources first and wait for it, so each alert is stamped with what was true when it ran (stamping the
  // stored state raced the background check and labeled fresh systems stale; production 2026-11-29). If the check
  // itself fails, fall back to the stored state and say so.
  const fresh = await checkNow().catch((err: unknown) => {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_alerts_source_check_failed', outcome: 'failure',
      error_class: (err as { name?: string })?.name ?? 'UpstreamUnavailable', context: { fallback: 'stored_state' } }));
    return readSystems(now);
  });
  const systems = fresh.map(({ id, name, connection, status }) => ({ id, name, connection, status }));
  const out: TriggerRunResult[] = [];
  const t = await readThresholds();
  for (const def of defs) out.push(await runTrigger(def, systems, now, t));
  return out;
}
