/**
 * MR2 - Maya's `sendEmail` capability. The first one whose action leaves the platform.
 *
 * ── WHAT EACH GROUP IS DEFENDING, worst consequence first ───────────────────
 *
 *   1. **Shadow sends nothing.** Proven the only way it can be proven: the transport stub is
 *      asserted to have been called zero times. A test that merely checks the returned outcome
 *      string would pass with a service that mailed everybody and then said "shadow".
 *   2. **A suppressed recipient leaves NO ledger row.** `agentEmailTool` states the rule this
 *      follows: a message to somebody who unsubscribed must not sit in a queue waiting for a
 *      tired reviewer to approve it. A blocked send that still recorded a draft would be a
 *      mechanism for overriding an unsubscribe later.
 *   3. **A second attempt writes no second row.** Arbitrated by a UNIQUE index, not by a
 *      read-then-write, because a read-then-write is a race and this race mails people twice.
 *   4. **No lead means refuse.** Consent lives on the lead. The failure mode being prevented is
 *      mailing somebody whose unsubscribe we were unable to look up.
 *   5. **The copy is right.** AI disclosed, no price, no date, no "free", no promise that a
 *      person will be in touch.
 *
 * The ledger here is an in-memory Map keyed the way Postgres keys it, so "the index decides the
 * claim" is modelled rather than asserted. Same convention as `mayaWelcomeService.test.ts`.
 */
export {};

jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../mayaPromotion', () => ({ resolveMayaMode: jest.fn() }));
jest.mock('../../automatedSendStop', () =>
  require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { stopDouble, ON, UNREADABLE } = require('../../__tests__/helpers/automatedSendStopDouble');

// eslint-disable-next-line @typescript-eslint/no-var-requires
const {
  sendMayaEmailForPurpose, mayaEmailBusinessEventId,
} = require('../mayaEmailService');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { computeIdempotencyKey } = require('../../email/idempotencyKey');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AI_DISCLOSURE } = require('../mayaDisclosure');

type Mode = 'off' | 'shadow' | 'live' | 'review';

interface Row {
  idempotencyKey: string; purpose: string; mode: string;
  recipient: string; subject: string; body: string; leadId: number;
  providerMessageId?: string; detail?: string; deliveredAt?: string;
}

/**
 * The body the transport was handed.
 *
 * The `send` stub is declared with no parameters, so `send.mock.calls[0]` is typed as an empty
 * tuple and reading `[0].body` off it does not compile - the same reason the recipient
 * assertion further down casts. Three call sites needed it, so it lives here once rather than
 * three inline casts: see CLAUDE.md's rule of three.
 */
function sentBody(send: jest.Mock): string {
  return (send.mock.calls[0] as unknown as [{ body: string }])[0].body;
}

const REQ = {
  purpose: 'explorer_welcome' as const,
  recipient: 'dana.reyes@gmail.com',
  recipientName: 'Dana Reyes',
  subjectRef: 'enr-123',
};

function harness(mode: Mode, over: Record<string, unknown> = {}) {
  const ledger = new Map<string, Row>();
  const send = jest.fn(async () => ({ outcome: 'sent' as const, messageId: 'msg-1' }));
  const evaluate = jest.fn(async () => ({ allowed: true }));
  const findLeadId = jest.fn(async () => 77 as number | null);
  const ensureTable = jest.fn(async () => undefined);

  const deps = {
    mode: async () => ({ capability: 'sendEmail', mode, reason: 'test' }),
    findLeadId,
    evaluate,
    ensureTable,
    // The UNIQUE index, modelled: the insert succeeds only if the key is absent.
    claim: jest.fn(async (row: Row) => {
      if (ledger.has(row.idempotencyKey)) return false;
      ledger.set(row.idempotencyKey, { ...row });
      return true;
    }),
    send,
    markDelivered: jest.fn(async (key: string, providerMessageId: string) => {
      const r = ledger.get(key);
      if (r && !r.deliveredAt) {
        r.deliveredAt = '2026-11-12T00:00:00Z';
        r.providerMessageId = providerMessageId;
      }
    }),
    markFailed: jest.fn(async (key: string, detail: string) => {
      const r = ledger.get(key);
      if (r) r.detail = detail;
    }),
    /**
     * Pinned OPEN by default, so every existing assertion in this file means what it meant
     * before quiet hours existed. The real implementation reads the wall clock, so leaving it
     * unpinned would make `live` tests pass during the working day and fail at 2 AM or at a
     * weekend. The gate itself is tested below by pinning this closed.
     */
    withinSendWindow: () => true,
    // Review mode puts the message in front of Ali instead of sending it. The harness predates
    // that mode, so this is here only so a `review` case does not throw into `outcome: 'error'`.
    enqueue: jest.fn(async () => ({ id: 'queued-1', deduped: false })),
    ...over,
  };
  return { deps, ledger, send, evaluate, findLeadId, ensureTable };
}

let warnSpy: jest.SpyInstance;
let logSpy: jest.SpyInstance;
beforeEach(() => {
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { warnSpy.mockRestore(); logSpy.mockRestore(); });

describe('shadow records and sends nothing', () => {
  it('writes exactly one row carrying the composed body, and never calls the transport', async () => {
    const h = harness('shadow');

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res).toMatchObject({ outcome: 'recorded_shadow', mode: 'shadow' });
    expect(h.ledger.size).toBe(1);
    expect(h.send).not.toHaveBeenCalled();
    const row = [...h.ledger.values()][0];
    expect(row.mode).toBe('shadow');
    expect(row.body.length).toBeGreaterThan(40);
    expect(row.deliveredAt).toBeUndefined();
    expect(row.providerMessageId).toBeUndefined();
  });

  it('records the subject and recipient the send would have used', async () => {
    const h = harness('shadow');
    await sendMayaEmailForPurpose(REQ, h.deps);
    const row = [...h.ledger.values()][0];
    expect(row.recipient).toBe(REQ.recipient);
    expect(row.subject).toBe('Welcome to Colaberry');
    expect(row.leadId).toBe(77);
    expect(row.purpose).toBe('explorer_welcome');
  });

  it('keys the row with the real idempotency formula, not an ad-hoc string', async () => {
    const h = harness('shadow');
    const res = await sendMayaEmailForPurpose(REQ, h.deps);
    const expected = computeIdempotencyKey(
      REQ.recipient, 'Welcome to Colaberry',
      mayaEmailBusinessEventId('explorer_welcome', REQ.subjectRef),
    );
    expect(res.idempotencyKey).toBe(expected);
    expect(h.ledger.has(expected)).toBe(true);
  });
});

describe('once, and the index decides it', () => {
  it('a second identical attempt writes no second row', async () => {
    const h = harness('shadow');

    const first = await sendMayaEmailForPurpose(REQ, h.deps);
    const second = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(first.outcome).toBe('recorded_shadow');
    expect(second.outcome).toBe('already_recorded');
    expect(h.ledger.size).toBe(1);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('a different person for the same purpose does get a row', async () => {
    // The guard against over-deduping: `subjectRef` is inside the business event id precisely so
    // two people cannot collide, including when a test redirect points both at one address.
    const h = harness('shadow');

    await sendMayaEmailForPurpose(REQ, h.deps);
    await sendMayaEmailForPurpose(
      { ...REQ, recipient: 'sam.okafor@gmail.com', subjectRef: 'enr-456' }, h.deps,
    );

    expect(h.ledger.size).toBe(2);
  });

  it('a shadow row is never upgraded to a send when the capability goes live', async () => {
    // Promotion must not mail people retroactively. The claim is the record that they are done.
    const shadow = harness('shadow');
    await sendMayaEmailForPurpose(REQ, shadow.deps);
    const rowsAfterShadow = shadow.ledger.size;

    // same ledger, now live
    const live = harness('live', { claim: shadow.deps.claim });
    const res = await sendMayaEmailForPurpose(REQ, live.deps);

    expect(res.outcome).toBe('already_recorded');
    expect(live.send).not.toHaveBeenCalled();
    expect(shadow.ledger.size).toBe(rowsAfterShadow);
  });
});

describe('the consent gate is on the path and a refusal leaves no trace', () => {
  it('a suppressed recipient is refused with the named reason', async () => {
    const h = harness('shadow', {
      evaluate: jest.fn(async () => ({ allowed: false, blockedReason: 'unsubscribed' })),
    });

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res.outcome).toBe('blocked');
    expect(res.reason).toBe('unsubscribed');
  });

  it('and writes ZERO ledger rows, so no queue can override the unsubscribe later', async () => {
    const h = harness('shadow', {
      evaluate: jest.fn(async () => ({ allowed: false, blockedReason: 'unsubscribed' })),
    });

    await sendMayaEmailForPurpose(REQ, h.deps);

    expect(h.ledger.size).toBe(0);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('a refusal with no stated reason still reports a named one', async () => {
    const h = harness('shadow', { evaluate: jest.fn(async () => ({ allowed: false })) });
    const res = await sendMayaEmailForPurpose(REQ, h.deps);
    expect(res.reason).toBe('send_not_allowed');
  });

  it('honours a test-mode redirect rather than mailing the real address', async () => {
    const h = harness('live', {
      evaluate: jest.fn(async () => ({ allowed: true, redirectEmail: 'qa@colaberry.com' })),
    });

    await sendMayaEmailForPurpose(REQ, h.deps);

    expect(h.send).toHaveBeenCalledTimes(1);
    expect((h.send.mock.calls[0] as unknown as [{ recipient: string }])[0].recipient)
      .toBe('qa@colaberry.com');
    expect([...h.ledger.values()][0].recipient).toBe('qa@colaberry.com');
  });

  it('a consent gate that throws does not become a send', async () => {
    const h = harness('live', {
      evaluate: jest.fn(async () => { throw new Error('settings unreachable'); }),
    });

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res.outcome).toBe('error');
    expect(h.send).not.toHaveBeenCalled();
    expect(h.ledger.size).toBe(0);
  });
});

describe('an unverifiable recipient is refused, not guessed at', () => {
  it('no lead row means no send and no ledger row', async () => {
    const h = harness('live', { findLeadId: jest.fn(async () => null) });

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res.outcome).toBe('no_lead');
    expect(h.ledger.size).toBe(0);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.evaluate).not.toHaveBeenCalled();
  });

  it.each([
    'points.smoke@colaberry-test.local',
    'probe@colaberry.test',
    'demo@northwind-demo.example',
    'anyone@example.com',
  ])('a non-routable address (%s) is refused before anything else happens', async (addr) => {
    const h = harness('live');

    const res = await sendMayaEmailForPurpose({ ...REQ, recipient: addr }, h.deps);

    expect(res.outcome).toBe('not_routable');
    expect(h.ledger.size).toBe(0);
    expect(h.findLeadId).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it('a real address that merely contains the word test is NOT refused', async () => {
    // 84 explorer enrollments contain the substring "test" and most are real people. Silencing
    // one of them is the worse failure of the two.
    const h = harness('shadow');
    const res = await sendMayaEmailForPurpose(
      { ...REQ, recipient: 'testa.nguyen@gmail.com' }, h.deps,
    );
    expect(res.outcome).toBe('recorded_shadow');
  });
});

describe('off means nothing at all', () => {
  it('writes no row, resolves no lead, asks no gate, sends nothing', async () => {
    const h = harness('off');

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res).toMatchObject({ outcome: 'off', mode: 'off' });
    expect(h.ledger.size).toBe(0);
    expect(h.findLeadId).not.toHaveBeenCalled();
    expect(h.evaluate).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.ensureTable).not.toHaveBeenCalled();
  });
});

describe('live sends once and records the outcome truthfully', () => {
  it('claims, sends once, and marks the row delivered with the provider id', async () => {
    const h = harness('live');

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res).toMatchObject({ outcome: 'sent', mode: 'live' });
    expect(h.send).toHaveBeenCalledTimes(1);
    const row = [...h.ledger.values()][0];
    expect(row.mode).toBe('live');
    expect(row.deliveredAt).toBeDefined();
    expect(row.providerMessageId).toBe('msg-1');
  });

  it('claims BEFORE sending, so a crash between the two cannot double-send', async () => {
    const order: string[] = [];
    const h = harness('live', {
      claim: jest.fn(async () => { order.push('claim'); return true; }),
      send: jest.fn(async () => { order.push('send'); return { outcome: 'sent', messageId: 'm' }; }),
    });

    await sendMayaEmailForPurpose(REQ, h.deps);

    expect(order).toEqual(['claim', 'send']);
  });

  it('a transport failure is recorded as failed and never as delivered', async () => {
    const h = harness('live', {
      send: jest.fn(async () => ({ outcome: 'failed', errorClass: 'SendRefused' })),
    });

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res.outcome).toBe('send_failed');
    const row = [...h.ledger.values()][0];
    expect(row.deliveredAt).toBeUndefined();
    expect(row.detail).toBe('SendRefused');
  });

  it('a skipped transport (the send ledger already holds the claim) is not reported as sent', async () => {
    const h = harness('live', { send: jest.fn(async () => ({ outcome: 'skipped' })) });

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res.outcome).toBe('send_failed');
    expect([...h.ledger.values()][0].detail).toBe('send_skipped');
  });

  it.each([['flag on', ON], ['unreadable', UNREADABLE]])('stop guard R4 stop B (%s): claimed row held with detail kill_switch, no send', async (_l: string, v: unknown) => {
    stopDouble.always(v);
    try {
      const h = harness('live');
      const res = await sendMayaEmailForPurpose(REQ, h.deps);
      expect(res).toMatchObject({ outcome: 'held', mode: 'live' });
      expect(h.send).not.toHaveBeenCalled();
      const row = [...h.ledger.values()][0];
      expect(row.deliveredAt).toBeUndefined();
      expect(row.detail).toBe('kill_switch');
    } finally {
      stopDouble.reset();
    }
  });

  it('stop guard R4: flag off releases nothing - a held row is already_recorded on replay', async () => {
    const h = harness('live');
    stopDouble.always(ON);
    try {
      await sendMayaEmailForPurpose(REQ, h.deps);
    } finally {
      stopDouble.reset();
    }
    const again = await sendMayaEmailForPurpose(REQ, h.deps);
    expect(again.outcome).toBe('already_recorded');
    expect(h.send).not.toHaveBeenCalled();
  });

  it('does not retry after a failed send', async () => {
    // A retry after a claim is how one message becomes two.
    const send = jest.fn(async () => ({ outcome: 'failed', errorClass: 'Boom' }));
    const h = harness('live', { send });
    await sendMayaEmailForPurpose(REQ, h.deps);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('the copy', () => {
  async function body(name?: string | null): Promise<string> {
    const h = harness('shadow');
    await sendMayaEmailForPurpose({ ...REQ, recipientName: name ?? null }, h.deps);
    return [...h.ledger.values()][0].body;
  }

  it('discloses that she is an AI', async () => {
    expect(await body('Dana')).toContain(AI_DISCLOSURE);
  });

  it('greets a valid first name and silently drops anything that is not one', async () => {
    expect(await body('Dana Reyes')).toContain('Dana');
    for (const junk of ['', '   ', '123', 'a'.repeat(40), '<script>', null]) {
      const b = await body(junk as string | null);
      expect(b).toContain('Welcome to Colaberry.');
    }
  });

  it('states no price, no date, no deadline and no seat count', async () => {
    const b = await body('Dana');
    expect(b).not.toMatch(/\$\d|\d+\s*(dollars|usd)/i);
    expect(b).not.toMatch(/\b(19|20)\d{2}\b/);
    expect(b).not.toMatch(/\bseats?\b|\bdeadline\b|\benrol(l)?ment closes\b/i);
  });

  it('never uses the word free', async () => {
    // 40 TAC 807.172(d). A standing rule for every outbound surface on this project.
    expect(await body('Dana')).not.toMatch(/\bfree\b/i);
  });

  it('does not promise that a person will reach out', async () => {
    // Nobody has committed to that, and MR1's defect 3 was a sentence in outbound mail that
    // described something the code never did.
    const b = await body('Dana');
    expect(b).not.toMatch(/will (call|contact|reach out|be in touch)/i);
    expect(b).not.toMatch(/someone will/i);
  });
});

describe('the log carries no contact detail', () => {
  it('names the purpose and the key but never the recipient, subject or body', async () => {
    const h = harness('shadow');

    await sendMayaEmailForPurpose(REQ, h.deps);

    const lines = [...logSpy.mock.calls, ...warnSpy.mock.calls]
      .map((c) => String(c[0])).filter((s) => s.startsWith('{'));
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain(REQ.recipient);
    expect(all).not.toContain('Dana');
    expect(all).not.toContain('@');
    const parsed = lines.map((s) => JSON.parse(s));
    const recorded = parsed.find((l) => l.event === 'maya_email_recorded_shadow');
    expect(recorded).toBeDefined();
    expect(recorded.outcome).toBe('success');
    expect(recorded.service).toBe('maya');
    expect(recorded.context.purpose).toBe('explorer_welcome');
    expect(recorded.context.idempotency_key).toHaveLength(32);
  });

  it('a blocked send logs the reason without the address', async () => {
    const h = harness('shadow', {
      evaluate: jest.fn(async () => ({ allowed: false, blockedReason: 'brand_preference_off' })),
    });

    await sendMayaEmailForPurpose(REQ, h.deps);

    const all = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(all).toContain('brand_preference_off');
    expect(all).not.toContain(REQ.recipient);
    expect(all).not.toContain('@');
  });
});

/**
 * QUIET HOURS (2026-12-02).
 *
 * The nightly sequence that composes these runs at `20 7 * * *` with no timezone, which is
 * 07:20 UTC, which is 1:20 AM Central. In `review` mode that is fine and arguably right: the
 * queue is full before Ali's morning. In `live` mode it would land a cold email on somebody's
 * phone at 1:20 in the morning.
 *
 * The thing these tests actually protect is WHERE the guard sits: before the ledger claim. A
 * guard placed after it leaves a claimed row with no send, so every later attempt returns
 * `already_recorded` and the email is never sent - a silent permanent drop, which is strictly
 * worse than sending at a rude hour.
 */
describe('quiet hours defer a live send without consuming it', () => {
  it('sends nothing and writes NOTHING when outside the window', async () => {
    const h = harness('live', { withinSendWindow: () => false });

    const res = await sendMayaEmailForPurpose(REQ, h.deps);

    expect(res).toMatchObject({ outcome: 'outside_send_window', mode: 'live' });
    expect(h.send).not.toHaveBeenCalled();
    // The whole point: no ledger row, so nothing has been consumed.
    expect(h.ledger.size).toBe(0);
    expect(h.deps.claim).not.toHaveBeenCalled();
  });

  it('the SAME email then sends on the next in-window run, which a claimed row would have blocked', async () => {
    // One deferred run, then a second run inside the window sharing the ledger. If the guard
    // sat after the claim, this second call would return `already_recorded` and send nothing.
    const deferred = harness('live', { withinSendWindow: () => false });
    await sendMayaEmailForPurpose(REQ, deferred.deps);

    const open = harness('live', { claim: deferred.deps.claim, withinSendWindow: () => true });
    const res = await sendMayaEmailForPurpose(REQ, open.deps);

    expect(res).toMatchObject({ outcome: 'sent', mode: 'live' });
    expect(open.send).toHaveBeenCalledTimes(1);
  });

  it('does NOT apply to review mode: composing at 1 AM is fine when a human sends it at 9', async () => {
    const h = harness('review', { withinSendWindow: () => false });
    const res = await sendMayaEmailForPurpose(REQ, h.deps);
    expect(res).toMatchObject({ outcome: 'queued_for_approval' });
  });

  it('does NOT apply to shadow mode, which sends nothing anyway', async () => {
    const h = harness('shadow', { withinSendWindow: () => false });
    const res = await sendMayaEmailForPurpose(REQ, h.deps);
    expect(res).toMatchObject({ outcome: 'recorded_shadow' });
  });

  /**
   * THE CONTROL. Every test above injects the window, which proves the branch works but would
   * equally pass if production never consulted a clock at all. This one takes the REAL default
   * deps and moves the system clock, so a change that quietly stopped gating gets caught.
   */
  describe('the real default actually reads the clock', () => {
    afterEach(() => { jest.useRealTimers(); });

    it('is closed at 2 AM Central and open at 10 AM Central on a weekday', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { isWithinSendWindow } = require('../../campaignSendWindow');
      jest.useFakeTimers();

      // Wednesday 2026-12-02, 08:00 UTC = 02:00 CST. The hour the nightly cron fires.
      jest.setSystemTime(new Date('2026-12-02T08:00:00Z'));
      expect(isWithinSendWindow({})).toBe(false);

      // Same day, 16:00 UTC = 10:00 CST.
      jest.setSystemTime(new Date('2026-12-02T16:00:00Z'));
      expect(isWithinSendWindow({})).toBe(true);
    });

    it('is closed on a Saturday inside business hours, because the window has active days', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { isWithinSendWindow } = require('../../campaignSendWindow');
      jest.useFakeTimers();
      // Saturday 2026-12-05, 16:00 UTC = 10:00 CST.
      jest.setSystemTime(new Date('2026-12-05T16:00:00Z'));
      expect(isWithinSendWindow({})).toBe(false);
    });
  });
});

/**
 * THE UNSUBSCRIBE FOOTER (2026-12-02). Maya's emails carried no opt-out of any kind, which is a
 * CAN-SPAM problem and not a nicety. `mayaEmailFooter` tests the footer itself; these test that
 * it is actually attached, and attached EARLY - the ledger row, the approval queue and the live
 * send must all carry identical bytes, or Ali approves one message and a person receives another.
 */
describe('every composed body carries the opt-out, in every mode', () => {
  it('the shadow ledger row already has the footer', async () => {
    const h = harness('shadow');
    await sendMayaEmailForPurpose(REQ, h.deps);
    const row = [...h.ledger.values()][0];
    expect(row.body).toContain('/api/unsubscribe?lid=77&sig=');
    expect(row.body).toContain('Chisholm Place');
  });

  it('the body that is SENT is byte-identical to the body that was recorded', async () => {
    const h = harness('live');
    await sendMayaEmailForPurpose(REQ, h.deps);
    const row = [...h.ledger.values()][0];
    expect(sentBody(h.send)).toBe(row.body);
  });

  it('still carries the AI disclosure, which the footer must not displace', async () => {
    const h = harness('live');
    await sendMayaEmailForPurpose(REQ, h.deps);
    expect(sentBody(h.send)).toContain(AI_DISCLOSURE);
  });

  it('stays plain text: wrapping it in the campaign HTML wrapper would be the regression', async () => {
    const h = harness('live');
    await sendMayaEmailForPurpose(REQ, h.deps);
    expect(sentBody(h.send)).not.toMatch(/<[a-z!/]/i);
  });
});
