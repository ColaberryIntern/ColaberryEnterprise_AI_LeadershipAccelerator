/**
 * buildLadderIo - production I/O for the MK3.2 build ladder (buildLadderWrite.ts), CC-20261206-ab28.
 *
 * Model: as the proposal drafter (DEFAULT_MODEL, JSON mode, LADDER_TIMEOUT_MS per call, no client retry) so a Won
 * request fits Cloudflare's 100 s edge limit together with the Basecamp writes. Changing the model class is an
 * escalation (CLAUDE.md). Basecamp: the Marketplace Builds writers (30 s timeout, capped retries, logged, no tokens
 * logged). One run per opportunity at a time in this process (two quick presses share one run).
 */
import { writeLadderWith, type LadderDeps, type LadderOutcome } from './buildLadderWrite';
import type { BuildSpec } from './buildLadder';

export const LADDER_TIMEOUT_MS = 35000;

export async function callLadderModel(prompt: { system: string; user: string }): Promise<string> {
  const { getInstrumentedOpenAI } = await import('../openaiInstrumented');
  const { DEFAULT_MODEL } = await import('../components/costEstimationService');
  const client = getInstrumentedOpenAI({ workflow_id: 'marketplace_build_ladder' }, { timeout: LADDER_TIMEOUT_MS, maxRetries: 0 });
  const res = await client.chat.completions.create({
    model: DEFAULT_MODEL, temperature: 0.2, max_tokens: 1800, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
  });
  return res.choices?.[0]?.message?.content ?? '';
}

export async function defaultLadderDeps(): Promise<LadderDeps> {
  const repo = await import('./opportunityRepo');
  const store = await import('../board/ticketStore');
  const mb = await import('../ops/marketplaceBasecamp');
  const { briefLoadDeps } = await import('./marketplaceBriefData');
  const { default: Ladder } = await import('../../models/MarketplaceBuildLadder');
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  return {
    opportunity: (id) => repo.getOpportunity(id),
    ticket: (id) => store.getTicket('marketplace', id),
    async scope(id) {
      const rows = await sequelize.query<{ note: string | null }>(
        `SELECT note FROM marketplace_opportunity_events WHERE opportunity_id = :id AND to_status = 'won' ORDER BY created_at DESC LIMIT 1`,
        { replacements: { id }, type: QueryTypes.SELECT });
      return rows[0]?.note ?? null;
    },
    async services(o) {
      const s = o.matchedServiceIds.length ? await briefLoadDeps.services(o.matchedServiceIds) : [];
      return s.map((x) => ({ name: x.name, category: null, typicalWeeks: x.typicalWeeks }));
    },
    async savedSpec(id) {
      const row = await Ladder.findOne({ where: { opportunity_id: id } });
      return row ? (row.get('spec') as BuildSpec) : null;
    },
    async saveSpec(id, spec, by) {
      // UNIQUE (opportunity_id): a concurrent writer's spec wins, so both runs render the same ladder.
      const [row] = await Ladder.findOrCreate({ where: { opportunity_id: id }, defaults: { opportunity_id: id, spec, created_by: by } });
      return row.get('spec') as BuildSpec;
    },
    model: callLadderModel,
    async assignees(email) {
      let clicker: number | null = null;
      try { clicker = await mb.personIdFor(email); } catch (err) {
        console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'marketplace_ladder_people_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
      }
      return [...new Set([mb.ALI_PERSON_ID, ...(clicker ? [clicker] : [])])];
    },
    posted: (ticketId) => store.postedKeys(ticketId),
    claim: (ticketId, key) => store.claimEvent(ticketId, key),
    groups: (listId) => mb.groupsIn(listId),
    createGroup: (listId, name) => mb.createGroup(listId, name),
    todos: (listId) => mb.todosIn(listId),
    createTodo: (listId, t) => mb.createTodo(listId, t),
    note: (todoId, html) => mb.postComment(todoId, html),
    async building(id) { await repo.transitionOpportunity(id, 'building', { kind: 'system', name: 'build-ladder' }, 'build ladder written'); },
  };
}

const inflight = new Map<string, Promise<LadderOutcome>>();

/** Write the ladder for one won opportunity. Two presses at once in this process share ONE run. */
export async function writeLadder(id: string, by: string, deps?: LadderDeps): Promise<LadderOutcome> {
  const running = inflight.get(id);
  if (running) return running;
  const run = (async () => writeLadderWith(id, by, deps ?? await defaultLadderDeps(), new Date()))();
  inflight.set(id, run);
  try { return await run; } finally { inflight.delete(id); }
}
