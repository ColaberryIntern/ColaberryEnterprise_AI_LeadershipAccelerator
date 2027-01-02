import api from '../utils/api';

/**
 * Flyer jobs (FJ1). The tasker side (/api/flyer/:token) needs no login: the link token is the credential. The admin
 * side (/api/admin/connect/flyer-jobs) is Synapse Connect operator only. Shapes mirror backend/src/schemas/flyerJobSchemas.ts.
 */
export type CardState = 'open' | 'verified' | 'skipped';
export type DropOutcome = 'verified' | 'rejected' | 'skipped';
export type JobStatus = 'open' | 'complete' | 'paid';

export interface Pickup { name: string | null; store: string | null; address: string | null; order_ref: string | null; notes: string | null }
export interface Progress { verified: number; skipped: number; total: number }
export interface PlaceType { key: string; label: string }

/** FJ4: where a flyer is meant to go. directions_url opens the phone's maps app. */
export interface PlannedStop { name: string; address: string }
export interface RoutedStop extends PlannedStop { directions_url: string }

export interface TaskerCard { card_id: string; source_name: string; code: string; state: CardState; place_type: string | null; last_reject: string | null; stop: RoutedStop | null }
export interface TaskerJob { name: string; status: JobStatus; pickup: Pickup; progress: Progress; place_types: PlaceType[]; cards: TaskerCard[] }
export interface DropReply { created: boolean; progress: Progress; drop: { card_id: string; outcome: DropOutcome; place_type: string | null; message: string | null } }

export interface PlacedDrop { lat: number; lng: number; accuracy_m: number | null; place_type: string; photo: File }

const PUBLIC = '/api/flyer';
const enc = encodeURIComponent;

export async function getTaskerJob(token: string): Promise<TaskerJob> {
  return (await api.get(`${PUBLIC}/${enc(token)}`, { quiet: true })).data;
}

export async function postDrop(token: string, cardId: string, d: PlacedDrop): Promise<DropReply> {
  const form = new FormData();
  form.append('lat', String(d.lat));
  form.append('lng', String(d.lng));
  if (d.accuracy_m !== null) form.append('accuracy_m', String(Math.round(d.accuracy_m)));
  form.append('place_type', d.place_type);
  form.append('photo', d.photo);
  return (await api.post(`${PUBLIC}/${enc(token)}/cards/${enc(cardId)}/drop`, form, { quiet: true, headers: { 'Content-Type': 'multipart/form-data' } })).data;
}

export async function postSkip(token: string, cardId: string, reason: string): Promise<DropReply> {
  return (await api.post(`${PUBLIC}/${enc(token)}/cards/${enc(cardId)}/skip`, reason ? { reason } : {}, { quiet: true })).data;
}

/* Admin */
export interface Job { id: string; name: string; status: JobStatus; paid_at: string | null; created_at: string; area: string | null; budget_cents: number | null; pickup: Pickup }
export interface JobSummary extends Job { total: number; verified: number; skipped: number }
export interface Box { minLat: number; maxLat: number; minLng: number; maxLng: number }
export interface AdminDrop {
  id: string; card_id: string; source_name: string; code: string; outcome: DropOutcome; lat: number | null; lng: number | null;
  accuracy_m: number | null; place_type: string | null; reject_reason: string | null; skip_reason: string | null; has_photo: boolean; created_at: string;
}
/** FJ2: the nearest print shops to the job's start town, from a fixed list. Straight-line miles. */
export interface NearbyStore { chain: 'fedex_office' | 'ups_store'; address: string | null; lat: number; lng: number; miles: number }
export interface AdminJobView {
  job: Job; progress: Progress; box: Box; nearby_stores: NearbyStore[];
  cards: Array<{ card_id: string; source_id: string; source_name: string; code: string; state: CardState; stop: RoutedStop | null }>;
  drops: AdminDrop[];
}
/** The one answer that carries the tasker link and its QR. Print the handoff sheet from it; it cannot be fetched again. */
export interface CreatedJob { job: Job; link: string; qr_svg: string; cards: number; card_list: Array<{ source_name: string; code: string; stop: PlannedStop | null }> }
export interface CreateJobInput { name: string; slug_prefix?: string; source_ids?: string[]; pickup?: Partial<Pickup>; stops?: PlannedStop[] }

/** FJ2, the one-click job. request_id is minted by the form and reused on a retry, so nothing is made twice. */
export interface OneClickInput { request_id: string; town: string; mix: Array<{ place_type: string; count: number }>; stops: PlannedStop[]; budget_cents: number | null; pickup_name: string }
export interface FlyerOptions { towns: string[]; place_types: PlaceType[]; max_boards: number }
export type OneClickReply = CreatedJob | { job: Job; existing: true };

const ADMIN = '/api/admin/connect/flyer-jobs';

export async function listFlyerJobs(): Promise<JobSummary[]> {
  return (await api.get(ADMIN, { quiet: true })).data.jobs;
}
export async function createFlyerJob(input: CreateJobInput): Promise<CreatedJob> {
  return (await api.post(ADMIN, input, { quiet: true })).data;
}
export async function getFlyerOptions(): Promise<FlyerOptions> {
  return (await api.get(`${ADMIN}/options`, { quiet: true })).data;
}
export async function createOneClickJob(input: OneClickInput): Promise<OneClickReply> {
  return (await api.post(`${ADMIN}/one-click`, input, { quiet: true })).data;
}
/** Replaces the tasker link: the old one stops working. */
export async function newJobLink(id: string): Promise<CreatedJob> {
  return (await api.post(`${ADMIN}/${enc(id)}/new-link`, {}, { quiet: true })).data;
}
/** Replaces the planned stops, in card order. */
export async function saveStops(id: string, stops: PlannedStop[]): Promise<void> {
  await api.put(`${ADMIN}/${enc(id)}/stops`, { stops }, { quiet: true });
}
/** The 4-up print file as an object URL (revoke it after). An error answer arrives as a blob, so callers show their own text. */
export async function flyerPdfUrl(id: string): Promise<string> {
  const blob = (await api.get(`${ADMIN}/${enc(id)}/flyers.pdf`, { responseType: 'blob', quiet: true })).data as Blob;
  return URL.createObjectURL(blob);
}
export async function getFlyerJob(id: string): Promise<AdminJobView> {
  return (await api.get(`${ADMIN}/${enc(id)}`, { quiet: true })).data;
}
export async function updatePickup(id: string, pickup: Pickup): Promise<Job> {
  return (await api.patch(`${ADMIN}/${enc(id)}/pickup`, pickup, { quiet: true })).data.job;
}
export async function markJobPaid(id: string): Promise<Job> {
  return (await api.post(`${ADMIN}/${enc(id)}/mark-paid`, {}, { quiet: true })).data.job;
}
/** FJ3: the pickup check by phone. live_calls is always false: only the server's test number can ring. */
export interface PickupCall {
  live_calls: false; blocked: string | null;
  script: { version: number; status: 'draft' | 'approved' | 'published' } | null;
  last_call: { id: string; state: string; error_class: string | null; created_at: string; ended_at: string | null } | null;
}
export async function getPickupCall(jobId: string): Promise<PickupCall> {
  return (await api.get(`${ADMIN}/${enc(jobId)}/pickup-call`, { quiet: true })).data;
}
/** lastCallId is the newest call the page shows, so a repeated click is refused instead of ringing twice. */
export async function startPickupTest(jobId: string, lastCallId: string | null): Promise<{ call_id: string }> {
  return (await api.post(`${ADMIN}/${enc(jobId)}/pickup-call/test`, { confirm: true, last_call_id: lastCallId }, { quiet: true })).data;
}
export async function purgeExpiredPhotos(): Promise<{ due: number; purged: number; failed: number }> {
  return (await api.post(`${ADMIN}/purge-photos`, {}, { quiet: true })).data;
}
/** The photo needs the admin bearer, so it is fetched as a blob and shown through an object URL (revoke it after). */
export async function dropPhotoUrl(jobId: string, dropId: string): Promise<string> {
  const blob = (await api.get(`${ADMIN}/${enc(jobId)}/drops/${enc(dropId)}/photo`, { responseType: 'blob', quiet: true })).data as Blob;
  return URL.createObjectURL(blob);
}

export const statusOf = (err: unknown): number => (err as { response?: { status?: number } })?.response?.status ?? 0;
/** Both loads on the admin page answer 403 for a login that is not on the operator list. */
export const WRONG_LOGIN = 'You are signed in with a login that cannot open this page. Sign out, then sign in as ali@colaberry.com.';
export const errorOf = (err: unknown): string | null => (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? null;
