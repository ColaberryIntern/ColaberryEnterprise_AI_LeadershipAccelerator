/**
 * `deleteLiveInput` — the compensating action for a mint whose database row never landed.
 *
 * It exists because minting an input per occurrence (10540856427) creates a billable network
 * resource BEFORE the row that owns it. The cases that matter are the two that make it safe to
 * call at all:
 *
 *   404 IS SUCCESS. The goal is "this input does not exist". An input that was never created,
 *   or was already cleaned up, satisfies that - and treating it as an error would mean the
 *   compensating action itself needed one.
 *
 *   IT DOES NOT GO THROUGH callApi. Cloudflare answers a delete with `result: null`, which
 *   callApi correctly rejects as malformed because for every other call it is. These tests pin
 *   that a null-result delete still succeeds, so nobody "simplifies" it back onto callApi.
 */
import { deleteLiveInput, CloudflareStreamError } from '../cloudflareStreamProvider';

const UID = 'ed843de347601f51d2ae57374a645b8a';

const config = {
  accountId: 'acct-1',
  apiToken: 'token-1',
  signingKeyId: 'key-1',
  signingKeyPem: 'pem',
} as never;

const res = (status: number, body = '') => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => (body ? JSON.parse(body) : null),
  text: async () => body,
}) as unknown as Response;

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('deleteLiveInput', () => {
  it('DELETEs the input at the account-scoped path', async () => {
    const fetchImpl = jest.fn(async () => res(200, '{"success":true,"result":null}'));

    await deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/acct-1/stream/live_inputs/${UID}`);
    expect(init.method).toBe('DELETE');
  });

  it('succeeds on a null result, which is what Cloudflare actually returns here', async () => {
    const fetchImpl = jest.fn(async () => res(200, '{"success":true,"result":null}'));
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config })).resolves.toBeUndefined();
  });

  it('succeeds on an empty body', async () => {
    const fetchImpl = jest.fn(async () => res(204));
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config })).resolves.toBeUndefined();
  });

  it('treats 404 as success, because the desired end state is already true', async () => {
    const fetchImpl = jest.fn(async () => res(404, '{"success":false}'));
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config })).resolves.toBeUndefined();
  });

  it('classifies a 403 as Unauthorized and throws', async () => {
    const fetchImpl = jest.fn(async () => res(403));
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config }))
      .rejects.toBeInstanceOf(CloudflareStreamError);
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config }))
      .rejects.toMatchObject({ error_class: 'Unauthorized' });
  });

  it('classifies a 429 as RateLimited', async () => {
    const fetchImpl = jest.fn(async () => res(429));
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config }))
      .rejects.toMatchObject({ error_class: 'RateLimited' });
  });

  it('classifies a timeout as Timeout', async () => {
    const fetchImpl = jest.fn(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    });
    await expect(deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config }))
      .rejects.toMatchObject({ error_class: 'Timeout' });
  });

  it('refuses a uid that is not a Cloudflare uid, without calling out', async () => {
    const fetchImpl = jest.fn(async () => res(200, '{"success":true,"result":null}'));
    await expect(deleteLiveInput('../../videos', { fetchImpl: fetchImpl as never, config })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never puts the api token in a log line', async () => {
    const lines: string[] = [];
    (console.log as jest.Mock).mockImplementation((l?: unknown) => { lines.push(String(l)); });
    const fetchImpl = jest.fn(async () => res(200, '{"success":true,"result":null}'));

    await deleteLiveInput(UID, { fetchImpl: fetchImpl as never, config });
    expect(lines.join('\n')).not.toContain('token-1');
  });
});
