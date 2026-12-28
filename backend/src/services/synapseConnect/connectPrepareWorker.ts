import { logConnect } from './connectLog';
import { defaultResearchDeps, researchContact, type Research, type ResearchDeps } from './contactResearch';
import { offeringFit } from './offeringFit';
import { assertRecipientSafe, buildRecipientCard, mintCardToken, planCard, type CardState } from './personalizedCard';
import { checkDraft, draftFollowUp } from './followUpDrafter';
import { sequelizePrepareStore, type PrepareJob, type PrepareStore } from './prepareStore';

/**
 * Prepare, as one claimed background job (SC6.2a, kit 03_ARCHITECTURE.md "prepare worker"): for one contact, research
 * (contactResearch), fit (offeringFit), the recipient card (personalizedCard) and the follow-up draft
 * (followUpDrafter), stored together and the contact set to ready. POST .../prepare only queues it (status preparing)
 * and returns; this worker runs from the SynapseConnectPrepare cron every minute.
 *
 * Failure-first:
 * - Each run claims its contact (prepareStore.claimNext). Two workers on one tick claim different contacts or nothing.
 * - A run that crashes leaves a claim older than STALE_CLAIM_MINUTES; the next tick reclaims it (a new attempt).
 * - At most MAX_PREPARE_ATTEMPTS: the third failure, or a third run that crashes and goes stale, leaves prepare_failed
 *   with the error class (prepare_error). POST .../prepare again is the Retry: it starts over at attempt 0.
 * - Outbound calls each carry their own timeout and no hidden retries: the research model call 25 s, each page read
 *   15 s (fetchCompanyPage); retry is the claim's attempt count. The whole run is bounded by RUN_TIMEOUT_MS.
 *   A failed attempt waits RETRY_WAIT_MINUTES times the attempts used before the next one (2, then 4 minutes), so a
 *   short upstream outage does not spend all three attempts inside one tick.
 * - Idempotent per contact and card revision: unchanged inputs give the same card and draft, so planCard keeps the
 *   token and revision (an approval still matches); changed inputs bump the revision, which clears a stale approval.
 * - A run whose claim was taken over (it ran past the stale window) writes nothing: save and fail match zero rows.
 * Not handled here: sending (SC6.4), bulk prepare (out of scope).
 */

export const MAX_PREPARE_ATTEMPTS = 3;
export const STALE_CLAIM_MINUTES = 10;
export const JOBS_PER_TICK = 5;
export const RETRY_WAIT_MINUTES = 2;
export const RUN_TIMEOUT_MS = 120_000;
export const PREPARE_WORKFLOW = 'synapse_connect_prepare';

export class PrepareTimeout extends Error {
  readonly errorClass = 'TimeoutError';
  constructor() { super('Prepare ran past its time limit'); this.name = 'TimeoutError'; }
}

export interface PrepareDeps {
  store: PrepareStore;
  research: (job: PrepareJob, correlationId: string) => Promise<Research>;
  baseUrl: string;
  now: () => Date;
  mint: () => string;
  runTimeoutMs: number;
}

export function defaultPrepareDeps(env: NodeJS.ProcessEnv = process.env, researchDeps?: ResearchDeps): PrepareDeps {
  return {
    store: sequelizePrepareStore,
    research: (job, cid) => researchContact(job, cid, researchDeps ?? defaultResearchDeps()),
    baseUrl: (env.PUBLIC_APP_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, ''),
    now: () => new Date(),
    mint: mintCardToken,
    runTimeoutMs: RUN_TIMEOUT_MS,
  };
}

export const cardPath = (token: string): string => `/ali/p/${token}`;
const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

async function withTimeout<T>(ms: number, run: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([run(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PrepareTimeout()), ms); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Research, fit, card and draft for one loaded contact: the pure part of a run (no writes). */
export async function buildPrepared(job: PrepareJob, deps: Pick<PrepareDeps, 'research' | 'baseUrl' | 'now' | 'mint'>) {
  const research = await deps.research(job, job.correlation_id);
  const fit = offeringFit({ title: job.title, company: job.company, interests: job.interests, note: job.private_note });
  const { card, topics } = buildRecipientCard({
    contact: { name: job.name, company: job.company, industry_id: job.industry_id, interests: job.interests },
    metAt: job.source_name, statements: research.statements, fit,
  });
  assertRecipientSafe(card, job.private_note);
  const now = deps.now();
  const prev: CardState | null = job.card && job.card.content_hash
    ? { token: job.card.token, expiresAt: job.card.expires_at, revision: job.card.revision, contentHash: job.card.content_hash }
    : null;
  const live = prev !== null && prev.expiresAt.getTime() > now.getTime();
  const token = live && prev ? prev.token : deps.mint();
  const link = `${deps.baseUrl}${cardPath(token)}`;
  const draft = draftFollowUp({ card, topics, link });
  const state = planCard(prev, card, draft, now, undefined, () => token);
  return { research, fit, card, draft, state, link, problems: checkDraft(draft, { card, link }) };
}

/** One claimed run: build, then save; any error releases the claim with its class. */
export async function prepareOne(claim: { id: string; attempt: number }, deps: PrepareDeps): Promise<'ready' | 'retry' | 'failed' | 'lost'> {
  const started = Date.now();
  let cid = claim.id;
  try {
    const job = await deps.store.load(claim.id);
    cid = job?.correlation_id ?? cid;
    if (!job) throw Object.assign(new Error('Contact disappeared while preparing'), { name: 'NotFound' });
    const p = await withTimeout(deps.runTimeoutMs, () => buildPrepared(job, deps));
    const saved = await deps.store.save(claim.id, claim.attempt, {
      fit: p.fit,
      card: { token: p.state.token, expires_at: p.state.expiresAt, revision: p.state.revision, content_hash: p.state.contentHash,
        greeting: p.card.greeting, met_at: p.card.metAt, opportunities: p.card.opportunities, more_ways: p.card.moreWays, recipient: p.card,
        research: { statements: p.research.statements, pages: p.research.pages, website: p.research.website, source: p.research.source, reason: p.research.reason },
        subject: p.draft.subject, body: p.draft.body },
    });
    logConnect({ level: saved ? 'info' : 'warn', event: saved ? 'synapse_connect_prepare_done' : 'synapse_connect_prepare_claim_lost', correlationId: cid,
      outcome: saved ? (p.problems.length || p.research.reason ? 'partial' : 'success') : 'failure', durationMs: Date.now() - started,
      context: { contact_id: claim.id, attempt: claim.attempt, revision: p.state.revision, research: p.research.source, draft_problems: p.problems.length } });
    return saved ? 'ready' : 'lost';
  } catch (err) {
    const errorClass = errorClassOf(err);
    const outcome = await deps.store.fail(claim.id, claim.attempt, errorClass, MAX_PREPARE_ATTEMPTS);
    logConnect({ level: 'error', event: 'synapse_connect_prepare_failed', correlationId: cid, outcome: 'failure', errorClass, durationMs: Date.now() - started,
      context: { contact_id: claim.id, attempt: claim.attempt, next: outcome, message: (err as Error)?.message?.slice(0, 200) } });
    return outcome;
  }
}

export interface TickResult { claimed: number; ready: number; retry: number; failed: number; lost: number; exhausted: number }

/** One cron tick: fail exhausted stale runs, then claim and run up to JOBS_PER_TICK contacts, one at a time. */
export async function runPrepareTick(deps: PrepareDeps = defaultPrepareDeps(), maxJobs: number = JOBS_PER_TICK): Promise<TickResult> {
  const result: TickResult = { claimed: 0, ready: 0, retry: 0, failed: 0, lost: 0, exhausted: 0 };
  result.exhausted = await deps.store.failExhausted(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES);
  for (let i = 0; i < maxJobs; i += 1) {
    const claim = await deps.store.claimNext(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES, RETRY_WAIT_MINUTES);
    if (!claim) break;
    result.claimed += 1;
    result[await prepareOne(claim, deps)] += 1;
  }
  return result;
}
