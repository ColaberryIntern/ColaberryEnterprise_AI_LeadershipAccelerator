/**
 * Ali's copy of mail sent on his behalf stays in his inbox, untouched (Ali 2026-12-30:
 * "The automated inbox process should not pick up emails that were sent by me (my AI:
 * I'm bcc'd on them). I need to see what was sent on my behalf.").
 *
 * Before: in 14 days 178 such copies went through triage like mail written TO him; 52
 * got a reply draft answering his own email and 5 were archived out of his inbox.
 *
 * Three layers: the pure matcher, its place in the hard-rule order, and the state
 * manager (no draft, no archive, no SMS, no opt-out check, even when the classifier
 * would have said "reply needed" and the copy mentions a meeting).
 */
jest.mock('../../../models/InboxVip', () => ({
  findOne: jest.fn().mockResolvedValue(null),
  sequelize: { where: (...a: unknown[]) => ({ a }), fn: (...a: unknown[]) => ({ a }), col: (...a: unknown[]) => ({ a }) },
}));
jest.mock('../../../models/InboxRule', () => ({ findAll: jest.fn().mockResolvedValue([]) }));
jest.mock('../senderHistory', () => ({ countPriorEmailsFromSender: jest.fn().mockResolvedValue(5) }));
jest.mock('../../../config/database', () => ({
  sequelize: { query: jest.fn(), where: jest.fn(), fn: jest.fn(), col: jest.fn() },
}));
jest.mock('../../../models/InboxEmail', () => ({ __esModule: true, default: {} }));
jest.mock('../../../models/InboxClassification', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../inboxAuditService', () => ({ logAuditEvent: jest.fn() }));
jest.mock('../autoArchiveService', () => ({ archiveEmail: jest.fn() }));
jest.mock('../replyDraftService', () => ({ generateDraft: jest.fn() }));
jest.mock('../llmClassificationService', () => ({
  classifyWithLLM: jest.fn().mockResolvedValue({ suggested_state: 'INBOX', confidence: 90, reasoning: 'needs a reply', reply_needed: true }),
}));
jest.mock('../smsAlertService', () => ({ alertVipEmail: jest.fn(), alertUrgentEmail: jest.fn(), detectUrgentKeywords: jest.fn().mockReturnValue('urgent') }));
jest.mock('../calendarIntelligenceService', () => ({ detectMeetingIntent: jest.fn().mockReturnValue(true) }));
jest.mock('../../unsubscribeEnforcementService', () => ({
  detectInboxUnsubscribeIntent: jest.fn().mockReturnValue({ matched: false }),
  processOptOut: jest.fn(),
}));

import { isOwnSentReceipt, OWN_SENT_RECEIPT_RULE_ID } from '../hardRuleMatchers';
import { evaluateHardRules } from '../hardRuleEngine';
import { processNewEmails } from '../inboxStateManager';
import { sequelize } from '../../../config/database';
import InboxClassification from '../../../models/InboxClassification';
import { archiveEmail } from '../autoArchiveService';
import { generateDraft } from '../replyDraftService';
import { classifyWithLLM } from '../llmClassificationService';
import { logAuditEvent } from '../inboxAuditService';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sms = require('../smsAlertService');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const unsub = require('../../unsubscribeEnforcementService');

const email = (o: Record<string, unknown> = {}) => ({
  id: 'e1', provider: 'gmail_colaberry', provider_message_id: 'm1',
  from_address: 'ali@colaberry.com', from_name: 'Ali Muwwakkil',
  to_addresses: [{ name: '', address: 'kes@colaberry.com' }], cc_addresses: [],
  subject: 'Can we meet Thursday? Urgent', body_text: 'Let us meet Thursday at 2.', headers: {}, ...o,
});

beforeEach(() => {
  jest.clearAllMocks();
  (classifyWithLLM as jest.Mock).mockResolvedValue({ suggested_state: 'INBOX', confidence: 90, reasoning: 'needs a reply', reply_needed: true });
  sms.detectUrgentKeywords.mockReturnValue('urgent');
});

describe('isOwnSentReceipt', () => {
  it('a bcc copy: from Ali, sent to someone else', () => {
    expect(isOwnSentReceipt(email())).toBe(true);
  });
  it('recipients as plain strings, "Name <addr>", and mixed case all count', () => {
    expect(isOwnSentReceipt(email({ from_address: 'Ali Muwwakkil <ALI@Colaberry.com>', to_addresses: ['"Kes" <kes@colaberry.com>'] }))).toBe(true);
  });
  it('sent to Ali AND someone else (Ali on Cc) is still mail sent in his name', () => {
    expect(isOwnSentReceipt(email({ to_addresses: ['william@colaberry.com'], cc_addresses: ['ali@colaberry.com'] }))).toBe(true);
    expect(isOwnSentReceipt(email({ to_addresses: ['ali@colaberry.com'], cc_addresses: [{ address: 'ram@colaberry.com' }] }))).toBe(true);
    expect(isOwnSentReceipt(email({ to_addresses: [{ email: 'ram@colaberry.com' }] }))).toBe(true);
  });
  it('mail Ali sends only to himself is not a receipt (Morning Five, reports, [Alert])', () => {
    expect(isOwnSentReceipt(email({ to_addresses: ['ali@colaberry.com'] }))).toBe(false);
    expect(isOwnSentReceipt(email({ to_addresses: [{ address: 'ali@colaberry.com' }], cc_addresses: ['Ali <ali@colaberry.com>'] }))).toBe(false);
  });
  it('mail from anyone else is not a receipt', () => {
    expect(isOwnSentReceipt(email({ from_address: 'kes@colaberry.com', to_addresses: ['ali@colaberry.com'] }))).toBe(false);
    expect(isOwnSentReceipt(email({ from_address: 'ali@colaberry.com.evil.example' }))).toBe(false);
  });
  it('no recipients, null lists or blank entries: not a receipt, never a throw', () => {
    expect(isOwnSentReceipt(email({ to_addresses: [], cc_addresses: [] }))).toBe(false);
    expect(isOwnSentReceipt(email({ to_addresses: null, cc_addresses: undefined }) as never)).toBe(false);
    expect(isOwnSentReceipt(email({ to_addresses: [null, '', {}] }))).toBe(false);
    expect(isOwnSentReceipt(email({ from_address: '' }))).toBe(false);
  });
});

describe('the hard-rule order', () => {
  it('a receipt is kept in the INBOX by rule 0r', async () => {
    expect(await evaluateHardRules(email())).toEqual(expect.objectContaining({ matched: true, state: 'INBOX', rule_id: OWN_SENT_RECEIPT_RULE_ID }));
  });
  it('a receipt carrying List-Unsubscribe (a campaign sent as Ali) is kept, not archived as automation', async () => {
    const r = await evaluateHardRules(email({ headers: { 'List-Unsubscribe': '<mailto:u@x>' } }));
    expect(r).toEqual(expect.objectContaining({ state: 'INBOX', rule_id: OWN_SENT_RECEIPT_RULE_ID }));
  });
  it('control: the same campaign mail from someone else is still automation', async () => {
    const r = await evaluateHardRules(email({ from_address: 'news@vendor.example', to_addresses: ['ali@colaberry.com'], headers: { 'List-Unsubscribe': '<mailto:u@x>' } }));
    expect(r.state).toBe('AUTOMATION');
  });
  it('an [Alert] keeps rule 0c even when it went to someone else too', async () => {
    const r = await evaluateHardRules(email({ subject: '[Alert] backend down' }));
    expect(r.state).toBe('AUTOMATION');
  });
  it('same input twice, same answer', async () => {
    expect(await evaluateHardRules(email())).toEqual(await evaluateHardRules(email()));
  });
});

describe('the state manager leaves a receipt alone', () => {
  const run = async (e: Record<string, unknown>) => {
    (sequelize.query as jest.Mock).mockResolvedValueOnce([e]);
    return processNewEmails();
  };

  it('no draft, no archive, no SMS, no opt-out check; classified INBOX and logged', async () => {
    const r = await run(email());
    expect(r).toEqual(expect.objectContaining({ processed: 1 }));
    expect(r.breakdown.INBOX).toBe(1);
    expect(classifyWithLLM).not.toHaveBeenCalled();
    expect(generateDraft).not.toHaveBeenCalled();
    expect(archiveEmail).not.toHaveBeenCalled();
    expect(sms.alertUrgentEmail).not.toHaveBeenCalled();
    expect(unsub.detectInboxUnsubscribeIntent).not.toHaveBeenCalled();
    expect(InboxClassification.create).toHaveBeenCalledWith(expect.objectContaining({ email_id: 'e1', state: 'INBOX', classified_by: 'hard_rule', reply_needed: false }));
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'classified', new_state: 'INBOX' }));
  });

  it('a receipt an EARLIER keep rule catches first (0a "Weekly report") still gets no draft or SMS', async () => {
    const r = await run(email({ subject: 'Weekly report - can we meet Thursday?' }));
    expect(r.processed).toBe(1);
    expect(generateDraft).not.toHaveBeenCalled();
    expect(sms.alertUrgentEmail).not.toHaveBeenCalled();
    expect(archiveEmail).not.toHaveBeenCalled();
  });

  it('a receipt with support@ on it (the Cora rule says AUTOMATION) is not archived and gets no draft', async () => {
    await run(email({ to_addresses: ['support@colaberry.com', 'kes@colaberry.com'] }));
    expect(archiveEmail).not.toHaveBeenCalled();
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it('control: the same email from a person outside gets the usual draft and SMS (the mocks are live)', async () => {
    await run(email({ from_address: 'client@example.com', to_addresses: ['ali@colaberry.com'] }));
    expect(classifyWithLLM).toHaveBeenCalled();
    expect(generateDraft).toHaveBeenCalledWith('e1');
    expect(sms.alertUrgentEmail).toHaveBeenCalled();
  });

  it('control: Ali to himself only is not stopped by this rule', async () => {
    await run(email({ to_addresses: ['ali@colaberry.com'] }));
    expect(classifyWithLLM).toHaveBeenCalled();
    expect(generateDraft).toHaveBeenCalled();
  });
});
