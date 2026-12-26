import type { OpenHouseEventInfo } from '../openHouseEventService';
import { logConnect } from './connectLog';

/**
 * The next Open House line in the card's "Become an FDE" panel (SC2.1a), from getCurrentOpenHouseEvent() (the CCPP
 * Eventbrite view, cached 5 minutes in that service).
 *
 * Only three fields leave this module: date_label, time_label, format_label. is_free and price_label are dropped on
 * purpose: the card never says "free" (the banned-word rule) and a price line on a business card reads as a sales
 * pitch. rsvp_url is dropped too: the panel's own action already goes to /open-house with the card's UTM tags.
 *
 * Failure-first: (1) CCPP down, slow or erroring: the panel renders without a date line, never an error. (2) No retry:
 * the next panel open asks again, and the service's cache absorbs bursts. (3) Recovery: none needed. (4) Handled: no
 * event scheduled, an event missing its labels, a rejected or hanging read (OPEN_HOUSE_TIMEOUT_MS).
 */
export const OPEN_HOUSE_TIMEOUT_MS = 5000;

export interface CardOpenHouse { date_label: string; time_label: string; format_label: string | null }

export interface OpenHouseDeps {
  load?: () => Promise<OpenHouseEventInfo>;
  timeoutMs?: number;
}

async function defaultLoad(): Promise<OpenHouseEventInfo> {
  const { getCurrentOpenHouseEvent } = await import('../openHouseEventService');
  return getCurrentOpenHouseEvent();
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`open house read exceeded ${ms} ms`), { name: 'TimeoutError' })), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export async function nextOpenHouse(correlationId: string, deps: OpenHouseDeps = {}): Promise<CardOpenHouse | null> {
  try {
    const info = await withTimeout((deps.load ?? defaultLoad)(), deps.timeoutMs ?? OPEN_HOUSE_TIMEOUT_MS);
    if (!info?.announced || !info.date_label || !info.time_label) return null;
    return { date_label: info.date_label, time_label: info.time_label, format_label: info.format_label ?? null };
  } catch (err) {
    logConnect({
      level: 'warn', event: 'synapse_connect_open_house_unavailable', correlationId, outcome: 'partial',
      errorClass: (err as Error)?.name || 'UnknownError', context: { message: (err as Error)?.message?.slice(0, 200) },
    });
    return null;
  }
}
