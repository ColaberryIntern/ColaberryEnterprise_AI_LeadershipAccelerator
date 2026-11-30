/**
 * The scheduled job (AO5.1): run every alert trigger once and log one structured summary line. Registered in
 * aiOpsScheduler.ts's DYNAMIC_SCHEDULE_REGISTRY as AdmissionsOpsAlerts (hourly at :15, 07:00 to 19:00 Central) with
 * its seed row in agentRegistrySeed.ts. It reads this platform's database and writes only the two admissions_ops alert
 * tables: it sends nothing and changes no student, payment or CRM record. Safe to run any number of times a day (the
 * engine is idempotent per trigger, subject and day). A failure is logged with its class and rethrown so
 * instrumentCronJob counts it; the next hour retries.
 */
import { randomUUID } from 'crypto';
import { runAllTriggers, type TriggerRunResult } from './alertEngine';
import { TRIGGERS } from './triggers';

export async function runAdmissionsOpsAlerts(now: Date = new Date()): Promise<TriggerRunResult[]> {
  const correlationId = randomUUID();
  const started = Date.now();
  try {
    const results = await runAllTriggers(TRIGGERS, now);
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'admissions_ops_alerts_run',
      correlation_id: correlationId, duration_ms: Date.now() - started, outcome: results.some((r) => r.outcome === 'suppressed') ? 'partial' : 'success',
      context: { results: results.map((r) => ({ trigger: r.trigger, outcome: r.outcome, found: r.alerts_found, new: r.alerts_new })) } }));
    return results;
  } catch (err) {
    const e = err as { name?: string; message?: string };
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'admissions_ops_alerts_run',
      correlation_id: correlationId, duration_ms: Date.now() - started, outcome: 'failure', error_class: e?.name ?? 'DatabaseError',
      context: { message: String(e?.message ?? '').slice(0, 200) } }));
    throw err;
  }
}
