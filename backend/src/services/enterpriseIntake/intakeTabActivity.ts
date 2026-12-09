/**
 * intakeTabActivity (EI4b, CC-20261205-sch1): what a customer's Claude work tab did, as the extension reports it on
 * TRANSITIONS only (opened, Brief opened, working / needs Ali / stopped). Ali 2026-12-08: "a constant loop that no one has
 * to think about". IntakeProgressPoster reads these rows and posts the ones worth a note on the intake's Basecamp list.
 *
 * Table intake_tab_activity: lazy and additive (CREATE TABLE IF NOT EXISTS on first use). PRIMARY KEY
 * (intake_id, kind, state, at_minute), at_minute = date_trunc('minute', now()) set by the server (a primary key cannot
 * hold an expression), INSERT ... ON CONFLICT DO NOTHING: the same report twice in one minute is one row.
 *
 * The ask is SCRUBBED before it is stored (scrubAsk): it is the one free text that can reach Basecamp, and that list is
 * read by more people than Ali, so amounts, email addresses and links never get there. The client never sends HTML; the
 * poster HTML-escapes what it posts.
 * Failure: a database error propagates (the route answers 500, logged with its class); nothing retries here (the
 * extension reports the next transition). Every query has a 10 s statement timeout.
 */
import { QueryTypes } from 'sequelize';
import type { IntakeQ } from './intakeBcEvents';

export const ASK_CAP = 160;
export type TabKind = 'tab_opened' | 'brief_opened' | 'tab_state';
export type TabState = '' | 'working' | 'needs' | 'stopped';
export interface TabActivityRow { intake_id: string; kind: TabKind; state: TabState; ask: string | null; at_minute: string }

export const INTAKE_TAB_ACTIVITY_DDL = `CREATE TABLE IF NOT EXISTS intake_tab_activity (
  intake_id uuid NOT NULL, kind text NOT NULL, state text NOT NULL DEFAULT '', ask text, at_minute timestamptz NOT NULL,
  PRIMARY KEY (intake_id, kind, state, at_minute))`;
const TIMEOUT_MS = 10_000;

// Order matters: whole links first (one can hold an email or digits), then emails (an address holds a domain the bare-
// domain pattern would take, leaving its local part), then bare domains, then amounts.
const LINK_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const DOMAIN_RE = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|co|us|gov|edu|info|biz|app|dev)(?:\/[^\s<>"']*)?/gi;
const EMAIL_RE = /\b[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}\b/gi;
const AMOUNT_RES: RegExp[] = [
  /(?:\$|USD\s?|US\$)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|mm|bn|million|thousand|billion)\b)?/gi, // $48,000 · $48k · USD 500
  /\b\d[\d,]*(?:\.\d+)?\s?(?:k|mm|million|thousand|billion|dollars?|bucks|usd)\b/gi,          // 48k · 2 million · 500 dollars
  /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g,                                                          // 48,000
  /\b\d+\.\d+\b/g,                                                                              // 48.5
  /\b\d{5,}\b/g,                                                                                // 48000 (a bare figure)
];

/** PURE. The ask as it may be stored and posted: no amount, email or link; one line; at most ASK_CAP characters. */
export function scrubAsk(v: unknown): string {
  let s = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ');
  s = s.replace(LINK_RE, '[link]').replace(EMAIL_RE, '[email]').replace(DOMAIN_RE, '[link]');
  for (const re of AMOUNT_RES) s = s.replace(re, '[amount]');
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > ASK_CAP ? s.slice(0, ASK_CAP - 1).trimEnd() + '…' : s;
}

const defaultQ: IntakeQ = async <T>(sql: string, replacements: Record<string, unknown>, type: 'select' | 'raw' = 'select') => {
  const { sequelize } = await import('../../config/database');
  const r = await sequelize.query(sql, { replacements, type: type === 'select' ? QueryTypes.SELECT : QueryTypes.RAW });
  return (type === 'select' ? r : (r as unknown as [T[]])[0]) as T[];
};

let ready: Promise<void> | null = null;
/** Tests only. */
export function resetIntakeTabActivitySchema(): void { ready = null; }

export function intakeTabActivity(q: IntakeQ = defaultQ) {
  const within = <T>(p: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const t = new Promise<never>((_r, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('intake_tab_activity query timed out'), { name: 'TimeoutError' })), TIMEOUT_MS);
      timer.unref?.();
    });
    return Promise.race([p, t]).finally(() => { if (timer) clearTimeout(timer); });
  };
  const ensure = async (): Promise<void> => {
    if (!ready) ready = within(q(INTAKE_TAB_ACTIVITY_DDL, {}, 'raw')).then(() => undefined).catch((err) => { ready = null; throw err; });
    await ready;
  };
  return {
    /** One report. True when it is a new row; false for a repeat in the same minute. The ask is scrubbed here. */
    async record(intakeId: string, kind: TabKind, state: TabState, ask: string | null): Promise<boolean> {
      await ensure();
      const clean = ask == null ? null : scrubAsk(ask) || null;
      const rows = await within(q<{ kind: string }>(`INSERT INTO intake_tab_activity (intake_id, kind, state, ask, at_minute)
        VALUES (:intakeId, :kind, :state, :ask, date_trunc('minute', NOW()))
        ON CONFLICT (intake_id, kind, state, at_minute) DO NOTHING RETURNING kind`, { intakeId, kind, state, ask: clean }));
      return rows.length > 0;
    },
    /** Rows at or after sinceIso (null: all), oldest first. */
    async since(intakeId: string, sinceIso: string | null): Promise<TabActivityRow[]> {
      await ensure();
      return within(q<TabActivityRow>(`SELECT intake_id, kind, state, ask, at_minute FROM intake_tab_activity
        WHERE intake_id = :intakeId AND (CAST(:since AS timestamptz) IS NULL OR at_minute >= CAST(:since AS timestamptz))
        ORDER BY at_minute, kind, state LIMIT 500`, { intakeId, since: sinceIso }));
    },
    /** The newest row's minute per intake (for the stale chip); intakes with no rows are absent. */
    async latest(intakeIds: readonly string[]): Promise<Map<string, string>> {
      if (!intakeIds.length) return new Map();
      await ensure();
      const rows = await within(q<{ intake_id: string; at: string | Date }>(`SELECT intake_id, MAX(at_minute) AS at FROM intake_tab_activity
        WHERE intake_id IN (:ids) GROUP BY intake_id`, { ids: [...intakeIds] }));
      return new Map(rows.map((r) => [String(r.intake_id), new Date(r.at).toISOString()]));
    },
    /** Intakes with rows at or after sinceIso (the poster's candidates). */
    async activeSince(sinceIso: string): Promise<string[]> {
      await ensure();
      const rows = await within(q<{ intake_id: string }>(`SELECT DISTINCT intake_id FROM intake_tab_activity WHERE at_minute >= CAST(:since AS timestamptz)`, { since: sinceIso }));
      return rows.map((r) => String(r.intake_id));
    },
  };
}
