import {
  BOT_USER_AGENT_PATTERN, CLIENT_KEY_LENGTH, SCANNER_BURST_WINDOW_SECONDS, burstIds, clientKeyOf, isBotUserAgent, type BurstCandidate,
} from '../connectScanner';

/** Scanner visits on the public card: the bot list, the client key, and the burst rule (the TS statement of BURST_SQL). */
const A = '0f1e0000-0000-4000-8000-0000000000a1';
const B = '0f1e0000-0000-4000-8000-0000000000a2';
const T0 = new Date('2026-12-30T15:00:00.000Z').getTime();
const row = (id: string, source: string, secondsAfter: number, over: Partial<BurstCandidate> = {}): BurstCandidate => ({
  id, field_lead_source_id: source, client_key: 'k1', is_internal: false, created_at: new Date(T0 + secondsAfter * 1000), ...over,
});

describe('isBotUserAgent', () => {
  it.each([
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'facebookexternalhit/1.1',
    'Slackbot-LinkExpanding 1.0',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0)',
    'python-requests/2.31.0',
    'curl/8.4.0',
    'Wget/1.21',
    'Mozilla/5.0 HeadlessChrome/120.0',
    'Some Link Preview Service',
    'Mail Security Scanner 3.2',
    'YandexSpider', 'AhrefsCrawler',
  ])('marks %s', (ua) => expect(isBotUserAgent(ua)).toBe(true));

  it.each([
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  ])('does not mark a browser: %s', (ua) => expect(isBotUserAgent(ua)).toBe(false));

  it('missing or empty User-Agent is not a bot by itself', () => {
    expect(isBotUserAgent(undefined)).toBe(false);
    expect(isBotUserAgent(null)).toBe(false);
    expect(isBotUserAgent('')).toBe(false);
  });

  it('the list is one case-insensitive pattern', () => {
    expect(BOT_USER_AGENT_PATTERN.flags).toContain('i');
    expect(isBotUserAgent('CURL/8')).toBe(true);
  });
});

describe('clientKeyOf', () => {
  it('is a stable truncated hex HMAC that never contains the IP', () => {
    const k = clientKeyOf('192.0.2.10', 'secret-a') as string;
    expect(k).toMatch(new RegExp(`^[0-9a-f]{${CLIENT_KEY_LENGTH}}$`));
    expect(clientKeyOf('192.0.2.10', 'secret-a')).toBe(k);
    expect(clientKeyOf(' 192.0.2.10 ', 'secret-a')).toBe(k);
    expect(k).not.toContain('192');
  });
  it('differs by IP and by secret', () => {
    expect(clientKeyOf('192.0.2.10', 's')).not.toBe(clientKeyOf('198.51.100.7', 's'));
    expect(clientKeyOf('192.0.2.10', 's1')).not.toBe(clientKeyOf('192.0.2.10', 's2'));
  });
  it('no IP is no key', () => {
    expect(clientKeyOf(null)).toBeNull();
    expect(clientKeyOf(undefined)).toBeNull();
    expect(clientKeyOf('  ')).toBeNull();
  });
});

describe('burstIds', () => {
  it('two different codes within the window: both are marked', () => {
    const rows = [row('s1', A, 0), row('s2', B, 1)];
    expect(burstIds(rows, 's2', 'k1').sort()).toEqual(['s1', 's2']);
  });
  it('the window edge is inclusive; one second past it is not a burst', () => {
    expect(burstIds([row('s1', A, 0), row('s2', B, SCANNER_BURST_WINDOW_SECONDS)], 's2', 'k1')).toHaveLength(2);
    expect(burstIds([row('s1', A, 0), row('s2', B, SCANNER_BURST_WINDOW_SECONDS + 1)], 's2', 'k1')).toEqual([]);
  });
  it('the same code twice is a reload, not a burst', () => {
    expect(burstIds([row('s1', A, 0), row('s2', A, 1)], 's2', 'k1')).toEqual([]);
  });
  it('a different client key does not join the burst', () => {
    expect(burstIds([row('s1', A, 0, { client_key: 'k2' }), row('s2', B, 1)], 's2', 'k1')).toEqual([]);
  });
  it('internal sessions never take part', () => {
    expect(burstIds([row('s1', A, 0, { is_internal: true }), row('s2', B, 1)], 's2', 'k1')).toEqual([]);
  });
  it('sessions after the anchor are not read; an unknown anchor or a key mismatch is no burst', () => {
    expect(burstIds([row('s1', A, 0), row('s2', B, 1)], 's1', 'k1')).toEqual([]);
    expect(burstIds([row('s1', A, 0)], 'nope', 'k1')).toEqual([]);
    expect(burstIds([row('s1', A, 0), row('s2', B, 1)], 's2', 'k9')).toEqual([]);
  });
  it('empty input is no burst', () => expect(burstIds([], 's1', 'k1')).toEqual([]));
});
