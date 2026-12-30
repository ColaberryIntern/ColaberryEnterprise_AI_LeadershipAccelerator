/**
 * SC2.1: a returning visitor resumes their session because the browser sends back the id the server issued. The page test
 * mocks this module, so the persistence itself is pinned here.
 */
const mockGet = jest.fn();
jest.mock('../../utils/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a) } }));

import { fetchCard, fetchOpenHouse, fetchStories, storedSession, storeSession, statusOf } from '../aliCardApi';

const ID = '5e550000-0000-4000-8000-000000000001';
const reply = (session_id: string) => ({ data: { session_id, card: {} } });

beforeEach(() => { mockGet.mockReset(); window.localStorage.clear(); jest.restoreAllMocks(); });

describe('aliCardApi', () => {
  it('first visit sends only the code, quietly, and keeps the issued session id', async () => {
    mockGet.mockResolvedValue(reply(ID));
    await fetchCard('sum777');
    expect(mockGet).toHaveBeenCalledWith('/api/ali/card', { params: { s: 'sum777' }, quiet: true });
    expect(storedSession()).toBe(ID);
  });

  it('second visit sends the stored session back, so the server resumes it', async () => {
    mockGet.mockResolvedValue(reply(ID));
    await fetchCard('sum777');
    await fetchCard('card');
    expect(mockGet).toHaveBeenLastCalledWith('/api/ali/card', { params: { s: 'card', session: ID }, quiet: true });
  });

  it('no code: no s parameter at all (the server attributes it to the default source)', async () => {
    mockGet.mockResolvedValue(reply(ID));
    await fetchCard(null);
    expect(mockGet.mock.calls[0][1].params).toEqual({});
  });

  it('blocked storage (private mode) does not break the card: each visit is simply new', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    mockGet.mockResolvedValue(reply(ID));
    await expect(fetchCard('sum777')).resolves.toMatchObject({ session_id: ID });
    expect(storedSession()).toBeNull();
    expect(() => storeSession(ID)).not.toThrow();
  });

  it('a failed request stores nothing and surfaces the status', async () => {
    mockGet.mockRejectedValue({ response: { status: 404 } });
    let err: unknown;
    await fetchCard('x').catch((e) => { err = e; });
    expect(statusOf(err)).toBe(404);
    expect(storedSession()).toBeNull();
    expect(statusOf(new Error('network'))).toBe(0);
  });

  it('stories: quiet read, industry only when given, returns the list', async () => {
    mockGet.mockResolvedValue({ data: { stories: [{ slug: 'a' }] } });
    await expect(fetchStories()).resolves.toEqual([{ slug: 'a' }]);
    expect(mockGet).toHaveBeenLastCalledWith('/api/ali/stories', { params: {}, quiet: true });
    await fetchStories('construction');
    expect(mockGet).toHaveBeenLastCalledWith('/api/ali/stories', { params: { industry: 'construction' }, quiet: true });
  });

  it('open house: quiet read, returns the event or null', async () => {
    mockGet.mockResolvedValue({ data: { open_house: null } });
    await expect(fetchOpenHouse()).resolves.toBeNull();
    expect(mockGet).toHaveBeenLastCalledWith('/api/ali/open-house', { quiet: true });
  });
});

describe('a Solution Pack redirect (SP1.3)', () => {
  it('returns a same-site pack path and stores no session', async () => {
    mockGet.mockResolvedValue({ data: { redirect_to: '/solutions/insurance?s=ins7ab' } });
    await expect(fetchCard('ins7ab')).resolves.toEqual({ redirect_to: '/solutions/insurance?s=ins7ab' });
    expect(storedSession()).toBeNull();
  });
  it.each(['https://evil.example/solutions/x', '//evil.example', '/admin', '/solutions/x?s=a&next=/y'])('refuses %s (never an open redirect)', async (to) => {
    mockGet.mockResolvedValue({ data: { redirect_to: to } });
    await expect(fetchCard('x')).rejects.toThrow('unexpected card redirect');
  });
});
