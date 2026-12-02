/**
 * zoomLivestream — the Zoom boundary for the Colaberry Live push.
 *
 * What these cases are actually protecting:
 *
 *   THE STREAM KEY MUST NEVER REACH A LOG OR AN ERROR. That is a security property, and a
 *   security property with no test is a hope. Several cases assert on the captured console
 *   output rather than on a return value for exactly that reason.
 *
 *   THE RETRY MUST BE CAPPED AND MUST ONLY FIRE WHERE IT CAN HELP. A 403 for a missing scope
 *   retried three times is three times the noise and no more chance of success; a 429 retried
 *   once is a class that airs. The classifier is pure, so both are testable without a network.
 *
 *   400 CODE 3000 IS NOT A FAILURE OF "stop". It is Zoom saying the meeting already closed,
 *   which is the single most common outcome of a real producer's end, and the caller depends on
 *   being able to tell it apart from a genuine refusal.
 */
jest.mock('../../../config/env', () => ({
  env: {
    zoomAccountId: 'acct-1',
    zoomClientId: 'client-1',
    zoomClientSecret: 'secret-1',
    zoomHostEmail: 'classes@colaberry.com',
  },
}));
jest.mock('../zoomApiClient', () => ({
  __esModule: true,
  ZOOM_API_BASE: 'https://api.zoom.us/v2',
  getZoomAccessToken: jest.fn(async () => 'token-abc'),
  zoomFetchWithTimeout: jest.fn(),
}));

import {
  classifyLivestreamFailure,
  configureLivestream,
  scrubSecret,
  setLivestreamStatus,
  ZoomLivestreamError,
  LIVESTREAM_MAX_ATTEMPTS,
} from '../zoomLivestream';

const KEY = 'cf-stream-key-7f3a9b2e4d';
const DEST = {
  streamUrl: 'rtmps://live.cloudflare.com:443/live/',
  streamKey: KEY,
  pageUrl: 'https://enterprise.colaberry.ai/portal/live/s-1',
};

const ok = (status = 204) => ({ ok: status < 400, status, text: async () => '' }) as unknown as Response;
const fail = (status: number, body = '') =>
  ({ ok: false, status, text: async () => body }) as unknown as Response;

let logged: string[] = [];
const sleepImpl = jest.fn(async () => {});

beforeEach(() => {
  jest.clearAllMocks();
  logged = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(String(args[0])); });
  }
});

afterEach(() => jest.restoreAllMocks());

describe('classifyLivestreamFailure', () => {
  it.each([
    [408, null, 'TimeoutError', true],
    [429, null, 'RateLimitError', true],
    [500, null, 'UpstreamUnavailable', true],
    [503, null, 'UpstreamUnavailable', true],
    [401, null, 'AuthError', false],
    [403, 4711, 'ScopeMissing', false],
    [403, 124, 'AuthError', false],
    [404, 3001, 'MeetingNotFound', false],
    [400, 3000, 'MeetingNotStarted', false],
    [400, 300, 'ValidationError', false],
    [418, null, 'ContractViolation', false],
  ])('%i with code %s is %s (retryable %s)', (status, code, error_class, retryable) => {
    expect(classifyLivestreamFailure(status as number, code as number | null))
      .toEqual({ error_class, retryable });
  });

  it('separates a missing scope from a bad token, because only one of them is fixable by Ali', () => {
    expect(classifyLivestreamFailure(403, 4711).error_class).toBe('ScopeMissing');
    expect(classifyLivestreamFailure(401, null).error_class).toBe('AuthError');
  });
});

describe('scrubSecret', () => {
  it('removes every occurrence of the key', () => {
    expect(scrubSecret(`a ${KEY} b ${KEY}`, KEY)).toBe('a <redacted> b <redacted>');
  });

  it('leaves text alone when the secret is absent', () => {
    expect(scrubSecret('nothing to see', KEY)).toBe('nothing to see');
  });

  it('ignores a secret too short to redact safely, rather than gutting the message', () => {
    // Redacting "a" would replace most of the string and destroy the diagnostic.
    expect(scrubSecret('a message about a thing', 'a')).toBe('a message about a thing');
    expect(scrubSecret('short', '')).toBe('short');
  });
});

describe('configureLivestream', () => {
  it('PATCHes the destination and reports success', async () => {
    const fetchImpl = jest.fn(async () => ok(204));
    await configureLivestream('85633791361', DEST, { fetchImpl: fetchImpl as never, sleepImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.zoom.us/v2/meetings/85633791361/livestream');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({
      stream_url: DEST.streamUrl,
      stream_key: KEY,
      page_url: DEST.pageUrl,
    });
  });

  it('NEVER writes the stream key into a log line', async () => {
    const fetchImpl = jest.fn(async () => ok(204));
    await configureLivestream('85633791361', DEST, { fetchImpl: fetchImpl as never, sleepImpl });

    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toContain(KEY);
    expect(logged.join('\n')).toContain('stream_key_present');
  });

  it('scrubs the key out of an upstream error body before it becomes an Error', async () => {
    // Zoom echoing the request back in a 400 is exactly how a secret escapes into logs.
    const fetchImpl = jest.fn(async () => fail(400, JSON.stringify({ code: 300, message: `bad stream_key ${KEY}` })));

    let caught: ZoomLivestreamError | null = null;
    try {
      await configureLivestream('85633791361', DEST, { fetchImpl: fetchImpl as never, sleepImpl });
    } catch (err) {
      caught = err as ZoomLivestreamError;
    }

    expect(caught).toBeInstanceOf(ZoomLivestreamError);
    expect(caught!.error_class).toBe('ValidationError');
    expect(caught!.message).not.toContain(KEY);
    expect(caught!.message).toContain('<redacted>');
    expect(logged.join('\n')).not.toContain(KEY);
  });

  it('rejects a non-numeric meeting id without calling Zoom', async () => {
    const fetchImpl = jest.fn(async () => ok(204));
    await expect(configureLivestream('ali-personal-room', DEST, { fetchImpl: fetchImpl as never, sleepImpl }))
      .rejects.toMatchObject({ error_class: 'ValidationError', message: 'meeting_id_must_be_numeric' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects an incomplete destination rather than configuring rtmps://undefined', async () => {
    const fetchImpl = jest.fn(async () => ok(204));
    await expect(configureLivestream('85633791361', { ...DEST, streamKey: '' }, { fetchImpl: fetchImpl as never, sleepImpl }))
      .rejects.toMatchObject({ error_class: 'ValidationError', message: 'destination_incomplete' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('setLivestreamStatus', () => {
  it('starts the push', async () => {
    const fetchImpl = jest.fn(async () => ok(204));
    await setLivestreamStatus('85633791361', 'start', { fetchImpl: fetchImpl as never, sleepImpl });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.zoom.us/v2/meetings/85633791361/livestream/status');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'start' });
  });

  it('retries a 429 and succeeds, within the cap', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(fail(429, JSON.stringify({ code: 429 })))
      .mockResolvedValueOnce(ok(204));

    await setLivestreamStatus('85633791361', 'start', { fetchImpl: fetchImpl as never, sleepImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledTimes(1);
  });

  it('stops after the cap rather than retrying forever', async () => {
    const fetchImpl = jest.fn(async () => fail(503));
    await expect(setLivestreamStatus('85633791361', 'start', { fetchImpl: fetchImpl as never, sleepImpl }))
      .rejects.toMatchObject({ error_class: 'UpstreamUnavailable', retryable: true });
    expect(fetchImpl).toHaveBeenCalledTimes(LIVESTREAM_MAX_ATTEMPTS);
  });

  it('does NOT retry a missing scope', async () => {
    const fetchImpl = jest.fn(async () => fail(403, JSON.stringify({ code: 4711, message: 'Invalid access token' })));
    await expect(setLivestreamStatus('85633791361', 'start', { fetchImpl: fetchImpl as never, sleepImpl }))
      .rejects.toMatchObject({ error_class: 'ScopeMissing' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();
  });

  it('surfaces "meeting has not started" as its own class on stop, not as a generic 400', async () => {
    const fetchImpl = jest.fn(async () => fail(400, JSON.stringify({ code: 3000, message: 'Meeting has not started' })));
    await expect(setLivestreamStatus('85633791361', 'stop', { fetchImpl: fetchImpl as never, sleepImpl }))
      .rejects.toMatchObject({ error_class: 'MeetingNotStarted', zoomCode: 3000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('classifies an aborted request as a timeout and retries it', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const fetchImpl = jest.fn()
      .mockRejectedValueOnce(abort)
      .mockResolvedValueOnce(ok(204));

    await setLivestreamStatus('85633791361', 'stop', { fetchImpl: fetchImpl as never, sleepImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('treats a body that is not JSON as having no Zoom code', async () => {
    const fetchImpl = jest.fn(async () => fail(400, '<html>gateway</html>'));
    await expect(setLivestreamStatus('85633791361', 'start', { fetchImpl: fetchImpl as never, sleepImpl }))
      .rejects.toMatchObject({ error_class: 'ValidationError', zoomCode: null });
  });
});
