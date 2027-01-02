import { env } from '../../config/env';
import { logConnect } from '../synapseConnect/connectLog';
import type { Progress } from './flyerJobService';
import type { JobRow } from './flyerJobTypes';

/**
 * The one email Ali gets when a flyer job is finished (FJ2): "ready for payment" when every card was placed, or
 * "finished, N not placed" when some were refused or skipped, so a job with a refusal does not end in silence.
 * Nothing is paid here: the email says to approve the hours in TaskRabbit, then mark the job paid.
 *
 * Sent at most once per job: the email_send_ledger claim (sendOnce) is keyed on recipient, subject and job id, so a
 * repeated save cannot send a second one. If sending fails it is tried once more after RETRY_MS, then logged as
 * flyer_ready_alert_failed; the jobs page shows "Ready for payment" either way, and a later repeat of any save tries
 * again. Never throws: the tasker's answer has already gone out. Not handled: a crash between the claim and the send
 * leaves the claim in flight, and the page is then the only signal.
 */
export type SendAlert = (msg: { subject: string; html: string; text: string }, jobId: string, correlationId: string) => Promise<'sent' | 'skipped' | 'failed'>;
export interface AlertDeps { send: SendAlert; retryMs?: number }
export const RETRY_MS = 3000;
export const ALERT_TO = 'ali@colaberry.com';

export function alertMessage(job: Pick<JobRow, 'id' | 'name'>, p: Progress, base: string): { subject: string; html: string; text: string } {
  const url = `${base.replace(/\/+$/, '')}/admin/flyer-jobs?job=${job.id}`;
  const all = p.verified === p.total;
  const subject = all ? `Ready for payment: ${job.name}` : `Flyer job finished, ${p.skipped} not placed: ${job.name}`;
  const lines = [
    all ? `All ${p.total} flyers are placed and verified.` : `${p.verified} of ${p.total} flyers are placed and verified. ${p.skipped} were refused or skipped, so check those first.`,
    `Look over the pins and photos: ${url}`,
    'Then approve the hours in TaskRabbit and click Mark paid on that page. Nothing is paid automatically.',
  ];
  const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return { subject, text: lines.join('\n\n'), html: lines.map((l) => `<p>${esc(l).replace(esc(url), `<a href="${esc(url)}">${esc(url)}</a>`)}</p>`).join('') };
}

const defaultSend: SendAlert = async (msg, jobId, correlationId) => {
  const [{ sendOnce }, { sendRawEmail }] = await Promise.all([import('../email/idempotentSend'), import('../emailService')]);
  const r = await sendOnce({ recipient: ALERT_TO, subject: msg.subject, businessEventId: `flyer-job-finished:${jobId}`, correlationId },
    () => sendRawEmail({ to: [ALERT_TO], ...msg, fromName: 'Colaberry Flyer Jobs', tag: 'flyer-job-finished', purpose: 'staff' }));
  return r.outcome;
};

export async function alertWhenResolved(job: JobRow, p: Progress, correlationId: string, deps: AlertDeps = { send: defaultSend }): Promise<void> {
  if (p.total === 0 || p.verified + p.skipped < p.total) return;
  const msg = alertMessage(job, p, env.publicAppUrl);
  let errorClass = 'SendFailed';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const outcome = await deps.send(msg, job.id, correlationId);
      if (outcome !== 'failed') {
        logConnect({ level: 'info', event: 'flyer_ready_alert', correlationId, outcome: 'success', context: { job_id: job.id, result: outcome, attempt } });
        return;
      }
    } catch (err) { errorClass = (err as Error)?.name || 'UnknownError'; }
    if (attempt === 1) await new Promise((r) => { setTimeout(r, deps.retryMs ?? RETRY_MS); });
  }
  logConnect({ level: 'error', event: 'flyer_ready_alert_failed', correlationId, outcome: 'failure', errorClass, context: { job_id: job.id } });
}
