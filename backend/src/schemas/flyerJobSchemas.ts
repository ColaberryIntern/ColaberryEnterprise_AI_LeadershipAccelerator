import { z } from 'zod';
import { PLACE_TYPE_KEYS } from '../services/flyerJobs/flyerDropRules';

/**
 * Flyer job contracts (FJ1): request bodies (validated before any read) and response shapes (checked at the route
 * boundary by sendValidated: loud in development, logged in production).
 */
const text = (max: number) => z.string().trim().max(max).transform((s) => (s === '' ? null : s)).nullable().optional()
  .transform((v) => v ?? null);

export const PickupBody = z.object({
  store: text(200), address: text(300), order_ref: text(120), notes: text(2000),
}).strict();

/** The slug shape field_lead_sources uses; a prefix must be at least 3 characters so it cannot select everything. */
export const SLUG_PREFIX = /^[a-z0-9][a-z0-9-]{2,159}$/;
export const CreateJobBody = z.object({
  name: z.string().trim().min(1).max(200),
  source_ids: z.array(z.string().uuid()).min(1).max(100).optional(),
  slug_prefix: z.string().trim().toLowerCase().regex(SLUG_PREFIX).optional(),
  pickup: PickupBody.optional(),
}).strict().refine((b) => Boolean(b.source_ids) !== Boolean(b.slug_prefix), { message: 'Give source_ids or slug_prefix, not both.' });

/** A multipart number: a non-empty string that reads as a finite number (an empty field is missing, never 0). */
const numField = (min: number, max: number) => z.string().trim().min(1).transform(Number).pipe(z.number().finite().min(min).max(max));
/** Multipart text fields of a placed drop. GPS comes from the phone; the server still checks the box and spacing. */
export const PlacedDropBody = z.object({
  lat: numField(-90, 90),
  lng: numField(-180, 180),
  accuracy_m: numField(0, 100_000).optional(),
  place_type: z.enum(PLACE_TYPE_KEYS),
}).strict();

export const SkipBody = z.object({ reason: z.string().trim().max(200).optional() }).strict();

const Pickup = z.object({ store: z.string().nullable(), address: z.string().nullable(), order_ref: z.string().nullable(), notes: z.string().nullable() }).strict();
const Progress = z.object({ verified: z.number().int(), skipped: z.number().int(), total: z.number().int() }).strict();
const Status = z.enum(['open', 'complete', 'paid']);
const Outcome = z.enum(['verified', 'rejected', 'skipped']);
const CardState = z.enum(['open', 'verified', 'skipped']);

export const TaskerViewResponse = z.object({
  name: z.string(), status: Status, pickup: Pickup, progress: Progress,
  place_types: z.array(z.object({ key: z.string(), label: z.string() }).strict()),
  cards: z.array(z.object({
    card_id: z.string().uuid(), source_name: z.string(), code: z.string(), state: CardState,
    place_type: z.string().nullable(), last_reject: z.string().nullable(),
  }).strict()),
}).strict();

export const DropReplyResponse = z.object({
  created: z.boolean(), progress: Progress,
  drop: z.object({ card_id: z.string().uuid(), outcome: Outcome, place_type: z.string().nullable(), message: z.string().nullable() }).strict(),
}).strict();

const Job = z.object({ id: z.string().uuid(), name: z.string(), status: Status, paid_at: z.string().nullable(), created_at: z.string(), pickup: Pickup }).strict();

export const JobListResponse = z.object({
  jobs: z.array(Job.extend({ total: z.number().int(), verified: z.number().int(), skipped: z.number().int() })),
}).strict();

/** The link and its QR appear here ONCE (only the hash is stored): the admin page prints the handoff sheet from this. */
export const CreateJobResponse = z.object({
  job: Job, link: z.string().url(), qr_svg: z.string().startsWith('<svg'), cards: z.number().int(),
  card_list: z.array(z.object({ source_name: z.string(), code: z.string() }).strict()),
}).strict();
export const JobResponse = z.object({ job: Job }).strict();

export const AdminJobViewResponse = z.object({
  job: Job, progress: Progress,
  box: z.object({ minLat: z.number(), maxLat: z.number(), minLng: z.number(), maxLng: z.number() }).strict(),
  cards: z.array(z.object({ card_id: z.string().uuid(), source_id: z.string().uuid(), source_name: z.string(), code: z.string(), state: CardState }).strict()),
  drops: z.array(z.object({
    id: z.string().uuid(), card_id: z.string().uuid(), source_name: z.string(), code: z.string(), outcome: Outcome,
    lat: z.number().nullable(), lng: z.number().nullable(), accuracy_m: z.number().nullable(), place_type: z.string().nullable(),
    reject_reason: z.string().nullable(), skip_reason: z.string().nullable(), has_photo: z.boolean(), created_at: z.string(),
  }).strict()),
}).strict();
