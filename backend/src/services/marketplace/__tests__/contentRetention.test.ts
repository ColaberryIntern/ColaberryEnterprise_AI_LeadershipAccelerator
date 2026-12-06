/** MK1.4 purge: one atomic UPDATE with a 24-hour cutoff, then never-scored rows expire; failures logged with error_class. */
const query = jest.fn();
const transitionOpportunity = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
jest.mock('../opportunityRepo', () => ({ transitionOpportunity: (...a: unknown[]) => transitionOpportunity(...a) }));

import { purgeExpiredContent, PURGE_SQL, EXPIRE_CANDIDATES_SQL } from '../contentRetention';

const NOW = new Date('2026-12-06T12:00:00Z');
let errSpy: jest.SpyInstance; let logSpy: jest.SpyInstance;

beforeEach(() => {
  query.mockReset(); transitionOpportunity.mockReset();
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('PURGE_SQL shape', () => {
  it('clears every text column, sets the placeholder title and content_purged_at, and skips already-purged rows', () => {
    for (const c of ['description = NULL', 'raw = NULL', "skills = '{}'", 'client = NULL', 'budget_min = NULL', 'budget_max = NULL', 'proposals_count = NULL', 'posted_at = NULL', 'content_purged_at = $1']) {
      expect(PURGE_SQL).toContain(c);
    }
    expect(PURGE_SQL).toMatch(/SET title = \(CASE source/);
    expect(PURGE_SQL).toMatch(/WHERE content_purged_at IS NULL\s+AND COALESCE\(content_fetched_at, created_at\) <= \$2/);
    expect(PURGE_SQL).not.toMatch(/\bstatus\b|\bscore\b|\bband\b|bc_list|pulled_by|\burl\b/);
  });
  it('expiry candidates are purged rows still in status new', () => {
    expect(EXPIRE_CANDIDATES_SQL).toMatch(/status = 'new' AND content_purged_at IS NOT NULL/);
  });
});

describe('purgeExpiredContent', () => {
  it('happy: binds now and a cutoff of exactly 24 hours earlier, then expires each never-scored purged row', async () => {
    query.mockResolvedValueOnce([[{ id: 'a' }, { id: 'b' }]]).mockResolvedValueOnce([[{ id: 'a' }]]);
    transitionOpportunity.mockResolvedValue({ from: 'new', to: 'expired', same: false });
    const run = await purgeExpiredContent(NOW);
    expect(run).toEqual({ purged: 2, expired: 1, failed: [] });
    const [, opts] = query.mock.calls[0];
    expect(opts.bind[0]).toEqual(NOW);
    expect(opts.bind[1]).toEqual(new Date('2026-12-05T12:00:00Z')); // a 48 h window would bind 2026-12-04 and fail here
    expect(transitionOpportunity).toHaveBeenCalledWith('a', 'expired', { kind: 'system', name: 'retention' }, expect.stringContaining('24 hours'));
  });
  it('failure: the purge query fails -> logged with error_class, rethrown, and no status is touched', async () => {
    class SequelizeConnectionError extends Error { constructor(m: string) { super(m); this.name = 'SequelizeConnectionError'; } }
    query.mockRejectedValueOnce(new SequelizeConnectionError('connection reset'));
    await expect(purgeExpiredContent(NOW)).rejects.toThrow('connection reset');
    expect(transitionOpportunity).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    const line = JSON.parse(errSpy.mock.calls[0][0]);
    expect(line).toMatchObject({ event: 'marketplace_content_purge_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  });
  it('failure: one row failing to expire is logged and counted; the others still expire', async () => {
    query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ id: 'a' }, { id: 'b' }]]);
    transitionOpportunity.mockRejectedValueOnce(Object.assign(new Error('lock timeout'), { name: 'TimeoutError' })).mockResolvedValueOnce({ same: false });
    const run = await purgeExpiredContent(NOW);
    expect(run).toEqual({ purged: 0, expired: 1, failed: [{ id: 'a', errorClass: 'TimeoutError' }] });
    expect(JSON.parse(errSpy.mock.calls[0][0])).toMatchObject({ event: 'marketplace_content_expire_failed', error_class: 'TimeoutError' });
  });
  it('boundary: nothing to purge and nothing to expire', async () => {
    query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);
    await expect(purgeExpiredContent(NOW)).resolves.toEqual({ purged: 0, expired: 0, failed: [] });
  });
  it('idempotency: a second run purges nothing and an already-expired row counts zero', async () => {
    query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ id: 'a' }]]);
    transitionOpportunity.mockResolvedValueOnce({ from: 'expired', to: 'expired', same: true });
    await expect(purgeExpiredContent(NOW)).resolves.toEqual({ purged: 0, expired: 0, failed: [] });
  });
});
