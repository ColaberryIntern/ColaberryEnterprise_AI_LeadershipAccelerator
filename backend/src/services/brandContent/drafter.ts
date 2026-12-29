/**
 * The drafter (BE3.4, BCE-16, NF-6): for each planned slot of an enabled brand, one draft in the brand's
 * voice and the slot's format, written from the idea alone.
 *
 * One slot: cap check -> model call (JSON) -> one repair pass if the reply breaks the contract -> the
 * source-line check (unsupported specifics become `[check: ...]` placeholders) -> one guarded save
 * (drafterStore.ts) -> the LinkedIn variant and validateItem. The draft records model, prompt version and
 * source idea in metadata.draft. (Not in ContentItem.ai_model: governance blocks any item with ai_model and
 * no human approval at send_for_approval, before a human can approve it; logged for the checkpoint.)
 *
 * FAILURE MODES, handled:
 *   - daily cap reached (or the usage read fails: capStatus fails closed): drafting stops for that brand and
 *     Ali gets ONE email per brand per Central day (sendOnce ledger key). The slots stay planned.
 *   - timeout / rate limit / upstream error: logged with its error class, slot stays planned; after 2 in a
 *     row the brand stops for this run (circuit). The OpenAI client retries once (maxRetries 1), no more.
 *   - malformed reply twice: logged as MalformedDraft, slot stays planned.
 *   - slot or idea changed under us: the save rolls back, nothing is half-written.
 * VIDEO SLOTS (BE5.4, BCE-14): the prompt adds the business-framing template, the reply must carry the four framing
 * fields, the slot always gets exactly one call to action (videoCta), and businessFraming.checkFraming runs on the final
 * body. The result is stored in metadata.draft.framing; approval re-checks the current body (contentApprovalService).
 * OFFER POSTS (BE7.1, BCE-25/27): a proof_offer post ends with its own tracked link, made before the draft is saved so the
 * saved body is complete. No link, no draft: the slot stays planned (TrackedLinkError) and the next run tries again. If the
 * save loses a race, the unused link is archived.
 * SHARED APPROVAL QUEUE (Ali, 2026-12-29): each saved draft is sent for approval right away (reviewSend.ts), so it shows
 * in the Brands page Approvals tab while it waits. A refusal leaves it a draft with the reason on it.
 * Not handled here: media (BE3.5 renders carousels; clip media is clipProduce.ts).
 */
import { randomUUID } from 'crypto';
import { blockedSendResult } from '../email/emailPurpose';
import { centralDateKey } from '../centralDate';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import { computeCostUsd } from '../../utils/aiCost';
import { COMPOSER_DRAFT_MODEL, COMPOSER_DRAFT_TIMEOUT_MS, findPlaceholders } from '../content/composerDraftService';
import { listPrograms, type ProgramView } from './programStore';
import { capStatus, recordUsage, sequelizeUsageStore, type UsageStore } from './aiUsage';
import { defaultHealthDeps, type HealthJobDeps } from './linkedInHealthJob';
import { DRAFT_PROMPT_VERSION, VIDEO_DRAFT_PROMPT_VERSION, draftMessages, parseDraft, type DraftOut, type VoiceFields } from './draftPrompt';
import { checkFraming } from './businessFraming';
import { checkSources } from './sourceCheck';
import { sequelizeDrafterStore, type DraftableSlot, type DrafterStore } from './drafterStore';
import { destinationFor, mintOfferLink, sequelizeLinkStore, type MintedLink } from './trackedLinks';
import { ENGINE_ACTOR, sendToSharedQueue, type ReviewSendResult } from './reviewSend';

export type Message = { role: 'system' | 'user' | 'assistant'; content: string };
export interface Completion { text: string; model: string; promptTokens: number; completionTokens: number }
export type Completer = (messages: Message[]) => Promise<Completion>;

export interface OfferLinker {
  mint(p: Parameters<typeof mintOfferLink>[0]): Promise<MintedLink>;
  retire(linkId: string): Promise<void>;
}

export interface DrafterDeps {
  links: OfferLinker;
  programs: () => Promise<ProgramView[]>;
  store: DrafterStore;
  usage: UsageStore;
  complete: Completer;
  notify: Pick<HealthJobDeps, 'sendOnce' | 'sendMail' | 'recipientFor' | 'killSwitch'>;
  now: () => Date;
  correlationId?: () => string;
  /** Sends the new draft into the shared approval queue (reviewSend.ts). Absent: the draft waits as a draft (tests). */
  review?: (itemId: string) => Promise<ReviewSendResult>;
}

export const openAiCompleter: Completer = async (messages) => {
  const client = getInstrumentedOpenAI({ workflow_id: 'brand_content_draft', prompt_version: DRAFT_PROMPT_VERSION }, { timeout: COMPOSER_DRAFT_TIMEOUT_MS, maxRetries: 1 });
  const res = await client.chat.completions.create({ model: COMPOSER_DRAFT_MODEL, temperature: 0.5, response_format: { type: 'json_object' }, messages });
  return { text: res.choices[0]?.message?.content ?? '', model: res.model ?? COMPOSER_DRAFT_MODEL, promptTokens: res.usage?.prompt_tokens ?? 0, completionTokens: res.usage?.completion_tokens ?? 0 };
};

export const defaultDrafterDeps = (): DrafterDeps => {
  const h = defaultHealthDeps();
  return {
    programs: listPrograms, store: sequelizeDrafterStore, usage: sequelizeUsageStore, complete: openAiCompleter, now: () => new Date(),
    links: { mint: (p) => mintOfferLink(p), retire: (id) => sequelizeLinkStore.retire(id) },
    review: (itemId) => sendToSharedQueue(itemId, ENGINE_ACTOR),
    notify: { sendOnce: h.sendOnce, sendMail: h.sendMail, recipientFor: h.recipientFor, killSwitch: h.killSwitch },
  };
};

const CONTENT_TYPE: Record<string, string> = { image: 'image', multi_image: 'carousel', document: 'document', video: 'video' };
export const DRAFT_HORIZON_DAYS = 14;
export const CIRCUIT_AFTER = 2;

/** A video slot: its grid format is video, or it is a video slot posting as its fallback format until the media is ready. */
export const isVideoSlot = (slot: Pick<DraftableSlot, 'format' | 'fallback_format' | 'state'>): boolean =>
  slot.format === 'video' || slot.fallback_format != null || slot.state === 'needs_media';

/**
 * The one call to action a video post carries (BCE-14: exactly one next step, by audience). A slot that names learner or
 * business keeps it; any other value (none, by_clip, either) resolves by pillar: a build slot speaks to learners
 * ("Join the next one"), every other pillar to businesses ("Start with our AI interview").
 */
export function videoCta(slot: Pick<DraftableSlot, 'cta_audience' | 'pillar'>): 'learner' | 'business' {
  if (slot.cta_audience === 'learner' || slot.cta_audience === 'business') return slot.cta_audience;
  return slot.pillar === 'build' ? 'learner' : 'business';
}

export type SlotOutcome =
  | { outcome: 'drafted'; item_id: string; placeholders: number; unsupported: number; valid: boolean; review: 'sent' | 'refused' | 'not_sent' }
  | { outcome: 'cap' }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; error_class: string; upstream: boolean };

function errorClassOf(err: unknown): string {
  const e = err as { name?: string; status?: number; code?: string };
  if (/timeout/i.test(`${e?.name ?? ''} ${e?.code ?? ''}`)) return 'TimeoutError';
  if (e?.status === 429) return 'RateLimitError';
  if (e?.status === 401 || e?.status === 403) return 'AuthError';
  return 'UpstreamUnavailable';
}

async function call(program: ProgramView, messages: Message[], d: DrafterDeps): Promise<Completion> {
  const out = await d.complete(messages);
  await recordUsage(d.usage, program.brand_id, 'draft', computeCostUsd(out.model, out.promptTokens, out.completionTokens) ?? 0, d.now());
  return out;
}

export async function draftSlot(program: ProgramView, slot: DraftableSlot, d: DrafterDeps, log: Logger): Promise<SlotOutcome> {
  const capUsd = Number(program.fields.daily_ai_cap_usd ?? 5);
  if ((await capStatus(d.usage, program.brand_id, capUsd, d.now())).reached) return { outcome: 'cap' };
  const idea = await d.store.idea(program.brand_id, slot.idea_item_id);
  if (!idea || !idea.body.trim()) return { outcome: 'skipped', reason: 'idea_missing' };

  const labels = (program.fields.slot_grid as { slots?: Array<{ day: string; slot_key: string; label?: string }> } | undefined)?.slots ?? [];
  const day = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'][(new Date(`${slot.local_date}T12:00:00Z`).getUTCDay() + 6) % 7];
  const video = isVideoSlot(slot);
  const messages: Message[] = draftMessages({
    voice: (program.fields.voice ?? {}) as VoiceFields, slotLabel: labels.find((s) => s.day === day && s.slot_key === slot.slot_key)?.label ?? null,
    pillar: slot.pillar, format: slot.format, needsMedia: slot.state === 'needs_media', ideaTitle: idea.title, ideaText: idea.body, video,
  });

  let out: Completion;
  let draft: DraftOut | null = null;
  try {
    out = await call(program, messages, d);
    let parsed = parseDraft(out.text, { video });
    if (!parsed.ok) {
      log('warn', 'brand_draft_repair', { slot_id: slot.id, problems: parsed.problems });
      if ((await capStatus(d.usage, program.brand_id, capUsd, d.now())).reached) return { outcome: 'cap' };
      out = await call(program, [...messages, { role: 'assistant', content: out.text }, { role: 'user', content: `Fix these problems and return the JSON only:\n${parsed.problems.join('\n')}` }], d);
      parsed = parseDraft(out.text, { video });
    }
    if (!parsed.ok) return { outcome: 'failed', error_class: 'MalformedDraft', upstream: false };
    draft = parsed.draft;
  } catch (err) {
    return { outcome: 'failed', error_class: errorClassOf(err), upstream: true };
  }

  const check = checkSources(draft.body, draft.sources, `${idea.title}\n${idea.body}`);
  const ctas = (program.fields.ctas ?? {}) as Record<string, { text?: string; destination?: string } | undefined>;
  const ctaKey = video ? videoCta(slot) : slot.cta_audience;
  const cta = ctaKey && ctaKey !== 'none' ? ctas[ctaKey] : undefined;
  const offer = slot.pillar === 'proof_offer';
  const itemId = randomUUID();
  let link: MintedLink | null = null;
  if (offer) {
    try {
      link = await d.links.mint({ tenantId: program.tenant_id, brandId: program.brand_id, itemId, slot, destination: destinationFor(program.fields, ctaKey) });
    } catch (err) {
      log('error', 'brand_offer_link_failed', { slot_id: slot.id, message: String((err as Error)?.message ?? '').slice(0, 200) }, 'TrackedLinkError');
      return { outcome: 'failed', error_class: 'TrackedLinkError', upstream: false };
    }
  }
  const tags = draft.hashtags.slice(0, 3).map((t) => (t.startsWith('#') ? t : `#${t}`));
  const body = [check.body, tags.join(' '), cta?.text ?? '', link?.url ?? ''].filter((s) => s.trim()).join('\n\n');
  const placeholders = findPlaceholders(check.body);
  const ctaTexts = Object.values(ctas).map((c) => c?.text ?? '').filter((t) => t.trim());
  const framing = video ? { fields: draft.framing ?? {}, cta_texts: ctaTexts, check: checkFraming(body, draft.framing ?? null, ctaTexts) } : null;

  const saving = d.store.save({
    id: itemId, tenant_id: program.tenant_id, brand_id: program.brand_id, slot_id: slot.id, idea_id: slot.idea_item_id, title: draft.title, body,
    content_type: CONTENT_TYPE[slot.format] ?? 'text', destination_url: link?.destination ?? cta?.destination ?? null,
    metadata: {
      isPaid: false, hasOffer: offer, kinds: [],
      draft: {
        model: out.model, prompt_version: video ? VIDEO_DRAFT_PROMPT_VERSION : DRAFT_PROMPT_VERSION, idea_id: slot.idea_item_id, slot_id: slot.id, cta_key: ctaKey,
        sources: draft.sources, placeholders, source_check: { ok: check.ok, problems: check.problems }, media_plan: draft.media_plan,
        needs_media: slot.state === 'needs_media',
        ...(framing ? { video: true, framing } : {}),
        ...(link ? { link: { tracked_link_id: link.id, url: link.url } } : {}),
      },
    },
  });
  let res: Awaited<typeof saving>;
  try {
    res = await saving;
  } catch (err) {
    await retireUnused(link, d, log);
    throw err;
  }
  if (!res.saved) {
    await retireUnused(link, d, log);
    return { outcome: 'skipped', reason: res.reason };
  }
  // The draft is committed; the variant and validation are follow-ups. A failure here is logged, not thrown,
  // so the brand's run goes on. The draft is still gated: sendForApproval runs validateItem again.
  let valid = false;
  let finished = false;
  try {
    valid = (await d.store.finish(res.item_id, link?.id ?? null)).ok;
    finished = true;
  } catch (err) {
    log('error', 'brand_draft_finish_failed', { slot_id: slot.id, item_id: res.item_id, message: String((err as Error)?.message ?? '').slice(0, 200) }, (err as Error)?.name || 'UnknownError');
  }
  if (framing && !framing.check.ok) log('warn', 'brand_draft_framing_incomplete', { slot_id: slot.id, item_id: res.item_id, missing: framing.check.missing, next_steps: framing.check.next_steps });
  const review = finished ? await sendForReview(res.item_id, slot.id, d, log) : 'not_sent';
  return { outcome: 'drafted', item_id: res.item_id, placeholders: placeholders.length, unsupported: check.problems.length, valid: valid && (framing?.check.ok ?? true), review };
}

/**
 * One approval process (Ali, 2026-12-29): the new draft goes straight into the shared approval queue. A refusal leaves
 * it a draft with the reason on the post (reviewSend.ts) and is logged with its class; an unexpected error is logged
 * too and the brand's run goes on. Either way the brand engine's Approve still sends it. With no variant (finish
 * failed) nothing is sent: the composer gate would refuse it anyway.
 */
async function sendForReview(itemId: string, slotId: string, d: DrafterDeps, log: Logger): Promise<'sent' | 'refused' | 'not_sent'> {
  if (!d.review) return 'not_sent';
  try {
    const r = await d.review(itemId);
    if (r.outcome === 'refused') {
      log('warn', 'brand_draft_review_refused', { slot_id: slotId, item_id: itemId, message: r.refusal.message.slice(0, 200) }, r.refusal.error_class);
      return 'refused';
    }
    return r.outcome === 'sent' || r.outcome === 'already' ? 'sent' : 'not_sent';
  } catch (err) {
    log('error', 'brand_draft_review_send_failed', { slot_id: slotId, item_id: itemId, message: String((err as Error)?.message ?? '').slice(0, 200) }, (err as Error)?.name || 'UnknownError');
    return 'not_sent';
  }
}

/** The post was not saved, so nothing can use its link. A failed archive is logged: it must not stop the brand's other slots. */
async function retireUnused(link: MintedLink | null, d: DrafterDeps, log: Logger): Promise<void> {
  if (!link) return;
  try {
    await d.links.retire(link.id);
  } catch (err) {
    log('error', 'brand_offer_link_retire_failed', { link_id: link.id, message: String((err as Error)?.message ?? '').slice(0, 200) }, 'TrackedLinkError');
  }
}

export type Logger = (level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass?: string) => void;

export interface BrandDraftReport { brand_id: string; drafted: number; skipped: number; failed: Array<{ slot_id: string; error_class: string }>; stopped: null | 'cap' | 'circuit'; cap_email: string | null }

async function emailCap(program: ProgramView, waiting: number, d: DrafterDeps, cid: string): Promise<string> {
  if (await d.notify.killSwitch()) return 'kill_switch';
  const day = centralDateKey(d.now().getTime());
  const to = await d.notify.recipientFor((program.fields.approver_admin_id as string | null) ?? null);
  const subject = 'Brand drafting paused for today: daily AI limit reached';
  const text = `Drafting stopped for today because the brand's daily AI limit of $${Number(program.fields.daily_ai_cap_usd ?? 5).toFixed(2)} was reached.\n\n`
    + `${waiting} planned post${waiting === 1 ? '' : 's'} will be drafted tomorrow at 5:30 AM Central, or raise the limit in the content program to continue today.`;
  const r = await d.notify.sendOnce({ recipient: to, subject, businessEventId: `brand-draft-cap:${program.brand_id}:${day}`, correlationId: cid }, async () => {
    try {
      const info = await d.notify.sendMail({ to, subject, text });
      // Stop guard R5: a kill-switch block (flag on, or unreadable) is a hold, never a send.
      const blocked = blockedSendResult(info);
      if (blocked) return { ok: false, error: blocked.error, errorClass: blocked.errorClass };
      return { ok: true, messageId: info?.messageId };
    } catch (err) {
      return { ok: false, error: String((err as Error)?.message ?? err).slice(0, 200), errorClass: (err as Error)?.name ?? 'SendError' };
    }
  });
  return r.outcome;
}

export async function draftBrand(program: ProgramView, d: DrafterDeps, log: Logger, cid: string): Promise<BrandDraftReport> {
  const now = d.now();
  const slots = await d.store.draftable(program.brand_id, now, new Date(now.getTime() + DRAFT_HORIZON_DAYS * 86_400_000));
  const report: BrandDraftReport = { brand_id: program.brand_id, drafted: 0, skipped: 0, failed: [], stopped: null, cap_email: null };
  let upstreamInARow = 0;
  for (const [i, slot] of slots.entries()) {
    const r = await draftSlot(program, slot, d, log);
    if (r.outcome === 'cap') {
      report.stopped = 'cap';
      report.cap_email = await emailCap(program, slots.length - i, d, cid);
      log('warn', 'brand_draft_cap_reached', { brand_id: program.brand_id, waiting: slots.length - i, email: report.cap_email });
      break;
    }
    if (r.outcome === 'failed') {
      report.failed.push({ slot_id: slot.id, error_class: r.error_class });
      log('error', 'brand_draft_failed', { brand_id: program.brand_id, slot_id: slot.id }, r.error_class);
      upstreamInARow = r.upstream ? upstreamInARow + 1 : 0;
      if (upstreamInARow >= CIRCUIT_AFTER) { report.stopped = 'circuit'; log('error', 'brand_draft_circuit_open', { brand_id: program.brand_id }, 'UpstreamUnavailable'); break; }
      continue;
    }
    upstreamInARow = 0;
    if (r.outcome === 'skipped') { report.skipped += 1; continue; }
    report.drafted += 1;
    log('info', 'brand_draft_created', { brand_id: program.brand_id, slot_id: slot.id, item_id: r.item_id, placeholders: r.placeholders, unsupported: r.unsupported, valid: r.valid, review: r.review });
  }
  return report;
}

export async function runBrandDrafter(d: DrafterDeps = defaultDrafterDeps()): Promise<{ reports: BrandDraftReport[]; failed: Array<{ brand_id: string; error_class: string }> }> {
  const started = Date.now();
  const cid = (d.correlationId ?? randomUUID)();
  const log: Logger = (level, event, context, errorClass) => {
    const line = JSON.stringify({
      timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: cid,
      outcome: errorClass ? (errorClass === 'PartialFailure' ? 'partial' : 'failure') : (level === 'warn' ? 'partial' : 'success'),
      ...(errorClass ? { error_class: errorClass } : {}), context,
    });
    if (level === 'info') console.log(line); else console.error(line);
  };
  const out = { reports: [] as BrandDraftReport[], failed: [] as Array<{ brand_id: string; error_class: string }> };
  for (const program of await d.programs()) {
    if (program.fields.enabled !== true) continue;
    try {
      out.reports.push(await draftBrand(program, d, log, cid));
    } catch (err) {
      const errorClass = (err as Error)?.name || 'UnknownError';
      out.failed.push({ brand_id: program.brand_id, error_class: errorClass });
      log('error', 'brand_drafter_brand_failed', { brand_id: program.brand_id, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass);
    }
  }
  log(out.failed.length ? 'error' : 'info', 'brand_drafter_run', {
    brands: out.reports.length, drafted: out.reports.reduce((n, r) => n + r.drafted, 0), failed: out.failed.length, duration_ms: Date.now() - started,
  }, out.failed.length ? 'PartialFailure' : undefined);
  return out;
}
