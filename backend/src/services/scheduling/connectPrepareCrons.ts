import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * Synapse Connect's Prepare worker (SC6.2a), registered out of `schedulerService.ts`, which is over the file ceiling,
 * the same way brandContentCrons.ts is.
 *
 * WHAT IT DOES. Every minute: claims up to five contacts Ali asked to prepare and, for each, researches the company,
 * rates the offerings, builds the private card and drafts the follow-up (synapseConnect/connectPrepareWorker.ts).
 * Nothing is sent: the draft waits for Ali's approval.
 *
 * WHY EVERY MINUTE. Ali taps "Prepare their experience" at an event and expects the review within a minute or two.
 * A tick with nothing queued is one indexed UPDATE that matches no row. Overlapping ticks are safe: each run claims
 * its contact with FOR UPDATE SKIP LOCKED (prepareStore.claimNext).
 *
 * SWITCH. Scheduled only while ENABLE_SYNAPSE_CONNECT is 'true' (read at registration, like brand content's flag).
 * Admin > Agents can also pause SynapseConnectPrepare with no deploy. The registry row in
 * agentRegistry/synapseConnectAgents.ts must keep `schedule` byte-identical to the expression below.
 */
export const CONNECT_PREPARE_AGENT = 'SynapseConnectPrepare';
export const CONNECT_PREPARE_SCHEDULE = '* * * * *';

export function registerConnectPrepareCrons(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ENABLE_SYNAPSE_CONNECT !== 'true') {
    console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'synapse_connect_prepare_cron_disabled', outcome: 'success' }));
    return false;
  }
  cron.schedule('* * * * *', () => {
    instrumentCronJob('SynapseConnectPrepare', async () => {
      const { runPrepareTick } = await import('../synapseConnect/connectPrepareWorker');
      await runPrepareTick();
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'synapse_connect_prepare_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
  return true;
}
