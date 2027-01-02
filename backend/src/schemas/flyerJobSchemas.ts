import { z } from 'zod';
import { TOWNS } from '../services/flyerJobs/dallasPlaces';
import { PLACE_TYPE_KEYS } from '../services/flyerJobs/flyerDropRules';
import { MAX_STOP_ADDRESS, MAX_STOP_NAME, repeatedAddress } from '../services/flyerJobs/flyerStops';

/**
 * Flyer job contracts (FJ1): request bodies (validated before any read) and response shapes (checked at the route
 * boundary by sendValidated: loud in development, logged in production).
 */
const text = (max: number) => z.string().trim().max(max).transform((s) => (s === '' ? null : s)).nullable().optional()
  .transform((v) => v ?? null);

export const PickupBody = z.object({
  name: text(120), store: text(200), address: text(300), order_ref: text(120), notes: text(2000),
}).strict();

/** FJ4: planned stops, in card order. At most one per card, and no address twice. */
export const MAX_BOARDS = 100;
export const StopList = z.array(z.object({
  name: z.string().trim().min(1).max(MAX_STOP_NAME), address: z.string().trim().min(1).max(MAX_STOP_ADDRESS),
}).strict()).max(MAX_BOARDS, { message: `At most ${MAX_BOARDS} stops.` }).superRefine((stops, ctx) => {
  const twice = repeatedAddress(stops);
  if (twice) ctx.addIssue({ code: 'custom', message: `This address is listed twice: ${twice}` });
});
export const StopsBody = z.object({ stops: StopList }).strict();

/** The slug shape field_lead_sources uses; a prefix must be at least 3 characters so it cannot select everything. */
export const SLUG_PREFIX = /^[a-z0-9][a-z0-9-]{2,159}$/;
export const CreateJobBody = z.object({
  name: z.string().trim().min(1).max(200),
  source_ids: z.array(z.string().uuid()).min(1).max(100).optional(),
  slug_prefix: z.string().trim().toLowerCase().regex(SLUG_PREFIX).optional(),
  pickup: PickupBody.optional(),
  stops: StopList.optional(),
}).strict().refine((b) => Boolean(b.source_ids) !== Boolean(b.slug_prefix), { message: 'Give source_ids or slug_prefix, not both.' });

/** FJ2: one click. One board per planned stop (FJ4), or the sum of the mix; request_id makes a repeat return the first job. */
const TOWN_NAMES = new Set(TOWNS.map((t) => t[0]));
export const OneClickBody = z.object({
  request_id: z.string().uuid(),
  town: z.string().refine((t) => TOWN_NAMES.has(t), { message: 'Unknown town.' }),
  mix: z.array(z.object({ place_type: z.enum(PLACE_TYPE_KEYS), count: z.number().int().min(1).max(MAX_BOARDS) }).strict()).default([]),
  stops: StopList.default([]),
  budget_cents: z.number().int().min(0).max(1_000_000).nullable(),
  pickup_name: text(120),
}).strict()
  .refine((b) => (b.stops.length > 0) !== (b.mix.length > 0), { message: 'Give stops, or boards at each kind of place, not both.' })
  .refine((b) => new Set(b.mix.map((m) => m.place_type)).size === b.mix.length, { message: 'A place type is listed twice.' })
  .refine((b) => b.mix.reduce((n, m) => n + m.count, 0) <= MAX_BOARDS, { message: `At most ${MAX_BOARDS} boards.` });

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

/** The directions link is opened by the tasker's phone, so it may only ever point at Google Maps directions. */
const Stop = z.object({ name: z.string(), address: z.string(), directions_url: z.string().startsWith('https://www.google.com/maps/dir/?') }).strict().nullable();
const Pickup = z.object({ name: z.string().nullable(), store: z.string().nullable(), address: z.string().nullable(), order_ref: z.string().nullable(), notes: z.string().nullable() }).strict();
const Progress = z.object({ verified: z.number().int(), skipped: z.number().int(), total: z.number().int() }).strict();
const Status = z.enum(['open', 'complete', 'paid']);
const Outcome = z.enum(['verified', 'rejected', 'skipped']);
const CardState = z.enum(['open', 'verified', 'skipped']);

export const TaskerViewResponse = z.object({
  name: z.string(), status: Status, pickup: Pickup, progress: Progress,
  place_types: z.array(z.object({ key: z.string(), label: z.string() }).strict()),
  cards: z.array(z.object({
    card_id: z.string().uuid(), source_name: z.string(), code: z.string(), state: CardState,
    place_type: z.string().nullable(), last_reject: z.string().nullable(), stop: Stop,
  }).strict()),
}).strict();

export const DropReplyResponse = z.object({
  created: z.boolean(), progress: Progress,
  drop: z.object({ card_id: z.string().uuid(), outcome: Outcome, place_type: z.string().nullable(), message: z.string().nullable() }).strict(),
}).strict();

const Job = z.object({ id: z.string().uuid(), name: z.string(), status: Status, paid_at: z.string().nullable(), created_at: z.string(),
  area: z.string().nullable(), budget_cents: z.number().int().nullable(), pickup: Pickup }).strict();

export const JobListResponse = z.object({
  jobs: z.array(Job.extend({ total: z.number().int(), verified: z.number().int(), skipped: z.number().int() })),
}).strict();

/** The link and its QR appear here ONCE (only the hash is stored): the admin page prints the handoff sheet from this. */
export const CreateJobResponse = z.object({
  job: Job, link: z.string().url(), qr_svg: z.string().startsWith('<svg'), cards: z.number().int(),
  card_list: z.array(z.object({ source_name: z.string(), code: z.string(), stop: z.object({ name: z.string(), address: z.string() }).strict().nullable() }).strict()),
}).strict();
/** One click: 201 with everything, or 200 with only the job when this request already made it (its link is not readable again). */
export const OneClickResponse = z.union([CreateJobResponse, z.object({ job: Job, existing: z.literal(true) }).strict()]);
export const OptionsResponse = z.object({
  towns: z.array(z.string()), place_types: z.array(z.object({ key: z.string(), label: z.string() }).strict()), max_boards: z.number().int(),
}).strict();
export const JobResponse = z.object({ job: Job }).strict();

export const AdminJobViewResponse = z.object({
  job: Job, progress: Progress,
  nearby_stores: z.array(z.object({
    chain: z.enum(['fedex_office', 'ups_store']), address: z.string().nullable(), lat: z.number(), lng: z.number(), miles: z.number(),
  }).strict()),
  box: z.object({ minLat: z.number(), maxLat: z.number(), minLng: z.number(), maxLng: z.number() }).strict(),
  cards: z.array(z.object({ card_id: z.string().uuid(), source_id: z.string().uuid(), source_name: z.string(), code: z.string(), state: CardState, stop: Stop }).strict()),
  drops: z.array(z.object({
    id: z.string().uuid(), card_id: z.string().uuid(), source_name: z.string(), code: z.string(), outcome: Outcome,
    lat: z.number().nullable(), lng: z.number().nullable(), accuracy_m: z.number().nullable(), place_type: z.string().nullable(),
    reject_reason: z.string().nullable(), skip_reason: z.string().nullable(), has_photo: z.boolean(), created_at: z.string(),
  }).strict()),
}).strict();

/** FJ3: the pickup check by phone, test calls only. Strict: a phone number under any key is refused. */
export const PickupCallBody = z.object({ confirm: z.literal(true), last_call_id: z.string().uuid().nullable() }).strict();
export const PickupCallStartResponse = z.object({ call_id: z.string().uuid() }).strict();
export const PickupCallViewResponse = z.object({
  live_calls: z.literal(false), blocked: z.string().nullable(),
  script: z.object({ version: z.number().int(), status: z.enum(['draft', 'approved', 'published']) }).strict().nullable(),
  last_call: z.object({ id: z.string().uuid(), state: z.string(), error_class: z.string().nullable(), created_at: z.string(), ended_at: z.string().nullable() }).strict().nullable(),
}).strict();
