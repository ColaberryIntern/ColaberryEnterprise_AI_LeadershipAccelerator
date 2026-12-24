/**
 * The Dec 2026 transition offer: who is on the list, when it applies, and the
 * "please end the old contract" email Taiwo gets when someone pays.
 */
import {
  parseEmailList, onTransitionList, transitionApplies, isTransitionEligible, isTransitionOfferOpen,
  transitionPaidMessage, notifyTransitionPaid, TRANSITION_SETTING_KEY, TRANSITION_ALERT_TO_KEY,
  DEFAULT_TRANSITION_ALERT_TO, TRANSITION_OFFER_END_MS,
} from '../billing/transitionOffer';

const DEC_15 = Date.UTC(2026, 11, 15, 18);
const AFTER_END = TRANSITION_OFFER_END_MS;
const list = (emails: string[]) => async (key: string) => (key === TRANSITION_SETTING_KEY ? JSON.stringify(emails) : null);

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('parseEmailList', () => {
  it('accepts a JSON string or an array, normalizing case and spaces', () => {
    expect([...parseEmailList('[" A@X.io ","b@y.io"]')!]).toEqual(['a@x.io', 'b@y.io']);
    expect([...parseEmailList(['C@Z.io'])!]).toEqual(['c@z.io']);
  });
  it('rejects malformed values', () => {
    expect(parseEmailList('not json')).toBeNull();
    expect(parseEmailList('{"a":1}')).toBeNull();
    expect(parseEmailList([1, 2])).toBeNull();
  });
  it('an empty list is valid and empty', () => {
    expect(parseEmailList('[]')!.size).toBe(0);
  });
});

describe('onTransitionList', () => {
  it('matches case-insensitively', async () => {
    expect(await onTransitionList('Ada@X.io', list(['ada@x.io']))).toBe(true);
    expect(await onTransitionList('bob@x.io', list(['ada@x.io']))).toBe(false);
  });
  it('blank email is never on the list', async () => {
    expect(await onTransitionList('', list(['']))).toBe(false);
    expect(await onTransitionList(null, list(['ada@x.io']))).toBe(false);
  });
  it('unset setting: nobody qualifies, and no warning', async () => {
    expect(await onTransitionList('ada@x.io', async () => null)).toBe(false);
    expect(console.warn).not.toHaveBeenCalled();
  });
  it('fails closed with a ContractViolation on a malformed setting', async () => {
    expect(await onTransitionList('ada@x.io', async () => '{oops')).toBe(false);
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('ContractViolation');
  });
  it('fails closed with UpstreamUnavailable when the read throws', async () => {
    expect(await onTransitionList('ada@x.io', async () => { throw new Error('db down'); })).toBe(false);
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('UpstreamUnavailable');
  });
});

describe('transitionApplies', () => {
  const base = { offer: 'transition', plan: 'annual', onList: true, nowMs: DEC_15 };
  it('applies to an annual checkout with the offer, on the list, before the deadline', () => {
    expect(transitionApplies(base)).toBe(true);
  });
  it.each([
    ['no offer code', { offer: null }],
    ['another offer code', { offer: 'other' }],
    ['monthly plan', { plan: 'monthly' }],
    ['not on the list', { onList: false }],
    ['after Dec 31 (Central)', { nowMs: AFTER_END }],
  ])('does not apply: %s', (_label, patch) => {
    expect(transitionApplies({ ...base, ...(patch as any) })).toBe(false);
  });
  it('closes exactly at the deadline', () => {
    expect(isTransitionOfferOpen(AFTER_END - 1)).toBe(true);
    expect(isTransitionOfferOpen(AFTER_END)).toBe(false);
  });
  it('runs to the end of 31 Jan 2027, Central (Ali extended it from 31 Dec on 23 Dec 2026)', () => {
    expect(isTransitionOfferOpen(Date.parse('2027-01-15T18:00:00Z'))).toBe(true);
    expect(isTransitionOfferOpen(Date.parse('2027-02-01T05:59:00Z'))).toBe(true);
    expect(TRANSITION_OFFER_END_MS).toBe(Date.parse('2027-02-01T06:00:00Z'));
  });
});

describe('isTransitionEligible', () => {
  it('is on-list AND open', async () => {
    expect(await isTransitionEligible('ada@x.io', DEC_15, list(['ada@x.io']))).toBe(true);
    expect(await isTransitionEligible('ada@x.io', AFTER_END, list(['ada@x.io']))).toBe(false);
  });
});

describe('notifyTransitionPaid', () => {
  const info = { name: 'Ada Lovelace', email: 'ada@x.io', enrollmentId: 'e1', paidCents: 99900, paymentRef: 'SUB-e1-abc' };

  it('message names the person, the amount and the action, with no card data', () => {
    const m = transitionPaidMessage(info);
    expect(m.title).toBe("Transition offer paid: please end Ada Lovelace's old contract");
    expect(m.description).toContain('$999.00');
    expect(m.description).toContain('stop any remaining');
    expect(m.description).toContain('SUB-e1-abc');
    expect(m.description).not.toMatch(/—|–/); // no em/en dashes
  });

  it('sends to the configured recipients', async () => {
    const send = jest.fn(async () => undefined);
    const r = await notifyTransitionPaid(info, { read: async (k) => (k === TRANSITION_ALERT_TO_KEY ? 'billing@x.io' : null), send });
    expect(r).toBe('sent');
    expect(send).toHaveBeenCalledWith('billing@x.io', expect.any(String), expect.any(String));
  });

  it('falls back to Taiwo + Ali when the recipient setting is missing or unreadable', async () => {
    const send = jest.fn(async () => undefined);
    await notifyTransitionPaid(info, { read: async () => null, send });
    await notifyTransitionPaid(info, { read: async () => { throw new Error('x'); }, send });
    expect(send.mock.calls.map((c: any[]) => c[0])).toEqual([DEFAULT_TRANSITION_ALERT_TO, DEFAULT_TRANSITION_ALERT_TO]);
  });

  it('never throws when the email fails', async () => {
    const r = await notifyTransitionPaid(info, { read: async () => null, send: async () => { throw new Error('smtp down'); } });
    expect(r).toBe('failed');
  });
});
