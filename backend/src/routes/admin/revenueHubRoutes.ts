/**
 * RV2.1: GET /api/admin/revenue-hub/summary, the numbers behind the Revenue flow strip and Today.
 * RV2.3: GET /api/admin/revenue-hub/attention, the Needs-attention queue.
 *
 * Order on every revenue-hub route: requireAdmin (token), then requireAnyRevenueSection (holds
 * revenue, leads or lead_queue, else 403), then the handler, which returns only the fields the
 * viewer's sections cover. The path is AGNOSTIC in mgmtSectionGate; see requireAnyRevenueSection.
 *
 * Read-only: this router has GET routes only (revenueHubRoutes.test.ts walks the stack).
 */
import { randomUUID } from 'crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { adminAllowedSections, requireAdmin } from '../../middlewares/authMiddleware';
import { requireAnyRevenueSection } from '../../middlewares/requireAnyRevenueSection';
import { classifyError } from '../../utils/errorClassifier';
import { BRAND_KEYS } from '../../services/revenueFlow/revenueBrandVocabulary';
import { FIELD_KEYS } from '../../services/revenueHub/revenueHubFields';
import { buildRevenueHubSummary } from '../../services/revenueHub/revenueHubSummary';
import { buildAttention } from '../../services/revenueHub/attention/attentionService';
import { LENSES, RULE_KEYS } from '../../services/revenueHub/attention/attentionConfig';

export const REVENUE_HUB_SUMMARY_PATH = '/api/admin/revenue-hub/summary';
export const REVENUE_HUB_ATTENTION_PATH = '/api/admin/revenue-hub/attention';

/** `brand` absent or empty means every brand. Anything else must be a known brand key. */
export const summaryQuerySchema = z.object({
  brand: z.union([z.literal(''), z.enum(BRAND_KEYS)]).optional(),
}).strict();

const fieldValueSchema = z.union([
  z.object({ value: z.number().finite(), unit: z.enum(['count', 'usd_cents']), source: z.string().min(1), pulledAt: z.string().datetime() }).strict(),
  z.object({ notMeasured: z.string().min(1) }).strict(),
]);
const fieldKeySchema = z.enum(FIELD_KEYS);

/** The response contract, checked at the boundary: in development a mismatch fails loud, in production it is logged. */
export const summaryResponseSchema = z.object({
  brand: z.enum(BRAND_KEYS).nullable(),
  window: z.object({ start: z.string().datetime(), end: z.string().datetime(), days: z.number().int(), timezone: z.string() }).strict(),
  // partialRecord: a viewer gets a SUBSET of the keys (zod 4's z.record with an enum key demands every key).
  fields: z.partialRecord(fieldKeySchema, fieldValueSchema),
  unscoped: z.array(fieldKeySchema),
}).strict();

/** RV2.3: the Needs-attention queue contract. The endpoint takes no parameters. */
export const attentionQuerySchema = z.object({}).strict();
const attentionItemSchema = z.object({
  rule: z.enum([...RULE_KEYS, 'couldNotCheck']),
  lens: z.enum(LENSES).nullable(),
  when: z.enum(['today', 'week']),
  title: z.string().min(1),
  why: z.string().min(1),
  sources: z.array(z.string()),
  href: z.string().startsWith('/admin/'),
  moneyAtStake: z.number().int().nullable(),
}).strict();
export const attentionResponseSchema = z.object({ items: z.array(attentionItemSchema) }).strict();

function logJson(level: 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...context }));
}

const router = Router();

router.get(REVENUE_HUB_SUMMARY_PATH, requireAdmin, requireAnyRevenueSection, async (req: Request, res: Response) => {
  const parsed = summaryQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Unknown brand or query parameter.' });
    return;
  }
  const correlationId = req.header('x-correlation-id') || randomUUID();
  const started = Date.now();
  try {
    const summary = await buildRevenueHubSummary({
      sections: adminAllowedSections(req.admin!),
      brand: parsed.data.brand || null,
      correlationId,
    });
    const check = summaryResponseSchema.safeParse(summary);
    if (!check.success) {
      logJson('error', 'revenue_hub_contract_violation', { correlation_id: correlationId, error_class: 'ContractViolation', context: { issues: check.error.issues.slice(0, 5) } });
      if (process.env.NODE_ENV !== 'production') {
        res.status(500).json({ error: 'The summary did not match its contract.' });
        return;
      }
    }
    res.setHeader('X-Correlation-ID', correlationId);
    res.json(summary);
  } catch (err: unknown) {
    logJson('error', 'revenue_hub_summary_failed', {
      correlation_id: correlationId, outcome: 'failure', error_class: classifyError(err), duration_ms: Date.now() - started,
    });
    res.status(500).json({ error: 'Could not load the revenue summary.' });
  }
});

router.get(REVENUE_HUB_ATTENTION_PATH, requireAdmin, requireAnyRevenueSection, async (req: Request, res: Response) => {
  if (!attentionQuerySchema.safeParse(req.query).success) {
    res.status(400).json({ error: 'This endpoint takes no query parameters.' });
    return;
  }
  const correlationId = req.header('x-correlation-id') || randomUUID();
  const started = Date.now();
  try {
    const body = await buildAttention({ sections: adminAllowedSections(req.admin!), correlationId });
    const check = attentionResponseSchema.safeParse(body);
    if (!check.success) {
      logJson('error', 'revenue_hub_contract_violation', { correlation_id: correlationId, error_class: 'ContractViolation', context: { endpoint: 'attention', issues: check.error.issues.slice(0, 5) } });
      if (process.env.NODE_ENV !== 'production') {
        res.status(500).json({ error: 'The attention list did not match its contract.' });
        return;
      }
    }
    res.setHeader('X-Correlation-ID', correlationId);
    res.json(body);
  } catch (err: unknown) {
    logJson('error', 'revenue_hub_attention_failed', {
      correlation_id: correlationId, outcome: 'failure', error_class: classifyError(err), duration_ms: Date.now() - started,
    });
    res.status(500).json({ error: 'Could not load the attention list.' });
  }
});

export default router;
