import api from '../utils/api';

/**
 * Ali's public card (SC2.1): GET /api/ali/card. The content is served by the backend
 * (backend/src/services/synapseConnect/cardContent.ts); this file only mirrors its shape. Quiet: the page shows its own
 * states (404 is "not found", which is also what a visitor sees while the feature flag is off).
 */
export type OfferingKey = 'business' | 'fde' | 'speak' | 'train' | 'built' | 'partner';
export type SheetKey = Exclude<OfferingKey, 'business'> | 'exchange';
export type Interest = 'ai_for_business' | 'fde' | 'speaking' | 'training' | 'partnership' | 'staying_connected';

export interface PanelAction { label: string; primary: boolean; href?: string; interest?: Interest }
export interface CardContent {
  identity: { name: string; initials: string; role: string; statement: string; linkedin_url: string; portrait_url: string | null };
  status: string;
  tiles_heading: string;
  tiles: Array<{ key: OfferingKey; icon: string; label: string; hint: string }>;
  panels: {
    fde: { title: string; sub: string; path: string[]; actions: PanelAction[] };
    speak: { title: string; sub: string; formats: string[]; talks: Array<{ title: string; audience: string }>; actions: PanelAction[] };
    train: { title: string; sub: string; programs: string[]; actions: PanelAction[] };
    built: { title: string; sub: string; actions: PanelAction[] };
    partner: { title: string; sub: string; kinds: string[]; actions: PanelAction[] };
    exchange: { title: string; sub: string };
  };
  question: { title: string; sub: string; placeholder: string; samples_label: string; samples: CardSample[]; button: string };
  powered_by: string;
}
export interface CardSample { label: string; text: string }
/** SP2.1: a live Solution Pack the card offers as a gold-star option (headline: the flyer headline; tagline: the promise). */
export interface CardPackOption { slug: string; industry: string; headline: string; tagline: string }
/** solution_packs is optional on read so a card served before SP2.1 still renders (no packs). */
export interface CardResponse { session_id: string; card: CardContent; solution_packs?: CardPackOption[] }

const SESSION_KEY = 'ali_card_session';

/** The visitor's own session id, kept so a second visit resumes it. Storage may be blocked: then each visit is new. */
export function storedSession(): string | null {
  try { return window.localStorage.getItem(SESSION_KEY); } catch { return null; }
}
export function storeSession(id: string): void {
  try { window.localStorage.setItem(SESSION_KEY, id); } catch { /* storage blocked (private mode): the next visit opens a new session */ }
}

/** SP1.3: a Solution Pack code answers a same-site path to the pack's try-it page, and opens no card session. */
export interface CardRedirect { redirect_to: string }
const SAFE_REDIRECT = /^\/solutions\/[a-z0-9-]+(\?s=[a-z0-9]+)?$/;

export async function fetchCard(code: string | null): Promise<CardResponse | CardRedirect> {
  const params: Record<string, string> = {};
  if (code) params.s = code;
  const session = storedSession();
  if (session) params.session = session;
  const res = await api.get<CardResponse | CardRedirect>('/api/ali/card', { params, quiet: true });
  if ('redirect_to' in res.data) {
    // Only ever a same-site pack path is followed: anything else is an error (never an open redirect).
    if (SAFE_REDIRECT.test(res.data.redirect_to)) return { redirect_to: res.data.redirect_to };
    throw Object.assign(new Error('unexpected card redirect'), { response: { status: 500 } });
  }
  storeSession(res.data.session_id);
  return res.data;
}

/** SC2.1a: published Enterprise stories for the "See what we've built" panel; [] hides the list. */
export interface CardStory { slug: string; title: string; standfirst: string | null; organization_label: string | null; industry: string | null; url: string }
export async function fetchStories(industry: string | null = null): Promise<CardStory[]> {
  const res = await api.get<{ stories: CardStory[] }>('/api/ali/stories', { params: industry ? { industry } : {}, quiet: true });
  return res.data.stories;
}

/** SC2.1a: the next Open House for the FDE panel's date line, or null (none scheduled, or the event source is down). */
export interface CardOpenHouse { date_label: string; time_label: string; format_label: string | null }
export async function fetchOpenHouse(): Promise<CardOpenHouse | null> {
  const res = await api.get<{ open_house: CardOpenHouse | null }>('/api/ali/open-house', { quiet: true });
  return res.data.open_house;
}

/**
 * SC2.2a: the visitor's details, sent only when they tap Exchange. `correlationId` is one id per submit attempt, reused
 * on a retry, so a retried request the server already handled adds nothing twice.
 */
export interface ExchangeRequest {
  name: string; email: string; company?: string; linkedin_url?: string;
  interests: Interest[]; updates: boolean; message?: string;
}
export async function submitExchange(sessionId: string, body: ExchangeRequest, correlationId: string): Promise<void> {
  await api.post(`/api/ali/session/${encodeURIComponent(sessionId)}/exchange`, body, { headers: { 'X-Correlation-ID': correlationId }, quiet: true });
}

/**
 * SC5.5a: the visitor photographs their own business card. The server reads it, deletes the photo, and answers the
 * fields the sheet shows, each flagged when the reader was unsure. `read` false: type instead (cap reached, unreadable).
 * Nothing is shared until Exchange.
 */
export interface CardPhotoField { value: string | null; check: boolean }
export interface CardPhotoResult { read: boolean; fields: { name: CardPhotoField; company: CardPhotoField; email: CardPhotoField } }
export async function photographCard(sessionId: string, file: Blob, filename: string): Promise<CardPhotoResult> {
  const form = new FormData();
  form.append('file', file, filename);
  return (await api.post<CardPhotoResult>(`/api/ali/session/${encodeURIComponent(sessionId)}/card-photo`, form, { quiet: true })).data;
}

/**
 * SC4.1: the business question. POST /api/ali/session/:id/answer reads the visitor's sentence (the model, or the
 * keyword matcher when the model is slow, capped or down) and returns three ranked opportunities. Mirrors the backend's
 * AnswerResponse (routes/aliSessionRoutes.ts). `range` is null on a custom problem: there is no library default to size.
 */
export type OpportunityTag = 'mentioned' | 'common';
export interface OpportunityCard {
  rank: number; key: string | null; title: string; blurb: string | null; tag: OpportunityTag; tag_label: string;
  quote: string | null; range: { low: number; high: number } | null; unit: string | null;
}
export interface AnswerProfile { industry_id: string; industry_name: string | null; size: string | null; place: string | null }
export interface AnswerResponse { profile: AnswerProfile; opportunities: OpportunityCard[] }
/** The server's own limit (expressMatcher MAX_ANSWER_CHARS); the box stops there so a long answer is never refused. */
export const MAX_ANSWER_CHARS = 2000;
export async function submitAnswer(sessionId: string, answer: string, correlationId: string): Promise<AnswerResponse> {
  const res = await api.post<AnswerResponse>(`/api/ali/session/${encodeURIComponent(sessionId)}/answer`, { answer }, { headers: { 'X-Correlation-ID': correlationId }, quiet: true });
  return res.data;
}

/**
 * SC4.2: opening an opportunity. POST /api/ali/session/:id/select takes one of the session's three library keys and
 * returns its workflow (roles, verbs, outputs, the two human gates) and the library's starting numbers with their
 * figures (backend aliSessionRoutes.ts SelectResponse). Figures on screen are recomputed locally as sliders move.
 */
export interface BlueprintInputs { perWeek: number; minutesEach: number; hourlyRate: number; recovery: number }
export interface SelectedOpportunity {
  key: string; title: string; unit: string; blurb: string; incoming: string;
  ai_roles: string[]; ai_verbs: string[]; outputs: string[]; human_gates: string[];
  inputs: BlueprintInputs;
}
export async function selectOpportunity(sessionId: string, key: string, correlationId: string): Promise<SelectedOpportunity> {
  const res = await api.post<{ selected: SelectedOpportunity }>(`/api/ali/session/${encodeURIComponent(sessionId)}/select`, { key }, { headers: { 'X-Correlation-ID': correlationId }, quiet: true });
  return res.data.selected;
}

/** SC4.4 Get my AI Blueprint. Email is optional for the link and required for the email; a name goes with an email. */
export interface BlueprintDetails { name?: string; email?: string }
export type BlueprintEmailState = 'none' | 'sent' | 'not_sent';
export interface SavedLink { path: string; expires_at: string; email: BlueprintEmailState }
export async function saveBlueprint(sessionId: string, key: string, inputs: BlueprintInputs, details: BlueprintDetails, correlationId: string): Promise<SavedLink> {
  const res = await api.post<SavedLink>(`/api/ali/session/${encodeURIComponent(sessionId)}/blueprint`, { key, inputs, ...details }, { headers: { 'X-Correlation-ID': correlationId }, quiet: true });
  return res.data;
}

/**
 * SC8.4 "Create my account" (backend SC8.3, routes/aliSignupRoutes.ts): name, email, optional company. 200 means one
 * sign-in email went to that address (a fresh link that works for 15 minutes). `correlationId` is one id per attempt,
 * reused on a retry, as for Exchange. Failures carry the server's own message (400, 404, 429, 502, 500).
 */
export interface SignupRequest { name: string; email: string; company?: string }
export const SIGNUP_LINK_MINUTES = 15;
export async function submitSignup(sessionId: string, body: SignupRequest, correlationId: string): Promise<void> {
  await api.post(`/api/ali/session/${encodeURIComponent(sessionId)}/signup`, body, { headers: { 'X-Correlation-ID': correlationId }, quiet: true });
}

/** A saved blueprint behind /ali/b/:token. A 404 (unknown or lapsed) rejects; the page then shows the standard card. */
export interface SavedBlueprint { industry_name: string | null; expires_at: string; selected: SelectedOpportunity }
export async function fetchSavedBlueprint(token: string): Promise<SavedBlueprint> {
  const res = await api.get<{ blueprint: SavedBlueprint }>(`/api/ali/b/${encodeURIComponent(token)}`, { quiet: true });
  return res.data.blueprint;
}

/** The server's own message for a failed request (400, 404, 429, 500), or null when it sent none. */
export function errorMessageOf(err: unknown): string | null {
  const msg = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  return typeof msg === 'string' && msg.length > 0 ? msg : null;
}

export function statusOf(err: unknown): number {
  return (err as { response?: { status?: number } })?.response?.status ?? 0;
}
