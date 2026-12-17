/**
 * Ticket store (CC-20261201-4x3a, 2026-12-02): the link between a board subject and its ONE Basecamp to-do, and the
 * record of which events have already been posted to it.
 *
 *   subject_type 'request'  an intern tool or change request (subject_id = the request id, kind = 'tool' | 'change')
 *   subject_type 'gov'      a gov contract (subject_id = its delivery project id)
 *   subject_type 'marketplace'  a marketplace opportunity (MK2.3; subject_id = its id; todo_id = to-do 1, list_id = its own list)
 *
 * Idempotency: saveTicket is INSERT ... ON CONFLICT DO NOTHING and returns whichever row is stored, so two clicks (or
 * two approvers) racing end with one ticket. claimEvent is the same on (ticket_id, event_key) and answers true only
 * for the caller that inserted the key, so a concurrent or repeated sync run posts each event once. releaseEvent undoes
 * a claim whose post failed, so the next run retries it instead of losing it.
 *
 * Failure: every function lets a database error propagate (no swallow); the caller decides (routes answer 500, the
 * sync job logs and moves to the next ticket). Tables are created at boot by db/ensureBoardSchema.ts.
 */
import { QueryTypes } from 'sequelize';

export type SubjectType = 'request' | 'gov' | 'marketplace';

export interface StoredTicket {
  id: string;
  subjectType: SubjectType;
  subjectId: string;
  kind: string | null;
  bucket: string;
  todoId: string;
  listId: string | null;
  url: string;
  createdBy: string;
  createdAt: string;
}

export interface NewTicket {
  subjectType: SubjectType;
  subjectId: string;
  kind?: string | null;
  bucket: string;
  todoId: string;
  listId?: string | null;
  url: string;
  createdBy: string;
}

/** Runs one statement and returns its rows (RETURNING rows for writes). Injected in tests. */
export type Rows = <T>(sql: string, replacements: Record<string, unknown>) => Promise<T[]>;

const defaultRows: Rows = async <T>(sql: string, replacements: Record<string, unknown>) => {
  const { sequelize } = await import('../../config/database');
  // QueryTypes.SELECT also returns the RETURNING rows of an INSERT; INSERT metadata is a number in this driver, so
  // "did it insert" is always read from the returned rows, never from a row count.
  const out: unknown = await sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  return out as T[];
};

interface TicketRow {
  id: string; subject_type: SubjectType; subject_id: string; kind: string | null; bucket: string; todo_id: string;
  list_id: string | null; url: string; created_by: string; created_at: Date | string;
}

const COLS = 'id, subject_type, subject_id, kind, bucket, todo_id, list_id, url, created_by, created_at';

/** Pure: a database row as the store's shape. */
export function toTicket(r: TicketRow): StoredTicket {
  return {
    id: String(r.id), subjectType: r.subject_type, subjectId: String(r.subject_id), kind: r.kind ?? null,
    bucket: String(r.bucket), todoId: String(r.todo_id), listId: r.list_id == null ? null : String(r.list_id),
    url: r.url, createdBy: r.created_by, createdAt: new Date(r.created_at).toISOString(),
  };
}

export async function getTicket(subjectType: SubjectType, subjectId: string, rows: Rows = defaultRows): Promise<StoredTicket | null> {
  const found = await rows<TicketRow>(
    `SELECT ${COLS} FROM board_tickets WHERE subject_type = :subjectType AND subject_id = :subjectId`,
    { subjectType, subjectId },
  );
  return found.length ? toTicket(found[0]) : null;
}

/** Stores the ticket once. A second save for the same subject keeps the FIRST row and returns it. */
export async function saveTicket(t: NewTicket, rows: Rows = defaultRows): Promise<StoredTicket> {
  const inserted = await rows<TicketRow>(
    `INSERT INTO board_tickets (subject_type, subject_id, kind, bucket, todo_id, list_id, url, created_by)
     VALUES (:subjectType, :subjectId, :kind, :bucket, :todoId, :listId, :url, :createdBy)
     ON CONFLICT (subject_type, subject_id) DO NOTHING
     RETURNING ${COLS}`,
    { subjectType: t.subjectType, subjectId: t.subjectId, kind: t.kind ?? null, bucket: t.bucket, todoId: t.todoId,
      listId: t.listId ?? null, url: t.url, createdBy: t.createdBy },
  );
  if (inserted.length) return toTicket(inserted[0]);
  const existing = await getTicket(t.subjectType, t.subjectId, rows);
  if (!existing) throw new Error(`board_tickets conflict without a stored row for ${t.subjectType}:${t.subjectId}`);
  return existing;
}

/** Every stored ticket (the sync job's work list), oldest first. Optionally one subject type. */
export async function listTickets(subjectType?: SubjectType, rows: Rows = defaultRows): Promise<StoredTicket[]> {
  const found = subjectType
    ? await rows<TicketRow>(`SELECT ${COLS} FROM board_tickets WHERE subject_type = :subjectType ORDER BY created_at`, { subjectType })
    : await rows<TicketRow>(`SELECT ${COLS} FROM board_tickets ORDER BY created_at`, {});
  return found.map(toTicket);
}

/** Ticket urls for many subjects at once (queue / all / track payloads). IN (:ids), never ANY(:ids). */
export async function ticketUrls(subjectType: SubjectType, ids: string[], rows: Rows = defaultRows): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const found = await rows<{ subject_id: string; url: string }>(
    `SELECT subject_id, url FROM board_tickets WHERE subject_type = :subjectType AND subject_id IN (:ids)`,
    { subjectType, ids },
  );
  return new Map(found.map((r) => [String(r.subject_id), r.url]));
}

/** True only for the caller that recorded the key: post the event only when this returns true. */
export async function claimEvent(ticketId: string, eventKey: string, rows: Rows = defaultRows): Promise<boolean> {
  const inserted = await rows<{ id: string }>(
    `INSERT INTO board_ticket_events (ticket_id, event_key) VALUES (:ticketId, :eventKey)
     ON CONFLICT (ticket_id, event_key) DO NOTHING RETURNING id`,
    { ticketId, eventKey },
  );
  return inserted.length > 0;
}

/** Undo a claim whose post failed, so the next sync run retries that event. */
export async function releaseEvent(ticketId: string, eventKey: string, rows: Rows = defaultRows): Promise<void> {
  await rows(`DELETE FROM board_ticket_events WHERE ticket_id = :ticketId AND event_key = :eventKey RETURNING id`, { ticketId, eventKey });
}

/** The keys already posted to a ticket. */
export async function postedKeys(ticketId: string, rows: Rows = defaultRows): Promise<Set<string>> {
  const found = await rows<{ event_key: string }>(`SELECT event_key FROM board_ticket_events WHERE ticket_id = :ticketId`, { ticketId });
  return new Set(found.map((r) => r.event_key));
}

/** When someone other than the requester last commented on this request's ticket (ticketComments.ts), or null. */
export async function lastTicketCommentAt(requestId: string, rows: Rows = defaultRows): Promise<string | null> {
  const found = await rows<{ key: string | null }>(
    `SELECT max(e.event_key) AS key FROM board_ticket_events e JOIN board_tickets t ON t.id = e.ticket_id
      WHERE t.subject_type = 'request' AND t.subject_id = :requestId AND e.event_key LIKE 'comment:%:team'`, { requestId });
  return /^comment:(.+Z):/.exec(found[0]?.key ?? '')?.[1] ?? null;
}
