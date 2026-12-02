jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(), transaction: jest.fn() } }));
import { submitShare } from '../libraryStore';
import { buildEnvelope, sha256Hex } from '../libraryHash';

// LB2.1: what submitShare decides before and around the database. The real-Postgres behavior (rows, rollback, races,
// triggers) is proven in src/db/__tests__/ensureLibrarySchema.integration.test.ts.
const share = { type: 'prompt' as const, name: 'Weekly', fields: { promptText: 'Do it.' }, files: [] };
const CHECK = { blocked: false, findings: [] };
const ok = { submitterEmail: 'Person@Example.test', idempotencyKey: 'key-00000001', share, checkResult: CHECK };

/** A fake database: the key lookup answers from `earlier`, and every statement is recorded. */
function fakeDb(earlier: any = null) {
  const sql: string[] = [];
  const db: any = {
    query: jest.fn(async (s: string) => { sql.push(s); if (s.startsWith('SELECT id, item_id, sha256, status FROM library_versions')) return earlier ? [earlier] : []; return [{ id: 'new-id', status: 'submitted' }]; }),
    transaction: jest.fn(async (fn: any) => fn({})),
  };
  return { db, sql };
}

describe('libraryStore.submitShare', () => {
  test.each([
    ['a missing email', { ...ok, submitterEmail: 'nobody' }, 'submitter email is not valid'],
    ['a short idempotency key', { ...ok, idempotencyKey: 'short' }, 'idempotency key is not valid'],
    ['a key with spaces', { ...ok, idempotencyKey: 'has spaces in it' }, 'idempotency key is not valid'],
    ['an unknown type', { ...ok, share: { ...share, type: 'agent' } }, 'type is not valid'],
    ['an empty name', { ...ok, share: { ...share, name: '   ' } }, 'name is not valid'],
    ['an 81-character name', { ...ok, share: { ...share, name: 'n'.repeat(81) } }, 'name is not valid'],
    ['no files list', { ...ok, share: { ...share, files: undefined } }, 'files are not valid'],
    ['a file without text', { ...ok, share: { ...share, files: [{ path: 'a.md' }] } }, 'files are not valid'],
    ['a field that is not text', { ...ok, share: { ...share, fields: { promptText: 5 } } }, 'fields are not valid'],
    ['fields given as a list', { ...ok, share: { ...share, fields: ['x'] } }, 'fields are not valid'],
    ['no check result', { ...ok, checkResult: undefined }, 'check result is not valid'],
    ['a share the safety check blocked', { ...ok, checkResult: { blocked: true, findings: [] } }, 'a blocked share is never saved'],
  ])('%s is refused before the database is touched', async (_what, input, why) => {
    const { db, sql } = fakeDb();
    await expect(submitShare(input as any, { db })).rejects.toMatchObject({ name: 'LibraryInvalid', message: why }); // a 400, not a 409
    expect(sql).toEqual([]);
  });

  test('an 80-character name and an 8-character key are allowed; the email is stored in lower case', async () => {
    const { db } = fakeDb();
    const r = await submitShare({ ...ok, idempotencyKey: 'k1234567', share: { ...share, name: 'n'.repeat(80) } }, { db });
    expect(r.replayed).toBe(false);
    expect(db.query.mock.calls[0][1].replacements.submitter).toBe('person@example.test');
  });

  test('the same key with the same content returns the first result without writing', async () => {
    const sha = sha256Hex(buildEnvelope(share));
    const { db, sql } = fakeDb({ id: 'v1', item_id: 'i1', sha256: sha, status: 'submitted' });
    expect(await submitShare(ok, { db })).toEqual({ itemId: 'i1', versionId: 'v1', sha256: sha, status: 'submitted', replayed: true });
    expect(sql.length).toBe(1);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  test('the same key with different content is a 409 IdempotencyConflict and nothing is written', async () => {
    const { db } = fakeDb({ id: 'v1', item_id: 'i1', sha256: 'f'.repeat(64), status: 'submitted' });
    await expect(submitShare(ok, { db })).rejects.toMatchObject({ errorClass: 'IdempotencyConflict' });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  test('the stored envelope is exactly the text that was hashed', async () => {
    const { db } = fakeDb();
    await submitShare(ok, { db });
    const insert = db.query.mock.calls.find((c: any[]) => String(c[0]).includes('INSERT INTO library_versions'));
    expect(insert[1].replacements.envelope).toBe(buildEnvelope(share));
    expect(insert[1].replacements.sha).toBe(sha256Hex(insert[1].replacements.envelope));
    expect(insert[0]).toContain("'submitted', NULL"); // never left to a column default
  });

  test('a unique-key race lost inside the transaction is answered from the row that won', async () => {
    const sha = sha256Hex(buildEnvelope(share));
    let lookups = 0;
    const db: any = {
      query: jest.fn(async (s: string) => { if (s.startsWith('SELECT id, item_id, sha256')) return lookups++ ? [{ id: 'won', item_id: 'i', sha256: sha, status: 'submitted' }] : []; return []; }),
      transaction: jest.fn(async () => { throw Object.assign(new Error('Validation error'), { name: 'SequelizeUniqueConstraintError', parent: { code: '23505', constraint: 'library_versions_submitter_key' } }); }),
    };
    expect(await submitShare(ok, { db })).toMatchObject({ versionId: 'won', replayed: true });
  });

  test('any other error inside the transaction is passed on, never swallowed', async () => {
    const db: any = { query: jest.fn(async () => []), transaction: jest.fn(async () => { throw new Error('connection reset'); }) };
    await expect(submitShare(ok, { db })).rejects.toThrow('connection reset');
  });
});
