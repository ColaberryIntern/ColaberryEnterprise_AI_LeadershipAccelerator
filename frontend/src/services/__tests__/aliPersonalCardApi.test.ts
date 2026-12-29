/**
 * SC6.5: the personalized card page's test mocks this module, so its paths, bodies and token rule are pinned here.
 */
const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../../utils/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a), post: (...a: unknown[]) => mockPost(...a) } }));

import { fetchPersonalCard, isCardToken, setSharing } from '../aliPersonalCardApi';

const TOKEN = 'P'.repeat(22);
beforeEach(() => { mockGet.mockReset(); mockPost.mockReset(); });

describe('aliPersonalCardApi', () => {
  it('reads the card quietly by its token', async () => {
    mockGet.mockResolvedValue({ data: { card: {}, share: true } });
    await fetchPersonalCard(TOKEN);
    expect(mockGet).toHaveBeenCalledWith(`/api/ali/p/${TOKEN}`, { quiet: true });
  });

  it('sets the switch at .../sharing and returns what the server stored', async () => {
    mockPost.mockResolvedValue({ data: { share: false } });
    expect(await setSharing(TOKEN, false)).toBe(false);
    expect(mockPost).toHaveBeenCalledWith(`/api/ali/p/${TOKEN}/sharing`, { share: false }, { quiet: true });
  });

  it('a card token is exactly 22 base64url characters', () => {
    expect(isCardToken(TOKEN)).toBe(true);
    expect(isCardToken('a-b_C'.repeat(4) + 'zz')).toBe(true);
    for (const t of [undefined, '', 'P'.repeat(21), 'P'.repeat(23), `${'P'.repeat(21)}/`, `${'P'.repeat(21)}.`]) expect(isCardToken(t)).toBe(false);
  });
});
