import { claimEvent, getTicket, listTickets, postedKeys, releaseEvent, Rows, saveTicket, ticketUrls, toTicket } from '../ticketStore';

/**
 * CC-20261201-4x3a T001: the ticket store. An in-memory fake stands in for Postgres and honors the two UNIQUE pairs the
 * schema declares, so the idempotency claims (one ticket per subject, one post per event key) are exercised, not mocked.
 */
function fakeDb() {
  const tickets: any[] = [];
  const events: any[] = [];
  let n = 0;
  const rows: Rows = async <T>(sql: string, r: Record<string, any>): Promise<T[]> => {
    if (sql.startsWith('INSERT INTO board_tickets')) {
      if (tickets.some((t) => t.subject_type === r.subjectType && t.subject_id === r.subjectId)) return [];
      const row = { id: `t${++n}`, subject_type: r.subjectType, subject_id: r.subjectId, kind: r.kind, bucket: r.bucket,
        todo_id: r.todoId, list_id: r.listId, url: r.url, created_by: r.createdBy, created_at: new Date(Date.UTC(2026, 11, 2, 0, n)) };
      tickets.push(row); return [row as T];
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM board_tickets') && sql.includes('IN (:ids)')) {
      return tickets.filter((t) => t.subject_type === r.subjectType && r.ids.includes(t.subject_id)) as T[];
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM board_tickets') && sql.includes('subject_id = :subjectId')) {
      return tickets.filter((t) => t.subject_type === r.subjectType && t.subject_id === r.subjectId) as T[];
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM board_tickets')) {
      return tickets.filter((t) => !r.subjectType || t.subject_type === r.subjectType) as T[];
    }
    if (sql.startsWith('INSERT INTO board_ticket_events')) {
      if (events.some((e) => e.ticket_id === r.ticketId && e.event_key === r.eventKey)) return [];
      const row = { id: `e${++n}`, ticket_id: r.ticketId, event_key: r.eventKey }; events.push(row); return [row as T];
    }
    if (sql.startsWith('DELETE FROM board_ticket_events')) {
      const i = events.findIndex((e) => e.ticket_id === r.ticketId && e.event_key === r.eventKey);
      return i >= 0 ? (events.splice(i, 1) as T[]) : [];
    }
    if (sql.startsWith('SELECT event_key')) return events.filter((e) => e.ticket_id === r.ticketId) as T[];
    throw new Error(`unexpected sql: ${sql}`);
  };
  return { rows, tickets, events };
}

const T = { subjectType: 'request' as const, subjectId: 'req-1', kind: 'tool', bucket: '24865175', todoId: '900', listId: '800',
  url: 'https://3.basecamp.com/3945211/buckets/24865175/todos/900', createdBy: 'ali@colaberry.com' };

describe('saveTicket / getTicket', () => {
  it('stores a ticket and reads it back in the store shape', async () => {
    const db = fakeDb();
    const saved = await saveTicket(T, db.rows);
    expect(saved).toMatchObject({ subjectType: 'request', subjectId: 'req-1', kind: 'tool', todoId: '900', listId: '800', url: T.url });
    expect(await getTicket('request', 'req-1', db.rows)).toEqual(saved);
  });

  it('saving twice for the same subject keeps the FIRST row (idempotent; two racing clicks end with one ticket)', async () => {
    const db = fakeDb();
    const first = await saveTicket(T, db.rows);
    const second = await saveTicket({ ...T, todoId: '901', url: 'https://other', createdBy: 'kes@colaberry.com' }, db.rows);
    expect(second).toEqual(first);
    expect(db.tickets).toHaveLength(1);
  });

  it('the same id under another subject type is a different ticket', async () => {
    const db = fakeDb();
    await saveTicket(T, db.rows);
    await saveTicket({ ...T, subjectType: 'gov', kind: null, listId: null }, db.rows);
    expect(db.tickets).toHaveLength(2);
    expect((await getTicket('gov', 'req-1', db.rows))?.listId).toBeNull();
  });

  it('unknown subject: null, never a guess', async () => {
    expect(await getTicket('request', 'nope', fakeDb().rows)).toBeNull();
  });

  it('a conflict with no row to read back is an error, not a silent null', async () => {
    const rows: Rows = async () => [];
    await expect(saveTicket(T, rows)).rejects.toThrow('conflict without a stored row');
  });

  it('a database error propagates (no swallow)', async () => {
    const rows: Rows = async () => { throw new Error('connection reset'); };
    await expect(saveTicket(T, rows)).rejects.toThrow('connection reset');
    await expect(getTicket('request', 'x', rows)).rejects.toThrow('connection reset');
    await expect(claimEvent('t1', 'k', rows)).rejects.toThrow('connection reset');
  });
});

describe('listTickets / ticketUrls', () => {
  it('lists all, or one subject type', async () => {
    const db = fakeDb();
    await saveTicket(T, db.rows);
    await saveTicket({ ...T, subjectType: 'gov', subjectId: 'gov-1' }, db.rows);
    expect((await listTickets(undefined, db.rows)).map((t) => t.subjectId)).toEqual(['req-1', 'gov-1']);
    expect((await listTickets('gov', db.rows)).map((t) => t.subjectId)).toEqual(['gov-1']);
  });

  it('maps subject ids to urls in one read; no ids means no query', async () => {
    const db = fakeDb();
    await saveTicket(T, db.rows);
    expect(await ticketUrls('request', ['req-1', 'req-2'], db.rows)).toEqual(new Map([['req-1', T.url]]));
    const never: Rows = async () => { throw new Error('should not query'); };
    expect(await ticketUrls('request', [], never)).toEqual(new Map());
  });
});

describe('claimEvent / releaseEvent / postedKeys', () => {
  it('claiming a key twice: true then false (each event posts once)', async () => {
    const db = fakeDb();
    expect(await claimEvent('t1', 'decision:d1', db.rows)).toBe(true);
    expect(await claimEvent('t1', 'decision:d1', db.rows)).toBe(false);
    expect(await claimEvent('t2', 'decision:d1', db.rows)).toBe(true);
    expect(await postedKeys('t1', db.rows)).toEqual(new Set(['decision:d1']));
  });

  it('a released claim can be claimed again (a failed post is retried next run, not lost)', async () => {
    const db = fakeDb();
    await claimEvent('t1', 'message:m1', db.rows);
    await releaseEvent('t1', 'message:m1', db.rows);
    expect(await postedKeys('t1', db.rows)).toEqual(new Set());
    expect(await claimEvent('t1', 'message:m1', db.rows)).toBe(true);
  });
});

describe('toTicket', () => {
  it('normalizes ids to strings and the date to ISO', () => {
    expect(toTicket({ id: 'a', subject_type: 'gov', subject_id: 7 as any, kind: null, bucket: 24865175 as any, todo_id: 9 as any,
      list_id: null, url: 'u', created_by: 'x', created_at: '2026-12-02T10:00:00Z' })).toEqual({
      id: 'a', subjectType: 'gov', subjectId: '7', kind: null, bucket: '24865175', todoId: '9', listId: null, url: 'u',
      createdBy: 'x', createdAt: '2026-12-02T10:00:00.000Z' });
  });
});
