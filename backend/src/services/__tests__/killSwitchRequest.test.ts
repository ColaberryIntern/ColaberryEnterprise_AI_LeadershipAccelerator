/**
 * The kill-switch request check (release 0): the switch changes only for a clear request.
 *
 * One test per row of the plan's handler table, plus every non-boolean `activate`, every non-text
 * reason, the blank-reason rule and the exact 400 body. Bodies that a real request can produce are
 * built with JSON.parse, so an own `__proto__` key is the one Express would hand the route.
 */
import {
  KILL_SWITCH_REJECTION_MESSAGE,
  UNHANDLED_KILL_SWITCH_ACTION_MESSAGE,
  killSwitchRejection,
  parseKillSwitchRequest,
  unhandledKillSwitchAction,
} from '../killSwitchRequest';

const REJECT = { action: 'reject' };
const DEACTIVATE = { action: 'deactivate' };

/** An object whose prototype carries `proto`, as an inherited field would arrive. */
function inheriting(proto: Record<string, unknown>, own: Record<string, unknown>): Record<string, unknown> {
  return Object.assign(Object.create(proto) as Record<string, unknown>, own);
}

describe('activation: own activate exactly true and an own reason that is not blank', () => {
  it('activates and returns the reason unchanged', () => {
    expect(parseKillSwitchRequest(JSON.parse('{"activate":true,"reason":"calls looping"}')))
      .toEqual({ action: 'activate', reason: 'calls looping' });
  });

  it('allows any other fields, own or inherited, so they cannot block an emergency stop', () => {
    expect(parseKillSwitchRequest({ activate: true, reason: 'r', extra: 1, note: 'n' }))
      .toEqual({ action: 'activate', reason: 'r' });
    expect(parseKillSwitchRequest(inheriting({ extra: 1 }, { activate: true, reason: 'r' })))
      .toEqual({ action: 'activate', reason: 'r' });
    expect(parseKillSwitchRequest(JSON.parse('{"activate":true,"reason":"r","__proto__":{"x":1}}')))
      .toEqual({ action: 'activate', reason: 'r' });
  });

  it('returns a very long reason unchanged (no new length limit)', () => {
    const reason = `start ${'x'.repeat(200_000)} end`;
    const out = parseKillSwitchRequest({ activate: true, reason });
    expect(out).toEqual({ action: 'activate', reason });
    expect(out.action === 'activate' && out.reason === reason).toBe(true);
  });

  it('keeps surrounding spaces in the returned reason: nothing is trimmed or coerced', () => {
    expect(parseKillSwitchRequest({ activate: true, reason: '  why  ' })).toEqual({ action: 'activate', reason: '  why  ' });
  });

  it('accepts a zero-width space, because trim() keeps it (stated rule)', () => {
    expect('​'.trim()).toBe('​');
    expect(parseKillSwitchRequest({ activate: true, reason: '​' })).toEqual({ action: 'activate', reason: '​' });
  });
});

describe('activate exactly true, but the reason is not usable: 400', () => {
  it.each([
    ['missing', {}],
    ['empty', { reason: '' }],
    ['spaces only', { reason: '   ' }],
    ['tabs and newlines only', { reason: '\t\n\r ' }],
    ['non-breaking spaces only', { reason: '  ' }],
    ['null', { reason: null }],
    ['a number', { reason: 5 }],
    ['true', { reason: true }],
    ['a list', { reason: ['why'] }],
    ['an object', { reason: { text: 'why' } }],
  ])('reason %s', (_label, extra) => {
    expect(parseKillSwitchRequest({ activate: true, ...extra })).toEqual(REJECT);
  });

  it('an inherited reason does not count', () => {
    expect(parseKillSwitchRequest(inheriting({ reason: 'inherited' }, { activate: true }))).toEqual(REJECT);
  });

  it('a reason inside an own __proto__ key does not count', () => {
    expect(parseKillSwitchRequest(JSON.parse('{"activate":true,"__proto__":{"reason":"x"}}'))).toEqual(REJECT);
  });
});

describe('deactivation: own activate exactly false, with at most an own text reason', () => {
  it.each([
    ['no reason', '{"activate":false}'],
    ['a reason', '{"activate":false,"reason":"all clear"}'],
    ['a blank reason', '{"activate":false,"reason":""}'],
    ['a whitespace reason', '{"activate":false,"reason":"   "}'],
  ])('deactivates with %s', (_label, json) => {
    expect(parseKillSwitchRequest(JSON.parse(json))).toEqual(DEACTIVATE);
  });

  it('works on an object with no prototype', () => {
    expect(parseKillSwitchRequest(Object.assign(Object.create(null), { activate: false }))).toEqual(DEACTIVATE);
  });
});

describe('activate exactly false, with anything else: 400', () => {
  it.each([
    ['an extra own field', '{"activate":false,"extra":1}'],
    ['an extra field beside a reason', '{"activate":false,"reason":"r","note":"n"}'],
    ['an own __proto__ field', '{"activate":false,"__proto__":{"x":1}}'],
    ['an own __proto__ field holding a reason', '{"activate":false,"__proto__":{"reason":"r"}}'],
    ['an empty own __proto__ object', '{"activate":false,"__proto__":{}}'],
    ['a null reason', '{"activate":false,"reason":null}'],
    ['a number reason', '{"activate":false,"reason":0}'],
    ['a boolean reason', '{"activate":false,"reason":false}'],
    ['a list reason', '{"activate":false,"reason":["r"]}'],
    ['an object reason', '{"activate":false,"reason":{}}'],
  ])('%s', (_label, json) => {
    expect(parseKillSwitchRequest(JSON.parse(json))).toEqual(REJECT);
  });

  it('an inherited text reason', () => {
    expect(parseKillSwitchRequest(inheriting({ reason: 'inherited' }, { activate: false }))).toEqual(REJECT);
  });

  it('an inherited field of any other name', () => {
    expect(parseKillSwitchRequest(inheriting({ extra: 1 }, { activate: false }))).toEqual(REJECT);
  });

  it("Object.prototype's own built-in members are not counted as fields", () => {
    // They are not enumerable, so a plain JSON body never trips the inherited-field check.
    expect(parseKillSwitchRequest({ activate: false })).toEqual(DEACTIVATE);
  });
});

describe('activate missing, inherited or not a real boolean: 400', () => {
  it.each([
    ['missing', {}],
    ['missing with a reason', { reason: 'r' }],
    ['null', { activate: null, reason: 'r' }],
    ['0', { activate: 0, reason: 'r' }],
    ['1', { activate: 1, reason: 'r' }],
    ['NaN', { activate: Number.NaN, reason: 'r' }],
    ['the text "true"', { activate: 'true', reason: 'r' }],
    ['the text "false"', { activate: 'false' }],
    ['empty text', { activate: '' }],
    ['a list', { activate: [true], reason: 'r' }],
    ['an empty list', { activate: [] }],
    ['an object', { activate: { value: true }, reason: 'r' }],
    ['undefined', { activate: undefined }],
  ])('activate %s', (_label, body) => {
    expect(parseKillSwitchRequest(body)).toEqual(REJECT);
  });

  it('an inherited activate: true is not a request', () => {
    expect(parseKillSwitchRequest(inheriting({ activate: true }, { reason: 'r' }))).toEqual(REJECT);
  });

  it('an inherited activate: false is not a request', () => {
    expect(parseKillSwitchRequest(inheriting({ activate: false }, {}))).toEqual(REJECT);
  });

  it('activate inside an own __proto__ key is not a request, on either side', () => {
    expect(parseKillSwitchRequest(JSON.parse('{"__proto__":{"activate":true},"reason":"r"}'))).toEqual(REJECT);
    expect(parseKillSwitchRequest(JSON.parse('{"__proto__":{"activate":false}}'))).toEqual(REJECT);
  });
});

describe('a body that is not an object: 400', () => {
  it.each([
    ['{}', {}],
    ['a list', []],
    ['a list holding a request', [{ activate: true, reason: 'r' }]],
    ['undefined', undefined],
    ['null', null],
    ['true', true],
    ['false', false],
    ['a number', 5],
    ['text', 'activate=true&reason=x'],
  ])('%s', (_label, body) => {
    expect(parseKillSwitchRequest(body)).toEqual(REJECT);
  });
});

describe('duplicate keys (known limit, recorded): only the last value reaches the check', () => {
  it('true then false is read as a clear deactivation', () => {
    expect(parseKillSwitchRequest(JSON.parse('{"activate":true,"reason":"x","activate":false}'))).toEqual(DEACTIVATE);
  });
  it('false then true is read as a clear activation', () => {
    expect(parseKillSwitchRequest(JSON.parse('{"activate":false,"reason":"x","activate":true}'))).toEqual({ action: 'activate', reason: 'x' });
  });
});

describe('the 400 body', () => {
  it('is exactly the fixed text, the two labelled bodies and the server ID', () => {
    expect(killSwitchRejection('server-id')).toEqual({
      error: 'ValidationError',
      message: 'Nothing was changed. The request was unclear or was not sent as JSON. This does not show whether the switch is on. '
        + "Send the header 'Content-Type: application/json' and exactly one of the bodies below, with each field only once. "
        + "Check the header before retrying. To stop calls, do not wait for this request: use the runbook's emergency stop.",
      to_turn_on: { activate: true, reason: '<why>' },
      to_turn_off: { activate: false },
      correlation_id: 'server-id',
    });
  });

  it('gives the header advice and says nothing changed', () => {
    expect(KILL_SWITCH_REJECTION_MESSAGE).toContain("'Content-Type: application/json'");
    expect(KILL_SWITCH_REJECTION_MESSAGE.startsWith('Nothing was changed.')).toBe(true);
  });

  it('returns a new object each time, so one response cannot change the next', () => {
    const a = killSwitchRejection('a');
    a.to_turn_off.activate = true as never;
    expect(killSwitchRejection('b').to_turn_off).toEqual({ activate: false });
  });

  it('never returns the old route marker text', () => {
    // Built, not written out, so the rollback marker appears nowhere in the new code.
    expect(JSON.stringify(killSwitchRejection('x'))).not.toContain(['reason is required', 'to activate kill switch'].join(' '));
  });
});

describe('unhandledKillSwitchAction', () => {
  it('throws its fixed message, with nothing from the input in it', () => {
    const marker = { action: 'MARKER_unknown_action_9f2c' } as never;
    expect(() => unhandledKillSwitchAction(marker)).toThrow(UNHANDLED_KILL_SWITCH_ACTION_MESSAGE);
    try {
      unhandledKillSwitchAction(marker);
    } catch (err: unknown) {
      expect((err as Error).message).toBe(UNHANDLED_KILL_SWITCH_ACTION_MESSAGE);
      expect((err as Error).message).not.toContain('MARKER');
    }
  });
});
