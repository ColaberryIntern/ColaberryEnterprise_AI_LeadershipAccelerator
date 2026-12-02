import { libraryAccessFor, librarySettings } from '../libraryAccessService';

/**
 * UNIT tests for the wiring (LB2.3, CC-20261201-hn2n): settings come from the environment, the lookups run with the caller's
 * transaction, and an unclear result is logged once without any email. A stand-in database answers every query.
 */

type Q = { sql: string; replacements: Record<string, unknown>; transaction: unknown };
function fakeDb(answer: (sql: string) => unknown[] | Error) {
  const calls: Q[] = [];
  const db = {
    query: async (sql: string, o: { replacements: Record<string, unknown>; transaction?: unknown }) => {
      calls.push({ sql, replacements: o.replacements, transaction: o.transaction });
      const a = answer(sql);
      if (a instanceof Error) throw a;
      return a;
    },
  };
  return { db: db as never, calls };
}

const EMP = { email: 'Pat@Colaberry.com ', known: true, isApprover: false, sections: ['marketing'] };

describe('libraryAccessFor', () => {
  test('settings: missing values mean approvers only and the default Library approver', () => {
    expect(librarySettings({})).toEqual({ gate: 'approvers', libraryApprovers: ['ali@colaberry.com'] });
    expect(librarySettings({ BOARD_LIBRARY_AUDIENCE: 'everyone', BOARD_LIBRARY_APPROVERS: 'A@x.com' })).toEqual({ gate: 'everyone', libraryApprovers: ['a@x.com'] });
  });

  test('an employee with a clear group and no applications, read inside the caller transaction', async () => {
    const t = { id: 'tx' };
    const { db, calls } = fakeDb((sql) => (sql.startsWith('SELECT id::text AS id FROM enrollments WHERE lower') ? [{ id: 'e1' }]
      : sql.startsWith('SELECT id::text AS id, email, lead_id') ? [{ id: 'e1', email: 'pat@colaberry.com', lead_id: null, person_id: null }] : []));
    const out = await libraryAccessFor(EMP, { db, env: { BOARD_LIBRARY_AUDIENCE: 'employees' }, transaction: t as never, log: () => { throw new Error('no log expected'); } });
    expect(out).toMatchObject({ role: 'employee', canUse: true, audiences: ['employees', 'employees_and_interns'], unclear: null });
    expect(calls.every((c) => c.transaction === t)).toBe(true);
    expect(calls.some((c) => c.sql.startsWith('SELECT state FROM internship_applications') && JSON.stringify(c.replacements) === '{"ids":["e1"]}')).toBe(true);
  });

  test('a failed query makes an intern, and the one log line has the reason but no email', async () => {
    const lines: string[] = [];
    const { db } = fakeDb(() => Object.assign(new Error('boom pat@colaberry.com'), { parent: { code: '42P01' } }));
    const out = await libraryAccessFor(EMP, { db, env: { BOARD_LIBRARY_AUDIENCE: 'everyone' }, log: (l) => lines.push(l) });
    expect(out).toMatchObject({ role: 'intern', canUse: true, audiences: ['employees_and_interns'], unclear: 'linked_people' });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ event: 'library_identity_unclear', error_class: 'IdentityUnclear', context: { reason: 'query_failed', sqlCode: '42P01' } });
    expect(lines[0]).not.toMatch(/@/);
  });

  test('a failed internship lookup makes an intern and is logged without an email', async () => {
    const lines: string[] = [];
    const { db } = fakeDb((sql) => (sql.startsWith('SELECT state') ? Object.assign(new Error('x'), { parent: { code: '57014' } })
      : sql.startsWith('SELECT id::text AS id FROM enrollments WHERE lower') ? [{ id: 'e1' }]
        : sql.startsWith('SELECT id::text AS id, email, lead_id') ? [{ id: 'e1', email: 'pat@colaberry.com', lead_id: null, person_id: null }] : []));
    const out = await libraryAccessFor(EMP, { db, env: {}, log: (l) => lines.push(l) });
    // The gate is 'approvers' (missing setting): an intern cannot use the Library, and sees nothing.
    expect(out).toMatchObject({ role: 'intern', canUse: false, audiences: [], unclear: 'internship_lookup' });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).context).toEqual({ role: 'intern', source: 'internship_lookup', sqlCode: '57014' });
    expect(lines[0]).not.toMatch(/@/);
  });

  test('no enrollment in the group: no internship query runs, and an employee still cannot pass the default gate', async () => {
    const { db, calls } = fakeDb(() => []);
    const out = await libraryAccessFor(EMP, { db, env: {}, log: () => { throw new Error('no log expected'); } });
    expect(out).toMatchObject({ role: 'employee', canUse: false, audiences: [] });
    expect(calls.some((c) => c.sql.startsWith('SELECT state'))).toBe(false);
  });
});
