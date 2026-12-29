/**
 * Send the brand engine's CURRENT drafts into the shared approval queue, once.
 *
 * Ali, 2026-12-29: "there should be one approval process - not two". From this change on, the drafter sends every new
 * post for approval as soon as it is drafted (services/brandContent/reviewSend.ts). Posts drafted BEFORE it still sit as
 * drafts, invisible on the Brands page Approvals tab. This script sends those the same way: a slot in state `drafted`
 * whose post is a `draft`, whose time is still ahead and outside the 30-minute approval cutoff.
 *
 * DRY RUN BY DEFAULT: prints the counts and the slot and post ids, writes nothing. `--apply` sends.
 * IDEMPOTENT: a sent post is `ready_for_review` and its slot `ready_for_review`, so a second run finds nothing; each send
 * runs under the slot's queue lock and sendToSharedQueue is itself a no-op for a post already in review.
 * FAILURE: a refused send leaves the post a draft with the reason on it (counted as refused); an unexpected error on one
 * post is logged with its error class and counted as failed, and the rest go on. Exit code 1 when any failed.
 *
 * Run (on the VPS, inside the backend container; Ali runs it):
 *   docker exec accelerator-backend node dist/scripts/backfillBrandDraftsToSharedQueue.js            # dry run
 *   docker exec accelerator-backend node dist/scripts/backfillBrandDraftsToSharedQueue.js --apply
 */
import { Op } from 'sequelize';
import { ContentItem, ContentPlanSlot } from '../models';
import { BRAND_SLOT_APPROVAL_CUTOFF_MS } from '../services/content/brandSlotGuard';
import { ENGINE_ACTOR, sendToSharedQueue, type ReviewSendResult } from '../services/brandContent/reviewSend';
import { withSlotLock } from '../services/brandContent/queueLock';

export interface Candidate { slot_id: string; item_id: string; brand_id: string; scheduled_for: string }
export interface BackfillReport {
  mode: 'dry_run' | 'apply';
  candidates: Candidate[];
  sent: string[];
  refused: Array<{ item_id: string; error_class: string }>;
  skipped: Array<{ item_id: string; outcome: string }>;
  failed: Array<{ item_id: string; error_class: string }>;
}

export interface BackfillDeps {
  candidates(now: Date): Promise<Candidate[]>;
  send(c: Candidate): Promise<ReviewSendResult>;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- model rows read by field

/** Drafted slots ahead of their cutoff whose post is still a plain draft. */
export async function findCandidates(now: Date): Promise<Candidate[]> {
  const slots = (await ContentPlanSlot.findAll({ where: { state: 'drafted', content_item_id: { [Op.ne]: null } }, order: [['scheduled_for', 'ASC']] })) as unknown as Row[];
  const out: Candidate[] = [];
  for (const s of slots) {
    const at = new Date(s.scheduled_for);
    if (at.getTime() - BRAND_SLOT_APPROVAL_CUTOFF_MS <= now.getTime()) continue; // inside the cutoff, or past
    const item = (await ContentItem.findByPk(s.content_item_id)) as unknown as Row | null;
    if (!item || item.status !== 'draft') continue;
    out.push({ slot_id: String(s.id), item_id: String(item.id), brand_id: String(s.brand_id), scheduled_for: at.toISOString() });
  }
  return out;
}

export const defaultBackfillDeps: BackfillDeps = {
  candidates: findCandidates,
  send: (c) => withSlotLock(c.slot_id, () => sendToSharedQueue(c.item_id, ENGINE_ACTOR)),
};

export async function backfill(apply: boolean, now: Date, deps: BackfillDeps = defaultBackfillDeps): Promise<BackfillReport> {
  const report: BackfillReport = { mode: apply ? 'apply' : 'dry_run', candidates: await deps.candidates(now), sent: [], refused: [], skipped: [], failed: [] };
  if (!apply) return report;
  for (const c of report.candidates) {
    try {
      const r = await deps.send(c);
      if (r.outcome === 'sent') report.sent.push(c.item_id);
      else if (r.outcome === 'refused') report.refused.push({ item_id: c.item_id, error_class: r.refusal.error_class });
      else report.skipped.push({ item_id: c.item_id, outcome: r.outcome });
    } catch (err) {
      const errorClass = (err as { errorClass?: string })?.errorClass ?? (err as Error)?.name ?? 'UnknownError';
      report.failed.push({ item_id: c.item_id, error_class: errorClass });
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'brand_content', event: 'brand_backfill_send_failed', outcome: 'failure',
        error_class: errorClass, context: { slot_id: c.slot_id, item_id: c.item_id, message: String((err as Error)?.message ?? err).slice(0, 200) },
      }));
    }
  }
  return report;
}

async function main(): Promise<void> {
  const apply = process.argv.slice(2).includes('--apply');
  const { connectDatabase } = await import('../config/database');
  await connectDatabase();
  const r = await backfill(apply, new Date());
  console.log(apply ? '=== APPLYING ===' : '=== DRY RUN (no writes; pass --apply) ===');
  console.log(`candidates: ${r.candidates.length}`);
  for (const c of r.candidates) console.log(`  slot ${c.slot_id}  post ${c.item_id}  brand ${c.brand_id}  at ${c.scheduled_for}`);
  if (apply) {
    console.log(`sent: ${r.sent.length}  refused: ${r.refused.length}  skipped: ${r.skipped.length}  failed: ${r.failed.length}`);
    for (const x of r.refused) console.log(`  refused ${x.item_id} (${x.error_class})`);
    for (const x of r.failed) console.log(`  failed ${x.item_id} (${x.error_class})`);
  }
  process.exit(r.failed.length ? 1 : 0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(JSON.stringify({ level: 'error', event: 'brand_backfill_failed', error_class: (err as Error)?.name ?? 'UnknownError', message: String((err as Error)?.message ?? err).slice(0, 200) }));
    process.exit(1);
  });
}
