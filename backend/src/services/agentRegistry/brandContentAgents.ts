import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The Brand Content Engine's registry rows (BE1.5).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it. `schedule`
 * must stay byte-identical to the cron expression in `scheduling/brandContentCrons.ts`
 * (cronRegistryReconciliation.test.ts pins the two together). The cron itself is only scheduled while
 * BRAND_CONTENT_ENGINE_ENABLED is on.
 */
export const BRAND_CONTENT_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'BrandLinkedInHealth',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/linkedInHealthJob.ts',
    trigger_type: 'cron',
    schedule: '5 8 * * *',
    category: 'maintenance',
    description:
      'Daily at 8:05 AM Central, for each brand with a content program: checks the brand\'s LinkedIn member account and '
      + 'emails Ali (plain text) when its access ends within 7 days, has expired, or needs reconnecting. At most one '
      + 'email per account per Central day, enforced by the email send ledger. Runs only while the Brand Content Engine '
      + 'is switched on.',
  },
  {
    agent_name: 'BrandIdeaSources',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/ideaSourcesJob.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * 2',
    category: 'maintenance',
    description:
      'Tuesday at 5:00 AM Central, for each brand whose content program is enabled: turns the last Monday Weekly Live '
      + 'class (chosen topic, recap ideas and quote, marked moments) into ideas in the brand\'s inbox. Each idea is keyed '
      + 'on brand, class and kind, so a re-run makes nothing new and a dismissed idea never comes back. Missing inputs are '
      + 'named in one inbox note, never guessed. Runs only while the Brand Content Engine is switched on.',
  },
  {
    agent_name: 'BrandPlannerWeekly',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/plannerJob.ts',
    trigger_type: 'cron',
    schedule: '0 15 * * 5',
    category: 'maintenance',
    description:
      'Friday at 3:00 PM Central, for each brand whose content program is enabled: lays out next Monday to Sunday\'s 14 '
      + 'slots and matches waiting ideas to them by pillar, format and source. A slot with no fitting idea stays open with a '
      + 'reason; nothing is generated to fill it. A video slot without media posts in its fallback format, marked needs '
      + 'media. Attaches the mix report and flags a week over its caps, then drafts each planned slot from its idea alone '
      + '(unsourced facts become placeholders that block approval; stops at the brand\'s daily AI limit with one email). '
      + 'Re-running changes nothing. Runs only while the '
      + 'Brand Content Engine is switched on.',
  },
  {
    agent_name: 'BrandPlannerDaily',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/plannerJob.ts',
    trigger_type: 'cron',
    schedule: '30 5 * * *',
    category: 'maintenance',
    description:
      'Daily at 5:30 AM Central, for each brand whose content program is enabled: fills this week\'s open slots that are '
      + 'still ahead, and next week\'s once the Friday plan exists, from new ideas. Never touches a slot that is planned, '
      + 'drafted, approved or skipped. Runs only while the Brand Content Engine is switched on.',
  },
  {
    agent_name: 'BrandApprovalDigest',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/approvalDigest.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'maintenance',
    description:
      'Checks every 15 minutes; at each enabled brand\'s digest time (default 6:00 PM Central) emails the approver '
      + 'tomorrow\'s posts with full text, media, times and Approve, Edit and Skip links that only act from their '
      + 'confirm page. One email per brand per day however often it runs. Runs only while the Brand Content Engine is switched on.',
  },
  {
    agent_name: 'BrandMissedSlot',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/missedSlot.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'maintenance',
    description:
      'Every 5 minutes: a post not approved by a person 30 minutes before its time will not go out. Its queued '
      + 'publishing is cancelled, the slot is marked missed and the approver gets one email. Never approves anything. '
      + 'Runs only while the Brand Content Engine is switched on.',
  },
  {
    agent_name: 'BrandTranscripts',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/mediaTranscripts.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'maintenance',
    description:
      'Every 10 minutes: queues a transcript for each newly linked Monday session recording of an enabled brand, then '
      + 'transcribes queued videos one at a time, at most 5 a run: Monday sessions from the Zoom transcript, uploaded MP4s '
      + 'with OpenAI whisper-1 within the brand\'s daily AI limit. One transcript per video, stored once and reused. A '
      + 'failure is shown with its reason and retried only by hand, at most 3 times. Runs only while the Brand Content '
      + 'Engine is switched on.',
  },
  {
    agent_name: 'BrandScorecard',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/scorecardJob.ts',
    trigger_type: 'cron',
    schedule: '*/15 7-10 * * 1',
    category: 'maintenance',
    description:
      'Monday at 7:00 AM Central, for each brand whose content program is enabled: emails the approver last week\'s '
      + 'scorecard (planned, approved, published and missed posts; clicks, sign-ups and booked calls by post and video; '
      + 'YouTube totals; what worked; this week\'s open slots). One email per brand per week; the ticks to 10:45 only retry '
      + 'a send that failed. Every number is stored with the rows it counts. Runs only while the Brand Content Engine is '
      + 'switched on.',
  },
  {
    agent_name: 'BrandWhatsWorking',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/gridProposalsJob.ts',
    trigger_type: 'cron',
    schedule: '*/15 6-10 * * 1',
    category: 'maintenance',
    description:
      'Monday from 6:00 AM Central, every 15 minutes to 10:45, for each brand whose content program is enabled: finds the '
      + 'pillars and formats that trailed or beat the brand two weeks running and drafts one grid change per trailing one, '
      + 'for the approver to approve or dismiss. It never changes the grid itself. One proposal per change per week; a '
      + 'change dismissed within 28 days is not proposed again. Runs only while the Brand Content Engine and the '
      + 'BRAND_WHATS_WORKING_ENABLED switch are both on.',
  },
];
