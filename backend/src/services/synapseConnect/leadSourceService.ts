import crypto from 'crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import { env } from '../../config/env';
import { FIELD_SOURCE_KINDS } from '../../db/ensureSynapseConnectSchema';
import { FieldSourceRow, LeadSourceStore, sequelizeLeadSourceStore } from './leadSourceStore';

/**
 * Field lead sources for Synapse Connect (SC1.2; kit 05_LEAD_SOURCES_AND_LEAD_FLOW.md, R0_DESIGN_NOTE.md).
 *
 * - create: one row per (name, Central date). The slug is the name plus the date (the event's start date, else today in
 *   Central), so creating the same thing twice returns the first row (`created: false`). Standing sources carry no date.
 * - "Start a walk": named "<area> walk, <Mon D, YYYY>" from today's Central date.
 * - short code: 6 characters from an alphabet without look-alikes (no 0/O, 1/I/L); a collision draws a new code, at
 *   most CODE_ATTEMPTS times, then fails loudly (CodeSpaceExhausted). The QR carries only <publicAppUrl>/ali?s=<code>.
 * - active: exactly one per admin (the store's activate is one transaction; uq_field_lead_sources_one_active backs it).
 *   With none active, the seeded default (printed-card, SC1.1a) is used. Changing the active source never touches
 *   records already attributed: nothing here writes to any other table.
 * - resolveCode: a code that is unknown or inactive attributes to the default source (kit 02_REQUIREMENTS.md:19).
 *
 * Failure modes not handled here: authorization (the routes, SC1.3, check the synapse_connect section).
 */
export const TIME_ZONE = 'America/Chicago';
export const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_LENGTH = 6;
export const CODE_ATTEMPTS = 5;

export class LeadSourceError extends Error {
  constructor(readonly errorClass: 'ValidationError' | 'NotFound' | 'NotOwner' | 'CodeSpaceExhausted' | 'NoDefaultSource' | 'SlugRace', message: string) {
    super(message);
    this.name = errorClass;
  }
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);

export const createSourceSchema = z.object({
  name: text(200),
  kind: z.enum(FIELD_SOURCE_KINDS),
  city: text(120).optional(),
  area: text(160).optional(),
  starts_on: isoDate.optional(),
  ends_on: isoDate.optional(),
  audience: text(160).optional(),
  primary_objective: text(40).optional(),
  secondary_objective: text(40).optional(),
  follow_up_preference: text(40).optional(),
  brand_event_id: z.string().uuid().optional(),
}).strict().refine((v) => !v.starts_on || !v.ends_on || v.ends_on >= v.starts_on, { message: 'ends_on is before starts_on', path: ['ends_on'] });
export type CreateSourceInput = z.infer<typeof createSourceSchema>;

export const startWalkSchema = z.object({ area: text(120), city: text(120).optional() }).strict();

/** YYYY-MM-DD of `now` in Central time. */
export function centralDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function walkName(area: string, now: Date): string {
  const label = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric' }).format(now);
  return `${area.trim()} walk, ${label}`;
}

export function slugify(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'source';
}

export function sourceSlug(input: Pick<CreateSourceInput, 'name' | 'kind' | 'starts_on'>, now: Date): string {
  const base = slugify(input.name);
  return input.kind === 'standing' ? base : `${base}-${input.starts_on || centralDate(now)}`;
}

export function generateCode(random: (n: number) => Buffer = crypto.randomBytes): string {
  const bytes = random(CODE_LENGTH);
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export function connectUrl(code: string, base: string = env.publicAppUrl): string {
  return `${base.replace(/\/+$/, '')}/ali?s=${encodeURIComponent(code)}`;
}

export const QR_OPTIONS = { type: 'svg', margin: 1, errorCorrectionLevel: 'M' } as const;

/** The QR as SVG. It encodes the connect URL and nothing else (no name, no admin, no event detail). */
export function qrSvg(code: string, base: string = env.publicAppUrl): Promise<string> {
  return QRCode.toString(connectUrl(code, base), QR_OPTIONS);
}

export interface Deps { store: LeadSourceStore; now: () => Date; code: () => string }
const defaults: Deps = { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => generateCode() };

export async function createSource(raw: unknown, adminId: string | null, deps: Deps = defaults): Promise<{ source: FieldSourceRow; created: boolean }> {
  const parsed = createSourceSchema.safeParse(raw);
  if (!parsed.success) throw new LeadSourceError('ValidationError', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const input = parsed.data;
  const slug = sourceSlug(input, deps.now());
  const existing = await deps.store.findBySlug(slug);
  if (existing) return { source: existing, created: false };
  const registry = (await deps.store.findDefault())?.lead_source_id ?? null;

  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const res = await deps.store.insert({
      slug, code: deps.code(), name: input.name, kind: input.kind,
      city: input.city ?? null, area: input.area ?? null, starts_on: input.starts_on ?? null, ends_on: input.ends_on ?? null,
      audience: input.audience ?? null, primary_objective: input.primary_objective ?? null,
      secondary_objective: input.secondary_objective ?? null, follow_up_preference: input.follow_up_preference ?? null,
      lead_source_id: registry, brand_event_id: input.brand_event_id ?? null, created_by: adminId,
    });
    if ('row' in res) return { source: res.row, created: true };
    if (res.conflict === 'slug') {
      const raced = await deps.store.findBySlug(slug);
      if (raced) return { source: raced, created: false };
      throw new LeadSourceError('SlugRace', `slug ${slug} conflicted but no row was found`);
    }
    if (res.conflict !== 'code') throw new LeadSourceError('ValidationError', `source conflicts with an existing unique key (${res.conflict})`);
  }
  throw new LeadSourceError('CodeSpaceExhausted', `no unused short code after ${CODE_ATTEMPTS} attempts`);
}

export async function startWalk(raw: unknown, adminId: string | null, deps: Deps = defaults): Promise<{ source: FieldSourceRow; created: boolean }> {
  const parsed = startWalkSchema.safeParse(raw);
  if (!parsed.success) throw new LeadSourceError('ValidationError', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const { area, city } = parsed.data;
  return createSource({ name: walkName(area, deps.now()), kind: 'walk', area, ...(city ? { city } : {}) }, adminId, deps);
}

export async function activateSource(id: string, adminId: string, deps: Deps = defaults): Promise<FieldSourceRow> {
  const source = await deps.store.findById(id);
  if (!source) throw new LeadSourceError('NotFound', `no source ${id}`);
  if (source.created_by !== adminId) throw new LeadSourceError('NotOwner', 'a source can be made active only by the admin who created it');
  await deps.store.activate(adminId, id);
  return { ...source, is_active: true };
}

export async function deactivateAll(adminId: string, deps: Deps = defaults): Promise<void> {
  await deps.store.deactivateAll(adminId);
}

/** The source new records are attributed to right now: the admin's active one, else the default. */
export async function getCurrentSource(adminId: string | null, deps: Deps = defaults): Promise<FieldSourceRow> {
  const active = adminId ? await deps.store.findActive(adminId) : null;
  if (active) return active;
  const fallback = await deps.store.findDefault();
  if (!fallback) throw new LeadSourceError('NoDefaultSource', 'the default field source is missing (see the SC1.1a seed)');
  return fallback;
}

/** A scanned code: the matching active source, else the default (unknown and inactive codes alike). */
export async function resolveCode(code: string | undefined | null, deps: Deps = defaults): Promise<{ source: FieldSourceRow; matched: boolean }> {
  const clean = typeof code === 'string' && /^[a-z0-9]{1,16}$/.test(code.trim().toLowerCase()) ? code.trim().toLowerCase() : null;
  const hit = clean ? await deps.store.findByCode(clean) : null;
  if (hit && (hit.is_active || hit.is_default)) return { source: hit, matched: true };
  const fallback = await deps.store.findDefault();
  if (!fallback) throw new LeadSourceError('NoDefaultSource', 'the default field source is missing (see the SC1.1a seed)');
  return { source: fallback, matched: false };
}

export async function getSource(id: string, deps: Deps = defaults): Promise<FieldSourceRow> {
  const source = await deps.store.findById(id);
  if (!source) throw new LeadSourceError('NotFound', `no source ${id}`);
  return source;
}

export function listSources(deps: Deps = defaults, limit = 100): Promise<FieldSourceRow[]> {
  return deps.store.list(Math.min(Math.max(limit, 1), 500));
}
