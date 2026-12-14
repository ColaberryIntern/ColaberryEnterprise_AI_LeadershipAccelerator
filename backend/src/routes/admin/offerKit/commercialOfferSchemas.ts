import { z } from 'zod';
import {
  MAX_AMOUNT_USD, MAX_HOURS_MONTHLY, MAX_LADDER_RANK, MAX_TERM_MONTHS, PRICE_UNITS,
} from '../../../services/offerCatalog/commercialOfferPricing';

/**
 * Not a route file — it lives in a subfolder so the route-auth lint does not scan it, the same reason
 * `factoryKit/factoryServiceSchemas.ts` sits where it does.
 *
 * Request schemas for the commercial offer catalog (/api/admin/factory/offers*). Bounds come from the pricing
 * module rather than being retyped here, so widening a limit is one edit in one place. Every commercial field
 * is optional (absent on a PATCH = unchanged) and nullable (null = clear it). The rules that need the STORED
 * row to evaluate — a recurring price needing a unit once merged, a slug already taken — are enforced in the
 * service against the merged values, not here; this layer rejects what is malformed on its face.
 *
 * NO REAL PRICE APPEARS IN THIS FILE OR ITS TESTS. The repo is public; prices are typed into the admin form
 * by a person and live only in the database.
 */
export const offerIdParam = z.object({ id: z.string().uuid() });

const money = z.number().finite().min(0).max(MAX_AMOUNT_USD).nullable().optional();

const offerBase = z.object({
  name: z.string().min(1).max(200),
  /** Omitted on create: derived from the name. Letters, digits and hyphens once normalized. */
  slug: z.string().min(1).max(80).optional(),
  summary: z.string().max(1000).optional(),
  kind: z.enum(['plan', 'add_on']).optional(),
  notes: z.string().max(4000).optional(),
  /** The recurring charge, per `priceUnit`. */
  priceMonthly: money,
  /** A charge that is the whole price and recurs never. */
  priceOnce: money,
  /** Taken once at the start, ON TOP of the recurring price. Not a substitute for it. */
  deposit: money,
  priceUnit: z.enum(PRICE_UNITS).nullable().optional(),
  termMonths: z.number().int().min(1).max(MAX_TERM_MONTHS).nullable().optional(),
  /** Internal hour budget. Never published; the margin is computed from it. */
  deliveryHoursMonthly: z.number().finite().min(0).max(MAX_HOURS_MONTHLY).nullable().optional(),
  ladderRank: z.number().int().min(1).max(MAX_LADDER_RANK).nullable().optional(),
  /**
   * Which published claim this offer's price is (C0.7 phase 4). Shape only here; whether the key exists,
   * is a pricing claim, and is not withdrawn is decided in the service against the claims registry, which
   * is the one place that knows.
   */
  claimKey: z.string().max(120).nullable().optional(),
});

/**
 * `status` is absent from both bodies on purpose.
 *
 * An offer is created `draft` and published only by POST .../activate. If status were a body field, a form
 * that happened to send `status: 'active'` would publish a price in the same request that first typed it,
 * which is exactly the state the draft default exists to prevent.
 */
export const offerCreateBody = offerBase;
export const offerUpdateBody = offerBase.partial();

export const offerStatusQuery = z.object({
  status: z.enum(['draft', 'active', 'retired', 'all']).optional(),
});

/**
 * Which capabilities an offer delivers. An empty array is meaningful and allowed: it says "this offer maps to
 * no capability", which is the true answer for project management or weekly classes.
 */
export const offerCapabilitiesBody = z.object({
  serviceOfferingIds: z.array(z.string().uuid()).max(100),
  rationale: z.string().max(2000).nullable().optional(),
});
