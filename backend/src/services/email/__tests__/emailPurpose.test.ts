/**
 * Release 5 (stop guard): the email purpose and its kill-switch verdict.
 *
 * Rules under test (plan X1, D10, D13):
 *  - automated is blocked while the switch is on AND when it cannot be read;
 *  - login, security, billing never read the switch;
 *  - staff is exempt only when EVERY recipient is in INTERNAL_EMAIL_DOMAINS, otherwise it is
 *    treated as automated and logged;
 *  - an untyped caller with no purpose is treated as automated.
 */
const mockStrict = jest.fn();
jest.mock('../../launchSafety', () => ({
  isKillSwitchActive: jest.fn().mockResolvedValue(false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));

import {
  EMAIL_PURPOSES, EXEMPT_EMAIL_PURPOSES, INTERNAL_EMAIL_DOMAINS, allRecipientsInternal, blockedSendResult,
  isEmailPurpose, killSwitchBlockCause, recipientAddresses, type EmailPurpose,
} from '../emailPurpose';
import { decideEmailSend, throwIfKillSwitchBlocked } from '../emailSendVerdict';
import { isAutomatedSendBlocked } from '../../automatedSendStop';

const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});

// Built from the policy constant so no internal address is written into the (public) repo.
const DOMAIN = INTERNAL_EMAIL_DOMAINS[0];
const INTERNAL = `ops@${DOMAIN}`;
const OUTSIDE = 'pat@example.test';

type Flag = 'on' | 'off' | 'unreadable';
function setFlag(f: Flag): void {
  mockStrict.mockReset();
  if (f === 'unreadable') mockStrict.mockRejectedValue(new Error('db down'));
  else mockStrict.mockResolvedValue(f === 'on');
}

beforeEach(() => { warn.mockClear(); setFlag('off'); });

describe('the purpose set (D10)', () => {
  it('is exactly automated, login, security, billing, staff: no personal', () => {
    expect([...EMAIL_PURPOSES]).toEqual(['automated', 'login', 'security', 'billing', 'staff']);
    expect(isEmailPurpose('personal')).toBe(false);
  });

  it('every purpose but automated is exempt', () => {
    expect(EMAIL_PURPOSES.filter((p) => !EXEMPT_EMAIL_PURPOSES.has(p))).toEqual(['automated']);
  });

  it('the internal domain list is one exact domain, no wildcard (D13)', () => {
    expect(INTERNAL_EMAIL_DOMAINS).toHaveLength(1);
    expect(DOMAIN).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
  });
});

describe('decideEmailSend: automated', () => {
  it.each<[Flag, boolean, string | undefined]>([
    ['off', true, undefined],
    ['on', false, 'blocked_by_kill_switch'],
    ['unreadable', false, 'blocked_by_kill_switch_unreadable'],
  ])('flag %s -> send=%s', async (flag, send, response) => {
    setFlag(flag);
    const v = await decideEmailSend('automated', { to: OUTSIDE });
    expect(v.send).toBe(send);
    if (!v.send) expect(v.response).toBe(response);
    expect(mockStrict).toHaveBeenCalledTimes(1);
  });

  it('the flag turned on part-way: the second send is blocked', async () => {
    mockStrict.mockReset().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await decideEmailSend('automated', { to: OUTSIDE })).send).toBe(true);
    expect((await decideEmailSend('automated', { to: OUTSIDE })).send).toBe(false);
  });
});

describe('decideEmailSend: exempt purposes never read the switch (X1)', () => {
  const exempt: EmailPurpose[] = ['login', 'security', 'billing'];
  it.each(exempt.flatMap((p) => (['on', 'off', 'unreadable'] as Flag[]).map((f) => [p, f] as const)))(
    '%s with flag %s sends and the reader is never called', async (purpose, flag) => {
      setFlag(flag);
      const v = await decideEmailSend(purpose, { to: OUTSIDE });
      expect(v).toEqual({ send: true, effectivePurpose: purpose });
      expect(mockStrict).not.toHaveBeenCalled();
    });

  it.each(['on', 'off', 'unreadable'] as Flag[])('staff to internal recipients only, flag %s: sends, no read', async (flag) => {
    setFlag(flag);
    const v = await decideEmailSend('staff', { to: [INTERNAL, `Ops Desk <OPS2@${DOMAIN.toUpperCase()}>`], cc: `x@${DOMAIN}`, bcc: { address: `y@${DOMAIN}` } });
    expect(v).toEqual({ send: true, effectivePurpose: 'staff' });
    expect(mockStrict).not.toHaveBeenCalled();
  });
});

describe('decideEmailSend: staff to an outside address is automated (D13)', () => {
  it.each<[string, Record<string, unknown>]>([
    ['outside to', { to: OUTSIDE }],
    ['internal to, outside cc', { to: INTERNAL, cc: OUTSIDE }],
    ['internal to, outside bcc', { to: INTERNAL, bcc: [OUTSIDE] }],
    ['a list in one string', { to: `${INTERNAL}, ${OUTSIDE}` }],
    ['a subdomain is not internal', { to: `a@mail.${DOMAIN}` }],
    ['a look-alike domain', { to: `a@${DOMAIN}.example.test` }],
    ['no recipients at all', {}],
  ])('%s: blocked with the flag on, and logged', async (_label, fields) => {
    setFlag('on');
    const v = await decideEmailSend('staff', fields);
    expect(v.send).toBe(false);
    expect(mockStrict).toHaveBeenCalledTimes(1);
    const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes('email.staff_purpose_outside_recipient'));
    expect(line).toBeDefined();
    // The log carries a count, never an address.
    expect(line).not.toContain('example.test');
  });

  it('outside recipient with the flag off still sends (as automated)', async () => {
    setFlag('off');
    expect(await decideEmailSend('staff', { to: OUTSIDE })).toEqual({ send: true, effectivePurpose: 'automated' });
  });
});

describe('decideEmailSend: a missing purpose (untyped caller) is automated', () => {
  it.each([undefined, 'personal', ''])('purpose %p with the flag on is blocked and logged', async (p) => {
    setFlag('on');
    const v = await decideEmailSend(p as unknown as EmailPurpose, { to: INTERNAL });
    expect(v.send).toBe(false);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('email.purpose_missing'))).toBe(true);
  });
});

describe('recipient parsing', () => {
  it('reads strings, display names, objects and arrays, lowercased', () => {
    expect(recipientAddresses({ to: ['"A B" <A@X.example.test>', { address: 'b@y.example.test' }], cc: 'c@z.example.test; d@w.example.test' }))
      .toEqual(['a@x.example.test', 'b@y.example.test', 'c@z.example.test', 'd@w.example.test']);
  });
  it('is internal only when every address is internal', () => {
    expect(allRecipientsInternal({ to: INTERNAL })).toBe(true);
    expect(allRecipientsInternal({ to: [INTERNAL, OUTSIDE] })).toBe(false);
    expect(allRecipientsInternal({ to: 'not an address' })).toBe(false);
  });
});

describe('reading a send result', () => {
  it.each<[unknown, ReturnType<typeof killSwitchBlockCause>]>([
    [{ response: 'blocked_by_kill_switch' }, 'flag_on'],
    [{ response: 'blocked_by_kill_switch_unreadable' }, 'unreadable'],
    [{ response: 'blocked_by_dev_email_guard' }, null],
    [{ response: '250 ok', messageId: 'm' }, null],
    [undefined, null],
  ])('killSwitchBlockCause(%p) = %p', (info, cause) => {
    expect(killSwitchBlockCause(info)).toBe(cause);
  });

  it('blockedSendResult: kill switch is AutomatedSendBlocked, dev guard is SendBlocked, a send is null', () => {
    expect(blockedSendResult({ response: 'blocked_by_kill_switch_unreadable' })).toEqual(
      { ok: false, error: 'blocked_by_kill_switch_unreadable', errorClass: 'AutomatedSendBlocked', cause: 'unreadable' });
    expect(blockedSendResult({ response: 'blocked_by_dev_email_guard' })?.errorClass).toBe('SendBlocked');
    expect(blockedSendResult({ response: 'blocked_by_something_new' })?.ok).toBe(false);
    expect(blockedSendResult({ response: '250 ok', messageId: 'm' })).toBeNull();
  });

  it('throwIfKillSwitchBlocked throws the shared hold class only for a kill-switch stub', () => {
    expect(() => throwIfKillSwitchBlocked({ response: '250 ok' }, 's')).not.toThrow();
    expect(() => throwIfKillSwitchBlocked({ response: 'blocked_by_dev_email_guard' }, 's')).not.toThrow();
    let caught: unknown;
    try { throwIfKillSwitchBlocked({ response: 'blocked_by_kill_switch' }, 's'); } catch (e) { caught = e; }
    expect(isAutomatedSendBlocked(caught)).toBe(true);
  });
});
