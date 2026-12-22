import { getUpcomingPublicEvents } from '../publicEventsService';
import { CENTRAL_TZ } from '../centralDate';
import type { OpenHouseView } from '../openHouseTypes';

/**
 * The next Monday build session (BE7.2): the live class where one thing is built, every Monday evening Central.
 *
 * WHERE IT COMES FROM. The same public events list the portal and the training site show. The session's name changes week
 * to week ("Get Your Mondays Back", "My Boss Cant See That"), so it is found by when it is, not by what it is called: a
 * public event that starts on a Monday evening, Central, and is not the Open House.
 *
 * NEVER A GUESSED DATE. No matching event, or a list that cannot be read in time, gives null, and the page then says
 * "every Monday evening" with no date. The list is cached for 10 minutes by its own service.
 */
export interface MondayBuild {
  event_id: string;
  title: string;
  starts_at: string;
  /** "Monday, December 21" */
  date_label: string;
  /** "6:30 PM CT" */
  time_label: string;
  /** Where the seat is reserved and the joining link comes from. */
  registration_url: string | null;
}

const EVENING_FROM_HOUR = 17;
const LOOK_AHEAD_DAYS = 30;
/** A slow events database must not hold up a public page. */
export const LOOKUP_TIMEOUT_MS = 2500;

const part = (d: Date, opts: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL_TZ, ...opts }).format(d);

function httpsUrl(raw: string | null | undefined): string | null {
  try { const u = new URL(raw ?? ''); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; }
}

/** The first Monday evening session that has not started yet. Pure. */
export function pickMondayBuild(events: readonly OpenHouseView[], now: Date): MondayBuild | null {
  const next = events
    .map((e) => ({ e, at: new Date(e.starts_at) }))
    .filter(({ e, at }) => at.getTime() > now.getTime()
      && part(at, { weekday: 'long' }) === 'Monday'
      && Number(part(at, { hour: 'numeric', hourCycle: 'h23' })) >= EVENING_FROM_HOUR
      && !/open house/i.test(e.title))
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  if (!next) return null;
  return {
    event_id: next.e.id,
    title: next.e.title.trim(),
    starts_at: next.at.toISOString(),
    date_label: part(next.at, { weekday: 'long', month: 'long', day: 'numeric' }),
    time_label: `${part(next.at, { hour: 'numeric', minute: '2-digit' })} CT`,
    registration_url: httpsUrl(next.e.registration_url),
  };
}

export async function nextMondayBuild(
  load: () => Promise<OpenHouseView[]> = () => getUpcomingPublicEvents(LOOK_AHEAD_DAYS),
  now: () => Date = () => new Date(),
  timeoutMs: number = LOOKUP_TIMEOUT_MS,
): Promise<MondayBuild | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('The events list took too long'), { name: 'TimeoutError' })), timeoutMs); });
    return pickMondayBuild(await Promise.race([load(), late]), now());
  } catch (err) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'monday_build', event: 'next_session_unavailable', outcome: 'partial',
      error_class: (err as Error)?.name ?? 'Error', context: { message: String((err as Error)?.message ?? err).slice(0, 200) },
    }));
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
