/**
 * Which Today to serve (AO5.2). PRODUCTION NEVER SERVES THE FIXTURE: with NODE_ENV=production the answer is live,
 * whatever any flag says. Elsewhere the sample stays (behind its Sample data label) unless ADMISSIONS_OPS_TODAY_LIVE
 * is 'true', so a developer can try the live build against a dev database.
 */
import { buildTodaySample } from '../todayFixture';
import type { TodayPayload } from '../todaySchema';
import { readSystems } from '../sources/freshnessService';
import { buildTodayLive } from './todayLive';

export function todaySource(env: Record<string, string | undefined>): 'live' | 'sample' {
  if (env.NODE_ENV === 'production') return 'live';
  return env.ADMISSIONS_OPS_TODAY_LIVE === 'true' ? 'live' : 'sample';
}

/** The Today payload for this environment: Today's route and the agent's today.explainItem both read this. */
export async function getTodayPayload(now: Date = new Date(), env: Record<string, string | undefined> = process.env): Promise<TodayPayload> {
  if (todaySource(env) === 'live') return buildTodayLive(now);
  // AO3.4: even the sample shows the real connected-systems card.
  const systems = (await readSystems(now)).map(({ id, name, record_for, status, synced_at }) => ({ id, name, record_for, status, synced_at }));
  return buildTodaySample(now, systems);
}
