/**
 * The shared secret in front of POST /api/webhook/ghl/sms-reply.
 *
 * The posture under test is deliberately NOT the Synthflow one: an empty
 * configured token means "not enforced" here, because that webhook's URL lives
 * in a GoHighLevel workflow we cannot edit from this repo, so failing closed
 * would take the live inbound path down on deploy. The reasoning is on
 * `ghlWebhookAuth.ts`; these tests pin the behaviour so neither posture can be
 * changed by accident.
 */
import {
  GHL_WEBHOOK_TOKEN_HEADER,
  ghlWebhookAuthEnforced,
  ghlWebhookTokenOk,
  presentedToken,
} from '../ghlWebhookAuth';

const SECRET = 'a-token-of-some-length-32-chars!';

describe('ghlWebhookTokenOk', () => {
  it('admits the exact token', () => {
    expect(ghlWebhookTokenOk(SECRET, SECRET)).toBe(true);
  });

  it('refuses a wrong token of the SAME length', () => {
    const wrong = `${SECRET.slice(0, -1)}?`;
    expect(wrong).toHaveLength(SECRET.length); // control: the length is not what rejects it
    expect(ghlWebhookTokenOk(SECRET, wrong)).toBe(false);
  });

  it('refuses a correct PREFIX of the token, without throwing', () => {
    // timingSafeEqual throws on a length mismatch. A guard that forgot this
    // would turn every short guess into a 500 instead of a 401.
    expect(() => ghlWebhookTokenOk(SECRET, SECRET.slice(0, 8))).not.toThrow();
    expect(ghlWebhookTokenOk(SECRET, SECRET.slice(0, 8))).toBe(false);
  });

  it('refuses the token with anything appended', () => {
    expect(ghlWebhookTokenOk(SECRET, `${SECRET}x`)).toBe(false);
  });

  it('refuses an absent token when one is configured', () => {
    for (const nothing of [undefined, null, '']) {
      expect(ghlWebhookTokenOk(SECRET, nothing)).toBe(false);
    }
  });

  it('refuses a non-string without throwing', () => {
    for (const odd of [0, 1, {}, [], true, { length: SECRET.length }]) {
      expect(() => ghlWebhookTokenOk(SECRET, odd)).not.toThrow();
      expect(ghlWebhookTokenOk(SECRET, odd)).toBe(false);
    }
  });

  it('is not enforced when no token is configured, which is the whole posture', () => {
    for (const presented of [undefined, null, '', 'anything at all']) {
      expect(ghlWebhookTokenOk('', presented)).toBe(true);
    }
  });
});

describe('ghlWebhookAuthEnforced', () => {
  it('reports the open state so the handler can log it', () => {
    expect(ghlWebhookAuthEnforced('')).toBe(false);
    expect(ghlWebhookAuthEnforced(SECRET)).toBe(true);
  });
});

describe('presentedToken', () => {
  it('reads the header', () => {
    expect(presentedToken({ headers: { [GHL_WEBHOOK_TOKEN_HEADER]: SECRET } })).toBe(SECRET);
  });

  it('reads the query string, so a URL-only GHL step can still authenticate', () => {
    expect(presentedToken({ query: { token: SECRET } })).toBe(SECRET);
  });

  it('prefers the header over the query string', () => {
    const got = presentedToken({
      headers: { [GHL_WEBHOOK_TOKEN_HEADER]: SECRET },
      query: { token: 'the-other-one' },
    });
    expect(got).toBe(SECRET);
  });

  it('takes the first value of a repeated header', () => {
    expect(presentedToken({ headers: { [GHL_WEBHOOK_TOKEN_HEADER]: [SECRET, 'second'] } })).toBe(SECRET);
  });

  it('falls through an empty header to the query string', () => {
    const got = presentedToken({ headers: { [GHL_WEBHOOK_TOKEN_HEADER]: '' }, query: { token: SECRET } });
    expect(got).toBe(SECRET);
  });

  it('returns an empty string when nothing was presented', () => {
    expect(presentedToken({})).toBe('');
    expect(presentedToken({ headers: {}, query: {} })).toBe('');
    expect(presentedToken({ query: { token: 42 } })).toBe('');
  });

  it('uses the lower case header name, because Node lower cases what arrives', () => {
    expect(GHL_WEBHOOK_TOKEN_HEADER).toBe(GHL_WEBHOOK_TOKEN_HEADER.toLowerCase());
  });
});
