import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';
import { whenBrandContentEnabled } from '../brandContent/flag';

/**
 * Brand Content Engine crons (BE1.5), registered out of `schedulerService.ts` (over the file ceiling)
 * the same way govProgressCrons.ts is, and ONLY while BRAND_CONTENT_ENGINE_ENABLED is on: off, nothing
 * is scheduled and one structured `brand_content_engine disabled` line (surface: crons) is logged.
 *
 * BrandLinkedInHealth, daily 8:05 AM Central: emails Ali once per account per day when the brand's
 * LinkedIn access ends within 7 days or needs reconnecting (services/brandContent/linkedInHealthJob.ts).
 * Admin > Agents pauses it with no deploy (registry row in agentRegistry/brandContentAgents.ts, whose
 * `schedule` is byte-identical to the expression below).
 *
 * BrandIdeaSources, Tuesday 5:00 AM Central (BE3.2): turns the last Monday Weekly Live class into ideas for
 * every enabled brand (services/brandContent/ideaSourcesJob.ts). Idempotent: every idea is keyed.
 *
 * BrandPlannerWeekly, Friday 3:00 PM Central, and BrandPlannerDaily, 5:30 AM Central (BE3.3): plan next
 * week's 14 slots, then fill newly opened ones (services/brandContent/plannerJob.ts). Idempotent: every
 * slot and idea write is guarded. Each run then drafts the planned slots (BE3.4, services/brandContent/drafter.ts),
 * stopping at the brand's daily AI cap. The daily run also does the backlog pass (BE5.4, backlogPass.ts) between
 * planning and drafting, and plans once more when it queued evergreen clips. Both runs end with the video briefs (BE6.1,
 * videoBriefs.ts): Friday writes next week's, the daily run fills any still missing. Idempotent on (brand, date, slot).
 *
 * BrandApprovalDigest, every 15 minutes (BE4.2): sends each enabled brand's evening email with tomorrow's posts on
 * the first tick at or after its digest_time_local (default 6:00 PM Central). Idempotent: one row per brand per
 * day, plus the email_send_ledger (services/brandContent/approvalDigest.ts).
 *
 * BrandMissedSlot, every 5 minutes (BE4.3, BCE-22): a slot not approved 30 minutes before its time has its queued
 * jobs cancelled and is marked missed, then one reminder goes (services/brandContent/missedSlot.ts).
 *
 * BrandTranscripts, every 10 minutes (BE5.2, BCE-11): queues the Monday session recordings of enabled brands and works
 * queued transcripts one at a time (Zoom VTT or whisper-1), at most 5 a run and 8 minutes. Idempotent: one transcript per
 * video (services/brandContent/mediaTranscripts.ts). Then, in the same tick, the clip cutter (BE5.3): one accepted clip at
 * a time, at most 3 a run and 6 minutes, only for programs with clip_cutter_enabled (services/brandContent/clipProduce.ts).
 * Two overlapping ticks are safe: both workers claim with FOR UPDATE SKIP LOCKED.
 *
 * BrandScorecard, Monday 7:00 AM Central and every 15 minutes to 10:45 (BE7.3): last week's scorecard, one email per enabled
 * brand per week. Later ticks only retry a send that failed (services/brandContent/scorecardJob.ts).
 *
 * BrandWhatsWorking, Monday 6:00 AM Central and every 15 minutes to 10:45 (Release 5, W4): drafts the grid changes two weeks
 * of results support, for Ali to approve. Only while BRAND_WHATS_WORKING_ENABLED is on; it never changes the grid itself.
 * Idempotent: one row per change per week (services/brandContent/gridProposalsJob.ts).
 */
export const BRAND_LINKEDIN_HEALTH_AGENT = 'BrandLinkedInHealth';
export const BRAND_LINKEDIN_HEALTH_SCHEDULE = '5 8 * * *';
export const BRAND_IDEA_SOURCES_AGENT = 'BrandIdeaSources';
export const BRAND_IDEA_SOURCES_SCHEDULE = '0 5 * * 2';
export const BRAND_PLANNER_WEEKLY_AGENT = 'BrandPlannerWeekly';
export const BRAND_PLANNER_WEEKLY_SCHEDULE = '0 15 * * 5';
export const BRAND_PLANNER_DAILY_AGENT = 'BrandPlannerDaily';
export const BRAND_PLANNER_DAILY_SCHEDULE = '30 5 * * *';
export const BRAND_APPROVAL_DIGEST_AGENT = 'BrandApprovalDigest';
export const BRAND_APPROVAL_DIGEST_SCHEDULE = '*/15 * * * *';
export const BRAND_MISSED_SLOT_AGENT = 'BrandMissedSlot';
export const BRAND_MISSED_SLOT_SCHEDULE = '*/5 * * * *';
export const BRAND_TRANSCRIPTS_AGENT = 'BrandTranscripts';
export const BRAND_TRANSCRIPTS_SCHEDULE = '*/10 * * * *';
export const BRAND_SCORECARD_AGENT = 'BrandScorecard';
export const BRAND_SCORECARD_SCHEDULE = '*/15 7-10 * * 1';
export const BRAND_WHATS_WORKING_AGENT = 'BrandWhatsWorking';
export const BRAND_WHATS_WORKING_SCHEDULE = '*/15 6-10 * * 1';

export function registerBrandContentCrons(env: NodeJS.ProcessEnv = process.env): boolean {
  return whenBrandContentEnabled('crons', () => {
    cron.schedule('5 8 * * *', () => {
      instrumentCronJob('BrandLinkedInHealth', async () => {
        const { runBrandLinkedInHealth, defaultHealthDeps } = await import('../brandContent/linkedInHealthJob');
        await runBrandLinkedInHealth(defaultHealthDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_linkedin_health_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('0 5 * * 2', () => { // literal so the timer scan can read it; the test pins it to BRAND_IDEA_SOURCES_SCHEDULE
      instrumentCronJob('BrandIdeaSources', async () => {
        const { runBrandIdeaSources, defaultIdeaSourcesDeps } = await import('../brandContent/ideaSourcesJob');
        await runBrandIdeaSources(defaultIdeaSourcesDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_idea_sources_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('0 15 * * 5', () => { // literal for the timer scan; pinned to BRAND_PLANNER_WEEKLY_SCHEDULE by the test
      instrumentCronJob('BrandPlannerWeekly', async () => {
        const { runBrandPlanner, defaultPlannerDeps } = await import('../brandContent/plannerJob');
        await runBrandPlanner('weekly', defaultPlannerDeps());
        const { runBrandDrafter, defaultDrafterDeps } = await import('../brandContent/drafter');
        await runBrandDrafter(defaultDrafterDeps()); // BE3.4: draft what was just planned
        const { runVideoBriefs } = await import('../brandContent/videoBriefs');
        await runVideoBriefs('weekly'); // BE6.1: next week's producer briefs
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_planner_weekly_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('30 5 * * *', () => { // literal for the timer scan; pinned to BRAND_PLANNER_DAILY_SCHEDULE by the test
      instrumentCronJob('BrandPlannerDaily', async () => {
        const { runBrandPlanner, defaultPlannerDeps } = await import('../brandContent/plannerJob');
        await runBrandPlanner('daily', defaultPlannerDeps());
        const { runBacklogPass } = await import('../brandContent/backlogPass');
        if ((await runBacklogPass()).queued > 0) await runBrandPlanner('daily', defaultPlannerDeps()); // BE5.4: place them
        const { runBrandDrafter, defaultDrafterDeps } = await import('../brandContent/drafter');
        await runBrandDrafter(defaultDrafterDeps()); // BE3.4: draft what was just planned
        const { runVideoBriefs } = await import('../brandContent/videoBriefs');
        await runVideoBriefs('daily'); // BE6.1: fill briefs still missing
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_planner_daily_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('*/15 * * * *', () => { // literal for the timer scan; pinned to BRAND_APPROVAL_DIGEST_SCHEDULE by the test
      instrumentCronJob('BrandApprovalDigest', async () => {
        const { runApprovalDigest, defaultApprovalDigestDeps } = await import('../brandContent/approvalDigest');
        await runApprovalDigest(defaultApprovalDigestDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_approval_digest_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('*/5 * * * *', () => { // literal for the timer scan; pinned to BRAND_MISSED_SLOT_SCHEDULE by the test
      instrumentCronJob('BrandMissedSlot', async () => {
        const { runMissedSlots, defaultMissedDeps } = await import('../brandContent/missedSlot');
        await runMissedSlots(defaultMissedDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_missed_slot_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('*/10 * * * *', () => { // literal for the timer scan; pinned to BRAND_TRANSCRIPTS_SCHEDULE by the test
      instrumentCronJob('BrandTranscripts', async () => {
        const { runTranscripts, defaultTranscriptDeps } = await import('../brandContent/mediaTranscripts');
        await runTranscripts(defaultTranscriptDeps());
        // BE5.3: then the clip cutter, one clip at a time. It only finds work when a program turned clip_cutter_enabled on.
        const { runClipCuts, defaultProduceDeps } = await import('../brandContent/clipProduce');
        await runClipCuts(defaultProduceDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_transcripts_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('*/15 7-10 * * 1', () => { // literal for the timer scan; pinned to BRAND_SCORECARD_SCHEDULE by the test
      instrumentCronJob('BrandScorecard', async () => {
        const { runScorecard, defaultScorecardDeps } = await import('../brandContent/scorecardJob');
        await runScorecard(defaultScorecardDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_scorecard_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
    cron.schedule('*/15 6-10 * * 1', () => { // literal for the timer scan; pinned to BRAND_WHATS_WORKING_SCHEDULE by the test
      instrumentCronJob('BrandWhatsWorking', async () => {
        const { runGridProposals, defaultProposalJobDeps } = await import('../brandContent/gridProposalsJob');
        await runGridProposals(defaultProposalJobDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_whats_working_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
  }, env);
}
