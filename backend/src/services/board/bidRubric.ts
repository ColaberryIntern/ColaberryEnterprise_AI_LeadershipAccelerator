/**
 * Bid rubric (CC-20261201-4x3a, Ali 2026-12-03): "For the part of the brief before it's built on should look more like this
 * [docs/gov-bid-rubrics/txdot-debtbook-601440000054425.html]. The current one told me to go for it, but this file has a more
 * detailed result based on a rubric ... just before a gov project is assigned."
 *
 * The AI vetting score reads the bid as a build; the rubric reads the solicitation documents themselves and answers two gates
 * (can we legally offer something; could we deliver and win), each row with its evidence, plus the hard stops, what would change
 * the call and the action. Ali chose (2026-12-03) that the bid's own Claude tab writes it: it reads the ZIP, writes this shape,
 * and the board saves it here. No model runs on the server; opening a Brief still costs nothing.
 *
 * Contract: BidRubricIn is the ONLY accepted shape (strict, every string bounded). A stored row is validated again on read, so
 * a row written by an older shape never reaches the page. One rubric per bid; a newer one replaces it (idempotent upsert).
 * Visibility: the gov team only (the routes gate it); never posted to an intern-visible ticket.
 * Failure: save errors propagate (the route answers 500); a read error or an invalid stored row gives null, logged, so the
 * Brief still opens with the AI vetting alone.
 */
import { z } from 'zod';
import type { Rows } from './ticketStore';

const Text = (max: number) => z.string().trim().min(1).max(max);
const Note = (max: number) => z.string().trim().max(max).nullable().default(null);

export const RubricRow = z.object({
  test: Text(200),
  /** Short pill text, e.g. "NO", "PRODUCT BUY", "ONLY PATH". */
  result: Text(32),
  tone: z.enum(['pass', 'fail', 'warn', 'unknown']),
  evidence: Text(2000),
  quote: Note(800),
}).strict();

export const RubricGate = z.object({ title: Text(160), rows: z.array(RubricRow).min(1).max(12) }).strict();

export const BidRubricIn = z.object({
  /** The stamp: bid, bid with conditions, or pass. */
  call: z.enum(['bid', 'conditional', 'pass']),
  /** Under the stamp, e.g. "Do not bid". */
  callLabel: Text(40),
  /** The one bold sentence that decides it. */
  headline: Text(400),
  summary: z.string().trim().max(1500).default(''),
  /** Why the AI vetting score disagrees, when it does. */
  aiNote: Note(800),
  facts: z.array(z.object({ label: Text(40), value: Text(60), tone: z.enum(['ok', 'warn', 'bad']).nullable().default(null) }).strict()).max(6).default([]),
  hardStops: z.array(Text(160)).max(8).default([]),
  gates: z.array(RubricGate).min(1).max(3),
  triggers: z.array(z.object({ trigger: Text(400), action: Text(400) }).strict()).max(6).default([]),
  actions: z.array(Text(500)).min(1).max(6),
  sources: Text(1500),
  notRead: Note(800),
}).strict();

export type BidRubric = z.infer<typeof BidRubricIn>;
/** The stored rubric as the Brief routes send it. */
export const RubricOut = BidRubricIn.extend({ writtenBy: z.string(), writtenAt: z.string() }).strict();
/** The store key for a gov contract's rubric (a vetted bid's key is its discovery id). */
export const contractRubricKey = (projectId: string) => `proj:${projectId}`;
export interface StoredRubric extends BidRubric { writtenBy: string; writtenAt: string }

/** The first few problems, in words the bid tab can fix ("gates.0.rows.2.tone: Invalid enum value ..."). */
export function rubricProblems(err: z.ZodError): string[] {
  return err.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(top)'}: ${i.message}`);
}

const defaultRows: Rows = async <T>(sql: string, replacements: Record<string, unknown>) => {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const out: unknown = await sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  return out as T[];
};

const log = (event: string, extra: Record<string, unknown>) =>
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, ...extra }));

/** Saves (or replaces) a bid's rubric. Returns when it was written. */
export async function saveRubric(bidId: string, rubric: BidRubric, by: string, rows: Rows = defaultRows): Promise<string> {
  const out = await rows<{ written_at: Date | string }>(
    `INSERT INTO board_bid_rubrics (bid_id, rubric, written_by) VALUES (:bidId, CAST(:rubric AS JSONB), :by)
     ON CONFLICT (bid_id) DO UPDATE SET rubric = EXCLUDED.rubric, written_by = EXCLUDED.written_by, written_at = NOW()
     RETURNING written_at`,
    { bidId, rubric: JSON.stringify(rubric), by });
  const at = out[0]?.written_at;
  return at instanceof Date ? at.toISOString() : String(at ?? new Date().toISOString());
}

/** A bid's rubric, or null (none yet, unreadable, or stored in a shape that no longer validates). Never throws. */
export async function loadRubric(bidId: string, rows: Rows = defaultRows): Promise<StoredRubric | null> {
  try {
    const found = await rows<{ rubric: unknown; written_by: string; written_at: Date | string }>(
      'SELECT rubric, written_by, written_at FROM board_bid_rubrics WHERE bid_id = :bidId', { bidId });
    if (!found.length) return null;
    const raw = typeof found[0].rubric === 'string' ? JSON.parse(found[0].rubric) : found[0].rubric;
    const parsed = BidRubricIn.safeParse(raw);
    if (!parsed.success) { log('board_bid_rubric_invalid', { outcome: 'failure', error_class: 'ContractViolation', context: { bidId, problems: rubricProblems(parsed.error) } }); return null; }
    const at = found[0].written_at;
    return { ...parsed.data, writtenBy: found[0].written_by, writtenAt: at instanceof Date ? at.toISOString() : String(at) };
  } catch (err) {
    log('board_bid_rubric_read_failed', { outcome: 'failure', error_class: (err as Error)?.name ?? 'UnknownError', context: { bidId } });
    return null;
  }
}
