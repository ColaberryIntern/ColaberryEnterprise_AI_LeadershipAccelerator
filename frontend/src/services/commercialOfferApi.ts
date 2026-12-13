/**
 * commercialOfferApi — frontend client for the commercial offer catalog (/api/admin/factory/offers*).
 *
 * Its own module rather than more exports in `serviceCatalogApi.ts`: that file is the CAPABILITY catalog, and
 * the whole point of this work is that the two are different things. A capability is something Colaberry can
 * do, matched against government opportunities; an offer is something Colaberry sells, with a price, a unit, a
 * term and a deposit.
 *
 * `priceUnit` reuses `ServicePriceUnit` from the capability client rather than declaring a second list of the
 * same four values — an earlier draft of this work did declare one and it had already lost `hour`.
 */
import api from '../utils/api';
import type { ServicePriceUnit } from './serviceCatalogApi';

export type { ServicePriceUnit };

/** A plan rung on the ladder, or an extra sold alongside one. */
export type CommercialOfferKind = 'plan' | 'add_on';

/** `draft` until a person publishes it. Retired, never deleted, so an old quote still resolves. */
export type CommercialOfferStatus = 'draft' | 'active' | 'retired';

/** A mapping is `suggested` until a person decides. Ticking it in the form IS that decision. */
export type CommercialOfferLinkState = 'suggested' | 'confirmed' | 'rejected';

/** Which capability an offer delivers. */
export interface CommercialOfferLink {
  id: string;
  offerId: string;
  serviceOfferingId: string;
  state: CommercialOfferLinkState;
  rationale?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
}

/** One thing Colaberry sells. Every money field is null until a person enters it: null means NOT PRICED, never free. */
export interface CommercialOffer {
  id: string;
  slug: string;
  name: string;
  summary?: string | null;
  kind: CommercialOfferKind;
  status: CommercialOfferStatus;
  /** The recurring charge, per `priceUnit`. */
  priceMonthly?: number | null;
  /** A charge that is the whole price and recurs never. */
  priceOnce?: number | null;
  /** Taken once at the start, ON TOP of the recurring price. Not instead of it. */
  deposit?: number | null;
  priceUnit?: ServicePriceUnit | null;
  /** Null = open-ended, not zero months. */
  termMonths?: number | null;
  /** Internal hour budget the margin is computed from. Never shown to a customer. */
  deliveryHoursMonthly?: number | null;
  /** Position on the ladder; the list comes back ordered by it. */
  ladderRank?: number | null;
  claimKey?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Present on the single-offer read only. */
  links?: CommercialOfferLink[];
}

/** The editable fields (what the add/edit form submits). `status` is absent: publishing is its own call. */
export interface CommercialOfferInput {
  name: string;
  slug?: string;
  summary?: string;
  kind?: CommercialOfferKind;
  notes?: string;
  /** null clears the field on edit; omitted leaves it unchanged. */
  priceMonthly?: number | null;
  priceOnce?: number | null;
  deposit?: number | null;
  priceUnit?: ServicePriceUnit | null;
  termMonths?: number | null;
  deliveryHoursMonthly?: number | null;
  ladderRank?: number | null;
  /** Which published claim this price is. The server refuses a key that is unknown or withdrawn. */
  claimKey?: string | null;
}

/** Every offer plus every link, in one request, so the screen can draw the whole mapping without N+1 calls. */
export async function listOffers(
  status: CommercialOfferStatus | 'all' = 'all',
): Promise<{ offers: CommercialOffer[]; links: CommercialOfferLink[] }> {
  const { data } = await api.get<{ offers: CommercialOffer[]; links: CommercialOfferLink[] }>(
    `/api/admin/factory/offers?status=${status}`,
  );
  return { offers: data.offers ?? [], links: data.links ?? [] };
}

/** Add an offer. It is created `draft`: a half-typed price must never be quotable. */
export async function createOffer(body: CommercialOfferInput): Promise<CommercialOffer> {
  const { data } = await api.post<{ offer: CommercialOffer }>('/api/admin/factory/offers', body);
  return data.offer;
}

/** Edit an offer. A field omitted here is left as stored. */
export async function updateOffer(id: string, body: CommercialOfferInput): Promise<CommercialOffer> {
  const { data } = await api.patch<{ offer: CommercialOffer }>(`/api/admin/factory/offers/${id}`, body);
  return data.offer;
}

/** Publish a draft. Idempotent. */
export async function activateOffer(id: string): Promise<CommercialOffer> {
  const { data } = await api.post<{ offer: CommercialOffer }>(`/api/admin/factory/offers/${id}/activate`, {});
  return data.offer;
}

/** Soft-retire. Idempotent, never a delete. */
export async function retireOffer(id: string): Promise<CommercialOffer> {
  const { data } = await api.post<{ offer: CommercialOffer }>(`/api/admin/factory/offers/${id}/retire`, {});
  return data.offer;
}

/** Pull a published offer back to draft. Idempotent. */
export async function draftOffer(id: string): Promise<CommercialOffer> {
  const { data } = await api.post<{ offer: CommercialOffer }>(`/api/admin/factory/offers/${id}/draft`, {});
  return data.offer;
}

/**
 * Set which capabilities an offer delivers. The body is the WHOLE set, so sending it twice leaves the same
 * end state. An empty array is a real answer: project management maps to no capability.
 */
export async function setOfferCapabilities(
  id: string,
  serviceOfferingIds: string[],
  rationale?: string | null,
): Promise<CommercialOfferLink[]> {
  const { data } = await api.put<{ links: CommercialOfferLink[] }>(
    `/api/admin/factory/offers/${id}/capabilities`,
    { serviceOfferingIds, rationale },
  );
  return data.links ?? [];
}
