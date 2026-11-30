/**
 * captureStoryArtifact — pure helpers (demo-URL allowlist, story→requirement id), demo validation, idempotent
 * capture (skips an already-captured story+commit), and the enqueue no-op for a project with no demo. Playwright,
 * fs and the models are mocked.
 */
const artFindOne = jest.fn();
const artFindByPk = jest.fn();
const artCreate = jest.fn();
const demoFindByPk = jest.fn();
const demoUpsert = jest.fn();
const launchMock = jest.fn();
const gotoMock = jest.fn();
const screenshotMock = jest.fn();
const writeFileMock = jest.fn();

jest.mock('../../../../models/GovBuildArtifact', () => ({ __esModule: true, default: { findOne: (...a: any[]) => artFindOne(...a), findByPk: (...a: any[]) => artFindByPk(...a), create: (...a: any[]) => artCreate(...a) } }));
jest.mock('../../../../models/GovBuildDemo', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => demoFindByPk(...a), upsert: (...a: any[]) => demoUpsert(...a) } }));
jest.mock('../../../../config/upload', () => ({ GOV_BUILD_ARTIFACT_DIR: '/tmp/gov-artifacts' }));
jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('fs/promises', () => ({ __esModule: true, default: { mkdir: (...a: any[]) => Promise.resolve(), writeFile: (...a: any[]) => writeFileMock(...a) }, mkdir: () => Promise.resolve(), writeFile: (...a: any[]) => writeFileMock(...a) }));
jest.mock('playwright', () => ({ chromium: { launch: (...a: any[]) => launchMock(...a) } }));

import { isAllowedDemoUrl, requirementIdsFromStoryId, setGovBuildDemo, captureOneStoryArtifact, captureStoryFromUrl, enqueueStoryArtifactCaptures, GovBuildDemoError } from '../captureStoryArtifact';

beforeEach(() => {
  jest.clearAllMocks();
  writeFileMock.mockResolvedValue(undefined);
  screenshotMock.mockResolvedValue(Buffer.from('PNGDATA'));
  gotoMock.mockResolvedValue(undefined);
  launchMock.mockResolvedValue({ newContext: async () => ({ newPage: async () => ({ goto: gotoMock, screenshot: screenshotMock }) }), close: async () => {} });
});

describe('pure helpers', () => {
  it('isAllowedDemoUrl: https + allowlisted host (and subdomains) only', () => {
    expect(isAllowedDemoUrl('https://saratoga-demo.colaberry.dev/')).toBe(true);
    expect(isAllowedDemoUrl('https://app.refactored.ai/x')).toBe(true);
    expect(isAllowedDemoUrl('http://saratoga-demo.colaberry.dev/')).toBe(false); // not https
    expect(isAllowedDemoUrl('https://evil.com/')).toBe(false); // host not allowed
    expect(isAllowedDemoUrl('not a url')).toBe(false);
  });
  it('requirementIdsFromStoryId strips the STORY- prefix', () => {
    expect(requirementIdsFromStoryId('STORY-REQ-7')).toEqual(['REQ-7']);
    expect(requirementIdsFromStoryId('')).toEqual([]);
  });
});

describe('setGovBuildDemo validation', () => {
  it('rejects a non-https url', async () => {
    await expect(setGovBuildDemo('dp-1', { demoUrl: 'http://x.colaberry.dev' })).rejects.toMatchObject({ reason: 'not_https' });
  });
  it('rejects a host not on the allowlist', async () => {
    await expect(setGovBuildDemo('dp-1', { demoUrl: 'https://evil.com' })).rejects.toMatchObject({ reason: 'host_not_allowed' });
  });
  it('upserts a valid demo url', async () => {
    demoUpsert.mockResolvedValue([{}, true]);
    await setGovBuildDemo('dp-1', { demoUrl: 'https://saratoga-demo.colaberry.dev', identityId: 'a' });
    expect(demoUpsert).toHaveBeenCalledWith(expect.objectContaining({ delivery_project_id: 'dp-1', demo_url: 'https://saratoga-demo.colaberry.dev' }));
  });
});

describe('captureOneStoryArtifact', () => {
  it('is idempotent — an already-captured (story, commit) is skipped without launching the browser', async () => {
    demoFindByPk.mockResolvedValue({ demo_url: 'https://saratoga-demo.colaberry.dev', capture_root: '/', story_capture_paths: {} });
    artFindOne.mockResolvedValue({ id: 'a1', status: 'captured' });
    const r = await captureOneStoryArtifact('dp-1', 'STORY-REQ-1', 'abc123');
    expect(r.status).toBe('skipped');
    expect(launchMock).not.toHaveBeenCalled();
  });
  it('captures fresh: navigates the demo, writes the PNG, and inserts a captured row', async () => {
    artFindOne.mockResolvedValue(null);
    demoFindByPk.mockResolvedValue({ demo_url: 'https://saratoga-demo.colaberry.dev', capture_root: '/dashboard', story_capture_paths: {} });
    artCreate.mockResolvedValue({ id: 'a2' });
    const r = await captureOneStoryArtifact('dp-1', 'STORY-REQ-1', 'abc123');
    expect(r.status).toBe('captured');
    expect(gotoMock).toHaveBeenCalledWith('https://saratoga-demo.colaberry.dev/dashboard', expect.objectContaining({ timeout: expect.any(Number) }));
    expect(writeFileMock).toHaveBeenCalled();
    expect(artCreate).toHaveBeenCalledWith(expect.objectContaining({ story_id: 'STORY-REQ-1', requirement_ids: ['REQ-1'], status: 'captured' }));
  });
  it('skips when the project has no demo configured', async () => {
    artFindOne.mockResolvedValue(null);
    demoFindByPk.mockResolvedValue(null);
    const r = await captureOneStoryArtifact('dp-1', 'STORY-REQ-1', 'abc123');
    expect(r.status).toBe('skipped');
    expect(launchMock).not.toHaveBeenCalled();
  });
});

describe('captureStoryFromUrl (explicit, caller-resolved url — the platform-view path)', () => {
  it('shoots the given url and inserts a captured row, never reading gov_build_demo', async () => {
    artFindOne.mockResolvedValue(null);
    artCreate.mockResolvedValue({ id: 'pv1' });
    const url = 'https://enterprise.colaberry.ai/api/platform-view/tok/';
    const r = await captureStoryFromUrl('dp-1', 'STORY-000', url, 'platform-view', { force: true });
    expect(r.status).toBe('captured');
    expect(demoFindByPk).not.toHaveBeenCalled();         // never touches the durable demo config
    expect(gotoMock).toHaveBeenCalledWith(url, expect.objectContaining({ timeout: expect.any(Number) }));
    expect(artCreate).toHaveBeenCalledWith(expect.objectContaining({ story_id: 'STORY-000', status: 'captured' }));
  });
  it('skips a non-allowlisted / non-https url without launching the browser', async () => {
    artFindOne.mockResolvedValue(null);
    const r = await captureStoryFromUrl('dp-1', 'STORY-900', 'https://evil.com/x', 'platform-view', { force: true });
    expect(r.status).toBe('skipped');
    expect(launchMock).not.toHaveBeenCalled();
  });
  it('is idempotent — an already-captured (story, commit) is skipped without launching', async () => {
    artFindOne.mockResolvedValue({ id: 'pv2', status: 'captured' });
    const r = await captureStoryFromUrl('dp-1', 'STORY-000', 'https://enterprise.colaberry.ai/api/platform-view/tok/', 'platform-view');
    expect(r.status).toBe('skipped');
    expect(launchMock).not.toHaveBeenCalled();
  });
});

describe('enqueueStoryArtifactCaptures', () => {
  it('is a no-op for a project with no demo (safe to call for any verified story)', async () => {
    demoFindByPk.mockResolvedValue(null);
    await enqueueStoryArtifactCaptures('dp-1', [{ storyId: 'STORY-REQ-1', commitSha: 'abc' }]);
    expect(launchMock).not.toHaveBeenCalled();
    expect(artCreate).not.toHaveBeenCalled();
  });

  // M1-T3 (Gov Proposal Studio) confirming test: once the gov demo URL IS set (which M1-T2 does the moment the
  // Command Center goes live), the already-wired enqueue captures each verified story into Build Evidence — no new
  // product code, this just proves the demo-set branch flows all the way to an inserted artifact row.
  it('captures each verified story once a demo IS configured', async () => {
    demoFindByPk.mockResolvedValue({ demo_url: 'https://saratoga-demo.colaberry.dev', capture_root: '/', story_capture_paths: {} });
    artFindOne.mockResolvedValue(null);           // not yet captured
    artCreate.mockResolvedValue({ id: 'a3' });
    await enqueueStoryArtifactCaptures('dp-1', [{ storyId: 'STORY-REQ-7', commitSha: 'def456' }]);
    expect(launchMock).toHaveBeenCalled();
    expect(artCreate).toHaveBeenCalledWith(expect.objectContaining({ story_id: 'STORY-REQ-7', status: 'captured' }));
  });
});
