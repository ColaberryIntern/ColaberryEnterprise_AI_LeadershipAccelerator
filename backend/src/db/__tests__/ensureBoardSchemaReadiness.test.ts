import { BOARD_TABLES, ensureBoardSchema, MISSING_TABLES_SQL, missingBoardTables, tableNamesFrom } from '../ensureBoardSchema';

/**
 * 2026-12-01: the board answered 503 in production although both tables existed. The readiness query read
 * `row.table_name` off rows the driver returned as bare strings (information_schema's sql_identifier domain), so every
 * table read as missing. These pin the cast and the tolerant parse.
 * 2026-12-02 (CC-20261201-4x3a): the ticket store's two tables join the list.
 */
const ALL = ['board_signin_codes', 'board_sessions', 'board_tickets', 'board_ticket_events'];

describe('board readiness check', () => {
  it('casts information_schema names to text in both the select and the filter', () => {
    expect(MISSING_TABLES_SQL).toContain('table_name::text AS table_name');
    expect(MISSING_TABLES_SQL).toContain('table_name::text IN (:names)');
  });

  it('checks the sign-in, session and ticket-store tables', () => {
    expect([...BOARD_TABLES]).toEqual(ALL);
  });

  it('reports nothing missing when every table comes back as objects', async () => {
    const q = jest.fn(async () => ALL.map((table_name) => ({ table_name })));
    await expect(missingBoardTables(q)).resolves.toEqual([]);
    expect(q).toHaveBeenCalledWith(MISSING_TABLES_SQL, [...BOARD_TABLES]);
  });

  it('reports nothing missing when the driver hands rows back as bare strings (the production failure)', async () => {
    await expect(missingBoardTables(async () => [...ALL])).resolves.toEqual([]);
  });

  it('names exactly the tables that are absent (the ticket store tables when only the old two exist)', async () => {
    await expect(missingBoardTables(async () => [{ table_name: 'board_sessions' }, 'board_tickets', 'board_ticket_events']))
      .resolves.toEqual(['board_signin_codes']);
    await expect(missingBoardTables(async () => ['board_signin_codes', 'board_sessions']))
      .resolves.toEqual(['board_tickets', 'board_ticket_events']);
  });

  it('reports all missing on an empty result, and ignores junk rows', async () => {
    await expect(missingBoardTables(async () => [])).resolves.toEqual([...BOARD_TABLES]);
    expect(tableNamesFrom([{} as any, null as any, 'board_sessions'])).toEqual(new Set(['board_sessions']));
  });

  it('is stable on a second call (no state kept between checks)', async () => {
    const q = async () => [{ table_name: 'board_sessions' }];
    expect(await missingBoardTables(q)).toEqual(await missingBoardTables(q));
  });
});

describe('ensureBoardSchema statements', () => {
  async function statements(): Promise<string[]> {
    const seen: string[] = [];
    await ensureBoardSchema(async (sql) => { seen.push(sql); });
    return seen;
  }

  it('every statement is idempotent by form, so a reboot (second run) changes nothing', async () => {
    for (const sql of await statements()) expect(sql).toMatch(/IF NOT EXISTS/);
    expect(await statements()).toEqual(await statements());
  });

  it('creates the ticket store with one ticket per subject and one post per event key', async () => {
    const all = (await statements()).join('\n');
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS board_tickets[\s\S]*UNIQUE \(subject_type, subject_id\)/);
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS board_ticket_events[\s\S]*REFERENCES board_tickets\(id\) ON DELETE CASCADE[\s\S]*UNIQUE \(ticket_id, event_key\)/);
  });

  it('a failing statement is logged and the rest still run (boot continues)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const seen: string[] = [];
    await ensureBoardSchema(async (sql) => { seen.push(sql); if (sql.includes('board_tickets (')) throw new Error('permission denied'); });
    expect(seen.some((s) => s.includes('board_ticket_events'))).toBe(true);
    expect(warn).toHaveBeenCalledWith('[DB] Tab Board schema statement failed:', 'permission denied');
    warn.mockRestore();
  });
});
