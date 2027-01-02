import QRCode from 'qrcode';
import { env } from '../../config/env';
import { QR_OPTIONS } from '../synapseConnect/leadSourceService';
import {
  DALLAS_BOX, PLACE_TYPES, REJECT_MESSAGES, areaLabel, evaluateDrop, type RejectReason,
} from './flyerDropRules';
import { flyerJobUrl, hashFlyerToken, isFlyerToken, mintFlyerToken } from './flyerToken';
import { nearbyStores } from './printStores';
import { stopView } from './flyerStops';
import type { CardRow, DropRow, FlyerStore, JobRow, Pickup, PlannedStop, RecordResult } from './flyerJobTypes';

/**
 * Flyer job rules (FJ1) between the routes and the store. The tasker side knows a job only by its link token (hashed
 * before any read); the admin side by id. Every drop verdict is decided by flyerDropRules inside the store's job lock.
 */
export const MAX_CARDS_PER_JOB = 100;

export interface FlyerDeps {
  store: FlyerStore;
  mintToken?: () => string;
  baseUrl?: string;
}

export class FlyerJobError extends Error {
  constructor(public readonly errorClass: 'NoSources' | 'UnknownSources' | 'TooManyCards' | 'TooManyStops', message: string) {
    super(message);
    this.name = 'FlyerJobError';
  }
}

export type CardState = 'open' | 'verified' | 'skipped';
export interface Progress { verified: number; skipped: number; total: number }

export function cardStates(cards: CardRow[], drops: DropRow[]): Map<string, { state: CardState; counted: DropRow | null; lastReject: DropRow | null }> {
  const out = new Map(cards.map((c) => [c.card_id, { state: 'open' as CardState, counted: null as DropRow | null, lastReject: null as DropRow | null }]));
  for (const d of drops) {
    const s = out.get(d.card_id);
    if (!s) continue;
    if (d.outcome === 'rejected') s.lastReject = d;
    else { s.state = d.outcome; s.counted = d; }
  }
  return out;
}

export function progressOf(cards: CardRow[], drops: DropRow[]): Progress {
  const states = [...cardStates(cards, drops).values()];
  return { verified: states.filter((s) => s.state === 'verified').length, skipped: states.filter((s) => s.state === 'skipped').length, total: cards.length };
}

const rejectMessage = (d: DropRow | null): string | null =>
  d?.reject_reason && d.reject_reason in REJECT_MESSAGES ? REJECT_MESSAGES[d.reject_reason as RejectReason] : null;

export interface CreatedJob { job: JobRow; link: string; qr_svg: string; cards: number; card_list: Array<{ source_name: string; code: string; stop: PlannedStop | null }> }

/** Create a job from source ids or a slug prefix. The link is in the answer ONCE; only its hash is stored. */
export async function createFlyerJob(
  input: { name: string; source_ids?: string[]; slug_prefix?: string; pickup: Pickup; area?: string; budget_cents?: number | null; request_id?: string; stops?: PlannedStop[] },
  adminId: string | null, deps: FlyerDeps,
): Promise<CreatedJob> {
  const ids = [...new Set(input.source_ids ?? [])];
  const sources = ids.length > 0 ? await deps.store.findSources(ids)
    : input.slug_prefix ? await deps.store.findSourcesBySlugPrefix(input.slug_prefix, MAX_CARDS_PER_JOB + 1) : [];
  if (ids.length > 0 && sources.length !== ids.length) {
    const found = new Set(sources.map((s) => s.id));
    throw new FlyerJobError('UnknownSources', `Unknown source ids: ${ids.filter((i) => !found.has(i)).join(', ')}`);
  }
  if (sources.length === 0) throw new FlyerJobError('NoSources', 'No sources match. Give source ids or a slug prefix that matches.');
  if (sources.length > MAX_CARDS_PER_JOB) throw new FlyerJobError('TooManyCards', `A job holds at most ${MAX_CARDS_PER_JOB} cards.`);
  if ((input.stops?.length ?? 0) > sources.length) {
    throw new FlyerJobError('TooManyStops', `There are ${input.stops?.length} stops but only ${sources.length} cards.`);
  }
  const token = (deps.mintToken ?? mintFlyerToken)();
  const order = ids.length > 0 ? ids : sources.map((s) => s.id);
  const job = await deps.store.createJob({ name: input.name, tokenHash: hashFlyerToken(token), pickup: input.pickup, createdBy: adminId, sourceIds: order,
    area: input.area ?? null, budgetCents: input.budget_cents ?? null, requestId: input.request_id ?? null, stops: input.stops });
  return withLink(job, token, deps);
}

/**
 * A new link for a job (FJ2): the old one stops working at once. This is how a lost link or handoff sheet is replaced,
 * since only the token's hash is stored. Null when the job does not exist or is already paid.
 */
export async function newJobLink(jobId: string, deps: FlyerDeps): Promise<CreatedJob | null> {
  const token = (deps.mintToken ?? mintFlyerToken)();
  const job = await deps.store.rotateToken(jobId, hashFlyerToken(token));
  return job ? withLink(job, token, deps) : null;
}

async function withLink(job: JobRow, token: string, deps: FlyerDeps): Promise<CreatedJob> {
  const link = flyerJobUrl(token, deps.baseUrl ?? env.publicAppUrl);
  // The QR encodes the tasker link and nothing else. Built now because the token is never readable again.
  const qr_svg = await QRCode.toString(link, QR_OPTIONS);
  const cards = await deps.store.cards(job.id);
  return { job, link, qr_svg, cards: cards.length, card_list: cards.map((c) => ({ source_name: c.source_name, code: c.code, stop: c.stop })) };
}

/** The job behind a link, or null for a malformed or unknown token (the route answers 404 either way). */
export async function jobForToken(token: unknown, deps: FlyerDeps): Promise<JobRow | null> {
  if (!isFlyerToken(token)) return null;
  return deps.store.findJobByTokenHash(hashFlyerToken(token));
}

/** What the tasker's phone shows. No ids of sources, no coordinates of other drops, no photos. */
export async function taskerView(job: JobRow, deps: FlyerDeps) {
  const [cards, drops] = await Promise.all([deps.store.cards(job.id), deps.store.drops(job.id)]);
  const states = cardStates(cards, drops);
  return {
    name: job.name, status: job.status, pickup: job.pickup, progress: progressOf(cards, drops),
    place_types: PLACE_TYPES.map(([key, label]) => ({ key, label })),
    cards: cards.map((c) => {
      const s = states.get(c.card_id);
      return { card_id: c.card_id, source_name: c.source_name, code: c.code, state: s?.state ?? 'open',
        place_type: s?.counted?.place_type ?? null, last_reject: s?.state === 'open' ? rejectMessage(s.lastReject) : null, stop: stopView(c.stop, job.area) };
    }),
  };
}

export type DropInput =
  | { kind: 'placed'; lat: number; lng: number; accuracy_m: number | null; place_type: string; photo_ref: string }
  | { kind: 'skipped'; reason: string | null };

/** Record a placed or skipped drop. The verdict is server-side; a repeat for a counted card returns the first drop. */
export async function recordFlyerDrop(job: JobRow, cardId: string, input: DropInput, correlationId: string, deps: FlyerDeps): Promise<RecordResult> {
  const placeType = input.kind === 'placed' ? input.place_type : 'other';
  return deps.store.recordDrop(job.id, cardId, { ...input, correlation_id: correlationId },
    (others) => evaluateDrop(input.kind === 'placed' ? { photoRef: input.photo_ref, lat: input.lat, lng: input.lng } : { photoRef: null, lat: null, lng: null }, others),
    (p) => areaLabel(placeType, p));
}

export function dropReply(drop: DropRow, created: boolean, progress: Progress) {
  return {
    created, progress,
    drop: { card_id: drop.card_id, outcome: drop.outcome, place_type: drop.place_type, message: drop.outcome === 'rejected' ? rejectMessage(drop) : null },
  };
}

/** The admin job view: progress, each card, every drop (photo present or not), and the box the pins are drawn in. */
export async function adminJobView(job: JobRow, deps: FlyerDeps) {
  const [cards, drops] = await Promise.all([deps.store.cards(job.id), deps.store.drops(job.id)]);
  const states = cardStates(cards, drops);
  const byCard = new Map(cards.map((c) => [c.card_id, c]));
  return {
    job, progress: progressOf(cards, drops), box: { ...DALLAS_BOX }, nearby_stores: nearbyStores(job.area),
    cards: cards.map((c) => ({ card_id: c.card_id, source_id: c.source_id, source_name: c.source_name, code: c.code, state: states.get(c.card_id)?.state ?? 'open', stop: stopView(c.stop, job.area) })),
    drops: drops.map((d) => ({
      id: d.id, card_id: d.card_id, source_name: byCard.get(d.card_id)?.source_name ?? '', code: byCard.get(d.card_id)?.code ?? '',
      outcome: d.outcome, lat: d.lat, lng: d.lng, accuracy_m: d.accuracy_m, place_type: d.place_type, reject_reason: d.reject_reason,
      skip_reason: d.skip_reason, has_photo: Boolean(d.photo_ref), created_at: d.created_at,
    })),
  };
}
