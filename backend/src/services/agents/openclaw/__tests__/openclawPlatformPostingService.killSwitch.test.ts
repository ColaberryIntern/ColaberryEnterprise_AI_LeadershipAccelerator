/**
 * Stop-guard R3: every OpenClaw API poster checks the strict switch before any network call,
 * and again right before the submit where a round trip separates the two.
 */
const mockStrict = jest.fn();
jest.mock('../../../launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

import axios from 'axios';
import {
  postToDevTo, postToHashnode, postToDiscourse, postToTwitter, postToBluesky, postToYouTube, postToProductHunt,
  publishArticleToDevTo, publishArticleToHashnode,
} from '../openclawPlatformPostingService';
import { isPostingBlocked } from '../../../socialPostingGuard';

const get = axios.get as jest.Mock;
const post = axios.post as jest.Mock;

const ENV = {
  DEVTO_API_KEY: 'k', HASHNODE_ACCESS_TOKEN: 't', HASHNODE_PUBLICATION_ID: 'p', DISCOURSE_API_KEY: 'k', DISCOURSE_USERNAME: 'u',
  TWITTER_API_KEY: 'a', TWITTER_API_SECRET: 'b', TWITTER_ACCESS_TOKEN: 'c', TWITTER_ACCESS_SECRET: 'd',
  BLUESKY_HANDLE: 'h', BLUESKY_APP_PASSWORD: 'p', YOUTUBE_CLIENT_ID: 'i', YOUTUBE_CLIENT_SECRET: 's', YOUTUBE_REFRESH_TOKEN: 'r',
  PRODUCTHUNT_ACCESS_TOKEN: 't',
};
const saved: Record<string, string | undefined> = {};

const posters: Array<[string, () => Promise<unknown>]> = [
  ['devto', () => postToDevTo(1, 'hi')],
  ['hashnode', () => postToHashnode('p1', 'hi')],
  ['discourse', () => postToDiscourse('https://forum.example', 5, 'hi')],
  ['twitter', () => postToTwitter('123', 'hi')],
  ['bluesky', () => postToBluesky('at://x/app.bsky.feed.post/1', 'hi', 'cid')],
  ['youtube', () => postToYouTube('v1', 'hi')],
  ['producthunt', () => postToProductHunt('ph1', 'hi')],
  ['devto article', () => publishArticleToDevTo('T', 'body')],
  ['hashnode article', () => publishArticleToHashnode('T', 'body')],
];

let warn: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeAll(() => { for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; } });
afterAll(() => { for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
beforeEach(() => {
  mockStrict.mockReset(); get.mockReset(); post.mockReset();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { warn.mockRestore(); errSpy.mockRestore(); });

describe.each(posters)('%s poster', (_name, call) => {
  it('flag on: throws a blocked error and makes no network call', async () => {
    mockStrict.mockResolvedValue(true);
    const err = await call().catch((e) => e);
    expect(isPostingBlocked(err)).toBe(true);
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('flag unreadable: same as on (fail closed)', async () => {
    mockStrict.mockRejectedValue(new Error('db down'));
    const err = await call().catch((e) => e);
    expect(isPostingBlocked(err)).toBe(true);
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('flag off: posting still works', () => {
  it('Dev.to comment posts', async () => {
    mockStrict.mockResolvedValue(false);
    get.mockResolvedValue({ data: {} });
    post.mockResolvedValue({ data: { id_code: 'abc' } });
    const r = await postToDevTo(1, 'hi', 'https://dev.to/a/b');
    expect(post).toHaveBeenCalledTimes(1);
    expect(r.platform_post_id).toBe('abc');
  });
});

describe('flag turned on between the first check and the submit', () => {
  it('Dev.to: the article GET happened, the comment POST did not', async () => {
    mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
    get.mockResolvedValue({ data: {} });
    const err = await postToDevTo(1, 'hi').catch((e) => e);
    expect(isPostingBlocked(err)).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it('Bluesky: the session was created, the reply record was not', async () => {
    mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
    post.mockResolvedValueOnce({ data: { accessJwt: 'j', did: 'did:x' } });
    const err = await postToBluesky('at://x/app.bsky.feed.post/1', 'hi', 'cid').catch((e) => e);
    expect(isPostingBlocked(err)).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toContain('createSession');
  });

  it('YouTube: the token refresh happened, the comment POST did not', async () => {
    mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
    post.mockResolvedValueOnce({ data: { access_token: 'a' } });
    const err = await postToYouTube('v1', 'hi').catch((e) => e);
    expect(isPostingBlocked(err)).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toContain('oauth2');
  });
});
