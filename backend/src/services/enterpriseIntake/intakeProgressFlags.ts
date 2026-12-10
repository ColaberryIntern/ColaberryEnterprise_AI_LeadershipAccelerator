/**
 * intakeProgressFlags (EI4b, CC-20261205-sch1): the two flags an intake's Work card, queue card and Brief show, computed
 * on read and never posted:
 *   noUpdateSince  the last activity, when there has been none for 2 working days (Mon-Fri, Central; govProgressFlags).
 *                  Activity = any work tab report, or the intake row changing (updated_at: the sweep's watermarks, the
 *                  action notes and every stage move all write the row). Signed and lost intakes are never stale.
 *   updatesPaused  IntakeProgressPoster failed 3 runs in a row for this intake ("Basecamp updates paused").
 * ONE read of each table for the whole list. Never throws: a failed read gives no flags (logged), never a broken page.
 */
import { liveFlags, type ProgressFlags } from '../board/govProgressFlags';
import { intakeTabActivity } from './intakeTabActivity';
import { intakeProgressStore } from './intakeProgressStore';

export interface FlagIntake { id: string; updated_at?: Date | string | null; signed_at?: Date | string | null; lost_at?: Date | string | null }
export interface FlagReads {
  latest(ids: readonly string[]): Promise<Map<string, string>>;
  failures(ids: readonly string[]): Promise<Map<string, number>>;
}
export const NO_FLAGS: ProgressFlags = { noUpdateSince: null, updatesPaused: false };

const iso = (v: unknown): string | null => { if (!v) return null; const d = new Date(v as string); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const defaultReads = (): FlagReads => ({ latest: (ids) => intakeTabActivity().latest(ids), failures: (ids) => intakeProgressStore().failures(ids) });

export async function intakeProgressFlags(intakes: readonly FlagIntake[], now: Date, reads: FlagReads = defaultReads()): Promise<Map<string, ProgressFlags>> {
  const out = new Map<string, ProgressFlags>();
  if (!intakes.length) return out;
  const ids = intakes.map((i) => String(i.id));
  try {
    const [latest, fails] = await Promise.all([reads.latest(ids), reads.failures(ids)]);
    for (const i of intakes) {
      const at = [iso(i.updated_at), latest.get(String(i.id)) ?? null].filter((x): x is string => !!x).sort().pop() ?? null;
      out.set(String(i.id), liveFlags({ lastActivityAt: at, failures: fails.get(String(i.id)) ?? 0 }, now, !i.signed_at && !i.lost_at));
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'intake_progress_flags_failed',
      outcome: 'failure', error_class: (err as Error)?.name || 'UnknownError', context: { intakes: ids.length } }));
    for (const id of ids) out.set(id, NO_FLAGS);
  }
  return out;
}
