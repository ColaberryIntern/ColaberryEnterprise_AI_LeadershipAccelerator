import { createHmac } from 'crypto';
import { EgressError, allowedHosts, checkUrl, guardedLookup, isBlockedAddress, sendSigned, sign, type EgressTransport } from '../safeEgress';
import { httpsTransport } from '../httpsTransport';

const ALLOW = allowedHosts('hooks.example.com,API.Partner.example');

describe('safe egress (R3, owner allowlist only)', () => {
  it.each([
    ['plain http', 'http://hooks.example.com/x'],
    ['a host not on the allowlist', 'https://evil.example.net/x'],
    ['a look-alike host', 'https://hooks.example.com.evil.net/x'],
    ['a non-default port', 'https://hooks.example.com:8443/x'],
    ['credentials in the URL', 'https://user:pw@hooks.example.com/x'],
    ['an IP literal', 'https://169.254.169.254/latest/meta-data'],
    ['an IPv6 literal', 'https://[::1]/x'],
    ['not a URL', 'hooks.example.com/x'],
  ])('refuses %s', (_n, url) => expect(() => checkUrl(url, ALLOW)).toThrow(EgressError));

  it('allows an allowlisted https host (case-insensitive), with a path and query', () => {
    expect(checkUrl('https://api.partner.example/v1/lookup?x=1', ALLOW).hostname).toBe('api.partner.example');
    expect(allowedHosts(undefined).size).toBe(0); // unset = nothing is allowed
  });

  it.each(['10.0.0.5', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1',
    '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip'])('blocks %s', (a) => expect(isBlockedAddress(a)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('allows public %s', (a) => expect(isBlockedAddress(a)).toBe(false));

  it('the guarded lookup refuses a host if ANY address it resolves to is private (DNS rebinding)', (done) => {
    guardedLookup(async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.7', family: 4 }])('hooks.example.com', {}, (err) => {
      expect(err).toMatchObject({ errorClass: 'PrivateAddress' });
      done();
    });
  });

  it('the REAL https transport never connects when the name resolves to a loopback address', async () => {
    const u = new URL('https://hooks.example.com/x');
    await expect(httpsTransport.post(u, {}, '{}', { timeoutMs: 2000, lookup: guardedLookup(async () => [{ address: '127.0.0.1', family: 4 }]), maxBytes: 1024 }))
      .rejects.toMatchObject({ errorClass: 'PrivateAddress' });
  });

  it('signs "<timestamp>.<body>" with the hook secret so the receiver can verify it', async () => {
    let seen: { headers: Record<string, string>; body: string } | null = null;
    const transport: EgressTransport = { post: async (_u, headers, body) => { seen = { headers, body }; return { status: 200, body: '{"result":"ok"}' }; } };
    await sendSigned('https://hooks.example.com/x', { a: 1 }, 's3cret', { allow: ALLOW, transport, resolve: async () => [], now: () => 1_700_000_000_000, timeoutMs: 1000 });
    const ts = seen!.headers['X-Colaberry-Timestamp'];
    expect(ts).toBe('1700000000');
    expect(seen!.headers['X-Colaberry-Signature']).toBe(createHmac('sha256', 's3cret').update(`${ts}.${seen!.body}`).digest('hex'));
    expect(sign('s3cret', ts, seen!.body)).toBe(seen!.headers['X-Colaberry-Signature']);
  });

  it.each([[302, 'RedirectRefused'], [500, 'UpstreamStatus'], [404, 'UpstreamStatus']])('a %s reply is %s', async (status, errorClass) => {
    const transport: EgressTransport = { post: async () => ({ status, body: '' }) };
    await expect(sendSigned('https://hooks.example.com/x', {}, 's', { allow: ALLOW, transport, resolve: async () => [], now: Date.now, timeoutMs: 1000 })).rejects.toMatchObject({ errorClass });
  });

  it('nothing is sent to a host that is not allowed', async () => {
    const transport = { post: jest.fn() };
    await expect(sendSigned('https://evil.example.net/x', {}, 's', { allow: ALLOW, transport, resolve: async () => [], now: Date.now, timeoutMs: 1000 })).rejects.toMatchObject({ errorClass: 'NotAllowed' });
    expect(transport.post).not.toHaveBeenCalled();
  });
});
