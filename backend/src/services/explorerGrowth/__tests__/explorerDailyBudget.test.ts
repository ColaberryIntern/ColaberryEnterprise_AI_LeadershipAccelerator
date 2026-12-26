const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { DRAFT_HEADROOM, draftBudgetFor, loadDecisionsLongestWaitingFirst } from '../explorerDailyBudget';
import { REPLIED_SINCE_JOINING_SQL, repliedSinceJoiningFor } from '../send/explorerReplyPause';

/**
 * Generation matches sends (2026-12-26): while auto-approval is on, each night drafts what the cap
 * can carry, longest-waiting person first, and never anyone who wrote to us.
 */

describe('the nightly draft budget', () => {
  it('is the cap plus 15% while auto-approval is on, and nothing (the old behavior) while it is off', () => {
    expect(DRAFT_HEADROOM).toBe(1.15);
    expect(draftBudgetFor({ enabled: true, dailyCap: 600 })).toBe(690);
    expect(draftBudgetFor({ enabled: true, dailyCap: 50 })).toBe(58);
    expect(draftBudgetFor({ enabled: true, dailyCap: 0 })).toBe(1);
    expect(draftBudgetFor({ enabled: false, dailyCap: 600 })).toBeNull();
  });
});

describe('the longest-waiting order', () => {
  beforeEach(() => { mockQuery.mockReset(); mockQuery.mockResolvedValue([]); });

  it('puts never-sent people first, then the oldest last send, and drops anyone who wrote to us', async () => {
    await loadDecisionsLongestWaitingFirst('2026-12-27', 10);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ORDER BY ls\.last ASC NULLS FIRST, d\.created_at ASC/);
    expect(sql).toMatch(/AND NOT EXISTS \(\s*SELECT 1 FROM communication_logs c/);
    expect(sql).toContain("c.direction = 'inbound'");
    expect(sql).toContain('c.lead_id = d.lead_id');
    expect(sql).not.toContain(':leadId');
    expect(opts.replacements).toEqual({ decisionDate: '2026-12-27', limit: 10 });
  });
});

describe('the reply pause is one rule in two places', () => {
  it('rewrites only the lead id binding, and refuses anything that is not a column name', () => {
    expect(repliedSinceJoiningFor('d.lead_id')).toBe(REPLIED_SINCE_JOINING_SQL.split(':leadId').join('d.lead_id'));
    expect(() => repliedSinceJoiningFor('1; DROP TABLE leads')).toThrow(/bad column name/);
  });

  it('counts only what they sent us since joining Explorer', () => {
    expect(REPLIED_SINCE_JOINING_SQL).toContain("c.direction = 'inbound'");
    expect(REPLIED_SINCE_JOINING_SQL).toMatch(/c\.created_at >= COALESCE\(\s*\(SELECT MIN\(p\.created_at\) FROM explorer_journey_profiles p/);
  });
});
