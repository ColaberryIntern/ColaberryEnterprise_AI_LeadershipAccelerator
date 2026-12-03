import fs from 'fs';
import path from 'path';
import { describeLookup, parseArgs } from '../../../scripts/libraryIdentityDiagnosis';
import type { LinkedPeople } from '../libraryPeople';

/**
 * LB2.5 (CC-20261201-hn2n): the read-only diagnosis script prints the reason, the link and the internal id of the missing
 * record, or the limit that was reached, for the submitter and for the person deciding, and never an email (C15, D1). Its
 * database half runs on Postgres in libraryDecide.integration.test.ts (CI).
 */
const EMPTY = { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] };
const unclear = (reason: Extract<LinkedPeople, { clear: false }>['reason'], detail = {}): LinkedPeople => ({ clear: false, reason, detail });

describe('describeLookup', () => {
  it('a missing record: its link, kind and internal id', () => {
    expect(describeLookup('submitter', unclear('missing_record', { link: 'leads.by_id', recordKind: 'lead', recordId: '4512' }))).toEqual({
      side: 'submitter', clear: false, reason: 'missing_record', link: 'leads.by_id', recordKind: 'lead', recordId: '4512', sqlCode: null, limit: null,
      emails: null, records: null });
  });
  it.each([['too_many_emails', 'more than 50 emails'], ['too_many_records', 'more than 500 records']] as const)('%s names the limit', (reason, limit) => {
    expect(describeLookup('decider', unclear(reason, { link: 'limit' }))).toMatchObject({ side: 'decider', reason, limit, link: 'limit' });
  });
  it('a failed query names its SQL code; an unknown link type its row id', () => {
    expect(describeLookup('decider', unclear('query_failed', { link: 'persons.by_email', sqlCode: '42P01' }))).toMatchObject({ sqlCode: '42P01', link: 'persons.by_email' });
    expect(describeLookup('decider', unclear('unknown_link_type', { link: 'platform_identity_links', recordId: '77' }))).toMatchObject({ recordId: '77' });
  });
  it('a clear group prints counts only, never its emails', () => {
    const line = describeLookup('submitter', { clear: true, emails: ['a@example.test', 'b@example.test'], records: { ...EMPTY, lead: ['1', '2', '3'] } });
    expect(line).toMatchObject({ clear: true, emails: 2, records: { lead: 3, enrollment: 0 } });
    expect(JSON.stringify(line)).not.toMatch(/@/);
  });
  it('an id that holds an address is not printed', () => {
    expect(describeLookup('submitter', unclear('missing_record', { link: 'leads.by_id', recordKind: 'lead', recordId: 'typed@example.test' })).recordId).toBeNull();
  });
});

describe('parseArgs', () => {
  const V = '22222222-2222-4222-8222-222222222222';
  it('reads the version and an optional decider', () => {
    expect(parseArgs(['--version', V])).toEqual({ versionId: V, deciderEmail: null });
    expect(parseArgs(['--version', V, '--decider', 'ali@example.test'])).toEqual({ versionId: V, deciderEmail: 'ali@example.test' });
  });
  it('a usage error never repeats the value it was given', () => {
    for (const argv of [[], ['--version', 'secret@example.test'], ['--version', V, '--decider', 'not-an-address']]) {
      expect(() => parseArgs(argv)).toThrow(/usage/);
      try { parseArgs(argv); } catch (e) { expect((e as Error).message).not.toMatch(/secret|not-an-address/); }
    }
  });
});

describe('the script only reads', () => {
  it('its source has no INSERT, UPDATE, DELETE or DDL, and opens a READ ONLY transaction', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'scripts', 'libraryIdentityDiagnosis.ts'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/);
    expect(code).toMatch(/SET TRANSACTION READ ONLY/);
  });
});
