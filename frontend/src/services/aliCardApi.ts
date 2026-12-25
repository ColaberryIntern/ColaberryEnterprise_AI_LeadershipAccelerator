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
  question: { title: string; sub: string; placeholder: string; samples_label: string; button: string };
  powered_by: string;
}
export interface CardResponse { session_id: string; card: CardContent }

const SESSION_KEY = 'ali_card_session';

/** The visitor's own session id, kept so a second visit resumes it. Storage may be blocked: then each visit is new. */
export function storedSession(): string | null {
  try { return window.localStorage.getItem(SESSION_KEY); } catch { return null; }
}
export function storeSession(id: string): void {
  try { window.localStorage.setItem(SESSION_KEY, id); } catch { /* storage blocked (private mode): the next visit opens a new session */ }
}

export async function fetchCard(code: string | null): Promise<CardResponse> {
  const params: Record<string, string> = {};
  if (code) params.s = code;
  const session = storedSession();
  if (session) params.session = session;
  const res = await api.get<CardResponse>('/api/ali/card', { params, quiet: true });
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

export function statusOf(err: unknown): number {
  return (err as { response?: { status?: number } })?.response?.status ?? 0;
}
