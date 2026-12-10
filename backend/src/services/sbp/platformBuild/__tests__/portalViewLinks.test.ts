/**
 * EI2 (CC-20261205-sch1): platformBuildForPortal({ links: false }) answers the same state with NO signed link minted, for
 * the read-only GET /api/board/e-intake/:id/links. The default still mints (the portal and the on-click POST).
 */
jest.mock('../../../../config/env', () => ({ env: { jwtSecret: 'test-secret' } }));
const mockSummary = jest.fn();
const mockRun = jest.fn();
const mockMint = jest.fn(() => 'TOKEN');
jest.mock('../artifactStore', () => ({ activeArtifactSummary: (...a: unknown[]) => mockSummary(...a) }));
jest.mock('../runStore', () => ({ latestRunForProject: (...a: unknown[]) => mockRun(...a) }));
jest.mock('../viewToken', () => ({ mintViewToken: (...a: unknown[]) => (mockMint as any)(...a), VIEW_TOKEN_TTL_SECONDS: 3600 }));

import { platformBuildForPortal } from '../portalView';

const READY = { command_center: { version: 2, built_at: '2026-12-08T15:00:00Z' }, demo: { version: 1 } };
beforeEach(() => {
  jest.clearAllMocks();
  mockSummary.mockResolvedValue(READY);
  mockRun.mockResolvedValue({ status: 'succeeded' });
});

describe('platformBuildForPortal links option', () => {
  it('default: mints the view token and returns the links', async () => {
    const v = await platformBuildForPortal('p-1');
    expect(mockMint).toHaveBeenCalledTimes(1);
    expect(v).toMatchObject({ state: 'ready', command_center_url: '/api/platform-view/TOKEN/', demo_url: '/api/platform-view/TOKEN/demo/' });
    expect(v?.link_expires_at).not.toBeNull();
  });
  it('links:false: the same state, nothing minted, no link, no expiry', async () => {
    const v = await platformBuildForPortal('p-1', { links: false });
    expect(mockMint).not.toHaveBeenCalled();
    expect(v).toMatchObject({ state: 'ready', command_center_url: null, demo_url: null, link_expires_at: null, command_center_version: 2 });
  });
  it('links:false while building still says building', async () => {
    mockSummary.mockResolvedValue({ command_center: null, demo: null });
    mockRun.mockResolvedValue({ status: 'building' });
    expect(await platformBuildForPortal('p-1', { links: false })).toMatchObject({ state: 'building', command_center_url: null });
  });
});
