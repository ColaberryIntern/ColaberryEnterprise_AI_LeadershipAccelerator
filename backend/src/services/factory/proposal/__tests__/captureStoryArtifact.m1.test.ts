/**
 * captureStoryArtifact — M1 (gov → case study) additions: the capture-all-stories loop (T2) and the Command Center
 * capture path (T3). Playwright, fs, and every model are mocked; the allowlist + URL resolution run for real.
 */
const artFindOne = jest.fn();
const artCreate = jest.fn();
const demoFindByPk = jest.fn();
const demoUpsert = jest.fn();
const trackFindOne = jest.fn();
const taskFindAll = jest.fn();
const deliveryFindByPk = jest.fn();
const launchMock = jest.fn();
const gotoMock = jest.fn();
const screenshotMock = jest.fn();
const writeFileMock = jest.fn();
const sqlQueryMock = jest.fn();

jest.mock('../../../../models/GovBuildArtifact', () => ({ __esModule: true, default: { findOne: (...a: any[]) => artFindOne(...a), create: (...a: any[]) => artCreate(...a) } }));
jest.mock('../../../../models/GovBuildDemo', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => demoFindByPk(...a), upsert: (...a: any[]) => demoUpsert(...a) } }));
jest.mock('../../../../models/ContractTrack', () => ({ __esModule: true, default: { findOne: (...a: any[]) => trackFindOne(...a) } }));
jest.mock('../../../../models/StudentTask', () => ({ __esModule: true, default: { findAll: (...a: any[]) => taskFindAll(...a) } }));
jest.mock('../../../../models/DeliveryProject', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => deliveryFindByPk(...a) } }));
jest.mock('../../../../config/upload', () => ({ GOV_BUILD_ARTIFACT_DIR: '/tmp/gov-artifacts' }));
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: any[]) => sqlQueryMock(...a) } }));
jest.mock('fs/promises', () => ({ __esModule: true, default: { mkdir: () => Promise.resolve(), writeFile: (...a: any[]) => writeFileMock(...a) }, mkdir: () => Promise.resolve(), writeFile: (...a: any[]) => writeFileMock(...a) }));
jest.mock('playwright', () => ({ chromium: { launch: (...a: any[]) => launchMock(...a) } }));

import { captureAllStoryArtifacts, setCommandCenterCapturePath, COMMAND_CENTER_STORY_ID } from '../captureStoryArtifact';

beforeEach(() => {
  jest.clearAllMocks();
  writeFileMock.mockResolvedValue(undefined);
  sqlQueryMock.mockResolvedValue(undefined);
  gotoMock.mockResolvedValue(undefined);
  screenshotMock.mockResolvedValue(Buffer.from('PNGDATA'));
  launchMock.mockResolvedValue({ newContext: async () => ({ newPage: async () => ({ goto: gotoMock, screenshot: screenshotMock }) }), close: async () => {} });
});

describe('T2 — captureAllStoryArtifacts', () => {
  it('loops every STORY-* and tallies; one failing capture is counted failed, the others still run', async () => {
    demoFindByPk.mockResolvedValue({ demo_url: 'https://saratoga-demo.colaberry.dev', capture_root: '/', story_capture_paths: {} });
    trackFindOne.mockResolvedValue({ solution_student_project_id: 'sp1' });
    taskFindAll.mockResolvedValue([{ story_id: 'STORY-A' }, { story_id: 'STORY-B' }, { story_id: 'STORY-C' }, { story_id: 'not-a-story' }]);
    artFindOne.mockResolvedValue(null); // nothing captured yet for any story
    artCreate.mockResolvedValue({ id: 'new' });
    // Story B's screenshot throws; A and C succeed. The capture layer records a `failed` row and never throws.
    screenshotMock.mockResolvedValueOnce(Buffer.from('A')).mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(Buffer.from('C'));

    const r = await captureAllStoryArtifacts('dp-1');

    expect(r.captured).toBe(2);
    expect(r.failed).toBe(1);
    expect(r.skipped).toBe(0);
    expect(r.perStory).toHaveLength(3); // the non-STORY task is filtered out
    expect(r.perStory.map((p) => p.storyId)).toEqual(['STORY-A', 'STORY-B', 'STORY-C']);
    expect(r.perStory.find((p) => p.storyId === 'STORY-B')?.status).toBe('failed');
  });

  it('is a clean no-op returning zeros when the project has no demo configured', async () => {
    demoFindByPk.mockResolvedValue(null);
    const r = await captureAllStoryArtifacts('dp-1');
    expect(r).toEqual({ captured: 0, skipped: 0, failed: 0, perStory: [] });
    expect(trackFindOne).not.toHaveBeenCalled();
    expect(launchMock).not.toHaveBeenCalled();
  });
});

describe('T3 — setCommandCenterCapturePath', () => {
  it('writes the absolute Command Center URL for STORY-000 (resolving to the CC root) and preserves other paths', async () => {
    const commandCenterUrl = 'https://x.colaberry.dev/foo/';
    const demoUrl = 'https://x.colaberry.dev/foo/demo/';
    deliveryFindByPk.mockResolvedValue({ project_variables: { command_center_url: commandCenterUrl } });
    demoFindByPk.mockResolvedValue({ demo_url: demoUrl, capture_root: '/', story_capture_paths: { 'STORY-9': '/nine' } });
    demoUpsert.mockResolvedValue([{}, true]);

    const res = await setCommandCenterCapturePath('dp-1');

    expect(res.status).toBe('set');
    const upserted = demoUpsert.mock.calls[0][0];
    expect(upserted.story_capture_paths).toEqual({ 'STORY-9': '/nine', [COMMAND_CENTER_STORY_ID]: commandCenterUrl });
    // The stored value, resolved the way captureUrlFor resolves it (new URL(path, demoUrl)), lands on the CC ROOT.
    const resolved = new URL(upserted.story_capture_paths[COMMAND_CENTER_STORY_ID], demoUrl).toString();
    expect(resolved).toBe(commandCenterUrl);
  });

  it('skips a Command Center whose host is not allowlisted and never touches the allowlist or the demo', async () => {
    deliveryFindByPk.mockResolvedValue({ project_variables: { command_center_url: 'https://evil.com/' } });

    const res = await setCommandCenterCapturePath('dp-1');

    expect(res.status).toBe('host_not_allowlisted');
    expect(demoFindByPk).not.toHaveBeenCalled();
    expect(demoUpsert).not.toHaveBeenCalled();
  });

  it('reports no_command_center when the project has no command_center_url', async () => {
    deliveryFindByPk.mockResolvedValue({ project_variables: {} });
    const res = await setCommandCenterCapturePath('dp-1');
    expect(res.status).toBe('no_command_center');
    expect(demoUpsert).not.toHaveBeenCalled();
  });
});
