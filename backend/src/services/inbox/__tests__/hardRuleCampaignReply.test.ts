/**
 * Enterprise cold campaign replies (2026-12-06) are forwarded to Ali from info@colaberry.com
 * with the subject "Campaign reply: <name>, <company>". They are the point of the campaign, so
 * hard rule 0a keeps them in the INBOX instead of letting the LLM classifier archive them.
 */
jest.mock('../../../models/InboxVip', () => ({
  findOne: jest.fn().mockResolvedValue(null),
  sequelize: { where: (...a: any[]) => ({ a }), fn: (...a: any[]) => ({ a }), col: (...a: any[]) => ({ a }) },
}));
jest.mock('../../../models/InboxRule', () => ({ findAll: jest.fn().mockResolvedValue([]) }));
jest.mock('../senderHistory', () => ({ countPriorEmailsFromSender: jest.fn().mockResolvedValue(0) }));

import { evaluateHardRules } from '../hardRuleEngine';

const email = (from: string, subject: string) => ({
  id: 'e1', from_address: from, from_name: 'Colaberry Campaign Replies', to_addresses: ['ali@colaberry.com'],
  cc_addresses: [], subject, body_text: 'Priya Raman replied: Yes, send it over.', headers: {},
});

describe('hard rule 0a: campaign replies', () => {
  it('keeps a forwarded campaign reply in the INBOX', async () => {
    const r = await evaluateHardRules(email('info@colaberry.com', 'Campaign reply: Priya Raman, Lakeshore Credit Union'));
    expect(r.matched).toBe(true);
    expect(r.state).toBe('INBOX');
  });
  it('the same subject from an outside sender does not get the system keep rule', async () => {
    const r = await evaluateHardRules(email('someone@example.com', 'Campaign reply: anything'));
    expect(r.reason || '').not.toContain('Cory briefing');
  });
});
