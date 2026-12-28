/**
 * The repetition screen compares a new Explorer draft with this person's "earlier emails". A draft
 * whose queued email was withdrawn or expired never reached them, so it must not count: on
 * 2026-12-28, 50 of 58 new drafts were rejected for repeating drafts the evening sweep had withdrawn.
 */
const mockQuery = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { loadEarlierExplorerEmails } from '../explorerApproval';

describe('loadEarlierExplorerEmails', () => {
  beforeEach(() => mockQuery.mockReset());

  it('skips drafts whose queued email was withdrawn or expired', async () => {
    mockQuery.mockResolvedValue([]);
    await loadEarlierExplorerEmails(42, 'dec-1');
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM maya_outbound_approvals a\s+WHERE a\.correlation_id = scheduled_emails\.id::text AND a\.status IN \('withdrawn', 'expired'\)\)/);
  });

  it('still counts drafted and sent emails, and keeps rejected versions out', async () => {
    mockQuery.mockResolvedValue([]);
    await loadEarlierExplorerEmails(42, 'dec-1');
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toMatch(/status IN \(:drafted, 'sent'\)/);
    expect(sql).not.toMatch(/a\.status IN \([^)]*'sent'/);
  });

  it('maps rows and drops ones with no body', async () => {
    mockQuery.mockResolvedValue([
      { subject: 'Hi', body: '<p>one</p>', d: '2026-12-25' },
      { subject: null, body: null, d: null },
    ]);
    expect(await loadEarlierExplorerEmails(42, 'dec-1')).toEqual([{ subject: 'Hi', body: '<p>one</p>', date: '2026-12-25' }]);
  });
});
