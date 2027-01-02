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
 * - resolveCode: a scan counts toward its code's source while that source is active, the default, or live (no
 *   ends_on, or ends_on today or later in Central). Unknown and ended codes attribute to the default. This widens kit
 *   02_REQUIREMENTS.md:19 ("inactive falls back"), changed by Ali 2026-12-30 so many printed codes can run at once;
 *   "active" now only decides where in-person captures are tagged (getCurrentSource).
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

/** SP1.3/SP1.4: a QR (same options) for an already-built public URL, e.g. a Solution Pack's try-it page. */
export function qrSvgForUrl(url: string): Promise<string> {
  return QRCode.toString(url, QR_OPTIONS);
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

/**
 * Whether a printed code still counts toward its own source: no end date, or the end date is today or later in Central.
 * Ali 2026-12-30: several codes are out in the world at once (20 flyers, events, the card), so a scan counts toward the
 * code it carries for as long as that source runs, not only while it is the admin's one active source.
 */
export function isLive(source: Pick<FieldSourceRow, 'ends_on'>, now: Date): boolean {
  if (!source.ends_on) return true;
  // DATEONLY comes back as 'YYYY-MM-DD'; a Date (a driver that maps it) is read as its UTC calendar day.
  const end = (source.ends_on as unknown) instanceof Date ? (source.ends_on as unknown as Date).toISOString().slice(0, 10) : String(source.ends_on).slice(0, 10);
  return end >= centralDate(now);
}

/** A scanned code: its source when active, default or still live; else the default (unknown and ended codes alike). */
export async function resolveCode(code: string | undefined | null, deps: Deps = defaults): Promise<{ source: FieldSourceRow; matched: boolean }> {
  const clean = typeof code === 'string' && /^[a-z0-9]{1,16}$/.test(code.trim().toLowerCase()) ? code.trim().toLowerCase() : null;
  const hit = clean ? await deps.store.findByCode(clean) : null;
  if (hit && (hit.is_active || hit.is_default || isLive(hit, deps.now()))) return { source: hit, matched: true };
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
