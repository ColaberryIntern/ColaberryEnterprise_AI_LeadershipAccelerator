/**
 * govPlatformCapture — resolves a gov delivery project's monitored student project, mints a fresh platform-view via
 * platformBuildForPortal, and screenshots STORY-000 (Command Center) + STORY-900 (Connected Demo) into
 * gov_build_artifacts through captureStoryFromUrl. ContractTrack, portalView and the capture layer are mocked, so this
 * is pure routing/resolution logic with no Playwright, DB or env dependency.
 */
const trackFindOne = jest.fn();
const platformBuildForPortal = jest.fn();
const captureStoryFromUrl = jest.fn();
const isAllowedDemoUrl = jest.fn();

jest.mock('../../../config/env', () => ({ env: { publicAppUrl: 'https://enterprise.colaberry.ai' } }));
jest.mock('../../../models/ContractTrack', () => ({ __esModule: true, default: { findOne: (...a: any[]) => trackFindOne(...a) } }));
jest.mock('../../sbp/platformBuild/portalView', () => ({ __esModule: true, platformBuildForPortal: (...a: any[]) => platformBuildForPortal(...a) }));
jest.mock('../proposal/captureStoryArtifact', () => ({
  __esModule: true,
  captureStoryFromUrl: (...a: any[]) => captureStoryFromUrl(...a),
  isAllowedDemoUrl: (...a: any[]) => isAllowedDemoUrl(...a),
}));

import { capturePlatformViewArtifacts, PLATFORM_VIEW_COMMIT } from '../govPlatformCapture';

const DELIVERY = 'cdf935a8-3ef6-46dc-8a00-603f756d44e5';
const STUDENT = 'aaa8c980-60e9-4839-9abe-fe1fee856cf3';

beforeEach(() => {
  jest.clearAllMocks();
  isAllowedDemoUrl.mockReturnValue(true);
  captureStoryFromUrl.mockResolvedValue({ status: 'captured', artifactId: 'x' });
});

it('returns no_build_track and captures nothing when there is no solution_build track', async () => {
  trackFindOne.mockResolvedValue(null);
  const r = await capturePlatformViewArtifacts(DELIVERY);
  expect(r.reason).toBe('no_build_track');
  expect(platformBuildForPortal).not.toHaveBeenCalled();
  expect(captureStoryFromUrl).not.toHaveBeenCalled();
});

it('returns not_ready (and never captures) when the platform build is still building', async () => {
  trackFindOne.mockResolvedValue({ solution_student_project_id: STUDENT });
  platformBuildForPortal.mockResolvedValue({ state: 'building', command_center_url: null, demo_url: null });
  const r = await capturePlatformViewArtifacts(DELIVERY);
  expect(r.reason).toBe('not_ready');
  expect(r.state).toBe('building');
  expect(captureStoryFromUrl).not.toHaveBeenCalled();
});

it('captures CC (STORY-000) and demo (STORY-900) at absolute URLs when the build is ready', async () => {
  trackFindOne.mockResolvedValue({ solution_student_project_id: STUDENT });
  platformBuildForPortal.mockResolvedValue({
    state: 'ready',
    command_center_url: '/api/platform-view/tok/',
    demo_url: '/api/platform-view/tok/demo/',
  });
  const r = await capturePlatformViewArtifacts(DELIVERY);

  expect(r.reason).toBeNull();
  expect(r.studentProjectId).toBe(STUDENT);
  expect(captureStoryFromUrl).toHaveBeenCalledWith(DELIVERY, 'STORY-000', 'https://enterprise.colaberry.ai/api/platform-view/tok/', PLATFORM_VIEW_COMMIT, { force: true });
  expect(captureStoryFromUrl).toHaveBeenCalledWith(DELIVERY, 'STORY-900', 'https://enterprise.colaberry.ai/api/platform-view/tok/demo/', PLATFORM_VIEW_COMMIT, { force: true });
  expect(r.commandCenter.status).toBe('captured');
  expect(r.demo.status).toBe('captured');
});

it('skips a page whose host is not allowlisted (no capture call for it)', async () => {
  trackFindOne.mockResolvedValue({ solution_student_project_id: STUDENT });
  platformBuildForPortal.mockResolvedValue({ state: 'ready', command_center_url: '/cc/', demo_url: '/cc/demo/' });
  isAllowedDemoUrl.mockReturnValue(false);
  const r = await capturePlatformViewArtifacts(DELIVERY);
  expect(captureStoryFromUrl).not.toHaveBeenCalled();
  expect(r.commandCenter.status).toBe('no_url');
  expect(r.demo.status).toBe('no_url');
});

it('handles a build that produced a Command Center but no demo', async () => {
  trackFindOne.mockResolvedValue({ solution_student_project_id: STUDENT });
  platformBuildForPortal.mockResolvedValue({ state: 'ready', command_center_url: '/api/platform-view/tok/', demo_url: null });
  const r = await capturePlatformViewArtifacts(DELIVERY);
  expect(captureStoryFromUrl).toHaveBeenCalledTimes(1);
  expect(captureStoryFromUrl).toHaveBeenCalledWith(DELIVERY, 'STORY-000', expect.stringContaining('/api/platform-view/tok/'), PLATFORM_VIEW_COMMIT, { force: true });
  expect(r.demo.status).toBe('no_url');
  expect(r.demo.url).toBeNull();
});
