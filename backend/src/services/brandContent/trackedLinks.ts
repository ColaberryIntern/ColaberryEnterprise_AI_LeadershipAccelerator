import { createHash } from 'crypto';
import { env } from '../../config/env';
import { TrackedLink } from '../../models';
import { getLinkableHostnames } from '../journeyLinkRewriter';
import { validateDestination } from '../marketing/trackedLinkDestination';
import { allocateShortCode } from '../marketing/trackedLinkService';
import { ENGINE_BRAND } from './brandContentSeedPlan';
import { offerPostUtm, profileUtm, youtubeUtm, type BrandLinkKind, type BrandUtm } from './brandUtm';

/**
 * Mints the brand's tracked links (BE7.1, BCE-27): one per offer post, two per YouTube video (description and pinned
 * comment) and one for the LinkedIn profile. The existing /r/:code redirect serves and counts them.
 *
 * ONE LINK PER THING, HOWEVER OFTEN IT RUNS. The row's id is derived from (brand, kind, reference), so the primary key
 * is the guard: a second mint finds the first row, and two mints at once leave one row and both get it.
 *
 * ACTIVE FROM THE START. The redirect answers 410 for anything but 'active', and only the LinkedIn publisher activates
 * links. A YouTube description or a profile link never goes through it, and an offer link must not depend on a variant
 * still pointing at it. So the approver can also tap the link in the preview; clicks before the post's time are told
 * apart by link_clicks.occurred_at.
 *
 * DESTINATION. The program's call to action names it; until it does, the brand's landing page, which has both doors.
 * A link nobody has clicked can be pointed somewhere else. After the first click (or once published_at is set) it is
 * frozen, the model's own rule, and the existing link is returned unchanged with a warning logged.
 *
 * FAILURE: a destination that is not on a registered brand domain, or a short code that cannot be allocated, throws
 * TrackedLinkError (the caller decides: the drafter leaves the slot planned, the video package says it has no link).
 * A database error propagates. Nothing retries here; every mint is safe to run again.
 */

export class TrackedLinkError extends Error {
  constructor(message: string) { super(message); this.name = 'TrackedLinkError'; }
}

export interface MintInput {
  tenantId: string;
  brandId: string;
  kind: BrandLinkKind;
  /** What the link belongs to: the content item id, the video brief id, or 'profile'. */
  ref: string;
  destination: string;
  utm: BrandUtm;
}

export interface LinkRow { id: string; short_code: string; destination_url: string; click_count: number; published_at: Date | null }
export interface NewLink extends MintInput { id: string; shortCode: string }

export interface LinkStore {
  hosts(): Promise<ReadonlySet<string>>;
  get(id: string): Promise<LinkRow | null>;
  codeTaken(code: string): Promise<boolean>;
  /** False when the id or the short code already exists. */
  create(row: NewLink): Promise<boolean>;
  /** Moves a link nobody has clicked. False when it is frozen. */
  retarget(id: string, destination: string): Promise<boolean>;
  /** Archives a link nobody has clicked (its draft was never saved). */
  retire(id: string): Promise<void>;
}

export interface MintedLink { id: string; url: string; destination: string; clicks: number; reused: boolean }

const CREATE_ATTEMPTS = 3;

/** The same (brand, kind, reference) always gives the same UUID (RFC 9562 version 8: our own derivation). */
export function linkIdFor(brandId: string, kind: BrandLinkKind, ref: string): string {
  const h = createHash('sha256').update(`brand-link|${brandId}|${kind}|${ref}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const origin = (): string => env.publicAppUrl.replace(/\/+$/, '');
export const brandLandingUrl = (): string => `${origin()}/${ENGINE_BRAND.slug}`;

type Ctas = Record<string, { destination?: string | null } | undefined>;
/** Where a call to action sends people: the program's destination, or the landing page while none is set. */
export function destinationFor(fields: Record<string, unknown>, audience: string | null): string {
  const own = audience ? ((fields.ctas ?? {}) as Ctas)[audience]?.destination : null;
  return typeof own === 'string' && own.trim() ? own.trim() : brandLandingUrl();
}

export async function mintTrackedLink(input: MintInput, store: LinkStore = sequelizeLinkStore): Promise<MintedLink> {
  const id = linkIdFor(input.brandId, input.kind, input.ref);
  const valid = validateDestination(input.destination, await store.hosts());
  if (!valid.ok) throw new TrackedLinkError(`No tracked link could be made for ${input.destination}: ${valid.reason} (${valid.code})`);
  const destination = valid.url as string;

  for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
    const found = await store.get(id);
    if (found) return reuse(found, destination, input, store);
    const shortCode = await allocateShortCode((code) => store.codeTaken(code));
    if (await store.create({ ...input, id, destination, shortCode })) {
      return { id, url: `${origin()}/r/${shortCode}`, destination, clicks: 0, reused: false };
    }
    // Lost a race: either another mint made this link (found on the next pass) or the short code was taken.
  }
  throw new TrackedLinkError(`No unused short code was found for this link after ${CREATE_ATTEMPTS} attempts.`);
}

async function reuse(row: LinkRow, destination: string, input: MintInput, store: LinkStore): Promise<MintedLink> {
  let current = row.destination_url;
  if (current !== destination) {
    if (await store.retarget(row.id, destination)) current = destination;
    else {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'brand_content', event: 'tracked_link_frozen', outcome: 'partial',
        context: { brand_id: input.brandId, link_id: row.id, kind: input.kind, kept: current, wanted: destination },
      }));
    }
  }
  return { id: row.id, url: `${origin()}/r/${row.short_code}`, destination: current, clicks: row.click_count, reused: true };
}

export interface OfferSlot { local_date: string; slot_key: string; pillar: string; format: string }
export function mintOfferLink(
  p: { tenantId: string; brandId: string; itemId: string; slot: OfferSlot; destination: string }, store?: LinkStore,
): Promise<MintedLink> {
  const utm = offerPostUtm({ itemId: p.itemId, localDate: p.slot.local_date, slotKey: p.slot.slot_key, pillar: p.slot.pillar, format: p.slot.format });
  return mintTrackedLink({ tenantId: p.tenantId, brandId: p.brandId, kind: 'offer_post', ref: p.itemId, destination: p.destination, utm }, store);
}

export interface VideoLinks { description: string; pinned: string }
export async function mintVideoLinks(p: { tenantId: string; brandId: string; briefId: string; localDate: string; seriesKey: string }, store?: LinkStore): Promise<VideoLinks> {
  const one = async (kind: 'youtube_description' | 'youtube_pinned'): Promise<string> =>
    (await mintTrackedLink({ tenantId: p.tenantId, brandId: p.brandId, kind, ref: p.briefId, destination: brandLandingUrl(), utm: youtubeUtm(p, kind) }, store)).url;
  return { description: await one('youtube_description'), pinned: await one('youtube_pinned') };
}

export function mintProfileLink(p: { tenantId: string; brandId: string }, store?: LinkStore): Promise<MintedLink> {
  return mintTrackedLink({ tenantId: p.tenantId, brandId: p.brandId, kind: 'profile', ref: 'profile', destination: brandLandingUrl(), utm: profileUtm() }, store);
}

const UNTOUCHED = { click_count: 0, published_at: null };

export const sequelizeLinkStore: LinkStore = {
  hosts: () => getLinkableHostnames(),
  async get(id) {
    const r = await TrackedLink.findByPk(id);
    return r ? { id: r.id, short_code: r.short_code, destination_url: r.destination_url, click_count: Number(r.click_count ?? 0), published_at: r.published_at ?? null } : null;
  },
  async codeTaken(code) { return (await TrackedLink.count({ where: { short_code: code } })) > 0; },
  async create(l) {
    try {
      await TrackedLink.create({
        id: l.id, tenant_id: l.tenantId, brand_id: l.brandId, short_code: l.shortCode, destination_url: l.destination, status: 'active',
        ...l.utm, metadata: { source: 'brand_content', kind: l.kind, ref: l.ref },
      });
      return true;
    } catch (err) {
      if ((err as Error)?.name === 'SequelizeUniqueConstraintError') return false;
      throw err;
    }
  },
  async retarget(id, destination) {
    const [n] = await TrackedLink.update({ destination_url: destination }, { where: { id, ...UNTOUCHED } });
    return n === 1;
  },
  async retire(id) { await TrackedLink.update({ status: 'archived' }, { where: { id, ...UNTOUCHED } }); },
};
