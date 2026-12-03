import { REQUIRED, toRecord, wrapConnection, type SqlErrorRecord } from './helpers/libraryPlatformSchema';

/**
 * UNIT tests for the D8 SQL error recorder (LB2.3, CC-20261201-hn2n). The recorder itself is proved on a real Postgres in
 * libraryAccess.integration.test.ts (each renamed table is reported); this proves, without a database, that it keeps only the
 * code and a missing object's name, sees both of pg's call forms, and never changes what the caller gets.
 */

describe('toRecord keeps only the SQL code and a missing object name', () => {
  test.each([
    [{ code: '42P01', message: 'relation "persons" does not exist' }, { code: '42P01', object: 'persons' }],
    [{ code: '42703', message: 'column "need_key" does not exist' }, { code: '42703', object: 'need_key' }],
    [{ code: '42703', message: 'column x.lead_id does not exist' }, { code: '42703', object: 'x.lead_id' }],
    [{ code: '42703', message: 'column "need" of relation "gov_proposal_document_gaps" does not exist' }, { code: '42703', object: 'gov_proposal_document_gaps.need' }],
    [{ code: '23505', message: 'duplicate key value violates unique constraint "x" Key (email)=(pat@colaberry.com) already exists.' }, { code: '23505', object: null }],
    [{ code: '22P02', message: "invalid input syntax for type uuid: \"pat@colaberry.com\"" }, { code: '22P02', object: null }],
    ['not an object', { code: 'unknown', object: null }],
  ] as Array<[unknown, SqlErrorRecord]>)('%p', (err, rec) => {
    expect(toRecord(err)).toEqual(rec);
    expect(JSON.stringify(toRecord(err))).not.toMatch(/@/);
  });
});

describe('wrapConnection', () => {
  const failing = { code: '42P01', message: 'relation "t" does not exist' };
  test('callback form: records the failure and passes the same error and result to the caller', async () => {
    const seen: SqlErrorRecord[] = [];
    const conn = { query: (_sql: string, cb: (e: unknown, r: unknown) => void) => cb(failing, undefined) };
    wrapConnection(conn as never, (r) => seen.push(r));
    const got = await new Promise((resolve) => conn.query('SELECT 1', (e) => resolve(e)));
    expect(got).toBe(failing);
    expect(seen).toEqual([{ code: '42P01', object: 't' }]);
  });
  test('callback form with parameters: success records nothing', async () => {
    const seen: SqlErrorRecord[] = [];
    const conn = { query: (_s: string, _p: unknown[], cb: (e: unknown, r: unknown) => void) => cb(null, { rows: [1] }) };
    wrapConnection(conn as never, (r) => seen.push(r));
    expect(await new Promise((resolve) => (conn.query as (...a: unknown[]) => void)('SELECT $1', [1], (_e: unknown, r: unknown) => resolve(r)))).toEqual({ rows: [1] });
    expect(seen).toEqual([]);
  });
  test('promise form: records and rethrows the same error', async () => {
    const seen: SqlErrorRecord[] = [];
    const conn = { query: () => Promise.reject(failing) };
    wrapConnection(conn as never, (r) => seen.push(r));
    await expect(conn.query()).rejects.toBe(failing);
    expect(seen).toEqual([{ code: '42P01', object: 't' }]);
  });
  test('wrapping twice records once', async () => {
    const seen: SqlErrorRecord[] = [];
    const conn = { query: () => Promise.reject(failing) };
    wrapConnection(conn as never, (r) => seen.push(r));
    wrapConnection(conn as never, (r) => seen.push(r));
    await expect(conn.query()).rejects.toBe(failing);
    expect(seen).toHaveLength(1);
  });
});

test('the required list names every D1 source table', () => {
  for (const t of ['enrollments', 'admin_users', 'leads', 'org_members', 'platform_identities', 'platform_identity_links', 'persons', 'explorer_journey_profiles',
    'growth_journey_profiles', 'growth_journey_enrollments', 'job_search_inboxes', 'admissions_ops_identity_links']) expect(REQUIRED[t]).toBeDefined();
});
