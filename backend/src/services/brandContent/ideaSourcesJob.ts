/**
 * BrandIdeaSources (BE3.2): Tuesday 5:00 AM Central, turns the last Monday Weekly Live class into ideas
 * for every brand whose content program is enabled (ideaSources/mondaySession.ts), then places the class's six-pack
 * into its slots and writes a note naming any missing role (BE5.4, ideaSources/sixPackPlacement.ts).
 *
 * FAILURE. Each brand runs on its own: one brand failing is logged with its error class and the next
 * brand still runs. The run is idempotent (every idea is keyed), so the cron's next run, or a manual
 * re-run, simply finishes the work. Nothing retries inside the job: Weekly Live reads are local DB reads.
 */
import { centralDateKey } from '../centralDate';
import { listPrograms, type ProgramView } from './programStore';
import { defaultInboxDeps, type InboxDeps } from './ideasInbox';
import { runMondaySession, sqlSessionSource, type MondayReport, type SessionSource } from './ideaSources/mondaySession';
import { placeSixPack, type SixPackResult } from './ideaSources/sixPackPlacement';
import { defaultPlannerDeps, type PlannerDeps } from './plannerJob';

export interface IdeaSourcesDeps { programs: () => Promise<ProgramView[]>; now: () => Date; source: SessionSource; inbox: InboxDeps; planner: PlannerDeps }

export const defaultIdeaSourcesDeps = (): IdeaSourcesDeps => ({ programs: listPrograms, now: () => new Date(), source: sqlSessionSource, inbox: defaultInboxDeps(), planner: defaultPlannerDeps() });

export interface IdeaSourcesResult { today: string; reports: MondayReport[]; six: Array<{ brand_id: string } & SixPackResult>; failed: Array<{ brand_id: string; error_class: string }> }

export async function runBrandIdeaSources(d: IdeaSourcesDeps = defaultIdeaSourcesDeps()): Promise<IdeaSourcesResult> {
  const started = Date.now();
  const today = centralDateKey(d.now().getTime());
  const result: IdeaSourcesResult = { today, reports: [], six: [], failed: [] };
  for (const program of await d.programs()) {
    if (program.fields.enabled !== true) continue;
    try {
      const report = await runMondaySession(program, today, d.source, d.inbox);
      result.reports.push(report);
      log('info', 'brand_idea_sources_monday', { ...report, ...(report.missing.length ? { note: `missing: ${report.missing.join(', ')}` } : {}) });
      const six = await placeSixPack(program, report, { planner: { ...d.planner, now: d.now }, inbox: d.inbox });
      if (six) {
        result.six.push({ brand_id: program.brand_id, ...six });
        log('info', 'brand_six_pack', { brand_id: program.brand_id, monday: report.monday, roles: six.rows.map((r) => `${r.role}:${r.status}`), note: six.note });
      }
    } catch (err) {
      const errorClass = (err as { error_class?: string; name?: string })?.error_class ?? (err as Error)?.name ?? 'UnknownError';
      result.failed.push({ brand_id: program.brand_id, error_class: errorClass });
      log('error', 'brand_idea_sources_brand_failed', { brand_id: program.brand_id, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass);
    }
  }
  log(result.failed.length ? 'error' : 'info', 'brand_idea_sources_run', {
    today, brands: result.reports.length, failed: result.failed.length, created: result.reports.reduce((n, r) => n + r.created, 0), duration_ms: Date.now() - started,
  }, result.failed.length ? 'PartialFailure' : undefined);
  return result;
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, outcome: errorClass ? (errorClass === 'PartialFailure' ? 'partial' : 'failure') : 'success',
    ...(errorClass ? { error_class: errorClass } : {}), context,
  }));
}
