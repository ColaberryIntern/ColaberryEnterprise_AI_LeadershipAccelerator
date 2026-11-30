import { createHmac } from 'crypto';
import { browserIdentity, mintBrowserAccessToken, BROWSER_TOKEN_TTL_SECONDS } from '../browserAccessToken';

const IN = { accountSid: 'AC' + 'a'.repeat(32), apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'secret-for-tests-0123456789', appSid: 'AP' + 'c'.repeat(32) }; // gitleaks:allow (fake test value)
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

describe('browser Access Token (AB3.4)', () => {
  it('is a Twilio Access Token: HS256 signed with the API key secret, issued by the key for our account', () => {
    const { token } = mintBrowserAccessToken({ ...IN, identity: browserIdentity('admin-1'), nowMs: 1_800_000_000_000 });
    const [h, p, s] = token.split('.');
    expect(decode(h)).toEqual({ cty: 'twilio-fpa;v=1', typ: 'JWT', alg: 'HS256' });
    expect(s).toBe(createHmac('sha256', IN.apiKeySecret).update(`${h}.${p}`).digest('base64url'));
    expect(createHmac('sha256', 'another-secret-0123456789').update(`${h}.${p}`).digest('base64url')).not.toBe(s);
    const body = decode(p);
    expect(body).toMatchObject({ iss: IN.apiKeySid, sub: IN.accountSid, iat: 1_800_000_000, exp: 1_800_000_000 + BROWSER_TOKEN_TTL_SECONDS, jti: `${IN.apiKeySid}-1800000000` });
  });

  it('grants ONE thing: outgoing calls through our TwiML App; incoming is refused', () => {
    const body = decode(mintBrowserAccessToken({ ...IN, identity: 'vsadmin_0123456789abcdef' }).token.split('.')[1]);
    expect(body.grants).toEqual({ identity: 'vsadmin_0123456789abcdef', voice: { incoming: { allow: false }, outgoing: { application_sid: IN.appSid } } });
  });

  it('lives five minutes by default and never carries the secret', () => {
    const { token, expiresAt } = mintBrowserAccessToken({ ...IN, identity: 'vsadmin_0123456789abcdef', nowMs: 0 });
    expect(expiresAt).toBe(new Date(300_000).toISOString());
    expect(token).not.toContain(IN.apiKeySecret);
    expect(Buffer.from(token.split('.')[1], 'base64url').toString()).not.toContain(IN.apiKeySecret);
  });

  it('the identity is a stable hash of the admin, never their id or email', () => {
    const a = browserIdentity('ali@example.com');
    expect(a).toMatch(/^vsadmin_[0-9a-f]{16}$/);
    expect(a).toBe(browserIdentity('ali@example.com'));
    expect(a).not.toBe(browserIdentity('someone@example.com'));
    expect(a).not.toContain('ali');
  });
});
