/**
 * intakeBcEvents (EI2, CC-20261205-sch1): the once-only ledger for what SYNAPSE posts on an intake's Basecamp list
 * (📤 Post Brief now; EI4b's progress notes later). Table intake_bc_events: lazy and additive (CREATE TABLE IF NOT
 * EXISTS on first use), PRIMARY KEY (intake_id, event_key). claim = INSERT ... ON CONFLICT DO NOTHING: true only for the
 * first caller, so two presses at once post once. release deletes the row after a failed post, so a retry can post.
 * Failure: a database error propagates (the route answers 500, logged with its class); nothing here retries.
 * Every query has a 10 s statement timeout.
 */
import { QueryTypes } from 'sequelize';

export type IntakeQ = <T>(sql: string, replacements: Record<string, unknown>, type?: 'select' | 'raw') => Promise<T[]>;

export const INTAKE_BC_EVENTS_DDL = `CREATE TABLE IF NOT EXISTS intake_bc_events (
  intake_id uuid NOT NULL, event_key text NOT NULL, posted_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (intake_id, event_key))`;
const TIMEOUT_MS = 10_000;

const defaultQ: IntakeQ = async <T>(sql: string, replacements: Record<string, unknown>, type: 'select' | 'raw' = 'select') => {
  const { sequelize } = await import('../../config/database');
  const r = await sequelize.query(sql, { replacements, type: type === 'select' ? QueryTypes.SELECT : QueryTypes.RAW });
  return (type === 'select' ? r : (r as unknown as [T[]])[0]) as T[];
};

let ready: Promise<void> | null = null;
/** Tests only. */
export function resetIntakeBcEventsSchema(): void { ready = null; }

export function intakeBcEvents(q: IntakeQ = defaultQ) {
  const within = <T>(p: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const t = new Promise<never>((_r, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('intake_bc_events query timed out'), { name: 'TimeoutError' })), TIMEOUT_MS);
      timer.unref?.();
    });
    return Promise.race([p, t]).finally(() => { if (timer) clearTimeout(timer); });
  };
  const ensure = async (): Promise<void> => {
    if (!ready) ready = within(q(INTAKE_BC_EVENTS_DDL, {}, 'raw')).then(() => undefined).catch((err) => { ready = null; throw err; });
    await ready;
  };
  return {
    async claim(intakeId: string, key: string): Promise<boolean> {
      await ensure();
      const rows = await within(q<{ event_key: string }>(`INSERT INTO intake_bc_events (intake_id, event_key) VALUES (:intakeId, :key)
        ON CONFLICT (intake_id, event_key) DO NOTHING RETURNING event_key`, { intakeId, key }));
      return rows.length > 0;
    },
    async release(intakeId: string, key: string): Promise<void> {
      await ensure();
      await within(q(`DELETE FROM intake_bc_events WHERE intake_id = :intakeId AND event_key = :key`, { intakeId, key }, 'raw'));
    },
  };
}
