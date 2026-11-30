/**
 * The scheduled job (AO8.3): every 15 minutes from 05:00 to 11:45 Central, store each recipient's morning briefing once
 * its time has come. Registered in aiOpsScheduler.ts's DYNAMIC_SCHEDULE_REGISTRY as AdmissionsOpsBriefing with its seed
 * row in agentRegistrySeed.ts. It reads the open alerts and writes only admissions_ops_briefings, keyed (day,
 * recipient): a re-run stores nothing twice. It sends nothing (M0 Q12 A: in-app only). A failure is logged with its
 * class and rethrown so instrumentCronJob counts it; the next quarter hour retries.
 */
import { randomUUID } from 'crypto';
import { generateBriefings } from './briefingService';

export async function runAdmissionsOpsBriefing(now: Date = new Date()) {
  const correlationId = randomUUID();
  const started = Date.now();
  try {
    const r = await generateBriefings(now);
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'admissions_ops_briefing_run',
      correlation_id: correlationId, duration_ms: Date.now() - started, outcome: 'success', context: r }));
    return r;
  } catch (err) {
    const e = err as { name?: string; message?: string };
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'admissions_ops_briefing_run',
      correlation_id: correlationId, duration_ms: Date.now() - started, outcome: 'failure', error_class: e?.name ?? 'DatabaseError',
      context: { message: String(e?.message ?? '').slice(0, 200) } }));
    throw err;
  }
}
