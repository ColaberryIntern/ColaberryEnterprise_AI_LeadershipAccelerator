/**
 * Read what the Failures tab needs and hand it to the pure assembler.
 *
 * Reads only. Nothing here resolves, retries, deletes or exports a failure: the tab is
 * view-only by design (BC 10587657626), and the routes that resolve a campaign error stay
 * behind `requireFullAdmin` on /api/admin/ai-ops, untouched by this file.
 *
 * Every read is bounded by a time window (at most 90 days) and a row limit (at most 200 per
 * source), so opening the page while the system is unwell cannot become a full table scan.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import {
  AgentRunRow, CampaignErrorRow, DeadLetterRow, buildFailures,
} from './buildFailures';
import { FailureSource, FailuresPage } from './failuresTypes';

export const DEFAULT_FAILURE_DAYS = 30;
export const DEFAULT_FAILURE_LIMIT = 100;

interface CountRow { n: string }

async function count(sql: string, since: Date): Promise<number> {
  const rows = await sequelize.query<CountRow>(sql, { type: QueryTypes.SELECT, replacements: { since } });
  return Number(rows[0]?.n ?? 0);
}

async function readAgentRuns(since: Date, limit: number): Promise<AgentRunRow[]> {
  const rows = await sequelize.query<AgentRunRow>(
    `SELECT l.id, a.agent_name, l.action, l.reason, l.details, l.stack_trace, l.trace_id, l.created_at
       FROM ai_agent_activity_logs l
       LEFT JOIN ai_agents a ON a.id = l.agent_id
      WHERE l.result = 'failed' AND l.created_at >= :since
      ORDER BY l.created_at DESC
      LIMIT :limit`,
    { type: QueryTypes.SELECT, replacements: { since, limit } },
  );
  return rows.map((r) => ({ ...r, created_at: new Date(r.created_at) }));
}

async function readDeadLetters(since: Date, limit: number): Promise<DeadLetterRow[]> {
  const rows = await sequelize.query<DeadLetterRow>(
    `SELECT id, job_name, label, error_message, error_class, error_stack,
            consecutive_failures, resolved, created_at
       FROM dead_letter_jobs
      WHERE created_at >= :since
      ORDER BY created_at DESC
      LIMIT :limit`,
    { type: QueryTypes.SELECT, replacements: { since, limit } },
  );
  return rows.map((r) => ({ ...r, consecutive_failures: Number(r.consecutive_failures), created_at: new Date(r.created_at) }));
}

async function readCampaignErrors(since: Date, limit: number): Promise<CampaignErrorRow[]> {
  const rows = await sequelize.query<CampaignErrorRow>(
    `SELECT e.id, e.component, c.name AS campaign_name, e.severity, e.error_message,
            e.stack_trace, e.resolved, e.created_at
       FROM campaign_errors e
       LEFT JOIN campaigns c ON c.id = e.campaign_id
      WHERE e.created_at >= :since
      ORDER BY e.created_at DESC
      LIMIT :limit`,
    { type: QueryTypes.SELECT, replacements: { since, limit } },
  );
  return rows.map((r) => ({ ...r, created_at: new Date(r.created_at) }));
}

/** Everything the Failures tab renders. */
export async function getFailuresPage(options: {
  days?: number;
  source?: FailureSource | 'all';
  limit?: number;
  now?: Date;
} = {}): Promise<FailuresPage> {
  const now = options.now ?? new Date();
  const days = options.days ?? DEFAULT_FAILURE_DAYS;
  const source = options.source ?? 'all';
  const limit = options.limit ?? DEFAULT_FAILURE_LIMIT;
  const since = new Date(now.getTime() - days * 86_400_000);
  const want = (s: FailureSource) => source === 'all' || source === s;

  const [agentRuns, deadLetters, campaignErrors, nRuns, nDead, nCampaign] = await Promise.all([
    want('agent_run') ? readAgentRuns(since, limit) : Promise.resolve([]),
    want('dead_letter') ? readDeadLetters(since, limit) : Promise.resolve([]),
    want('campaign_error') ? readCampaignErrors(since, limit) : Promise.resolve([]),
    count(`SELECT COUNT(*) AS n FROM ai_agent_activity_logs WHERE result = 'failed' AND created_at >= :since`, since),
    count('SELECT COUNT(*) AS n FROM dead_letter_jobs WHERE created_at >= :since', since),
    count('SELECT COUNT(*) AS n FROM campaign_errors WHERE created_at >= :since', since),
  ]);

  return buildFailures({
    now, days, source, limit,
    counts: { agent_run: nRuns, dead_letter: nDead, campaign_error: nCampaign },
    agentRuns, deadLetters, campaignErrors,
  });
}
