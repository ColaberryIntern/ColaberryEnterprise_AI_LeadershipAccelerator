/**
 * Release 5 fixes B2 and B4, against the REAL send ledger (`sendOnce`).
 *
 * The race: the sender's own stop check passes, then the switch turns on (or becomes unreadable)
 * before the transport, so `guardedSendMail` returns its blocked stub. Before release 5 both senders
 * turned that stub into `{ ok: true }` and the ledger recorded the email as SENT. Only the database
 * is faked here: every statement the real ledger issues is recorded, so the assertion is on what the
 * ledger would have written, not on a stand-in's opinion.
 */
const mockStatements: { sql: string; bind: Record<string, unknown> }[] = [];
jest.mock('../../../config/database', () => ({
  sequelize: {
    query: async (sql: string, opts: { bind?: Record<string, unknown> } = {}) => {
      mockStatements.push({ sql, bind: opts.bind ?? {} });
      if (sql.includes('INSERT INTO email_send_ledger')) return [[{ id: 'L1', attempts: 1 }]];
      return [[]];
    },
  },
}));
const mockGuardedSendMail = jest.fn();
jest.mock('../../emailService', () => ({ guardedSendMail: (...a: unknown[]) => mockGuardedSendMail(...a) }));
jest.mock('../../automatedSendStop', () =>
  require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { sendDecisionEmail } from '../internshipEmails';
import { sendNudge } from '../internshipNudge';
import { stopDouble } from '../../__tests__/helpers/automatedSendStopDouble';

jest.spyOn(console, 'log').mockImplementation(() => undefined);
jest.spyOn(console, 'warn').mockImplementation(() => undefined);

const ledgerStatuses = (): string[] => mockStatements
  .map((s) => /SET status = '(\w+)'/.exec(s.sql)?.[1])
  .filter((s): s is string => Boolean(s) && s !== 'claimed');

const senders: [string, () => Promise<{ outcome: string; reason?: string }>][] = [
  ['B2 sendDecisionEmail', () => sendDecisionEmail({
    template: 'decision_rejected', to: 'ada@example.test', firstName: 'Ada', applicationId: 'app-1',
    reasonCode: 'experience_gap', nowMs: Date.UTC(2026, 8, 9),
  }) as Promise<{ outcome: string; reason?: string }>],
  ['B4 sendNudge', () => sendNudge({
    applicationId: 'app-1', to: 'intern@example.test', firstName: 'Sam', template: 'quiet_check_in',
    now: new Date('2026-10-02T15:00:00Z'), dryRun: false,
  }) as Promise<{ outcome: string; reason?: string }>],
];

beforeEach(() => {
  mockStatements.length = 0;
  mockGuardedSendMail.mockReset();
  stopDouble.reset(); // the sender's own check reads "clear": this is the race window
});

describe.each(senders)('%s', (_name, run) => {
  it.each(['blocked_by_kill_switch', 'blocked_by_kill_switch_unreadable'])(
    'a %s stub is held: the ledger is never marked sent', async (response) => {
      mockGuardedSendMail.mockResolvedValue({ messageId: '', response, accepted: [], rejected: ['x@example.test'] });
      const out = await run();
      expect(out).toMatchObject({ outcome: 'skipped', reason: 'kill_switch_active' });
      expect(ledgerStatuses()).toEqual(['failed']);
      const failure = mockStatements.find((s) => s.sql.includes("SET status = 'failed'"));
      expect(failure?.bind.errorClass).toBe('AutomatedSendBlocked');
    });

  it('control: a real send is recorded as sent', async () => {
    mockGuardedSendMail.mockResolvedValue({ messageId: 'M1', response: '250 ok', accepted: ['x@example.test'] });
    const out = await run();
    expect(out.outcome).toBe('sent');
    expect(ledgerStatuses()).toEqual(['sent']);
  });

  it('the transport is asked as automated', async () => {
    mockGuardedSendMail.mockResolvedValue({ messageId: 'M1', response: '250 ok' });
    await run();
    expect(mockGuardedSendMail.mock.calls[0][1]).toBe('automated');
  });
});
