/**
 * 10540856427 — a Cloudflare live input per occurrence.
 *
 * Kept apart from broadcastInputBinding.test.ts on purpose: that file tests a PURE function and
 * mocks nothing, which is most of its value. This one needs the provider doubled, and mixing the
 * two would quietly make the pure tests depend on a mock.
 *
 * What matters here:
 *
 *   A MINT THAT HAPPENS TWICE COSTS MONEY. An orphaned live input is billable and its
 *   recordings cannot be attributed to any class, which is one of the things per-occurrence
 *   inputs exist to fix. So the idempotency key must be the occurrence key, every time.
 *
 *   A FAILED MINT MUST REFUSE, NOT GUESS. Falling back to the shared input when the operator
 *   asked for isolation would bind two classes to one input and look like it worked.
 *
 *   THE UPSTREAM MESSAGE MUST NOT TRAVEL. The provider's own comment says its message can carry
 *   account detail and reaches a producer's screen; a refusal here becomes a log line.
 */
const mockCreate = jest.fn();
jest.mock('../providers/cloudflareStreamProvider', () => ({
  createLiveInput: (...a: unknown[]) => mockCreate(...a),
}));

import {
  planLiveInput,
  provisionLiveInput,
  inputDisplayName,
} from '../broadcastInputBinding';

const UID = 'ed843de347601f51d2ae57374a645b8a';
const MINTED = '9f1c2b7e4a6d58301fe2cb94d7a0b365';
const KEY = 'live_session:824f12eb-2a63-4b67-a872-f3d175b550e2:2026-12-07T00:30';

const sharedEnv = { CLOUDFLARE_STREAM_LIVE_INPUT_UID: UID } as NodeJS.ProcessEnv;
const perOccurrenceEnv = {
  BROADCAST_INPUT_STRATEGY: 'per_occurrence',
  CLOUDFLARE_STREAM_LIVE_INPUT_UID: UID,
} as NodeJS.ProcessEnv;

const minted = {
  uid: MINTED,
  rtmpsUrl: 'rtmps://live.cloudflare.com:443/live/',
  rtmpsStreamKey: 'minted-key',
  requireSignedURLs: true,
  status: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCreate.mockResolvedValue(minted);
});

describe('planLiveInput', () => {
  it('uses the shared input by default, with no network call', () => {
    expect(planLiveInput(sharedEnv)).toEqual({
      kind: 'use', provider: 'cloudflare', providerSessionId: UID, strategy: 'shared',
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('plans a mint for per_occurrence, which is a third state and not a refusal', () => {
    // Collapsing "no uid yet, and that is fine" into "cannot proceed" is how per_occurrence
    // stayed reported as strategy_not_implemented for as long as it did.
    expect(planLiveInput(perOccurrenceEnv)).toEqual({
      kind: 'mint', provider: 'cloudflare', strategy: 'per_occurrence',
    });
  });

  it('still refuses per_series, which is named and not built', () => {
    expect(planLiveInput({ BROADCAST_INPUT_STRATEGY: 'per_series' } as NodeJS.ProcessEnv))
      .toEqual({ kind: 'refuse', reason: 'strategy_not_implemented', detail: 'per_series' });
  });

  it('refuses an unknown strategy instead of guessing', () => {
    expect(planLiveInput({ BROADCAST_INPUT_STRATEGY: 'whatever' } as NodeJS.ProcessEnv))
      .toMatchObject({ kind: 'refuse', reason: 'unknown_strategy', detail: 'whatever' });
  });

  it('carries the shared resolver refusals through unchanged', () => {
    expect(planLiveInput({} as NodeJS.ProcessEnv))
      .toEqual({ kind: 'refuse', reason: 'no_input_configured' });
    expect(planLiveInput({ CLOUDFLARE_STREAM_LIVE_INPUT_UID: 'nope' } as NodeJS.ProcessEnv))
      .toEqual({ kind: 'refuse', reason: 'malformed_input_uid' });
  });

  it('does NOT need a shared uid configured when the strategy mints its own', () => {
    // An operator switching to per_occurrence should not also have to keep a stale shared uid.
    expect(planLiveInput({ BROADCAST_INPUT_STRATEGY: 'per_occurrence' } as NodeJS.ProcessEnv))
      .toMatchObject({ kind: 'mint' });
  });
});

describe('provisionLiveInput', () => {
  it('returns the shared input without minting anything', async () => {
    const r = await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: sharedEnv });
    expect(r).toEqual({
      bound: true, provider: 'cloudflare', providerSessionId: UID, strategy: 'shared',
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('mints an input and keys it on the occurrence key', async () => {
    const r = await provisionLiveInput({
      occurrenceKey: KEY, title: 'Week 3 Build Day', env: perOccurrenceEnv, correlationId: 'trace-9',
    });

    expect(r).toEqual({
      bound: true, provider: 'cloudflare', providerSessionId: MINTED, strategy: 'per_occurrence',
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    const [req, opts] = mockCreate.mock.calls[0] as [{ name: string; idempotencyKey: string }, { correlationId?: string }];
    expect(req.idempotencyKey).toBe(KEY);
    expect(req.name).toContain(KEY);
    expect(req.name).toContain('Week 3 Build Day');
    expect(opts.correlationId).toBe('trace-9');
  });

  it('is keyed identically on a second call, so a retry cannot mint twice', async () => {
    await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: perOccurrenceEnv });
    await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: perOccurrenceEnv });

    const keys = mockCreate.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toEqual([KEY, KEY]);
  });

  it('refuses rather than falling back to the shared input when the mint fails', async () => {
    // Falling back would bind two classes to one input and look like it worked.
    mockCreate.mockRejectedValue(Object.assign(new Error('refused'), { error_class: 'Unauthorized' }));

    const r = await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: perOccurrenceEnv });
    expect(r).toEqual({ bound: false, reason: 'mint_failed', detail: 'Unauthorized' });
  });

  it('carries the upstream CLASS and never the upstream message', async () => {
    mockCreate.mockRejectedValue(
      Object.assign(new Error('account 7f3a is over its live input quota'), { error_class: 'RateLimited' }),
    );

    const r = await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: perOccurrenceEnv });
    expect(JSON.stringify(r)).not.toContain('account 7f3a');
    expect(r).toMatchObject({ reason: 'mint_failed', detail: 'RateLimited' });
  });

  it('falls back to the error name when the provider threw something unclassified', async () => {
    mockCreate.mockRejectedValue(new TypeError('undefined is not a function'));
    const r = await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: perOccurrenceEnv });
    expect(r).toMatchObject({ reason: 'mint_failed', detail: 'TypeError' });
  });

  it('never mints on a refusal', async () => {
    const r = await provisionLiveInput({ occurrenceKey: KEY, title: 'Week 3', env: {} as NodeJS.ProcessEnv });
    expect(r).toEqual({ bound: false, reason: 'no_input_configured' });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('inputDisplayName', () => {
  it('keeps the key whole and puts the title first, for a human reading the dashboard', () => {
    expect(inputDisplayName('Week 3 Build Day', KEY)).toBe(`Week 3 Build Day - ${KEY}`);
  });

  it('caps the whole name, so a long title cannot discover a Cloudflare limit at airtime', () => {
    const name = inputDisplayName('x'.repeat(500), KEY);
    expect(name.length).toBeLessThanOrEqual(120);
    // The key identifies WHICH airing, so it survives the trim and the title is what gives way.
    expect(name.endsWith(KEY)).toBe(true);
  });

  it('degrades to the key alone when there is no room for any title', () => {
    const longKey = 'k'.repeat(130);
    expect(inputDisplayName('Week 3', longKey)).toBe(longKey);
  });

  it('does not produce a dangling separator for an empty title', () => {
    // A whitespace-only title is truthy, so `title || 'Untitled'` kept the spaces and then
    // trimmed them to nothing, making the fallback dead. Found by this test, not in review.
    expect(inputDisplayName('   ', KEY)).toBe(`Untitled - ${KEY}`);
    expect(inputDisplayName('', KEY)).toBe(`Untitled - ${KEY}`);
  });

  it('survives a title a JavaScript caller forgot to pass', () => {
    // The same class of bug as the missing expectedVersion: the type says it cannot happen, and
    // the operational callers are not typed.
    expect(inputDisplayName(undefined as unknown as string, KEY)).toBe(`Untitled - ${KEY}`);
  });
});
