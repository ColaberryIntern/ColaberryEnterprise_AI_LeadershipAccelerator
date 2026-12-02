jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(), transaction: jest.fn() } }));
import { requesterNames } from '../../board/boardPeople';
import { buildEnvelope } from '../libraryHash';
import { listGlobal, readItem } from '../libraryRead';

/**
 * LB2.4 hardening (LB2.5 follow-up, CC-20261201-hn2n): when the submitter's name is not on record, or the name lookup
 * fails, Global's list and the single item show `author: null`. They never fall back to the submitter's (or owner's) email
 * (spec safety rule 12, T4: no response carries another person's email). Each case uses the real board name lookup
 * (boardPeople.requesterNames) with a query that finds nothing or fails, and an injected lookup that misses.
 */
const ITEM = '22222222-2222-4222-8222-222222222222';
const VERSION = '33333333-3333-4333-8333-333333333333';
const SUBMITTER = 'no.name.on.record@example.test';
const ALL = ['employees', 'employees_and_interns'] as const;
const envelope = buildEnvelope({ type: 'prompt', name: 'A', fields: { description: 'd' }, files: [{ path: 'prompt.md', text: 'Hello' }] });
const ROW = { id: ITEM, type: 'prompt', name: 'A', description: 'd', version_id: VERSION, version_number: 1, sha256: 'a'.repeat(64),
  approved_audience: 'employees', submitter_email: SUBMITTER, owner_email: SUBMITTER, used_by: '0', envelope };
const db = { query: async (sql: string) => (sql.startsWith('SELECT count') ? [{ n: '1' }] : [ROW]) } as never;

const LOOKUPS: Array<[string, (ids: readonly unknown[]) => Promise<(identity: unknown) => string | undefined>]> = [
  ['the real lookup finds no name', (ids) => requesterNames(ids, async () => [])],
  ['the real lookup\'s query fails', (ids) => requesterNames(ids, async () => { throw new Error('names down'); })],
  ['an injected lookup that misses', async () => () => undefined],
];

let warn: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => warn.mockRestore());

describe('a submitter whose name lookup misses: author is null, never an email', () => {
  it.each(LOOKUPS)('single item, %s', async (_n, names) => {
    const item = await readItem({ audiences: [...ALL] }, ITEM, { db, names });
    expect(item.author).toBeNull();
    expect(JSON.stringify(item)).not.toMatch(/@/);
  });
  it.each(LOOKUPS)('Global list, %s', async (_n, names) => {
    const page = await listGlobal({ email: 'viewer@example.test', audiences: [...ALL] }, { page: 1 }, { db, names });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].author).toBeNull();
    expect(JSON.stringify(page)).not.toMatch(/@/);
  });
});
