import { getUpcomingPublicEvents } from '../publicEventsService';
import { CENTRAL_TZ, centralDateKey } from '../centralDate';
import { WeeklyLivePlan, WeeklyLiveTopic } from '../../models/WeeklyLive';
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

/**
 * THE NAME IS NOT EVENTBRITE'S. The next Monday's Eventbrite event keeps LAST week's title until Ali picks the next topic
 * and it is renamed (on 2026-12-22 the Dec 28 event still read "Last-Minute Christmas Shopping", the Dec 21 class). So the
 * name shown is the topic chosen for that date in Weekly Live, and until one is chosen, this plain name. The date, the time
 * and the seat link still come from the event, which is right whatever it is called.
 */
export const GENERIC_MONDAY_TITLE = 'The Monday build session';

/** The chosen Weekly Live topic for a Central date ("2026-12-28"), or null when none is chosen yet. */
export type TopicFor = (airDate: string) => Promise<string | null>;

export const chosenTopicFor: TopicFor = async (airDate) => {
  const plan = await WeeklyLivePlan.findOne({ where: { air_date: airDate, status: 'chosen' }, order: [['updated_at', 'DESC']] });
  const topicId = (plan as unknown as { chosen_topic_id?: string | null } | null)?.chosen_topic_id;
  if (!topicId) return null;
  const topic = await WeeklyLiveTopic.findByPk(topicId);
  const title = String((topic as unknown as { title?: string } | null)?.title ?? '').trim();
  return title || null;
};

/** Pure: the session with its name taken from the chosen topic, or the plain name. */
export function withChosenTopic(m: MondayBuild, topic: string | null): MondayBuild {
  return { ...m, title: topic?.trim() || GENERIC_MONDAY_TITLE };
}

export async function nextMondayBuild(
  load: () => Promise<OpenHouseView[]> = () => getUpcomingPublicEvents(LOOK_AHEAD_DAYS),
  now: () => Date = () => new Date(),
  timeoutMs: number = LOOKUP_TIMEOUT_MS,
  topicFor: TopicFor = chosenTopicFor,
): Promise<MondayBuild | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('The events list took too long'), { name: 'TimeoutError' })), timeoutMs); });
    const picked = pickMondayBuild(await Promise.race([load(), late]), now());
    if (!picked) return null;
    // A topic that cannot be read in time costs only the name, never the session: the plain name is shown.
    const topic = await Promise.race([topicFor(centralDateKey(new Date(picked.starts_at).getTime())), late]).catch((err: unknown) => {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'monday_build', event: 'next_session_topic_unavailable', outcome: 'partial',
        error_class: (err as Error)?.name ?? 'Error', context: { message: String((err as Error)?.message ?? err).slice(0, 200) },
      }));
      return null;
    });
    return withChosenTopic(picked, topic);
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
