/**
 * commercialOfferCatalog — CRUD for what Colaberry sells, and which capability each offer delivers.
 *
 * Tenant-scoped: every read and write filters `tenant_id`, so one workspace never sees or edits another's price
 * list. An offer is RETIRED by a status flip, never hard-deleted, so a quote drafted last month still resolves
 * to the offer it named. Models are lazy-loaded inside each function, so importing this module never
 * initializes the ORM — the same reason `serviceCatalog.ts` does it.
 *
 * Offers are created `draft`. Publishing is a separate, deliberate act (`activateOffer`), because a price typed
 * into a form half-finished must not be a price the system will quote from.
 *
 * ON LINKS. A capability ticked by a person in the admin form is a HUMAN DECISION, so it is stored
 * `confirmed` with that person recorded in `decided_by`. The schema's `suggested` state exists for a future
 * automated proposer and is deliberately unreachable from here: nothing in this module can create a link that
 * claims a person agreed when none did, and nothing can create one that looks unreviewed when a person
 * clicked it. `rejected` is kept rather than deleted, so a mapping already judged wrong is not re-proposed.
 *
 * Real prices are entered by a person in the admin page and live only in the database. This repo is public, so
 * no real price appears in code, seeds or tests.
 */
import {
  mergeOfferPricing, offerPricingFromRow, touchesOfferPricing, type OfferPricing,
} from './commercialOfferPricing';
import { groundedOfferFromRow, type GroundedOffer } from './offerPriceGrounding';
import { validateOfferClaimKey } from './offerClaimKeys';

export { ServicePricingError } from './commercialOfferPricing';

export class CommercialOfferNotFoundError extends Error {
  constructor(public id: string) { super('commercial offer not found'); this.name = 'CommercialOfferNotFoundError'; }
}

export class CommercialOfferSlugTakenError extends Error {
  constructor(public slug: string) { super(`An offer with the key "${slug}" already exists.`); this.name = 'CommercialOfferSlugTakenError'; }
}

const toStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** A stable, URL-safe key. Derived from the name when the caller does not supply one. */
export function toSlug(v: unknown): string | null {
  const s = toStr(v);
  if (!s) return null;
  const slug = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return slug || null;
}

/** The browser-facing shape: camelCased, money as numbers (never the raw NUMERIC string pg returns). */
export function toOfferDto(row: any): any {
  const r = row && row.get ? row.get() : row;
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    summary: r.summary ?? null,
    kind: r.kind,
    status: r.status,
    ...offerPricingFromRow(r),
    claimKey: r.claim_key ?? null,
    notes: r.notes ?? null,
    createdBy: r.created_by ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function toOfferLinkDto(row: any): any {
  const r = row && row.get ? row.get() : row;
  return {
    id: r.id,
    offerId: r.offer_id,
    serviceOfferingId: r.service_offering_id,
    state: r.state,
    rationale: r.rationale ?? null,
    decidedBy: r.decided_by ?? null,
    decidedAt: r.decided_at ?? null,
  };
}

export interface CreateOfferInput extends OfferPricing {
  tenantId: string;
  name: string;
  /** Omitted: derived from the name. */
  slug?: string | null;
  summary?: string | null;
  kind?: 'plan' | 'add_on';
  notes?: string | null;
  /**
   * Which published claim this offer's price is (C0.7 phase 4). Null means "not published yet", which is the
   * honest state for every offer until a figure goes on the site. Validated against the claims registry, so a
   * withdrawn or non-existent claim is refused rather than stored.
   */
  claimKey?: string | null;
  createdBy: string;
}

/**
 * Add an offer. Always `draft` — publishing is `activateOffer`, so a half-typed price is never quotable.
 *
 * The unique index on (tenant_id, slug) is the real guard; the pre-check below only turns the resulting
 * database error into a clear 409 instead of a 500. Both are needed: the check alone races, the index alone
 * reports a constraint name to the browser.
 */
export async function createOffer(input: CreateOfferInput): Promise<any> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const slug = toSlug(input.slug) ?? toSlug(input.name);
  if (!slug) throw new CommercialOfferSlugTakenError('');
  const clash: any = await CommercialOffer.findOne({ where: { tenant_id: input.tenantId, slug } });
  if (clash) throw new CommercialOfferSlugTakenError(slug);
  try {
    const row: any = await CommercialOffer.create({
      tenant_id: input.tenantId,
      slug,
      name: input.name.trim(),
      summary: toStr(input.summary),
      kind: input.kind === 'add_on' ? 'add_on' : 'plan',
      notes: toStr(input.notes),
      status: 'draft',
      created_by: input.createdBy,
      // Both throw ServicePricingError (-> 400) before anything is written.
      claim_key: validateOfferClaimKey(input.claimKey),
      ...mergeOfferPricing({}, input),
    });
    return toOfferDto(row);
  } catch (err: any) {
    // The index caught a slug this request's pre-check could not see (two saves in the same instant).
    if (String(err?.name) === 'SequelizeUniqueConstraintError') throw new CommercialOfferSlugTakenError(slug);
    throw err;
  }
}

export interface UpdateOfferInput {
  tenantId: string;
  id: string;
  patch: Partial<Omit<CreateOfferInput, 'tenantId' | 'createdBy'>>;
}

/** Edit an offer the tenant owns. 404 if it is not theirs. A rejected patch writes nothing. */
export async function updateOffer(input: UpdateOfferInput): Promise<any> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const row: any = await CommercialOffer.findOne({ where: { id: input.id, tenant_id: input.tenantId } });
  if (!row) throw new CommercialOfferNotFoundError(input.id);
  const p = input.patch;
  // Validate on the MERGED values and BEFORE assigning any field, so a rejected patch leaves the row as it was.
  const pricing = touchesOfferPricing(p) ? mergeOfferPricing(row, p) : null;
  // Resolved up front with the pricing, for the same reason: a refusal must happen before any assignment.
  const claimKey = p.claimKey !== undefined ? validateOfferClaimKey(p.claimKey) : undefined;
  if (p.slug !== undefined) {
    const slug = toSlug(p.slug);
    if (slug && slug !== row.slug) {
      const clash: any = await CommercialOffer.findOne({ where: { tenant_id: input.tenantId, slug } });
      if (clash) throw new CommercialOfferSlugTakenError(slug);
      row.slug = slug;
    }
  }
  if (p.name !== undefined && toStr(p.name)) row.name = (p.name as string).trim();
  if (p.summary !== undefined) row.summary = toStr(p.summary);
  if (p.kind !== undefined) row.kind = p.kind === 'add_on' ? 'add_on' : 'plan';
  if (p.notes !== undefined) row.notes = toStr(p.notes);
  if (claimKey !== undefined) row.claim_key = claimKey;
  if (pricing) Object.assign(row, pricing);
  await row.save();
  return toOfferDto(row);
}

async function flipStatus(tenantId: string, id: string, status: 'draft' | 'active' | 'retired'): Promise<any> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const row: any = await CommercialOffer.findOne({ where: { id, tenant_id: tenantId } });
  if (!row) throw new CommercialOfferNotFoundError(id);
  if (row.status !== status) { row.status = status; await row.save(); }
  return toOfferDto(row);
}

/** Publish a draft (status -> 'active'). Idempotent. 404 if absent. */
export async function activateOffer(input: { tenantId: string; id: string }): Promise<any> {
  return flipStatus(input.tenantId, input.id, 'active');
}

/** Soft-retire (status -> 'retired'). Idempotent, never a delete, so an old quote still resolves. 404 if absent. */
export async function retireOffer(input: { tenantId: string; id: string }): Promise<any> {
  return flipStatus(input.tenantId, input.id, 'retired');
}

/** Pull a published offer back to 'draft'. Idempotent. 404 if absent. */
export async function draftOffer(input: { tenantId: string; id: string }): Promise<any> {
  return flipStatus(input.tenantId, input.id, 'draft');
}

/**
 * List the tenant's offers. Default 'all', unlike the capability catalog's default of 'active': the only
 * caller is the admin screen, and an admin screen that hides drafts hides the very rows being worked on.
 */
export async function listOffers(input: {
  tenantId: string;
  status?: 'draft' | 'active' | 'retired' | 'all';
}): Promise<any[]> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const where: any = { tenant_id: input.tenantId };
  const s = input.status ?? 'all';
  if (s !== 'all') where.status = s;
  const rows: any[] = await CommercialOffer.findAll({
    where,
    // Ladder position first, so the price list reads top to bottom the way it is sold, then newest. Plain
    // ASC is enough for the unranked case: Postgres sorts NULLs LAST on an ascending order by default, so an
    // offer with no position falls to the bottom rather than to the top. Spelling out "ASC NULLS LAST" would
    // mean trusting Sequelize to pass a compound direction string through unvalidated, which is a bet with no
    // upside here.
    order: [['ladder_rank', 'ASC'], ['created_at', 'DESC']],
  });
  return rows.map(toOfferDto);
}

/** Get one offer the tenant owns, with its capability links, or null. */
export async function getOffer(input: { tenantId: string; id: string }): Promise<any | null> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const { default: CommercialOfferServiceLink } = await import('../../models/CommercialOfferServiceLink');
  const row: any = await CommercialOffer.findOne({ where: { id: input.id, tenant_id: input.tenantId } });
  if (!row) return null;
  const links: any[] = await CommercialOfferServiceLink.findAll({ where: { offer_id: row.id } });
  return { ...toOfferDto(row), links: links.map(toOfferLinkDto) };
}

/** Every link for the tenant's offers, so the admin screen can render the whole mapping in one request. */
export async function listOfferLinks(input: { tenantId: string }): Promise<any[]> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const { default: CommercialOfferServiceLink } = await import('../../models/CommercialOfferServiceLink');
  const offers: any[] = await CommercialOffer.findAll({ where: { tenant_id: input.tenantId }, attributes: ['id'] });
  const ids = offers.map((o: any) => o.id);
  if (ids.length === 0) return [];
  const links: any[] = await CommercialOfferServiceLink.findAll({ where: { offer_id: ids } });
  return links.map(toOfferLinkDto);
}

/**
 * Replace which capabilities an offer delivers, as decided by a person in the admin form.
 *
 * Ticking a capability in the form IS the human decision, so each link is written `confirmed` with the actor
 * recorded. Unticking one marks it `rejected` rather than deleting the row, so a mapping a person has already
 * judged wrong is on the record and is not proposed back to them later.
 *
 * Idempotent: setting the same capabilities twice leaves the same end state and writes no duplicate, which the
 * unique index on (offer_id, service_offering_id) enforces regardless.
 */
export async function setOfferCapabilities(input: {
  tenantId: string;
  id: string;
  serviceOfferingIds: string[];
  decidedBy: string;
  rationale?: string | null;
}): Promise<any[]> {
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const { default: CommercialOfferServiceLink } = await import('../../models/CommercialOfferServiceLink');
  const offer: any = await CommercialOffer.findOne({ where: { id: input.id, tenant_id: input.tenantId } });
  if (!offer) throw new CommercialOfferNotFoundError(input.id);

  const wanted = Array.from(new Set(input.serviceOfferingIds.filter((x) => typeof x === 'string' && x.trim() !== '')));
  const existing: any[] = await CommercialOfferServiceLink.findAll({ where: { offer_id: offer.id } });
  const byService = new Map<string, any>(existing.map((r: any) => [String(r.service_offering_id), r]));
  const now = new Date();

  for (const serviceId of wanted) {
    const row = byService.get(serviceId);
    if (row) {
      if (row.state !== 'confirmed') {
        row.state = 'confirmed';
        row.decided_by = input.decidedBy;
        row.decided_at = now;
        if (input.rationale !== undefined) row.rationale = toStr(input.rationale);
        await row.save();
      }
    } else {
      await CommercialOfferServiceLink.create({
        offer_id: offer.id,
        service_offering_id: serviceId,
        state: 'confirmed',
        rationale: toStr(input.rationale),
        decided_by: input.decidedBy,
        decided_at: now,
      });
    }
  }

  // Unticked: a refusal on the record, not a deletion.
  for (const row of existing) {
    if (!wanted.includes(String(row.service_offering_id)) && row.state !== 'rejected') {
      row.state = 'rejected';
      row.decided_by = input.decidedBy;
      row.decided_at = now;
      await row.save();
    }
  }

  const after: any[] = await CommercialOfferServiceLink.findAll({ where: { offer_id: offer.id } });
  return after.map(toOfferLinkDto);
}

/**
 * The offers a proposal for these capabilities is allowed to price from (C0.7 phase 3).
 *
 * Two filters, both deliberate. `status = 'active'` only: a draft price is one somebody is still typing and a
 * retired one is withdrawn, and neither is quotable. `state = 'confirmed'` only: `suggested` is a machine's
 * guess at a mapping and `rejected` is a mapping a person has already judged wrong, so neither is a decision
 * this may price from.
 *
 * Two queries rather than a join, because no Sequelize association exists between these models and adding one
 * to serve a single read is a larger change than the read deserves. The link table is indexed on
 * (service_offering_id, state) exactly for this, so the first query is an index scan.
 *
 * Order is the ladder: the cheapest entry point reads first in the prompt, which is how it is sold. Plain ASC
 * is enough — Postgres sorts NULLs last on an ascending order — so an unranked offer falls to the bottom.
 */
export async function offersForServices(input: {
  tenantId: string;
  serviceIds: readonly string[];
}): Promise<GroundedOffer[]> {
  const ids = Array.from(new Set(input.serviceIds.filter((x) => typeof x === 'string' && x.trim() !== '')));
  if (ids.length === 0) return [];
  const { default: CommercialOffer } = await import('../../models/CommercialOffer');
  const { default: CommercialOfferServiceLink } = await import('../../models/CommercialOfferServiceLink');
  // Sequelize reads an array value as IN, as listOfferLinks above relies on too.
  const links: any[] = await CommercialOfferServiceLink.findAll({
    where: { service_offering_id: ids, state: 'confirmed' },
    attributes: ['offer_id'],
  });
  const offerIds = Array.from(new Set(links.map((l: any) => String(l.offer_id))));
  if (offerIds.length === 0) return [];
  // tenant_id is re-applied here and not taken on trust from the link: a link row carries no tenant, so
  // without this a confirmed link to another workspace's offer would price this one's proposal.
  const rows: any[] = await CommercialOffer.findAll({
    where: { id: offerIds, tenant_id: input.tenantId, status: 'active' },
    order: [['ladder_rank', 'ASC'], ['name', 'ASC']],
  });
  return rows.map((r: any) => groundedOfferFromRow(r && r.get ? r.get() : r));
}
