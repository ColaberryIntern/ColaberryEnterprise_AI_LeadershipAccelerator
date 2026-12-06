/** MK1.4 retention rule (pure): the 24-hour boundary, the created_at fallback, and the placeholder title. */
import { isContentExpired, purgedTitle, purgedTitleSql, RETENTION_HOURS, RETENTION_MS, CONTENT_COLUMNS } from '../retentionPolicy';

const NOW = new Date('2026-12-06T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const H = 3_600_000;

describe('isContentExpired', () => {
  it('the window is 24 hours (Upwork API & MCP Terms 8.3)', () => {
    expect(RETENTION_HOURS).toBe(24);
    expect(RETENTION_MS).toBe(86_400_000);
  });
  it('boundary: 23 h 59 m is live, exactly 24 h is expired, 25 h is expired', () => {
    expect(isContentExpired({ content_fetched_at: ago(24 * H - 60_000) }, NOW)).toBe(false);
    expect(isContentExpired({ content_fetched_at: ago(24 * H) }, NOW)).toBe(true);
    expect(isContentExpired({ content_fetched_at: ago(25 * H) }, NOW)).toBe(true);
  });
  it('a fresh row is live; the clock accepts ISO strings from pg', () => {
    expect(isContentExpired({ content_fetched_at: NOW }, NOW)).toBe(false);
    expect(isContentExpired({ content_fetched_at: ago(H).toISOString() }, NOW)).toBe(false);
  });
  it('purged is expired regardless of the clock', () => {
    expect(isContentExpired({ content_fetched_at: NOW, content_purged_at: NOW }, NOW)).toBe(true);
  });
  it('no content_fetched_at falls back to created_at', () => {
    expect(isContentExpired({ content_fetched_at: null, created_at: ago(H) }, NOW)).toBe(false);
    expect(isContentExpired({ content_fetched_at: null, created_at: ago(24 * H) }, NOW)).toBe(true);
  });
  it('no clock at all, or an unparseable one, is treated as expired (never keep text indefinitely)', () => {
    expect(isContentExpired({}, NOW)).toBe(true);
    expect(isContentExpired({ content_fetched_at: 'not a date' }, NOW)).toBe(true);
  });
});

describe('purgedTitle', () => {
  it('names the source and the job id, nothing from the job text', () => {
    expect(purgedTitle('upwork', '~0123')).toBe('Upwork job ~0123');
    expect(purgedTitle('linkedin', '42')).toBe('LinkedIn job 42');
    expect(purgedTitle('unknown-source', 'x')).toBe('Marketplace job x');
  });
  it('the SQL form uses only the constant labels and the row columns', () => {
    const sql = purgedTitleSql();
    expect(sql).toContain("WHEN 'upwork' THEN 'Upwork'");
    expect(sql).toMatch(/ELSE 'Marketplace' END\) \|\| ' job ' \|\| source_job_id$/);
  });
  it('the content columns list covers every text-bearing column', () => {
    expect([...CONTENT_COLUMNS].sort()).toEqual(['budget_max', 'budget_min', 'client', 'description', 'posted_at', 'proposals_count', 'raw', 'skills', 'title']);
  });
});
