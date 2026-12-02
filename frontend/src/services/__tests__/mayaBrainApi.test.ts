// Mocks created inside the factory and read back afterwards, matching
// `explorerGrowthApi.test.ts`: CRA's jest hoists `jest.mock` above every `const`, so a
// factory closing over one hits the temporal dead zone.
jest.mock('../../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

import api from '../../utils/api';
import { getBrainControl, saveBrainRules, listBrainItems } from '../mayaBrainApi';
import type { MayaBrainRules } from '../mayaBrainApi';

const mockGet = api.get as unknown as jest.Mock;
const mockPut = api.put as unknown as jest.Mock;

const BRAND = '10ebfb01-dc51-450d-bbef-a2c10e42efa8';
const BRAIN = '/api/admin/maya-brain';

const RULES: MayaBrainRules = {
  explorerVoice: 'plain',
  neverSay: [],
  rotation: [],
  brainPickMinHours: 72,
  weekAhead: true,
  // Required, and typed as the literal `true`: the Open House hold is not an
  // operator-tunable rule, so the type refuses a fixture that switches it off.
  openHouseHold: true,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockResolvedValue({ data: {} });
  mockPut.mockResolvedValue({ data: { rules: RULES, brand_id: null } });
});

/**
 * THE BUG THIS FILE EXISTS FOR.
 *
 * `./queryParams`'s `params()` returns a query STRING. Axios 1.13's `params` option takes
 * an object and throws "target must be an object" on a non-empty string, before the
 * request is made. These three calls passed the string to that option, so every branded
 * read threw and the Brain tab rendered "The brain could not be read."
 *
 * It survived 8 days because the string is EMPTY when no brand is given, and an empty
 * string is falsy, so the un-branded path (Explorer Growth's own page) worked perfectly.
 * A test that only ever called these without a brand would still pass today.
 *
 * So every assertion here uses a brand, and asserts the URL rather than the options bag.
 */
describe('the brand reaches the server in the URL, not in an options bag', () => {
  it('puts brand_id in the control URL', async () => {
    await getBrainControl(BRAND);
    expect(mockGet).toHaveBeenCalledWith(`${BRAIN}/control?brand_id=${BRAND}`);
  });

  it('passes NO second argument, because a query string in axios params throws', async () => {
    await getBrainControl(BRAND);
    // The regression is precisely a second argument of `{ params: '<string>' }`.
    expect(mockGet.mock.calls[0]).toHaveLength(1);
  });

  it('reads the shared set with a bare URL when no brand is given', async () => {
    await getBrainControl();
    expect(mockGet).toHaveBeenCalledWith(`${BRAIN}/control`);
  });

  it('reads the shared set when given an explicit null', async () => {
    await getBrainControl(null);
    expect(mockGet).toHaveBeenCalledWith(`${BRAIN}/control`);
  });

  it('writes one brand through the URL and keeps the rules as the BODY', async () => {
    await saveBrainRules(RULES, BRAND);
    expect(mockPut).toHaveBeenCalledWith(`${BRAIN}/rules?brand_id=${BRAND}`, RULES);
    // The rules must stay the body. Folding them into the query would send Maya's whole
    // voice as a URL and blow the request line.
    expect(mockPut.mock.calls[0][1]).toEqual(RULES);
    expect(mockPut.mock.calls[0]).toHaveLength(2);
  });

  it('writes the shared set with a bare URL', async () => {
    await saveBrainRules(RULES, null);
    expect(mockPut).toHaveBeenCalledWith(`${BRAIN}/rules`, RULES);
  });

  it('filters the item list through the URL', async () => {
    mockGet.mockResolvedValue({ data: { items: [] } });
    await listBrainItems({ kind: 'ai_fact', status: 'draft' });
    expect(mockGet).toHaveBeenCalledWith(`${BRAIN}/items?kind=ai_fact&status=draft`);
  });

  it('asks for every item with a bare URL when nothing is filtered', async () => {
    mockGet.mockResolvedValue({ data: { items: [] } });
    await listBrainItems();
    expect(mockGet).toHaveBeenCalledWith(`${BRAIN}/items`);
  });
});

describe('the server would reject what the old shape produced', () => {
  // BrandQuery on the server is `.strict()`, so a stray key is a 400 rather than a
  // silently ignored filter. That is the right server behaviour and the reason the
  // client must send exactly one well-formed key.
  it('sends brand_id, spelled exactly as the server schema names it', async () => {
    await getBrainControl(BRAND);
    const url = mockGet.mock.calls[0][0] as string;
    expect(url).toContain('?brand_id=');
    expect(url).not.toContain('brandId');
    expect(url.split('?')[1]).toBe(`brand_id=${BRAND}`);
  });
});
