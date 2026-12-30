import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PollSchema } from '../../services/content/pollSpec';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { ContentItem } from '../../models';
import { adminTenantScope, scopeAllows } from '../../modules/tenancy/adminScopeBridge';
import { PROVIDER_KEYS, decidePublishMode, getProviderCapabilities, type ProviderKey } from '../../services/publishing/providerCapabilities';
import { CONTENT_ITEM_STATUSES, type ContentItemStatus } from '../../models/ContentItem';
import {
  editItemVariant,
  generateItemVariants,
  revertItemVariant,
  validateItem,
} from '../../services/content/composerService';
import { transitionContentItem, WorkflowError } from '../../services/content/contentWorkflowService';
import { generateItemLinks } from '../../services/content/composerLinkService';
import { updateItemDraft } from '../../services/content/composerEdits';
import { buildItemConfirmation } from '../../services/content/composerConfirmationService';
import { COMPOSER_ACTIONS, runComposerAction, type ComposerAction } from '../../services/content/composerActionService';
import { APPROVAL_DECISIONS, type ApprovalDecision } from '../../services/content/contentApprovalService';
import { withItemSlotLock } from '../../services/brandContent/queueLock';
import { decideSharedApproval } from '../../services/brandContent/sharedApproval';
import { brandSlotSummaries, checkBrandSlotContract } from '../../services/brandContent/sharedQueueView';
import type { ProgramView } from '../../services/brandContent/programStore';

/**
 * Marketing content composer API — spec 8.1 steps 1-7: draft, variants, validation.
 *
 * Named contentComposerRoutes because composerRoutes.ts already exists and is the CURRICULUM
 * composer (Experience Studio, /api/admin/composer, section 'program'). Different product,
 * different section, and the two must never be confused - so this one lives under
 * /api/admin/content and is mapped to 'campaigns' in mgmtSectionGate.
 *
 * Every body is Zod-validated before any service runs. Every item is resolved through the
 * tenant scope BEFORE it is read, for the reason brandRoutes gives: the services take a bare
 * id and check nothing.
 */

const router = Router();
const UUID = z.string().uuid();
const providerSchema = z.enum(PROVIDER_KEYS as unknown as [string, ...string[]]);
const contentTypeSchema = z.enum(['text', 'image', 'video', 'carousel', 'thread', 'link', 'poll', 'document']);

const CreateDraftSchema = z.object({
  brand_id: UUID,
  campaign_id: UUID.nullable().optional(),
  title: z.string().trim().min(1).max(200),
  canonical_body: z.string().max(20000).default(''),
  content_type: contentTypeSchema.default('text'),
  // Governance inputs the check needs that the row does not otherwise carry.
  is_paid: z.boolean().default(false),
  has_offer: z.boolean().default(false),
  kinds: z.array(z.string()).default([]),
  /** A page this platform built. Validated against the item's brand before it is stored. */
  landing_page_id: UUID.nullable().optional(),
  /** A destination that is not ours to build. */
  destination_url: z.string().trim().url().max(2048).nullable().optional(),
  /** Required by validation when content_type is `poll`; ignored otherwise. */
  poll: PollSchema.nullable().optional(),
}).strict();

const UpdateDraftSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  canonical_body: z.string().max(20000).optional(),
  content_type: contentTypeSchema.optional(),
  scheduled_for: z.string().datetime().nullable().optional(),
  /** Null clears the selection; absent leaves it. Validated against the item's brand. */
  landing_page_id: UUID.nullable().optional(),
  destination_url: z.string().trim().url().max(2048).nullable().optional(),
  /** Null clears the poll; absent leaves it. */
  poll: PollSchema.nullable().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

const GenerateSchema = z.object({ providers: z.array(providerSchema).min(1) }).strict();
const EditVariantSchema = z.object({ text: z.string().max(20000) }).strict();
const TransitionSchema = z.object({ to: z.enum(CONTENT_ITEM_STATUSES as unknown as [string, ...string[]]) }).strict();
// Shape only. The allowlist check needs the brand domains and runs in the service (422).
/**
 * `destination_url` is OPTIONAL now. When it is absent the destination is read from the item -
 * the landing page the operator selected, or the URL they typed - which is the whole point of
 * storing it. Passing one explicitly still works and wins, so nothing that called this before
 * behaves differently.
 */
const LinksSchema = z.object({
  destination_url: z.string().trim().url().max(2048).optional(),
}).strict();
const ActionSchema = z.object({
  action: z.enum(COMPOSER_ACTIONS as unknown as [string, ...string[]]),
  scheduled_for: z.string().datetime({ offset: true }).optional(),
}).strict();
const ApprovalSchema = z.object({
  decision: z.enum(APPROVAL_DECISIONS as unknown as [string, ...string[]]),
  note: z.string().trim().max(2000).nullable().optional(),
  /** The revision the reviewer is looking at. Optional; a brand-engine post uses it as the queue does (sharedApproval.ts). */
  revision: z.number().int().positive().optional(),
}).strict();
const ListSchema = z.object({
  brand_id: UUID.optional(),
  status: z.enum(CONTENT_ITEM_STATUSES as unknown as [string, ...string[]]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

const NOT_FOUND = { error: 'Not found', error_class: 'NotFound' };

function bad(res: Response, details: unknown): void {
  res.status(400).json({ error: 'Validation failed', error_class: 'ValidationError', details });
}

function fail(res: Response, err: unknown, event: string): void {
  if (err instanceof WorkflowError) {
    res.status(err.status).json({ error: err.message, error_class: err.errorClass });
    return;
  }
  const e = err as { name?: string; message?: string };
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'content', event, outcome: 'failure',
    error_class: e?.name ?? 'Error', context: { message: String(e?.message ?? e).slice(0, 200) },
  }));
  res.status(500).json({ error: 'Composer operation failed', error_class: 'InternalError' });
}

/**
 * Check a selected landing page against the brand it is being attached to.
 *
 * The rules live in `landingPageSelection` because three callers need the same answer and the
 * reasons are Ali's, not obvious: only a page this platform built, only this brand's pages, and
 * only one that is already published. Returns the page so the caller can derive its URL.
 */
async function checkSelectedLandingPage(landingPageId: string, brandId: string | null) {
  const { LandingPage, Brand } = await import('../../models');
  const { assertSelectable } = await import('../../services/marketing/landingPageSelection');
  const page = await LandingPage.findByPk(landingPageId);
  const brand = brandId ? await Brand.findByPk(brandId) : null;
  return assertSelectable(page as never, brand ? { id: brand.id, slug: brand.slug } : null);
}

/** Load an item the caller may see, or null - a 404 for foreign tenants, never a 403. */
async function visibleItem(req: Request, id: string): Promise<ContentItem | null> {
  const scope = await adminTenantScope(req.admin);
  const item = await ContentItem.findByPk(id);
  if (!item || !scopeAllows(scope, item.tenant_id)) return null;
  return item;
}

function actorOf(req: Request) {
  return { adminId: req.admin?.sub ?? null, email: req.admin?.email ?? null };
}

/**
 * Draft the canonical message from a topic. A convenience at the START of the composer, not a
 * shortcut past anything: the draft lands in the same editable box, and goes through the same
 * validation, approval and publishing path as anything typed by hand.
 */
const DraftSchema = z.object({
  topic: z.string().trim().min(3).max(500),
  brand_id: UUID,
  campaign_id: UUID.nullable().optional(),
  content_type: z.string().trim().max(32).optional(),
  is_paid: z.boolean().optional(),
  has_offer: z.boolean().optional(),
  destination_url: z.string().trim().url().max(2048).nullable().optional(),
  /**
   * The item being drafted for, so the copy can be written from what was actually uploaded.
   *
   * Optional because the usual order is topic first, attachment later - a draft with nothing
   * attached is the normal case and must keep working.
   */
  content_item_id: UUID.nullable().optional(),
}).strict();

router.post('/api/admin/content/draft-message', requireAdmin, async (req: Request, res: Response) => {
  const parsed = DraftSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    const scope = await adminTenantScope(req.admin);
    if (scope.mode === 'denied') return void res.status(404).json(NOT_FOUND);
    const { Brand } = await import('../../models');
    const brand = await Brand.findByPk(parsed.data.brand_id);
    if (!brand || !scopeAllows(scope, brand.tenant_id)) {
      return void res.status(404).json({ error: 'Brand not found', error_class: 'NotFound' });
    }

    // TENANCY, before the media is read. describeItemMedia takes a bare id and will happily
    // describe any item's attachments, so an id from another tenant would otherwise have its
    // images sent to a vision model on this admin's behalf. Checked here, where the scope is.
    const itemId = parsed.data.content_item_id ?? null;
    if (itemId && !(await visibleItem(req, itemId))) {
      return void res.status(404).json(NOT_FOUND);
    }

    const { draftCanonicalMessage } = await import('../../services/content/composerDraftService');
    const draft = await draftCanonicalMessage({
      topic: parsed.data.topic,
      brandId: parsed.data.brand_id,
      campaignId: parsed.data.campaign_id ?? null,
      contentType: parsed.data.content_type,
      isPaid: parsed.data.is_paid,
      hasOffer: parsed.data.has_offer,
      destinationUrl: parsed.data.destination_url ?? null,
      contentItemId: itemId,
    });
    res.json(draft);
  } catch (err) { fail(res, err, 'composer_draft_failed'); }
});

router.post('/api/admin/content', requireAdmin, async (req: Request, res: Response) => {
  const parsed = CreateDraftSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    const scope = await adminTenantScope(req.admin);
    if (scope.mode === 'denied') return void res.status(404).json(NOT_FOUND);

    // The brand fixes the tenant. Resolved server-side, never taken from the body.
    const { Brand } = await import('../../models');
    const brand = await Brand.findByPk(parsed.data.brand_id);
    if (!brand || !scopeAllows(scope, brand.tenant_id)) return void res.status(404).json({ error: 'Brand not found', error_class: 'NotFound' });

    // Validated BEFORE the row exists, so a bad selection never gets stored and then rejected
    // later at publish time.
    if (parsed.data.landing_page_id) {
      await checkSelectedLandingPage(parsed.data.landing_page_id, brand.id);
    }

    const item = await ContentItem.create({
      tenant_id: brand.tenant_id,
      brand_id: brand.id,
      campaign_id: parsed.data.campaign_id ?? null,
      title: parsed.data.title,
      canonical_body: parsed.data.canonical_body,
      content_type: parsed.data.content_type,
      landing_page_id: parsed.data.landing_page_id ?? null,
      destination_url: parsed.data.destination_url ?? null,
      status: 'draft',
      // `created_by` is a UUID column: the admin id (`sub`), never the email. Writing the
      // email here 500'd every "Create draft" on production (found 2026-09-11, T032).
      created_by: req.admin?.sub ?? null,
      metadata: { isPaid: parsed.data.is_paid, hasOffer: parsed.data.has_offer, kinds: parsed.data.kinds, ...(parsed.data.poll ? { poll: parsed.data.poll } : {}) },
      // Sequelize's creation-attributes type predates the model's `declare` fields (repo idiom).
    } as any);
    res.status(201).json({ item });
  } catch (err) { fail(res, err, 'composer_create_failed'); }
});

// The channel picker reads limits and publish mode from the registry, so the frontend never
// carries a second copy of X's 280 - the same reason composerValidation reads nothing else.
router.get('/api/admin/content/providers', requireAdmin, (_req: Request, res: Response) => {
  res.json({
    providers: PROVIDER_KEYS.map((key) => {
      const caps = getProviderCapabilities(key);
      const decision = decidePublishMode(caps, 'publish');
      return {
        provider: key,
        displayName: caps.displayName,
        contentTypes: caps.contentTypes,
        maxChars: caps.text.maxChars,
        // The shapes this network renders media in. The preview frames an attachment in the
        // nearest one and states what the crop costs, so these come from the dated registry
        // rather than being restated in the UI, where they would drift out of step with it.
        imageRatios: caps.image?.aspectRatios ?? [],
        videoRatios: caps.video?.aspectRatios ?? [],
        linkBehavior: caps.linkBehavior,
        mode: decision.mode,
        reasons: decision.mode === 'handoff' ? decision.reasons : [],
        asOf: caps.asOf,
      };
    }),
  });
});

router.get('/api/admin/content', requireAdmin, async (req: Request, res: Response) => {
  const parsed = ListSchema.safeParse(req.query);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    const scope = await adminTenantScope(req.admin);
    if (scope.mode === 'denied') return void res.json({ items: [], scope_mode: scope.mode });
    const where: Record<string, unknown> = { archived_at: null };
    if (scope.mode === 'scoped') where.tenant_id = scope.tenantIds;
    if (parsed.data.brand_id) where.brand_id = parsed.data.brand_id;
    if (parsed.data.status) where.status = parsed.data.status;
    const items = await ContentItem.findAll({ where, order: [['updated_at', 'DESC']], limit: parsed.data.limit });
    // A brand-engine post also carries its slot's time and media (sharedQueueView.ts); every other item is unchanged.
    const slots = await brandSlotSummaries(items.map((i) => ({ id: i.id, content_type: i.content_type })));
    checkBrandSlotContract([...slots.values()]);
    const out = slots.size === 0 ? items : items.map((i) => (slots.has(i.id) ? { ...i.toJSON(), brand_slot: slots.get(i.id) } : i));
    res.json({ items: out, scope_mode: scope.mode });
  } catch (err) { fail(res, err, 'composer_list_failed'); }
});

router.get('/api/admin/content/:id', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  try {
    const item = await visibleItem(req, id.data);
    if (!item) return void res.status(404).json(NOT_FOUND);
    const { ContentVariant } = await import('../../models');
    const variants = await ContentVariant.findAll({ where: { content_item_id: item.id }, order: [['provider', 'ASC']] });
    res.json({ item, variants });
  } catch (err) { fail(res, err, 'composer_read_failed'); }
});

router.patch('/api/admin/content/:id', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  const parsed = UpdateDraftSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    const existing = await visibleItem(req, id.data);
    if (!existing) return void res.status(404).json(NOT_FOUND);
    // Against THIS item's brand, not one from the body. Null clears the selection and needs no
    // check - there is nothing to point at.
    if (parsed.data.landing_page_id) {
      await checkSelectedLandingPage(parsed.data.landing_page_id, existing.brand_id);
    }
    const { item, invalidation } = await updateItemDraft(id.data, parsed.data, actorOf(req));
    res.json({ item, invalidation });
  } catch (err) { fail(res, err, 'composer_update_failed'); }
});

router.post('/api/admin/content/:id/variants/generate', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  const parsed = GenerateSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    const { result: variants, item, invalidation } = await generateItemVariants(id.data, parsed.data.providers as ProviderKey[], actorOf(req));
    res.json({ variants, item, invalidation });
  } catch (err) { fail(res, err, 'composer_generate_failed'); }
});

router.patch('/api/admin/content/:id/variants/:provider', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  const provider = providerSchema.safeParse(req.params.provider);
  if (!id.success || !provider.success) return bad(res, { id: id.success, provider: provider.success });
  const parsed = EditVariantSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    const { result: variant, item, invalidation } = await editItemVariant(id.data, provider.data as ProviderKey, parsed.data.text, actorOf(req));
    res.json({ variant, item, invalidation });
  } catch (err) { fail(res, err, 'composer_edit_failed'); }
});

router.post('/api/admin/content/:id/variants/:provider/revert', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  const provider = providerSchema.safeParse(req.params.provider);
  if (!id.success || !provider.success) return bad(res, { id: id.success, provider: provider.success });
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    const { result: variant, item, invalidation } = await revertItemVariant(id.data, provider.data as ProviderKey, actorOf(req));
    res.json({ variant, item, invalidation });
  } catch (err) { fail(res, err, 'composer_revert_failed'); }
});

router.post('/api/admin/content/:id/validate', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    res.json(await validateItem(id.data));
  } catch (err) { fail(res, err, 'composer_validate_failed'); }
});

router.post('/api/admin/content/:id/transition', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  const parsed = TransitionSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    const { item, result } = await transitionContentItem(id.data, parsed.data.to as ContentItemStatus);
    res.json({ item, result });
  } catch (err) { fail(res, err, 'composer_transition_failed'); }
});

router.post('/api/admin/content/:id/links', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  const parsed = LinksSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    const item = await visibleItem(req, id.data);
    if (!item) return void res.status(404).json(NOT_FOUND);

    // An explicit URL still wins, so every existing caller behaves exactly as before. Otherwise
    // the destination comes from the item - which is the point of storing it, and the reason a
    // reload no longer loses the page the operator picked.
    let destination = parsed.data.destination_url?.trim() ?? null;
    if (!destination) {
      const { LandingPage, Brand } = await import('../../models');
      const { itemDestination } = await import('../../services/marketing/landingPageSelection');
      const page = item.landing_page_id ? await LandingPage.findByPk(item.landing_page_id) : null;
      const brand = item.brand_id ? await Brand.findByPk(item.brand_id) : null;
      destination = itemDestination(
        { landing_page_id: item.landing_page_id, destination_url: item.destination_url },
        page ? { slug: page.slug } : null,
        brand ? { id: brand.id, slug: brand.slug } : null,
      ).url;
    }
    if (!destination) {
      return void res.status(400).json({
        error: 'This post has no destination yet. Choose a landing page, or give it a URL.',
        error_class: 'NoDestination',
      });
    }

    res.json({ links: await generateItemLinks(id.data, destination, req.admin?.sub ?? null, actorOf(req)) });
  } catch (err) { fail(res, err, 'composer_links_failed'); }
});

router.get('/api/admin/content/:id/confirmation', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    res.json({ confirmation: await buildItemConfirmation(id.data) });
  } catch (err) { fail(res, err, 'composer_confirmation_failed'); }
});

router.post('/api/admin/content/:id/action', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  const parsed = ActionSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    const actor = actorOf(req);
    const when = parsed.data.scheduled_for ? new Date(parsed.data.scheduled_for) : null;
    const result = await runComposerAction(id.data, parsed.data.action as ComposerAction, actor, when);
    res.json({
      action: result.action,
      item: result.item,
      approval_request_id: result.approvalRequestId,
      jobs: result.jobs,
      validation: result.validation ? { ok: result.validation.ok, blockers: result.validation.providers.blockers } : null,
    });
  } catch (err) { fail(res, err, 'composer_action_failed'); }
});

// The reviewer's decision. Separate from /action because a different person makes it: the
// author sends for approval, the reviewer decides, and the audit trail keeps them apart.
router.post('/api/admin/content/:id/approval', requireAdmin, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return bad(res, id.error.flatten());
  const parsed = ApprovalSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error.flatten());
  try {
    if (!(await visibleItem(req, id.data))) return void res.status(404).json(NOT_FOUND);
    const actor = actorOf(req);
    // A brand slot's post takes the same per-slot lock as the queue (BE7.4 BREAK: one action at a time per slot), and is
    // decided by the brand queue's own approver rule and approve (sharedApproval.ts): approving here also schedules it at
    // its slot's time. A post on no slot is decided exactly as before.
    const authorize = async (program: ProgramView) => {
      const { adminQueueAccess } = await import('./brandContentQueueRoutes'); // loaded only for a brand post
      return !!(await adminQueueAccess().actorFor(req, program));
    };
    const { item, request } = await withItemSlotLock(id.data, () => decideSharedApproval(id.data, parsed.data.decision as ApprovalDecision, actor, parsed.data.note ?? null, authorize, { seenRevision: parsed.data.revision ?? null }));
    res.json({ item, request });
  } catch (err) { fail(res, err, 'composer_approval_failed'); }
});

export default router;
