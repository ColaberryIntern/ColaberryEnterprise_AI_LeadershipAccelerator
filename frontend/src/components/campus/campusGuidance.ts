import { useCallback, useState } from 'react';
import axios from 'axios';
import { getParticipantToken, VIEW_AS_TOKEN_KEY } from '../../utils/participantToken';
import { readParticipant } from '../../pages/portal/today/shellUtils';

/**
 * The campus guidance layer (Aleem's onboarding principles, 18 Nov 2026; applied 2026-12-04). One module every guidance surface
 * uses, so a new hint, card or sign gets the same two behaviors without new design work (principle 4):
 *
 *  - MEASURABLE (principle 5): trackGuidance(event, fields) records one event on the server (POST /api/portal/campus/guidance/event):
 *    tour started / resumed / replayed / paused / dismissed / finished, a stop shown, an offer shown or snoozed, a hint dismissed, a
 *    sign or the Today button clicked. Fire and forget: a failure loses one event and never blocks or alerts the learner. Never sent
 *    while Viewing as a learner, nor without a token. Each event carries an id minted here, so a retried send is written once.
 *  - NEVER BLOCKING (principle 3): every guidance surface can be put away. hideGuidance(id) is "don't show this again";
 *    snoozeGuidance(id, days) is "remind me later". Kept per account in localStorage (sessionStorage while Viewing as, like the tour),
 *    so one person's choices never hide guidance from another account in the same browser. Storage that cannot be read shows the
 *    guidance (failing toward help, never toward a hidden step).
 */
export type GuidanceEvent =
  | 'tour_started' | 'tour_resumed' | 'tour_replayed' | 'tour_stop' | 'tour_paused' | 'tour_dismissed' | 'tour_finished'
  | 'offer_shown' | 'offer_snoozed' | 'guidance_dismissed' | 'sign_clicked' | 'today_button_clicked';
export type GuidanceSurface = 'tour' | 'tour_offer' | 'today_card' | 'start_here' | 'today_button' | 'cheer';
export type TourSource = 'gate' | 'side_panel' | 'phone_peek' | 'list_view' | 'admissions_room' | 'today_page' | 'deep_link' | 'rail' | 'map';
export interface GuidanceFields {
  surface: GuidanceSurface;
  tour?: 'member' | 'explorer' | 'business';
  stop?: number;
  total?: number;
  source?: TourSource;
}
export const GUIDANCE_EVENT_PATH = '/api/portal/campus/guidance/event';

function viewingAs(): boolean {
  try { return !!window.sessionStorage.getItem(VIEW_AS_TOKEN_KEY); } catch { return false; }
}

/** A v4 uuid: the platform's when there is one, else built from getRandomValues, else Math.random (ids only need to be unique). */
export function newEventId(): string {
  const c = (typeof window !== 'undefined' ? window.crypto : undefined) as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function trackGuidance(event: GuidanceEvent, fields: GuidanceFields): void {
  if (viewingAs()) return;
  const token = getParticipantToken();
  if (!token) return;
  const body = { event_id: newEventId(), event, ...fields };
  axios.post(`${process.env.REACT_APP_API_URL || ''}${GUIDANCE_EVENT_PATH}`, body, { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 })
    // One lost event: never retried, never shown to the learner, but never silent either (the server logs its own 500s; this is the
    // network side). A warning with a stable class, no token or body.
    .catch((e: unknown) => {
      const status = (e as { response?: { status?: number } })?.response?.status;
      console.warn(JSON.stringify({ level: 'warn', service: 'campus-guidance', event: 'guidance_event_lost', outcome: 'failure',
        error_class: status ? `HttpError${status}` : 'NetworkError', context: { guidance_event: event } }));
    });
}

/* ---------- put away: "don't show this again" and "remind me later" ---------- */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const guidanceKey = (id: string): string => `colaberry.campus.guide.${id}.${readParticipant().email || 'anon'}`;
function store(): Storage { return viewingAs() ? window.sessionStorage : window.localStorage; }

interface Stored { hidden?: boolean; until?: number }
function read(id: string): Stored {
  try { const v = JSON.parse(store().getItem(guidanceKey(id)) || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function write(id: string, v: Stored): void { try { store().setItem(guidanceKey(id), JSON.stringify(v)); } catch { /* no storage: shown next time */ } }

export function isGuidanceHidden(id: string, now: number = Date.now()): boolean {
  const v = read(id);
  return v.hidden === true || (typeof v.until === 'number' && now < v.until);
}
export function hideGuidance(id: string): void { write(id, { hidden: true }); }
export function snoozeGuidance(id: string, days: number, now: number = Date.now()): void { write(id, { until: now + days * DAY_MS }); }

/** A guidance surface's put-away state, live: hidden now, plus the two ways to put it away. */
export function useGuidanceHidden(id: string): { hidden: boolean; hide: () => void; snooze: (days: number) => void } {
  const [hidden, setHidden] = useState(() => isGuidanceHidden(id));
  const hide = useCallback(() => { hideGuidance(id); setHidden(true); }, [id]);
  const snooze = useCallback((days: number) => { snoozeGuidance(id, days); setHidden(true); }, [id]);
  return { hidden, hide, snooze };
}
