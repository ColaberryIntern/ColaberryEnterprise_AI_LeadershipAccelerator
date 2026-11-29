import {
  contactActivityBodySchema,
  contactActivityRowSchema,
  CALL_OUTCOMES,
  CALLERS,
  CONTACT_ACTIVITY_MAX_ROWS,
  GHL_CONTACT_ID_MAX_LENGTH,
} from '../explorerContactActivitySchema';

/**
 * The contract for the Explorer contact-activity push.
 *
 * Each rejection test is paired with the nearest ACCEPTED value, because "this is rejected" is
 * worth nothing on its own: a schema that rejects everything would pass a suite of rejections
 * and silently 400 every nightly push from Cora.
 */

const ok = { ghl_contact_id: 'C8kPq2WvZr1aBcDeFgHi', last_connected_call_at: '2026-11-17T21:04:00Z' };

describe('a well-formed row is accepted', () => {
  it('CONTROL: the canonical row parses, so every rejection below means something', () => {
    expect(contactActivityRowSchema.parse(ok)).toEqual(ok);
  });

  it('accepts a non-UTC offset, which is still unambiguous', () => {
    const r = { ...ok, last_connected_call_at: '2026-11-17T15:04:00-06:00' };
    expect(contactActivityRowSchema.parse(r).last_connected_call_at).toBe('2026-11-17T15:04:00-06:00');
  });

  it('accepts fractional seconds, which GoHighLevel exports do carry', () => {
    const r = { ...ok, last_connected_call_at: '2026-11-17T21:04:00.123Z' };
    expect(() => contactActivityRowSchema.parse(r)).not.toThrow();
  });

  it('trims surrounding whitespace on the contact id rather than matching on a padded value', () => {
    expect(contactActivityRowSchema.parse({ ...ok, ghl_contact_id: '  C8kPq2WvZr1aBcDeFgHi  ' }).ghl_contact_id)
      .toBe('C8kPq2WvZr1aBcDeFgHi');
  });
});

describe('a timestamp without an offset is refused, not assumed to be UTC', () => {
  // This is the whole reason `datetime({ offset: true })` is there. A bare local timestamp read
  // as UTC is wrong by six hours in Central, which is enough to push a contact outside the
  // seven-day suppression window and hand Rose back somebody she called yesterday.
  it.each([
    ['no zone at all', '2026-11-17T21:04:00'],
    ['a date only', '2026-11-17'],
    ['a space instead of T, as psql prints it', '2026-11-17 21:04:00+00'],
    ['epoch millis as a string', '1794954240000'],
    ['free text', 'yesterday afternoon'],
  ])('rejects %s', (_label, value) => {
    expect(() => contactActivityRowSchema.parse({ ...ok, last_connected_call_at: value })).toThrow();
  });

  it('rejects a NUMBER, which is what an un-stringified epoch would arrive as', () => {
    expect(() => contactActivityRowSchema.parse({ ...ok, last_connected_call_at: 1794954240000 })).toThrow();
  });
});

describe('the contact id has real bounds', () => {
  it('rejects an empty id', () => {
    expect(() => contactActivityRowSchema.parse({ ...ok, ghl_contact_id: '' })).toThrow();
  });

  it('rejects whitespace only, which trimming turns into empty', () => {
    expect(() => contactActivityRowSchema.parse({ ...ok, ghl_contact_id: '   ' })).toThrow();
  });

  it(`accepts exactly ${GHL_CONTACT_ID_MAX_LENGTH} characters and rejects one more`, () => {
    const at = 'x'.repeat(GHL_CONTACT_ID_MAX_LENGTH);
    expect(() => contactActivityRowSchema.parse({ ...ok, ghl_contact_id: at })).not.toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, ghl_contact_id: at + 'x' })).toThrow();
  });
});

describe('unknown keys are a 400, not a shrug', () => {
  // The failure this prevents: a field rename upstream would otherwise parse as "every row is
  // missing its timestamp", match nothing, and answer 200 with written: 0 - indistinguishable
  // from a day on which Rose connected with nobody.
  // This example used to be `call_outcome: 'connected'`. Once `call_outcome` became a known
  // key (T207) that test would still have PASSED, because 'connected' is not in the enum - but
  // it would have been testing enum rejection while claiming to test unknown-key rejection, and
  // nothing would have told us. The example has to be a key the schema genuinely does not know.
  it('rejects an extra key on a row', () => {
    expect(() => contactActivityRowSchema.parse({ ...ok, call_duration_seconds: 42 })).toThrow();
  });

  it('still rejects an unknown key even when the known optional fields are present', () => {
    expect(() =>
      contactActivityRowSchema.parse({ ...ok, caller: 'rose', call_summary: 'went well' }),
    ).toThrow();
  });

  it('rejects an extra key on the body', () => {
    expect(() => contactActivityBodySchema.parse({ source: 'ghl-rose-calls', rows: [ok], dry_run: true })).toThrow();
  });

  it('rejects the plausible WRONG field names rather than reading them as absent', () => {
    expect(() => contactActivityRowSchema.parse({ contact_id: 'C1', last_call_at: '2026-11-17T21:04:00Z' })).toThrow();
  });
});

/**
 * T207. The three call fields Kes asked for on 2026-11-24.
 *
 * The rule that matters most here is that they are OPTIONAL: she rolls them out one at a
 * time, so a row carrying none of them, or one of them, or all three, must all parse. The
 * canonical row above carries none, and every other test in this file still passes, which is
 * that guarantee stated once by the whole suite rather than asserted here.
 */
describe('the call fields are accepted, optional, and closed', () => {
  it('CONTROL: the canonical row carries none of them and still parses', () => {
    const parsed = contactActivityRowSchema.parse(ok);
    expect(parsed.reached).toBeUndefined();
    expect(parsed.call_outcome).toBeUndefined();
    expect(parsed.caller).toBeUndefined();
  });

  it('accepts all three together', () => {
    const r = { ...ok, reached: true, call_outcome: 'reached' as const, caller: 'rose' as const };
    expect(contactActivityRowSchema.parse(r)).toEqual(r);
  });

  it.each([
    ['reached alone', { reached: false }],
    ['call_outcome alone', { call_outcome: 'voicemail' as const }],
    ['caller alone', { caller: 'cora_ai' as const }],
  ])('accepts %s, because she rolls them out one at a time', (_label, extra) => {
    expect(() => contactActivityRowSchema.parse({ ...ok, ...extra })).not.toThrow();
  });

  it('accepts every agreed call_outcome, so none of the agreed list 400s her push', () => {
    for (const outcome of CALL_OUTCOMES) {
      expect(() => contactActivityRowSchema.parse({ ...ok, call_outcome: outcome })).not.toThrow();
    }
  });

  it('includes enrolled, which Kes added on 2026-11-25 after the first list was agreed', () => {
    // Named on its own because it arrived a day later and is the one most likely to be lost
    // in a re-type of the list.
    expect(CALL_OUTCOMES).toContain('enrolled');
    expect(() => contactActivityRowSchema.parse({ ...ok, call_outcome: 'enrolled' })).not.toThrow();
  });

  it('accepts every agreed caller', () => {
    for (const caller of CALLERS) {
      expect(() => contactActivityRowSchema.parse({ ...ok, caller })).not.toThrow();
    }
  });

  it('keeps the lists closed, so the values stay countable', () => {
    expect(() => contactActivityRowSchema.parse({ ...ok, call_outcome: 'connected' })).toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, call_outcome: 'REACHED' })).toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, caller: 'Rose' })).toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, caller: 'someone_else' })).toThrow();
  });

  it('does not coerce, matching the rest of this schema', () => {
    // A string "true" is a wrong value, not a boolean needing repair. Coercion here would be
    // the same repair-wearing-a-parser's-name the module header refuses.
    expect(() => contactActivityRowSchema.parse({ ...ok, reached: 'true' })).toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, reached: 1 })).toThrow();
  });

  it('rejects null rather than reading it as absent', () => {
    // Optional means "may be omitted", not "may be null". An explicit null is a caller bug
    // worth a 400 while it is still cheap to fix.
    expect(() => contactActivityRowSchema.parse({ ...ok, call_outcome: null })).toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, caller: null })).toThrow();
    expect(() => contactActivityRowSchema.parse({ ...ok, reached: null })).toThrow();
  });

  it('names the allowed values in the error, so Kes can fix a bad push without asking', () => {
    const result = contactActivityRowSchema.safeParse({ ...ok, call_outcome: 'connected' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('callback_requested');
      expect(result.error.issues[0].message).toContain('enrolled');
    }
  });

  it('carries the fields through a whole body, not just a bare row', () => {
    const body = {
      source: 'ghl-rose-calls',
      rows: [{ ...ok, reached: true, call_outcome: 'enrolled' as const, caller: 'taiwo' as const }],
    };
    const parsed = contactActivityBodySchema.parse(body);
    expect(parsed.rows[0].call_outcome).toBe('enrolled');
    expect(parsed.rows[0].caller).toBe('taiwo');
    expect(parsed.rows[0].reached).toBe(true);
  });
});

describe('the body', () => {
  it('CONTROL: a minimal valid body parses', () => {
    expect(contactActivityBodySchema.parse({ source: 'ghl-rose-calls', rows: [ok] }).rows).toHaveLength(1);
  });

  it('requires a source, so a written timestamp is always attributable', () => {
    expect(() => contactActivityBodySchema.parse({ rows: [ok] })).toThrow();
    expect(() => contactActivityBodySchema.parse({ source: '', rows: [ok] })).toThrow();
  });

  it('rejects an empty rows array: a push with nothing in it is a caller bug, not a quiet day', () => {
    expect(() => contactActivityBodySchema.parse({ source: 'ghl-rose-calls', rows: [] })).toThrow();
  });

  it(`accepts exactly ${CONTACT_ACTIVITY_MAX_ROWS} rows and rejects one more`, () => {
    const at = Array.from({ length: CONTACT_ACTIVITY_MAX_ROWS }, (_, i) => ({ ...ok, ghl_contact_id: `C${i}` }));
    expect(() => contactActivityBodySchema.parse({ source: 'ghl-rose-calls', rows: at })).not.toThrow();
    expect(() => contactActivityBodySchema.parse({ source: 'ghl-rose-calls', rows: [...at, ok] })).toThrow();
  });

  it('rejects a body that is not an object at all', () => {
    expect(() => contactActivityBodySchema.parse(undefined)).toThrow();
    expect(() => contactActivityBodySchema.parse('rows')).toThrow();
  });

  it('rejects one bad row inside an otherwise good batch, rather than dropping it', () => {
    // Partial acceptance would be the worst of both: Cora would see 200 and never learn that
    // one of its rows was malformed.
    const body = { source: 'ghl-rose-calls', rows: [ok, { ...ok, last_connected_call_at: 'nope' }, ok] };
    expect(() => contactActivityBodySchema.parse(body)).toThrow();
  });
});

describe('the schema is pure', () => {
  it('parses the same value identically a second apart, so no clock is involved', async () => {
    const first = contactActivityRowSchema.parse(ok);
    await new Promise((r) => setTimeout(r, 25));
    expect(contactActivityRowSchema.parse(ok)).toEqual(first);
  });

  it('accepts a timestamp far in the future, because that rule belongs to the service', () => {
    // Deliberate: the schema has no clock. `recordContactActivity` refuses future timestamps,
    // and its own suite proves it. Asserting that here would duplicate the rule in a file that
    // cannot see `now`.
    expect(() => contactActivityRowSchema.parse({ ...ok, last_connected_call_at: '2099-01-01T00:00:00Z' })).not.toThrow();
  });
});
