import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The E-Intake progress poster's registry row (EI4b, CC-20261205-sch1).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like govProgressAgents.ts.
 * `schedule` must stay byte-identical to the cron expression in `scheduling/intakeProgressCrons.ts`
 * (cronRegistryReconciliation.test.ts pins the two together).
 *
 * Shipped enabled: Ali asked that everything done on a customer updates Basecamp with no one having to think about it.
 * Admin > Agents pauses it in one click. Every post is claimed by a unique event key first, so it never posts twice.
 */
export const INTAKE_PROGRESS_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'IntakeProgressPoster',
    agent_type: 'scheduled_processor',
    module: 'board',
    source_file: 'backend/src/services/enterpriseIntake/intakeProgressPoster.ts',
    trigger_type: 'cron',
    schedule: '4,19,34,49 * * * *',
    category: 'maintenance',
    description:
      'Keeps each Enterprise customer\'s Basecamp list current while Ali works them in their Claude work tab: every 15 '
      + 'minutes it posts a short note for the tab opened, the Brief opened, the tab waiting on Ali or finishing a step '
      + '(fixed wording only: what the tab asked is never posted) and the Command Center becoming ready, at most 4 per '
      + 'customer per hour with the rest folded into one "+N more" note, and one end-of-day summary after 5 PM Central. '
      + 'Every note is fixed text with the time, the company name and a link to the customer record. It never repeats '
      + 'what the intake sweep or the action notes already post. Each post is claimed by a unique key.',
  },
];
