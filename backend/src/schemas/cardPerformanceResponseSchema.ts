import { z } from 'zod';
import type { CardPerformance } from '../services/synapseConnect/cardPerformanceTypes';

/**
 * The runtime contract for GET /api/admin/connect/card-performance, checked at the route boundary by sendValidated
 * (fails loud outside production, logs ContractViolation in production). Typed against CardPerformance, so a change
 * to the TypeScript contract that this schema does not follow fails the typecheck.
 */
const int = z.number().int();
const pct = z.number().nullable();
const money = int.nullable();
const roiStatus = z.enum(['ok', 'add_cost', 'no_cost', 'no_revenue']);
const sourceFields = {
  source_id: z.string(), slug: z.string(), name: z.string(), kind: z.string(), visits: int, contacts: int, leads: int,
  customers: int, revenue_cents: money, cost_cents: money, roi: pct, roi_status: roiStatus, lead_rate_pct: pct, lead_to_customer_pct: pct,
  demos_tried: int, pack_slug: z.string().nullable(), partner_profile_id: z.string().nullable(),
};
const packRow = z.object({
  pack_slug: z.string(), industry: z.string(), sources: int, visits: int, demos_tried: int, contacts: int, leads: int, customers: int, revenue_cents: money,
}).strict();
const partnerRow = z.object({
  profile_id: z.string(), name: z.string(), pack_slug: z.string(), source_slug: z.string(), visits: int, demos_tried: int, contacts: int,
  leads: int, customers: int, commission_owed_cents: money,
}).strict();
const change = z.object({ previous: z.number().nullable(), change_pct: pct, direction: z.enum(['up', 'down', 'flat', 'none']) }).strict();

export const CardPerformanceResponse: z.ZodType<CardPerformance> = z.object({
  window: z.object({
    days: z.union([z.literal(7), z.literal(30), z.literal(90)]), from: z.string(), to: z.string(), previous_from: z.string(), timezone: z.literal('America/Chicago'),
  }).strict(),
  scope: z.object({ source: z.string().nullable() }).strict(),
  source_options: z.array(z.object({ slug: z.string(), name: z.string(), kind: z.string() }).strict()),
  generated_at: z.string(),
  kpis: z.object({
    visits: int, unique_devices: int, repeat_visits: int, engaged: int, contacts_shared: int, leads: int, leads_from_card: int, leads_scanned: int,
    lead_rate_pct: pct, signups: int, customers: int, lead_to_customer_pct: pct, avg_revenue_cents: money,
    revenue_cents: money, cost_cents: money, roi: pct, roi_status: roiStatus,
  }).strict(),
  kpi_changes: z.object({
    visits: change, engaged: change, leads: change, lead_rate_pct: change, customers: change, lead_to_customer_pct: change, revenue_cents: change, roi: change,
  }).strict(),
  funnel: z.array(z.object({ key: z.string(), label: z.string(), count: int }).strict()),
  sources: z.array(z.object(sourceFields).strict()),
  totals: z.object({
    visits: int, contacts: int, leads: int, customers: int, revenue_cents: money, cost_cents: money, roi: pct, roi_status: roiStatus,
    lead_rate_pct: pct, lead_to_customer_pct: pct,
  }).strict(),
  packs: z.array(packRow),
  partners: z.array(partnerRow),
  events: z.array(z.object({ ...sourceFields, city: z.string().nullable(), starts_on: z.string().nullable(), ends_on: z.string().nullable() }).strict()),
  visits_per_day: z.array(z.object({ day: z.string(), total: int, leads: int, lead_rate_pct: pct, by_source: z.record(z.string(), int) }).strict()),
  top_actions: z.array(z.object({ label: z.string(), count: int }).strict()),
  industries: z.array(z.object({ key: z.string(), label: z.string(), count: int }).strict()),
  ideas: z.array(z.object({ key: z.string(), label: z.string(), shown: int, opened: int }).strict()),
  contacts: z.array(z.object({
    id: z.string(), name: z.string().nullable(), title: z.string().nullable(), company: z.string().nullable(), created_at: z.string(),
    source_name: z.string().nullable(), capture_method: z.string(), interests: z.array(z.string()), industry: z.string().nullable(),
    status: z.string(), is_lead: z.boolean(), is_customer: z.boolean(), page_sent: z.boolean(), page_first_opened_at: z.string().nullable(),
  }).strict()),
  latest_visits: z.array(z.object({ at: z.string(), source_name: z.string().nullable(), actions: z.array(z.string()) }).strict()),
  excluded: z.object({ internal_sessions: int, scanner_sessions: int, internal_contacts: int }).strict(),
  definitions: z.object({ customer: z.string(), revenue: z.string(), commission: z.string() }).strict(),
}).strict();
