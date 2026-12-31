import api from '../utils/api';

/**
 * Solution Packs (SP1.1 to SP1.4). Public: /api/solutions/<slug> (the try-it page). Admin: /api/admin/connect/solution-packs
 * (record editor, codes, flyer, demo-knowledge purge). Shapes mirror backend/src/routes/solutionPackPublicRoutes.ts and
 * backend/src/services/solutionPacks/packPublicView.ts. Quiet: the pages show their own states.
 */
export interface PublicPack {
  slug: string;
  status: 'draft' | 'live';
  industry: string;
  names: { card_label: string; card_tag: string; promise: string };
  job: { summary: string; steps: string[] };
  try_it_form: Array<{ key: TryItKey; label: string; required: boolean; notes: string }>;
  personas: Array<{ key: string; name: string; tone: string; voice: string; languages: string[] }>;
  lines: Array<{ key: string; label: string }>;
  flyer: { kicker: string; headline: string; steps: string[]; what_you_get: string[]; price_line: string; fine_print: string };
  sample_phone: string | null;
  /** SP1.10: "Call me now" is switched on (the panel shows only after the demo starts). */
  call_available: boolean;
}
export type TryItKey = 'agency' | 'agent_first_name' | 'website' | 'city' | 'office_hours' | 'lines' | 'persona' | 'summary_email';
export interface PackResponse { session_id: string; preview: boolean; turns_max: number; pack: PublicPack }
export interface TryItBody { agency: string; agent_first_name: string; website?: string; city: string; office_hours?: string; lines: string[]; persona: string; summary_email?: string }
export type SiteStatus = 'read' | 'cached' | 'failed' | 'skipped' | 'none';
export interface StartResponse { turns_max: number; site_status: SiteStatus; office_hours: string | null; office_hours_source: 'form' | 'site' | null }
export interface HistoryItem { role: 'visitor' | 'desk'; text: string }
export interface MessageResponse { reply: string; urgent: boolean; turn: number; turns_left: number; ended: boolean }
export interface SummaryRow { group: string; key: string; label: string; required: boolean; value: string | null }
export interface DemoSummary {
  subject: string; line: string | null; line_label: string | null; rows: SummaryRow[]; missing_required: string[];
  callback: string | null; notes: string | null; urgent: boolean; complete: boolean;
}

export const MAX_MESSAGE_CHARS = 500;
const BASE = '/api/solutions';
const sessionKey = (slug: string) => `solution_pack_session_${slug}`;

function storedSession(slug: string): string | null {
  try { return window.localStorage.getItem(sessionKey(slug)); } catch { return null; }
}
function storeSession(slug: string, id: string): void {
  try { window.localStorage.setItem(sessionKey(slug), id); } catch { /* storage blocked: the next visit opens a new session */ }
}

export async function fetchPack(slug: string, code: string | null): Promise<PackResponse> {
  const params: Record<string, string> = {};
  if (code) params.s = code;
  const session = storedSession(slug);
  if (session) params.session = session;
  const res = await api.get<PackResponse>(`${BASE}/${encodeURIComponent(slug)}`, { params, quiet: true });
  storeSession(slug, res.data.session_id);
  return res.data;
}

/**
 * SP2.1: the pack as the card (/ali) opens it. The card's own visit id is sent as `session`, so the server resumes the
 * card's session (no second connect_sessions row, and the demo counts on the card's source). The card's code rides
 * along only so that, if that visit has expired, the fallback session still lands on the card's source. Nothing is
 * stored: the /solutions page keeps its own per-pack session key untouched.
 */
export async function fetchPackForCard(slug: string, code: string | null, cardSessionId: string): Promise<PackResponse> {
  const params: Record<string, string> = { session: cardSessionId };
  if (code) params.s = code;
  return (await api.get<PackResponse>(`${BASE}/${encodeURIComponent(slug)}`, { params, quiet: true })).data;
}

const path = (slug: string, id: string, what: string) => `${BASE}/${encodeURIComponent(slug)}/session/${encodeURIComponent(id)}/${what}`;

export async function startDemo(slug: string, id: string, body: TryItBody): Promise<StartResponse> {
  return (await api.post<StartResponse>(path(slug, id, 'start'), body, { quiet: true })).data;
}
export async function sendMessage(slug: string, id: string, history: HistoryItem[], message: string): Promise<MessageResponse> {
  return (await api.post<MessageResponse>(path(slug, id, 'message'), { history, message }, { quiet: true })).data;
}
export async function fetchSummary(slug: string, id: string, history: HistoryItem[]): Promise<DemoSummary> {
  return (await api.post<{ summary: DemoSummary }>(path(slug, id, 'summary'), { history }, { quiet: true })).data.summary;
}
export async function shareLead(slug: string, id: string, body: { name: string; email: string; consent: true; business_name?: string }): Promise<void> {
  await api.post(path(slug, id, 'share'), body, { quiet: true });
}

/** SP1.10 "Call me now": text a 6-digit code to a US mobile number (consent required), then ask for the call. */
export async function requestCallCode(slug: string, id: string, phone: string): Promise<{ status: 'code_sent'; expires_in_minutes: number }> {
  return (await api.post(path(slug, id, 'call/code'), { phone, consent: true }, { quiet: true })).data;
}
export async function requestCall(slug: string, id: string, code: string): Promise<{ status: 'calling'; outcome: 'accepted' | 'unknown' }> {
  return (await api.post(path(slug, id, 'call'), { code }, { quiet: true })).data;
}
/** The stable reason code a refusal carries (error_class), or ''. */
export function errorClassOf(err: unknown): string {
  const c = (err as { response?: { data?: { error_class?: unknown } } }).response?.data?.error_class;
  return typeof c === 'string' ? c : '';
}

/** The server's own words for a failed call (they are written for visitors), else a generic line. */
export function errorText(err: unknown, fallback = 'Something went wrong. Try again.'): string {
  const data = (err as { response?: { data?: { error?: unknown } } }).response?.data;
  return typeof data?.error === 'string' ? data.error : fallback;
}
export const statusOf = (err: unknown): number => (err as { response?: { status?: number } })?.response?.status ?? 0;

/* ---------------- admin ---------------- */

const ADMIN = '/api/admin/connect/solution-packs';
export interface PackListRow { slug: string; industry: string; status: 'draft' | 'live'; card_label: string; codes: number; updated_at: string }
export interface PackSourceRow { id: string; code: string; name: string; area: string | null; url: string }
/** The whole record. Edited as JSON on the admin page; the server validates it whole. */
export type PackRecord = Record<string, unknown> & { slug: string; status: 'draft' | 'live' };
export interface FlyerItem { code: string; label: string; area: string | null; url: string; qr_data_uri: string }
export interface FlyerSheet {
  pack: { slug: string; status: string; flyer: { kicker: string; headline: string; steps: string[]; what_you_get: string[]; price_line: string; fine_print: string; qr_cta: string; footer: string } };
  identity: { name: string; initials: string; portrait_url: string | null };
  flyers: FlyerItem[];
  unknown_codes: string[];
}

export const listPacks = async (): Promise<PackListRow[]> => (await api.get<{ packs: PackListRow[] }>(ADMIN, { quiet: true })).data.packs;
export const getPack = async (slug: string): Promise<{ pack: PackRecord; sources: PackSourceRow[] }> =>
  (await api.get(`${ADMIN}/${encodeURIComponent(slug)}`, { quiet: true })).data;
export const savePack = async (slug: string, pack: unknown): Promise<PackRecord> =>
  (await api.put<{ pack: PackRecord }>(`${ADMIN}/${encodeURIComponent(slug)}`, pack, { quiet: true })).data.pack;
export const purgeDemos = async (): Promise<number> => (await api.post<{ purged: number }>(`${ADMIN}/purge-demos`, {}, { quiet: true })).data.purged;
export const getFlyers = async (slug: string, codes: string | null): Promise<FlyerSheet> =>
  (await api.get(`${ADMIN}/${encodeURIComponent(slug)}/flyer`, { params: codes ? { codes } : {}, quiet: true })).data;

/** The validation issues a 400 lists, if any. */
export function issuesOf(err: unknown): string[] {
  const issues = (err as { response?: { data?: { issues?: unknown } } }).response?.data?.issues;
  return Array.isArray(issues) ? issues.filter((i): i is string => typeof i === 'string') : [];
}
