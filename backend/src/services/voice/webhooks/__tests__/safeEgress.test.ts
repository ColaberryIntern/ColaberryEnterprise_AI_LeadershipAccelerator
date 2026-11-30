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
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1'])('allows public %s', (a) => expect(isBlockedAddress(a)).toBe(false));

  // AB3.1 attempt 2: the verifier's bypasses. Every spelling of a private address, in every IPv6 wrapper, is blocked.
  it.each([
    ['127.0.0.1 as hex IPv4-mapped', '::ffff:7f00:1'],
    ['the same, fully written', '0:0:0:0:0:ffff:7f00:1'],
    ['cloud metadata 169.254.169.254, hex mapped', '::ffff:a9fe:a9fe'],
    ['loopback, fully written', '0:0:0:0:0:0:0:1'],
    ['loopback, leading zeros', '0000::1'],
    ['IPv4-compatible dotted', '::127.0.0.1'],
    ['IPv4-compatible hex', '::7f00:1'],
    ['IPv4-translated', '::ffff:0:7f00:1'],
    ['site-local (deprecated)', 'fec0::1'],
    ['6to4 carrying 127.0.0.1', '2002:7f00:1::1'],
    ['6to4 carrying the metadata address', '2002:a9fe:a9fe::1'],
    ['NAT64 carrying 10.0.0.1', '64:ff9b::a00:1'],
    ['NAT64 local-use prefix', '64:ff9b:1::1'],
    ['Teredo (hides an IPv4)', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    ['documentation 2001:db8', '2001:db8::1'],
    ['discard 100::', '100::1'],
    ['upper case unique local', 'FD00::1'],
    ['link-local with a zone id', 'fe80::1%eth0'],
    ['mapped 192.168.1.1, dotted', '::ffff:192.168.1.1'],
    ['documentation 203.0.113.5', '203.0.113.5'],
  ])('blocks %s', (_n, a) => expect(isBlockedAddress(a)).toBe(true));

  it('the REAL https transport refuses a hex-mapped loopback answer before connecting', async () => {
    const u = new URL('https://hooks.example.com/x');
    await expect(httpsTransport.post(u, {}, '{}', { timeoutMs: 2000, lookup: guardedLookup(async () => [{ address: '::ffff:7f00:1', family: 6 }]), maxBytes: 1024 }))
      .rejects.toMatchObject({ errorClass: 'PrivateAddress' });
  });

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
