import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * The E-Intake progress poster (EI4b, CC-20261205-sch1), registered out of `schedulerService.ts`, which is over the file
 * ceiling, the same way govProgressCrons.ts is.
 *
 * WHAT IT DOES. While Ali works a customer in their Claude work tab, posts short notes on the customer's Basecamp list
 * (the tab opened, the Brief opened, the tab waiting on Ali or finishing a step, the Command Center ready) as Ali, plus one
 * end-of-day summary after 17:00 Central. See services/enterpriseIntake/intakeProgressPoster.ts.
 *
 * WHY :04,:19,:34,:49. Every quarter hour, a minute after GovProgressPoster (:03,:18,:33,:48) and clear of
 * BoardTicketSync (:07,:22,:37,:52), so no two of them post at once.
 *
 * KILL SWITCH. Admin > Agents pauses IntakeProgressPoster with no deploy (registry row in
 * agentRegistry/intakeProgressAgents.ts, `schedule` byte-identical to the expression below). Backstop:
 * INTAKE_PROGRESS_POSTS=off and recreate the backend container.
 */
export const INTAKE_PROGRESS_AGENT = 'IntakeProgressPoster';
export const INTAKE_PROGRESS_SCHEDULE = '4,19,34,49 * * * *';

export function registerIntakeProgressCrons(): void {
  cron.schedule('4,19,34,49 * * * *', () => {
    instrumentCronJob('IntakeProgressPoster', async () => {
      const [{ runIntakeProgress }, { defaultIntakeProgressDeps }] = await Promise.all([
        import('../enterpriseIntake/intakeProgressPoster'), import('../enterpriseIntake/intakeProgressStore')]);
      await runIntakeProgress(defaultIntakeProgressDeps());
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'intake_progress_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
}
