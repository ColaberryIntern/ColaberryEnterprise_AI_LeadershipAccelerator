/** EP1.2 getPortalStatus: any failure or odd answer reads as "not enabled", so /ai-project keeps today's page. */
const mockGet = jest.fn();
jest.mock('../../utils/portalApi', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a) } }));

// eslint-disable-next-line import/first
import { getPortalStatus } from '../clientPortalApi';

afterEach(() => mockGet.mockReset());

describe('EP1.2 getPortalStatus', () => {
  it('enabled only when the server says exactly true', async () => {
    mockGet.mockResolvedValueOnce({ data: { enabled: true, role: 'contributor', company: 'Northline Glass' } });
    expect(await getPortalStatus()).toEqual({ enabled: true, role: 'contributor', company: 'Northline Glass' });
    // EP1.5: a missing or unknown role is treated as the least access (viewer).
    mockGet.mockResolvedValueOnce({ data: { enabled: true } });
    expect(await getPortalStatus()).toEqual({ enabled: true, role: 'viewer', company: null });
    mockGet.mockResolvedValueOnce({ data: { enabled: true, role: 'owner' } });
    expect(await getPortalStatus()).toEqual({ enabled: true, role: 'viewer', company: null });
    for (const data of [{ enabled: false }, { enabled: 'true' }, {}, null]) {
      mockGet.mockResolvedValueOnce({ data });
      expect(await getPortalStatus()).toEqual({ enabled: false });
    }
    expect(mockGet).toHaveBeenCalledWith('/api/portal/client/portal-status');
  });

  it('a network or server error falls back to not enabled (today\'s page)', async () => {
    mockGet.mockRejectedValueOnce(new Error('Network Error'));
    expect(await getPortalStatus()).toEqual({ enabled: false });
  });
});
