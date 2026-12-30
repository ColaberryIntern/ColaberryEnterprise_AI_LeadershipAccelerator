/**
 * Synapse Connect seeds (SC1.1a, docs/synapse-connect/R0_DESIGN_NOTE.md section on lead sources). Run by
 * ensureSynapseConnectSchema at every boot, after the tables exist:
 *
 * - one registry lead_sources row, slug `synapse-connect` (domain enterprise.colaberry.ai, no API key, source_type field);
 * - seven entry_points under it, one per arrival method plus the demo-pilot hand-off (pack_demo is SP1.2);
 *   both seeded INACTIVE (SC2.5 audit): they exist only as provenance ids for connectLeadBridge, which never checks
 *   is_active. Active, they would open the public registry ingest (POST /api/leads/ingest?source=synapse-connect)
 *   around the bridge, with the hyphenated source outside EXTERNAL_SOURCES, so a lead posted there could reach warm
 *   nurture. Inactive, that route keeps answering 400 "Unknown or inactive source" whatever the flag says;
 * - the standing field_lead_sources row "Printed business card" (slug printed-card, is_default), linked to the registry
 *   row. The printed QR opens /ali with no code, so this row is the fallback attribution (kit 06_EXPERIENCE_SPEC.md:211);
 * - the standing field_lead_sources row "Email signature" (slug email-signature, code sig, ACTIVE, created_by NULL; SC8.4),
 *   behind Ali's signature link /ali?s=sig. The postcondition checks that slug, code and is_active all hold;
 * - the standing field_lead_sources row "LinkedIn" (slug linkedin, code li, ACTIVE, created_by NULL; card performance),
 *   behind /ali?s=li, checked the same way.
 *
 * Idempotency: every insert is keyed on a natural key with ON CONFLICT DO NOTHING (lead_sources.slug,
 * entry_points (source_id, slug), field_lead_sources slug / code / one-default). A second boot, or two boots racing,
 * adds nothing; an existing row with the same slug is reused and never edited (an operator may have renamed it).
 * Depends on ensureIngestionSchema (lead_sources, entry_points) and ensureMultiTenantSchema (source_type, entry_type),
 * both awaited earlier in server.ts.
 *
 * Failure modes handled: a failing insert is logged (SeedStatementFailed) and the rest still run; the postcondition
 * reports what is missing (SchemaInvariantViolation). Not handled: a reused registry row that was deactivated by hand;
 * it stays inactive on purpose. Rollback: seeded rows are left in place; with the flag off nothing reads them.
 */
import { randomUUID } from 'crypto';
import { logConnect } from '../services/synapseConnect/connectLog';

type Query = (sql: string, opts?: { replacements?: Record<string, unknown> }) => Promise<unknown>;

export const REGISTRY_SOURCE = {
  slug: 'synapse-connect',
  name: "Synapse Connect (Ali's card)",
  domain: 'enterprise.colaberry.ai',
  source_type: 'field',
} as const;

/** entry_type uses the registry's own vocabulary (models/EntryPoint.ts): a form the visitor fills, a CTA, or intake by Ali. */
export const ENTRY_POINTS = [
  { slug: 'card_exchange', name: 'Card: exchange', entry_type: 'form' },
  { slug: 'card_blueprint', name: 'Card: blueprint', entry_type: 'form' },
  { slug: 'card_signup', name: 'Card: account signup', entry_type: 'form' },
  { slug: 'card_handoff', name: 'Card: demo-pilot hand-off', entry_type: 'cta' },
  { slug: 'captured_card', name: 'Card: captured by Ali', entry_type: 'intake' },
  { slug: 'captured_voice', name: 'Voice: captured by Ali', entry_type: 'intake' },
  // SP1.2: "send me this" after a Solution Pack try-it demo (connectLeadBridge arrival method pack_demo).
  { slug: 'pack_demo', name: 'Solution pack: try-it demo', entry_type: 'form' },
] as const;

export const DEFAULT_FIELD_SOURCE = {
  slug: 'printed-card',
  code: 'card',
  name: 'Printed business card',
  kind: 'standing',
} as const;

/**
 * SC8.4 (R5_DESIGN_NOTE.md D8): the standing "Email signature" source behind Ali's signature link /ali?s=sig.
 * Seeded ACTIVE (resolveCode also matches any live code, but active keeps it matched whatever its dates), with
 * created_by NULL: every activate/stop write and the one-active index are scoped to a created_by, so this row is
 * never switched off by Ali starting an event. The 3-letter code cannot collide with admin codes (6 characters).
 */
export const SIGNATURE_FIELD_SOURCE = {
  slug: 'email-signature',
  code: 'sig',
  name: 'Email signature',
  kind: 'standing',
} as const;

/**
 * Card performance (Ali 2026-12-30): the standing "LinkedIn" source behind /ali?s=li, so a visit from a LinkedIn post
 * or profile link no longer lands in the printed-card bucket. Same rules as the signature source: ACTIVE, standing,
 * created_by NULL, inserted with ON CONFLICT DO NOTHING and checked by slug + code + active.
 */
export const LINKEDIN_FIELD_SOURCE = {
  slug: 'linkedin',
  code: 'li',
  name: 'LinkedIn',
  kind: 'standing',
} as const;

/** The active standing sources seeded with the signature statement (each checked after seeding). */
export const ACTIVE_STANDING_SOURCES = [SIGNATURE_FIELD_SOURCE, LINKEDIN_FIELD_SOURCE] as const;

export const SEED_SQL = {
  registry: `INSERT INTO lead_sources (id, slug, name, domain, source_type, is_active, created_at, updated_at)
VALUES (gen_random_uuid(), :slug, :name, :domain, :source_type, false, NOW(), NOW())
ON CONFLICT (slug) DO NOTHING`,
  registryId: `SELECT id FROM lead_sources WHERE slug = :slug`,
  entryPoint: `INSERT INTO entry_points (id, source_id, slug, name, entry_type, is_active, created_at, updated_at)
VALUES (gen_random_uuid(), :source_id, :slug, :name, :entry_type, false, NOW(), NOW())
ON CONFLICT (source_id, slug) DO NOTHING`,
  defaultSource: `INSERT INTO field_lead_sources (slug, code, name, kind, lead_source_id, is_default, is_active)
VALUES (:slug, :code, :name, :kind, :lead_source_id, true, false)
ON CONFLICT DO NOTHING`,
  signatureSource: `INSERT INTO field_lead_sources (slug, code, name, kind, lead_source_id, is_default, is_active)
VALUES (:slug, :code, :name, :kind, :lead_source_id, false, true)
ON CONFLICT DO NOTHING`,
  signatureCheck: `SELECT id FROM field_lead_sources WHERE slug = :slug AND code = :code AND is_active`,
  entrySlugs: `SELECT slug FROM entry_points WHERE source_id = :source_id`,
  defaultCount: `SELECT COUNT(*)::int AS n FROM field_lead_sources WHERE is_default`,
} as const;

type Log = (level: 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass: string) => void;
const logFor = (correlationId: string): Log => (level, event, context, errorClass) =>
  logConnect({ level, event, correlationId, outcome: 'failure', errorClass, context });

const rows = <T>(res: unknown): T[] => ((res as [T[], unknown])?.[0]) || [];

async function attempt(query: Query, log: Log, step: string, sql: string, replacements: Record<string, unknown>): Promise<unknown> {
  try {
    return await query(sql, { replacements });
  } catch (err: unknown) {
    log('warn', 'synapse_connect_seed_failed', { step, message: (err as Error)?.message?.split('\n')[0] }, 'SeedStatementFailed');
    return undefined;
  }
}

/** Seed (idempotent), then check. Returns the names of anything still missing; empty means seeded. */
export async function seedSynapseConnect(query: Query, correlationId: string = randomUUID()): Promise<string[]> {
  const log = logFor(correlationId);
  await attempt(query, log, 'registry', SEED_SQL.registry, { ...REGISTRY_SOURCE });
  const sourceId = rows<{ id: string }>(await attempt(query, log, 'registry_id', SEED_SQL.registryId, { slug: REGISTRY_SOURCE.slug }))[0]?.id;
  if (!sourceId) {
    const missing = [`lead_sources:${REGISTRY_SOURCE.slug}`, ...ENTRY_POINTS.map((e) => `entry_points:${e.slug}`), `field_lead_sources:${DEFAULT_FIELD_SOURCE.slug}`,
      ...ACTIVE_STANDING_SOURCES.map((s) => `field_lead_sources:${s.slug}`)];
    log('error', 'SchemaInvariantViolation', { missing_seeds: missing }, 'SchemaInvariantViolation');
    return missing;
  }
  for (const ep of ENTRY_POINTS) await attempt(query, log, `entry_point:${ep.slug}`, SEED_SQL.entryPoint, { source_id: sourceId, ...ep });
  await attempt(query, log, 'default_source', SEED_SQL.defaultSource, { ...DEFAULT_FIELD_SOURCE, lead_source_id: sourceId });
  await attempt(query, log, 'signature_source', SEED_SQL.signatureSource, { ...SIGNATURE_FIELD_SOURCE, lead_source_id: sourceId });
  await attempt(query, log, 'linkedin_source', SEED_SQL.signatureSource, { ...LINKEDIN_FIELD_SOURCE, lead_source_id: sourceId });

  const present = new Set(rows<{ slug: string }>(await attempt(query, log, 'verify_entry_points', SEED_SQL.entrySlugs, { source_id: sourceId })).map((r) => r.slug));
  const missing = ENTRY_POINTS.filter((e) => !present.has(e.slug)).map((e) => `entry_points:${e.slug}`);
  const defaults = rows<{ n: number }>(await attempt(query, log, 'verify_default', SEED_SQL.defaultCount, {}))[0]?.n ?? 0;
  if (defaults !== 1) missing.push(`field_lead_sources:${DEFAULT_FIELD_SOURCE.slug}`);
  // The signature link only works if THIS slug carries THIS code and is active (a same-slug row an operator made does not count).
  // Same for the LinkedIn link (/ali?s=li).
  for (const s of ACTIVE_STANDING_SOURCES) {
    const found = rows<{ id: string }>(await attempt(query, log, `verify_${s.slug}`, SEED_SQL.signatureCheck, { slug: s.slug, code: s.code }));
    if (found.length !== 1) missing.push(`field_lead_sources:${s.slug}`);
  }
  if (missing.length > 0) log('error', 'SchemaInvariantViolation', { missing_seeds: missing }, 'SchemaInvariantViolation');
  return missing;
}
