/**
 * govPlatformBuild — resolution + gating decisions of the gov platform-build trigger. Models, planStore and the queue
 * are mocked; the resolution logic and the setup-mode write path run for real.
 */
const trackFindOne = jest.fn();
const projectFindByPk = jest.fn();
const getPublishedPlan = jest.fn();
const getIntake = jest.fn();
const saveIntake = jest.fn();
const queuePlatformBuild = jest.fn();

jest.mock('../../../models/ContractTrack', () => ({ __esModule: true, default: { findOne: (...a: any[]) => trackFindOne(...a) } }));
jest.mock('../../../models/Project', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => projectFindByPk(...a) } }));
jest.mock('../../sbp/planStore', () => ({
  __esModule: true,
  getPublishedPlan: (...a: any[]) => getPublishedPlan(...a),
  getIntake: (...a: any[]) => getIntake(...a),
  saveIntake: (...a: any[]) => saveIntake(...a),
}));
jest.mock('../../sbp/platformBuild/queue', () => ({
  __esModule: true,
  queuePlatformBuild: (...a: any[]) => queuePlatformBuild(...a),
  platformBuildOn: () => true,
}));

import { triggerGovPlatformBuild, resolveGovBuildTarget } from '../govPlatformBuild';

beforeEach(() => {
  jest.clearAllMocks();
  trackFindOne.mockResolvedValue({ solution_student_project_id: 'student-1' });
  projectFindByPk.mockResolvedValue({ enrollment_id: 'enr-1', name: 'Detroit ERP' });
  getPublishedPlan.mockResolvedValue({ version: 4, plan_sha256: 'sha-abc' });
  getIntake.mockResolvedValue({ project_id: 'student-1', idea: 'original idea', enrollment_id: 'enr-1', setup_mode: 'student' });
  saveIntake.mockResolvedValue({ project_id: 'student-1', status: 'published' });
  queuePlatformBuild.mockResolvedValue('dispatched');
});

describe('resolveGovBuildTarget', () => {
  it('resolves the student project, enrollment and published plan via the solution_build track', async () => {
    const t = await resolveGovBuildTarget('delivery-1');
    expect(trackFindOne).toHaveBeenCalledWith({ where: { delivery_project_id: 'delivery-1', track_type: 'solution_build' } });
    expect(t).toEqual({ studentProjectId: 'student-1', enrollmentId: 'enr-1', planVersion: 4, planSha256: 'sha-abc', reason: null });
  });

  it('reports no_build_track when there is no linked student project', async () => {
    trackFindOne.mockResolvedValue({ solution_student_project_id: null });
    expect((await resolveGovBuildTarget('delivery-1')).reason).toBe('no_build_track');
  });

  it('reports no_published_plan when the student project has no published plan', async () => {
    getPublishedPlan.mockResolvedValue(null);
    const t = await resolveGovBuildTarget('delivery-1');
    expect(t).toMatchObject({ studentProjectId: 'student-1', reason: 'no_published_plan' });
  });
});

describe('triggerGovPlatformBuild', () => {
  it('sets platform mode and queues the build with the resolved QueueInput', async () => {
    const r = await triggerGovPlatformBuild('delivery-1');

    // Merged onto the existing intake, flipping only setup_mode.
    expect(saveIntake).toHaveBeenCalledWith(expect.objectContaining({ project_id: 'student-1', idea: 'original idea', setup_mode: 'platform' }));
    expect(queuePlatformBuild).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'student-1', enrollmentId: 'enr-1', planVersion: 4, planSha256: 'sha-abc', setupMode: 'platform',
    }));
    expect(r).toMatchObject({ studentProjectId: 'student-1', planVersion: 4, setupModeWritten: true, outcome: 'dispatched', reason: null });
  });

  it('creates a minimal platform-mode intake when the gov path left none', async () => {
    getIntake.mockResolvedValue(null);
    await triggerGovPlatformBuild('delivery-1');
    expect(saveIntake).toHaveBeenCalledWith(expect.objectContaining({
      project_id: 'student-1', setup_mode: 'platform', status: 'published', idea: 'Detroit ERP',
    }));
  });

  it('does not queue when resolution fails (no build track)', async () => {
    trackFindOne.mockResolvedValue(null);
    const r = await triggerGovPlatformBuild('delivery-1');
    expect(r).toMatchObject({ outcome: null, reason: 'no_build_track', setupModeWritten: false });
    expect(saveIntake).not.toHaveBeenCalled();
    expect(queuePlatformBuild).not.toHaveBeenCalled();
  });

  it('does not queue when there is no published plan', async () => {
    getPublishedPlan.mockResolvedValue(null);
    const r = await triggerGovPlatformBuild('delivery-1');
    expect(r).toMatchObject({ outcome: null, reason: 'no_published_plan' });
    expect(queuePlatformBuild).not.toHaveBeenCalled();
  });

  it('passes a gating no-op outcome through unchanged (not an error)', async () => {
    queuePlatformBuild.mockResolvedValue('daily_cap');
    const r = await triggerGovPlatformBuild('delivery-1');
    expect(r).toMatchObject({ outcome: 'daily_cap', reason: null });
  });

  it('respects flag_off without bypassing the gate', async () => {
    queuePlatformBuild.mockResolvedValue('flag_off');
    const r = await triggerGovPlatformBuild('delivery-1');
    expect(r.outcome).toBe('flag_off');
    // setupMode is still passed as 'platform'; the queue made the gating decision, not this module.
    expect(queuePlatformBuild).toHaveBeenCalledWith(expect.objectContaining({ setupMode: 'platform' }));
  });
});
