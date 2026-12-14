import { z } from 'zod';
import { PRICE_UNITS, MAX_AMOUNT_USD, MAX_WEEKS } from '../../../services/factory/serviceOfferingPricing';

/**
 * Not a route file (kept in a subfolder so the route-auth lint does not scan it). Request schemas for the service catalog routes (/api/admin/factory/services*). Moved out of factoryRoutes.ts in
 * Marketplace Intake MK1.1 (CC-20261206-ab28): that file was 669 lines, over the 500-line ceiling, so it shrinks
 * before the five pricing fields are added here.
 *
 * Pricing fields are optional (absent = unchanged on PATCH) and nullable (null = clear it). The min <= max rule is
 * checked here when both arrive together, and again in the service on the MERGED values, so a PATCH carrying only
 * one bound is still validated against the stored other bound (serviceOfferingPricing.mergePricing).
 */
export const serviceIdParam = z.object({ id: z.string().uuid() });

const serviceStrArr = z.array(z.string().max(60)).max(50);
const money = z.number().finite().min(0).max(MAX_AMOUNT_USD).nullable().optional();

const serviceBase = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(4000).optional(),
  category: z.string().max(80).optional(),
  keywords: serviceStrArr.optional(),
  naicsCodes: serviceStrArr.optional(),
  pscCodes: serviceStrArr.optional(),
  pastPerformance: z.string().max(4000).optional(),
  owner: z.string().max(120).optional(),
  // A capability added from a gov pursuit's Fit step as in-development is created with status 'growth' (excluded
  // from fit matching, kept in reporting). Omitted -> 'active'. 'retired' is never set on create.
  status: z.enum(['active', 'growth']).optional(),
  priceMin: money,
  priceMax: money,
  priceUnit: z.enum(PRICE_UNITS).nullable().optional(),
  typicalWeeks: z.number().int().min(1).max(MAX_WEEKS).nullable().optional(),
  demoUrl: z.string().url().max(500).nullable().optional(),
  // C0.7: a one-off deposit alongside the recurring price. Same `money` shape as the bounds, so the same
  // negative/absurd-amount rejection applies without a second rule to keep in step.
  deposit: money,
});

type PriceBounds = { priceMin?: number | null; priceMax?: number | null };
const minNotAboveMax = (v: PriceBounds, ctx: z.RefinementCtx): void => {
  if (typeof v.priceMin === 'number' && typeof v.priceMax === 'number' && v.priceMin > v.priceMax) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['priceMin'], message: 'Minimum price cannot be more than the maximum price.' });
  }
};

export const serviceCreateBody = serviceBase.superRefine(minNotAboveMax);
export const serviceUpdateBody = serviceBase.partial().superRefine(minNotAboveMax);
export const serviceStatusQuery = z.object({ status: z.enum(['active', 'growth', 'all']).optional() });
