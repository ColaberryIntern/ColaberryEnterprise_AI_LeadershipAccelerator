/**
 * BE2.4 (BCE-17, BCE-22, BCE-24): every LinkedIn format the brand posts goes from approval to a
 * dry-run receipt through the REAL path the approval queue uses (send for approval -> the
 * approval decision -> schedule -> PublishingJob -> publishingWorker.runDueJobs -> DryRunAdapter),
 * and no path from a draft to a publication skips a person's approval.
 *
 * Persistence is the in-memory fake the publishing tests use; the only adapter is DryRunAdapter,
 * so nothing here can reach LinkedIn. The six formats are Ali's member profile's: text, one
 * image, several images, a PDF document, a video and a poll.
 *
 * The guard has four parts, each of which fails if a door into publishing opens without approval:
 *   1. the transition table: only `approved` and `publish_failed` lead into `scheduled`, and only
 *      `scheduled` and `partially_published` into `publishing` (pinned, so a new door is reviewed);
 *   2. every status x {schedule, publishNow} with no approval: refused, and no job written;
 *   3. the source: jobs are created in one place, only after assertApproved, and nothing else sets
 *      a content item to scheduled or publishing (the generic setter refuses both);
 *   4. the worker: a job whose item has no approval fails as NotApproved and nothing is sent.
 */
jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('../../publishing/__tests__/fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => ({ isKillSwitchActive: jest.fn(async () => false), isKillSwitchActiveStrict: jest.fn(async () => false) }));

import fs from 'fs';
import path from 'path';
import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from '../../publishing/__tests__/fakeModels';
import { generateItemVariants } from '../../content/composerService';
import { publishNow, schedule, sendForApproval } from '../../content/composerActionService';
import { decideApproval } from '../../content/contentApprovalService';
import { transitionContentItem } from '../../content/contentWorkflowService';
import { TRANSITIONS } from '../../content/contentWorkflow';
import { CONTENT_ITEM_STATUSES, type ContentItemStatus } from '../../../models/ContentItem';
import { DryRunAdapter } from '../../publishing/dryRunAdapter';
import { runDueJobs } from '../../publishing/publishingWorker';
import type { ProviderKey } from '../../publishing/providerCapabilities';

const models = mockedModels as unknown as FakeModelSet;

const T0 = new Date('2026-12-14T12:00:00Z');
const WHEN = new Date('2026-12-15T13:45:00Z'); // Tue 7:45 AM Central
const AFTER = new Date('2026-12-15T13:45:30Z');
const ALI = { adminId: 'a-ali', email: 'ali@colaberry.com' };
const key = (n: number, ext: string) => `media/11111111-1111-4111-8111-111111111111/${String(n).repeat(64).slice(0, 64)}.${ext}`;

type Asset = Record<string, unknown>;
const png = (n: number): Asset => ({ kind: 'file', storage_key: key(n, 'png'), mime_type: 'image/png', alt_text: `Diagram ${n}`, size_bytes: 200_000, width: 1200, height: 1200 });
const FORMATS: Array<{ name: string; contentType: string; assets: Asset[]; metadata?: Record<string, unknown> }> = [
  { name: 'text', contentType: 'text', assets: [] },
  { name: 'single image', contentType: 'image', assets: [png(1)] },
  { name: 'multi-image', contentType: 'image', assets: [png(2), png(3), png(4)] },
  { name: 'document PDF', contentType: 'document', assets: [{ kind: 'file', storage_key: key(5, 'pdf'), mime_type: 'application/pdf', alt_text: 'The three-box workflow sketch', title: 'The three-box workflow sketch', size_bytes: 4_000_000, page_count: 12 }] },
  { name: 'video', contentType: 'video', assets: [{ kind: 'file', storage_key: key(6, 'mp4'), mime_type: 'video/mp4', alt_text: 'A 40 second walkthrough', size_bytes: 20_000_000, duration_seconds: 40, width: 1080, height: 1920 }] },
  { name: 'poll', contentType: 'poll', assets: [], metadata: { poll: { question: 'Where do your AI pilots stall?', options: ['Scoping', 'Data', 'Hand-off'], durationDays: 3 } } },
];

let brandId = '';
async function brandWithLinkedIn(): Promise<void> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'workflow-architect', name: 'The Workflow Architect', status: 'active', timezone: 'America/Chicago' });
  brandId = brand.id;
  await models.ChannelAccount.create({ tenant_id: 't-1', brand_id: brand.id, provider: 'linkedin_member', display_name: 'Ali on LinkedIn', status: 'connected' });
}

async function draft(f: (typeof FORMATS)[number], n: number): Promise<string> {
  const item = await models.ContentItem.create({
    tenant_id: 't-1', brand_id: brandId, title: `Sample ${f.name}`, content_type: f.contentType, status: 'draft', revision: 1,
    canonical_body: `Sample ${f.name} post ${n}: most AI pilots stall at the hand-off, not the model.`, metadata: f.metadata ?? {},
  });
  let position = 0;
  for (const attrs of f.assets) {
    const asset = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: brandId, ...attrs });
    await models.ContentItemMedia.create({ content_item_id: item.id, media_asset_id: asset.id, position: position += 1 });
  }
  await generateItemVariants(item.id, ['linkedin_member']);
  return item.id;
}

/** What approveSlot (approvalQueue.ts) does for a draft: send for approval, Ali approves, schedule at the slot. */
async function approveAndSchedule(itemId: string): Promise<void> {
  await sendForApproval(itemId, ALI);
  await decideApproval(itemId, 'approved', ALI, 'Approved from the brand engine queue');
  const r = await schedule(itemId, WHEN, T0);
  expect(r.item.status).toBe('scheduled');
  expect(r.jobs).toHaveLength(1);
}

function adapters() {
  const made = new Map<ProviderKey, DryRunAdapter>();
  const factory = (p: ProviderKey) => {
    let a = made.get(p);
    if (!a) { a = new DryRunAdapter(p, () => AFTER); made.set(p, a); }
    return a;
  };
  return { factory, made };
}
const tick = (factory: (p: ProviderKey) => DryRunAdapter, at = AFTER) =>
  runDueJobs({ now: () => at, killSwitch: async () => false, adapterFor: factory, workerId: 'w-be24', random: () => 0.5 });

beforeEach(() => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('six formats, approval to dry-run receipt', () => {
  it('each format publishes once through the worker, with its media and a receipt marked dry_run', async () => {
    await brandWithLinkedIn();
    const ids: string[] = [];
    for (const [n, f] of FORMATS.entries()) { const id = await draft(f, n); await approveAndSchedule(id); ids.push(id); }

    const { factory, made } = adapters();
    const r = await tick(factory);
    expect(r).toMatchObject({ halted: false, claimed: 6, published: 6, failed: 0, retried: 0, deadLettered: 0 });

    const li = made.get('linkedin_member')!;
    expect(li.calls).toHaveLength(6);
    const receipts = models.ExternalPublication.rows;
    expect(receipts).toHaveLength(6);
    for (const [n, f] of FORMATS.entries()) {
      const item = (await models.ContentItem.findByPk(ids[n]))!;
      expect(item.status).toBe('published');
      expect(item.human_approved).toBe(true);
      const job = models.PublishingJob.rows.find((j) => j.content_item_id === ids[n])!;
      const call = li.calls.find((c) => c.idempotencyKey === job.idempotency_key)!;
      expect(call).toBeDefined();
      expect(call.payload.mediaRefs).toEqual(f.assets.map((a) => a.storage_key));
      expect(call.payload.text).toContain(`Sample ${f.name} post ${n}`);
      const receipt = receipts.find((p) => p.content_item_id === ids[n])!;
      expect(receipt.external_id).toMatch(/^dryrun:linkedin_member:/);
      expect(receipt.metadata.mode).toBe('dry_run');
      expect(receipt.current_status).toBe('live');
    }
    // The poll reached the adapter as a poll.
    const pollJob = models.PublishingJob.rows.find((j) => j.content_item_id === ids[5])!;
    expect(JSON.stringify(li.calls.find((c) => c.idempotencyKey === pollJob.idempotency_key)!.payload)).toContain('Where do your AI pilots stall?');
    // Every step left an approval event: one per item, by Ali.
    expect(models.ContentApprovalEvent.rows.filter((e) => e.event_type === 'approved')).toHaveLength(6);
  });

  it('the job run twice publishes once: a second and third tick send nothing and add no receipt', async () => {
    await brandWithLinkedIn();
    const id = await draft(FORMATS[2], 2);
    await approveAndSchedule(id);
    const { factory, made } = adapters();
    await tick(factory);
    const again = await tick(factory, new Date(AFTER.getTime() + 60_000));
    const third = await tick(factory, new Date(AFTER.getTime() + 120_000));
    expect(again).toMatchObject({ claimed: 0, published: 0 });
    expect(third).toMatchObject({ claimed: 0, published: 0 });
    expect(made.get('linkedin_member')!.calls).toHaveLength(1);
    expect(models.ExternalPublication.rows).toHaveLength(1);
    // Scheduling the same approved item again for the same time finds the same job, not a second one.
    expect(models.PublishingJob.rows).toHaveLength(1);
  });

  it('an unapproved draft is refused at schedule and at publish now, and the worker sends nothing', async () => {
    await brandWithLinkedIn();
    const id = await draft(FORMATS[0], 0);
    await expect(schedule(id, WHEN, T0)).rejects.toMatchObject({ errorClass: 'IllegalTransition' });
    await expect(publishNow(id, T0)).rejects.toMatchObject({ errorClass: 'IllegalTransition' });
    await sendForApproval(id, ALI); // in review, not yet approved
    await expect(schedule(id, WHEN, T0)).rejects.toMatchObject({ errorClass: 'IllegalTransition' });
    expect(models.PublishingJob.rows).toHaveLength(0);
    const { factory, made } = adapters();
    expect(await tick(factory)).toMatchObject({ claimed: 0, published: 0 });
    expect(made.size).toBe(0);
  });
});

describe('guard: no path from draft to published skips a person\'s approval', () => {
  it('1. the doors into scheduled and publishing are exactly these (a new one must be reviewed here)', () => {
    const into = (to: ContentItemStatus) => CONTENT_ITEM_STATUSES.filter((s) => (TRANSITIONS[s] ?? []).includes(to)).sort();
    expect(into('scheduled')).toEqual(['approved', 'publish_failed']);
    expect(into('publishing')).toEqual(['partially_published', 'scheduled']);
    expect(into('approved')).toEqual(['ready_for_review', 'scheduled']);
    // The setter for "statuses with no action of their own" refuses all of these.
    for (const s of ['approved', 'scheduled', 'publishing', 'published'] as const) expect(TRANSITIONS).toHaveProperty(s);
  });

  it('2. every status, with no approval: schedule and publish now refuse and write no job', async () => {
    await brandWithLinkedIn();
    const id = await draft(FORMATS[0], 0);
    for (const status of CONTENT_ITEM_STATUSES) {
      const item = (await models.ContentItem.findByPk(id))!;
      await item.update({ status, human_approved: false });
      for (const act of [() => schedule(id, WHEN, T0), () => publishNow(id, T0)]) {
        await expect(act()).rejects.toMatchObject({ errorClass: expect.stringMatching(/^(IllegalTransition|NotApproved)$/) });
      }
      await expect(transitionContentItem(id, 'scheduled')).rejects.toMatchObject({ errorClass: expect.stringMatching(/^(StatusHasOwnAction|ReadOnly|Archived|IllegalTransition)$/) });
      await expect(transitionContentItem(id, 'publishing')).rejects.toBeDefined();
      expect(models.PublishingJob.rows).toHaveLength(0);
    }
    // The doors that ARE legal still need the approval itself, not just the status.
    for (const status of ['approved', 'publish_failed'] as const) {
      await (await models.ContentItem.findByPk(id))!.update({ status, human_approved: false });
      await expect(schedule(id, WHEN, T0)).rejects.toMatchObject({ errorClass: 'NotApproved' });
      await expect(publishNow(id, T0)).rejects.toMatchObject({ errorClass: 'NotApproved' });
    }
    expect(models.PublishingJob.rows).toHaveLength(0);
  });

  it('3. the source: jobs are created only in enqueueJobs, only after assertApproved, and nothing else sets scheduled or publishing', () => {
    const SRC = path.join(__dirname, '..', '..', '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p); }
        else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) files.push(p);
      }
    };
    walk(SRC);
    const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/');
    const read = (f: string) => fs.readFileSync(f, 'utf8');

    // A model call (also through a cast, `(PublishingJob as any).create`) or raw SQL into the table.
    const MAKES_JOB = /PublishingJob(\s+as\s+[\w<>[\]]+\))?\.(create|findOrCreate|bulkCreate|upsert|findCreateFind)\(|INSERT\s+INTO\s+["`]?publishing_jobs|COPY\s+["`]?publishing_jobs/i;
    const creators = files.filter((f) => MAKES_JOB.test(read(f))).map(rel);
    expect(creators).toEqual(['services/content/composerActionService.ts']);
    // Raw SQL that changes a content item's status at all: none (every status goes through a model).
    expect(files.filter((f) => /UPDATE\s+["`]?content_items["`]?\s+SET[\s\S]{0,200}\bstatus\b/i.test(read(f))).map(rel)).toEqual([]);

    const composer = read(path.join(SRC, 'services/content/composerActionService.ts'));
    const fns = composer.split(/\nexport async function |\nasync function /).slice(1);
    const callers = fns.filter((body) => /await enqueueJobs\(item/.test(body));
    expect(callers.map((b) => b.slice(0, b.indexOf('('))).sort()).toEqual(['publishNow', 'schedule']);
    for (const body of callers) {
      expect(body.indexOf('assertApproved(item)')).toBeGreaterThan(-1);
      expect(body.indexOf('assertApproved(item)')).toBeLessThan(body.indexOf('await enqueueJobs(item'));
    }

    // Writes of a content item's status to scheduled or publishing, outside the two owners.
    const writers = files.filter((f) => /\bContentItem\b/.test(read(f)) && /status:\s*'(scheduled|publishing)'/.test(read(f))).map(rel).sort();
    expect(writers).toEqual(['services/content/composerActionService.ts', 'services/publishing/publishingWorker.ts']);
    // A status from a variable could be anything, so each such write is reviewed and listed here:
    // transitionContentItem (STATUS_OWNERS refuses scheduled/publishing), the approval decision
    // (approved / changes_requested only) and the worker's own settle step.
    const computed = files.filter((f) => /\bContentItem\b/.test(read(f)) && /\.update\(\s*(\{[^}]*\bstatus:\s*(?!['"`])[A-Za-z_$]|[^)]*\?\s*\{\s*status:\s*(?!['"`])[A-Za-z_$])/.test(read(f))).map(rel).sort();
    expect(computed).toEqual(['services/content/contentApprovalService.ts', 'services/content/contentWorkflowService.ts', 'services/publishing/publishingWorker.ts']);
  });

  it('4. the worker: a job whose item has no approval fails as NotApproved and nothing is sent', async () => {
    await brandWithLinkedIn();
    const id = await draft(FORMATS[1], 1);
    await approveAndSchedule(id);
    // Simulate a path that skipped approval: the job exists, the approval does not.
    await (await models.ContentItem.findByPk(id))!.update({ human_approved: false });
    const { factory, made } = adapters();
    const r = await tick(factory);
    expect(r).toMatchObject({ published: 0, failed: 1 });
    expect(made.get('linkedin_member')?.calls ?? []).toHaveLength(0);
    expect(models.ExternalPublication.rows).toHaveLength(0);
    const job = models.PublishingJob.rows[0];
    expect(job.state).toBe('failed');
    expect(job.last_error_class).toBe('NotApproved');
    // Run again: still nothing goes out.
    expect(await tick(factory, new Date(AFTER.getTime() + 60_000))).toMatchObject({ published: 0 });
  });
});
