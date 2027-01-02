import { createHash } from 'crypto';
import { FLYER_TOKEN_BYTES, flyerJobUrl, hashFlyerToken, isFlyerToken, mintFlyerToken } from '../flyerToken';
import { createFlyerJob, jobForToken } from '../flyerJobService';
import { fakeSource, memoryFlyerStore } from './memoryFlyerStore';

/** FJ1 job link: the token's shape, its hash (the only thing stored) and the lookup the public routes run. */
const NO_PICKUP = { name: null, store: null, address: null, order_ref: null, notes: null };

describe('mintFlyerToken', () => {
  it('is 32 random bytes as 43 base64url characters, different every time', () => {
    const a = mintFlyerToken();
    const b = mintFlyerToken();
    expect(FLYER_TOKEN_BYTES).toBe(32);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(a).not.toBe(b);
  });

  it('encodes exactly the bytes it was given', () => {
    const t = mintFlyerToken(() => Buffer.alloc(32, 0xff));
    expect(t).toBe('_'.repeat(42) + '8');
  });
});

describe('isFlyerToken', () => {
  it.each([
    ['a real token', mintFlyerToken(), true],
    ['42 characters', 'a'.repeat(42), false],
    ['44 characters', 'a'.repeat(44), false],
    ['a padded token', `${'a'.repeat(42)}=`, false],
    ['a path trick', `${'a'.repeat(40)}/..`, false],
    ['not a string', 42, false],
    ['empty', '', false],
  ])('%s -> %s', (_l, raw, ok) => {
    expect(isFlyerToken(raw)).toBe(ok);
  });
});

describe('hashFlyerToken', () => {
  it('is the SHA-256 hex of the token, stable across calls', () => {
    const t = mintFlyerToken();
    expect(hashFlyerToken(t)).toBe(createHash('sha256').update(t).digest('hex'));
    expect(hashFlyerToken(t)).toBe(hashFlyerToken(t));
    expect(hashFlyerToken(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('builds the link on the public site, without a doubled slash', () => {
    expect(flyerJobUrl('tok', 'https://example.test/')).toBe('https://example.test/flyer/tok');
  });
});

describe('jobForToken', () => {
  async function world() {
    const mem = memoryFlyerStore([fakeSource(1), fakeSource(2)]);
    const token = mintFlyerToken();
    const out = await createFlyerJob({ name: 'Test job', source_ids: [fakeSource(1).id], pickup: NO_PICKUP }, null,
      { store: mem.store, mintToken: () => token, baseUrl: 'https://example.test' });
    return { mem, token, out };
  }

  it('finds the job by the hash of its token; the link carries the token itself', async () => {
    const { mem, token, out } = await world();
    expect(out.link).toBe(`https://example.test/flyer/${token}`);
    expect((await jobForToken(token, { store: mem.store }))?.id).toBe(out.job.id);
    // A second lookup with the same token answers the same job (no state changes on read).
    expect((await jobForToken(token, { store: mem.store }))?.id).toBe(out.job.id);
  });

  it('answers null for an unknown token, and never reads the store for a malformed one', async () => {
    const { mem } = await world();
    const spy = jest.spyOn(mem.store, 'findJobByTokenHash');
    expect(await jobForToken(mintFlyerToken(), { store: mem.store })).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await jobForToken('short', { store: mem.store })).toBeNull();
    expect(await jobForToken(undefined, { store: mem.store })).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
