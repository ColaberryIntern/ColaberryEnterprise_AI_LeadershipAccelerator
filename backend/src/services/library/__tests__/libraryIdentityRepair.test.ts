/**
 * Unit tests for the missing-lead repair plan (LB4.5, CC-20261201-hn2n; C15, D1). Ali removed --apply on 2026-12-03: the script
 * is read-only and only PROPOSES the repair statements. These tests use a recording fake database; the same diagnosis runs on
 * real Postgres in libraryDecide.integration.test.ts ("D1: a lead deleted after a clear result ...").
 */
import type { Sequelize } from 'sequelize';
import { APPLY_REMOVED, diagnoseMissingLead, LEAD_REFERENCES, parseRepairArgs } from '../../../scripts/libraryIdentityRepair';

/** A fake database that answers the count queries and records every statement and the transaction's end. */
function fakeDb(counts: { leads: number; refs: Record<string, number> }) {
  const sql: string[] = [];
  const ends: string[] = [];
  const db = {
    transaction: async () => ({ rollback: async () => { ends.push('rollback'); }, commit: async () => { ends.push('commit'); } }),
    query: async (s: string) => {
      sql.push(s);
      if (/FROM leads WHERE/.test(s)) return [{ n: counts.leads }];
      const r = LEAD_REFERENCES.find((x) => x.count === s);
      if (r) return [{ n: counts.refs[r.table] ?? 0 }];
      return [];
    },
  };
  return { db: db as unknown as Sequelize, sql, ends };
}
const WRITE = /^\s*(UPDATE|DELETE|INSERT|ALTER|DROP|TRUNCATE|CREATE)\b/i;

describe('libraryIdentityRepair: command line', () => {
  it('a lead id is the whole command', () => {
    expect(parseRepairArgs(['--lead', '42'])).toEqual({ leadId: 42 });
  });
  it.each([[['--lead', '42', '--apply']], [['--apply', '--lead', '7']], [['--apply']]])('--apply is rejected: %j', (argv) => {
    expect(() => parseRepairArgs(argv as string[])).toThrow(APPLY_REMOVED);
    expect(APPLY_REMOVED).toMatch(/read-only/);
    expect(APPLY_REMOVED).toMatch(/separate change Ali approves/);
  });
  it.each([[[]], [['--lead']], [['--lead', '0']], [['--lead', '-3']], [['--lead', 'abc']], [['--lead', '1.5']], [['--lead', '12345678901']],
    [['--lead', '4', '--force']], [['--lead', '4', 'extra']], [['--lead', 'a@b.test']]])('refuses %j without echoing the value', (argv) => {
    let message = '';
    try { parseRepairArgs(argv as string[]); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/^usage: --lead/);
    expect(message).not.toMatch(/@|abc|force|extra/);
  });
  it('covers every lead column without a foreign key, and only those (explorer_journey_profiles has one)', () => {
    expect(LEAD_REFERENCES.map((r) => r.table)).toEqual(['enrollments', 'growth_journey_profiles', 'growth_journey_enrollments', 'platform_identity_links']);
    for (const r of LEAD_REFERENCES) {
      expect(r.count).toMatch(/^SELECT count\(\*\)::int AS n FROM /);
      expect(r.fix).not.toMatch(/explorer_journey_profiles|FROM leads|UPDATE leads/);
    }
  });
});

describe('libraryIdentityRepair: the diagnosis never writes', () => {
  const refs = { enrollments: 2, growth_journey_profiles: 0, growth_journey_enrollments: 0, platform_identity_links: 1 };
  it('runs READ ONLY first, only SELECTs after that, and always rolls back', async () => {
    const f = fakeDb({ leads: 0, refs });
    await diagnoseMissingLead(f.db, { leadId: 42 });
    expect(f.sql[0]).toBe('SET TRANSACTION READ ONLY');
    expect(f.sql.filter((s) => WRITE.test(s))).toEqual([]);
    expect(f.sql.slice(2).every((s) => /^SELECT /.test(s))).toBe(true);
    expect(f.ends).toEqual(['rollback']);
  });
  it('proposes the fix SQL, with the lead id, for the tables with references only', async () => {
    const out = await diagnoseMissingLead(fakeDb({ leads: 0, refs }).db, { leadId: 42 });
    expect(out).toMatchObject({ leadId: 42, refused: null, references: refs });
    expect(out.proposedStatements).toEqual([
      { table: 'enrollments', references: 2, sql: LEAD_REFERENCES[0].fix, params: { id: 42, text: '42' }, statement: 'UPDATE enrollments SET lead_id = NULL WHERE lead_id = 42' },
      { table: 'platform_identity_links', references: 1, sql: LEAD_REFERENCES[3].fix, params: { id: 42, text: '42' },
        statement: "DELETE FROM platform_identity_links WHERE link_type = 'lead' AND trim(linked_entity_id) = '42'" },
    ]);
  });
  it('a lead that exists is refused, with no statements', async () => {
    const f = fakeDb({ leads: 1, refs });
    expect(await diagnoseMissingLead(f.db, { leadId: 7 })).toMatchObject({ refused: 'lead_exists', proposedStatements: [] });
    expect(f.ends).toEqual(['rollback']);
  });
  it('no references: nothing to propose', async () => {
    expect((await diagnoseMissingLead(fakeDb({ leads: 0, refs: {} }).db, { leadId: 9 })).proposedStatements).toEqual([]);
  });
  it('a database error still rolls back and is passed on', async () => {
    const f = fakeDb({ leads: 0, refs });
    const failing = { ...(f.db as unknown as object), query: async () => { throw Object.assign(new Error('boom'), { name: 'SequelizeDatabaseError' }); } };
    await expect(diagnoseMissingLead(failing as unknown as Sequelize, { leadId: 1 })).rejects.toMatchObject({ name: 'SequelizeDatabaseError' });
    expect(f.ends).toEqual(['rollback']);
  });
  it('is idempotent: the same database gives the same output twice', async () => {
    const f = fakeDb({ leads: 0, refs });
    const first = await diagnoseMissingLead(f.db, { leadId: 42 });
    expect(await diagnoseMissingLead(f.db, { leadId: 42 })).toEqual(first);
  });
});
