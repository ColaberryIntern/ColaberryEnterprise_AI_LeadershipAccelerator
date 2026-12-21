import { sequelizeAttributionStore, type AttributionStore, type BrandLead } from './contentAttributionStore';
import {
  heardFrom, linkCodeIn, mergeTouches, SOURCE_LABEL, trackedSource,
  type BrandLink, type ContentAttribution, type ContentTouch, type HeardFrom, type TrackedSource,
} from './contentTouches';

/**
 * Ties a lead to the brand's posts and videos (BE7.2, BCE-28, BCE-29).
 *
 * WHERE IT IS KEPT. On the lead's existing row for the brand (lead_tenant_contexts, written through
 * ensureLeadTenantContext), in metadata: `content_attribution` (first, last) and `self_reported` (their own answer), side
 * by side. No new table and no second attribution system: first and last come from marketing/attributionModels.ts.
 *
 * WHEN IT RUNS. Twice, on purpose: when a form arrives (the address it was sent from carries the link code) and when the
 * visitor is matched to the lead (their earlier page views are known only then). The two may overlap, so the row is locked
 * while it is merged, and merging the same touches twice changes nothing.
 *
 * "LAST" STOPS AT THE SIGN-UP. It is the last post before their latest form (`signed_up_at`), so reading another post
 * afterwards does not take the credit. A second sign-up moves it up to that one.
 *
 * FAILURE. `noteLeadContentSoon` never throws and never delays a form: a failure is logged and the next identify or form
 * from that person repairs the row, because every run reads all of their page views again. Nothing retries here.
 *
 * KNOWN LIMIT. Two identical devices can share one browser fingerprint, so a visit can be matched to the wrong person. That
 * is the visitor tracker's own limit and it applies to every report built on it.
 */

export interface NoteInput {
  leadId: number;
  /** The address the form was sent from. */
  pageUrl?: string | null;
  /** Their answer to "What brought you here?", and which form asked. */
  heardFrom?: unknown;
  form?: string;
  /** Extra facts about this sign-up, kept under `signup` (the Monday session they chose). */
  signup?: Record<string, unknown>;
  /** True when the form was opened from the brand's page, so a lead with no tracked visit is still the brand's. */
  fromBrandPage?: boolean;
}

export interface NoteResult { brands: string[]; touches: number }

const FROM = 'from';
export const BRAND_PAGE_FROM = 'split-the-work';
/** Was this form opened from the brand's landing page? The page's doors say so in the address. */
export function cameFromBrandPage(pageUrl: string | null | undefined): boolean {
  if (!pageUrl) return false;
  try { return new URL(pageUrl, 'https://x.invalid').searchParams.get(FROM) === BRAND_PAGE_FROM; } catch { return false; }
}

const touch = (link: BrandLink, at: Date): ContentTouch => ({ at: at.toISOString(), link_id: link.id, kind: link.kind, ref: link.ref, content_item_id: link.contentItemId });

/** What they read after signing up did not bring them. With no sign-up yet, everything counts so far. */
const upTo = (touches: readonly ContentTouch[], signedUpAt: unknown): ContentTouch[] =>
  touches.filter((t) => typeof signedUpAt !== 'string' || Date.parse(t.at) <= Date.parse(signedUpAt));

export async function noteLeadContent(input: NoteInput, store: AttributionStore = sequelizeAttributionStore, now: () => Date = () => new Date()): Promise<NoteResult> {
  const at = now();
  const visits = await store.visits(input.leadId);
  const submitted = linkCodeIn(input.pageUrl);
  const codes = [...new Set([...visits.map((v) => v.code), ...(submitted ? [submitted] : [])])];
  const links = new Map((codes.length ? await store.links(codes) : []).map((l) => [l.code, l]));

  const byBrand = new Map<string, { tenantId: string; touches: ContentTouch[] }>();
  const add = (l: BrandLink | undefined, time: Date) => {
    if (!l) return; // not a brand link: never guessed
    const b = byBrand.get(l.brandId) ?? { tenantId: l.tenantId, touches: [] };
    b.touches.push(touch(l, time));
    byBrand.set(l.brandId, b);
  };
  for (const v of visits) add(links.get(v.code), v.at);
  if (submitted) add(links.get(submitted), at);

  const answer = heardFrom(input.heardFrom);
  const brandPage = input.fromBrandPage || cameFromBrandPage(input.pageUrl);
  // Only the brand's page asks the question, so an answer from anywhere else is not the brand's to keep.
  const own = brandPage ? await store.engineBrand() : null;
  if (own && !byBrand.has(own.brandId)) byBrand.set(own.brandId, { tenantId: own.tenantId, touches: [] });

  let touches = 0;
  for (const [brandId, b] of byBrand) {
    touches += b.touches.length;
    const mine = own?.brandId === brandId;
    await store.merge({ leadId: input.leadId, tenantId: b.tenantId, brandId }, (meta) => {
      // The sign-up time never moves backwards: two forms racing for the row lock end at the later one, whichever wins.
      const previous = typeof meta.signed_up_at === 'string' ? meta.signed_up_at : null;
      const signedUp = input.form ? (previous && Date.parse(previous) > at.getTime() ? previous : at.toISOString()) : meta.signed_up_at;
      const cutoff = signedUp;
      // BE7.4: the stored first and last are cut at the sign-up too, not only what this run saw. Otherwise a visitor match
      // that ran before the form keeps a post read after it, and the row depends on which run came first. A stored credit
      // cut here comes back from this run's page views (every run reads all of them), so nothing earned is lost.
      const stored = meta.content_attribution as ContentAttribution | undefined;
      const kept = stored ? { ...stored, first: upTo(stored.first ? [stored.first] : [], cutoff)[0] ?? null, last: upTo(stored.last ? [stored.last] : [], cutoff)[0] ?? null } : stored;
      return {
        ...meta,
        content_attribution: mergeTouches(kept, upTo(b.touches, cutoff)),
        ...(input.form ? { signed_up_at: signedUp } : {}),
        ...(mine && answer ? { self_reported: { answer, form: input.form ?? null, at: at.toISOString() } } : {}),
        ...(mine && input.signup ? { signup: { ...input.signup, at: at.toISOString() } } : {}),
      };
    });
  }
  return { brands: [...byBrand.keys()], touches };
}

/** Fire and forget, for the forms and the visitor match. Returns the promise only so a test can await it. */
export function noteLeadContentSoon(input: NoteInput, store?: AttributionStore): Promise<void> {
  return (async () => {
    try {
      await noteLeadContent(input, store);
    } catch (err) {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'brand_content', event: 'lead_content_attribution_failed', outcome: 'failure',
        error_class: (err as Error)?.name ?? 'Error', context: { lead_id: input.leadId, form: input.form ?? null, message: String((err as Error)?.message ?? err).slice(0, 200) },
      }));
    }
  })();
}

export interface LeadContentView {
  lead_id: number; name: string; email: string; created_at: string;
  tracked: { source: TrackedSource; label: string; first: ItemView | null; last: ItemView | null };
  self_reported: { answer: HeardFrom; form: string | null; at: string } | null;
}
export interface ItemView { content_item_id: string | null; title: string; kind: string; at: string }

const KIND_WORD: Record<string, string> = { offer_post: 'LinkedIn post', youtube_description: 'YouTube description', youtube_pinned: 'YouTube pinned comment', profile: 'LinkedIn profile' };

export function viewLead(row: BrandLead, titles: ReadonlyMap<string, string>): LeadContentView {
  const a = (row.metadata?.content_attribution ?? null) as ContentAttribution | null;
  const source = trackedSource(a);
  const item = (t: ContentTouch | null | undefined): ItemView | null => t ? {
    content_item_id: t.content_item_id, kind: KIND_WORD[t.kind] ?? t.kind, at: t.at,
    title: (t.content_item_id && titles.get(t.content_item_id)) || (t.content_item_id ? 'A post that was deleted' : 'A video with no post yet'),
  } : null;
  return {
    lead_id: row.leadId, name: row.name, email: row.email, created_at: row.createdAt,
    tracked: { source, label: SOURCE_LABEL[source], first: item(a?.first), last: item(a?.last) },
    self_reported: (row.metadata?.self_reported ?? null) as LeadContentView['self_reported'],
  };
}

/** The brand's leads, newest first, each with its first and last content item. */
export async function listBrandLeads(brandId: string, limit = 100, store: AttributionStore = sequelizeAttributionStore): Promise<LeadContentView[]> {
  const rows = await store.leads(brandId, limit);
  const ids = new Set<string>();
  for (const r of rows) {
    const a = r.metadata?.content_attribution as ContentAttribution | undefined;
    for (const t of [a?.first, a?.last]) if (t?.content_item_id) ids.add(t.content_item_id);
  }
  const titles = ids.size ? await store.titles([...ids]) : new Map<string, string>();
  return rows.map((r) => viewLead(r, titles));
}
