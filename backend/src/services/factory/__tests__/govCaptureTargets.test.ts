/**
 * govCaptureTargets — resolution + host-allowlist gating of the durable gov capture targets. The demo-share service,
 * the capture engine and the models are mocked; the durable-URL assembly and status mapping run for real.
 */
const mockEnv = { publicAppUrl: 'https://enterprise.colaberry.ai' };
jest.mock('../../../config/env', () => ({ env: mockEnv }));

const trackFindOne = jest.fn();
const projectFindByPk = jest.fn();
const setConnectedDemoShare = jest.fn();
const isAllowedDemoUrl = jest.fn();
const setGovBuildDemo = jest.fn();
const setCommandCenterCapturePath = jest.fn();

jest.mock('../../../models/ContractTrack', () => ({ __esModule: true, default: { findOne: (...a: any[]) => trackFindOne(...a) } }));
jest.mock('../../../models/Project', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => projectFindByPk(...a) } }));
jest.mock('../../connectedDemoShareService', () => ({ __esModule: true, setConnectedDemoShare: (...a: any[]) => setConnectedDemoShare(...a) }));
jest.mock('../proposal/captureStoryArtifact', () => ({
  __esModule: true,
  isAllowedDemoUrl: (...a: any[]) => isAllowedDemoUrl(...a),
  setGovBuildDemo: (...a: any[]) => setGovBuildDemo(...a),
  setCommandCenterCapturePath: (...a: any[]) => setCommandCenterCapturePath(...a),
}));

import { resolveGovCaptureTargets } from '../govCaptureTargets';

beforeEach(() => {
  jest.clearAllMocks();
  trackFindOne.mockResolvedValue({ solution_student_project_id: 'student-1' });
  projectFindByPk.mockResolvedValue({ enrollment_id: 'enr-1' });
  setConnectedDemoShare.mockResolvedValue({ url: '/api/public/demo/tok123' });
  isAllowedDemoUrl.mockReturnValue(true);
  setGovBuildDemo.mockResolvedValue(undefined);
  setCommandCenterCapturePath.mockResolvedValue({ status: 'no_command_center' });
});

describe('resolveGovCaptureTargets', () => {
  it('sets a durable, allowlisted demo URL and reports the Command Center has no durable link', async () => {
    const r = await resolveGovCaptureTargets('delivery-1');

    expect(setConnectedDemoShare).toHaveBeenCalledWith('enr-1', { project_id: 'student-1', enabled: true });
    expect(setGovBuildDemo).toHaveBeenCalledWith('delivery-1', { demoUrl: 'https://enterprise.colaberry.ai/api/public/demo/tok123' });
    expect(r.demo).toEqual({ status: 'set', url: 'https://enterprise.colaberry.ai/api/public/demo/tok123' });
    expect(r.commandCenter.status).toBe('no_durable_url');
    expect(r.commandCenter.note).toMatch(/No durable public Command Center link/);
  });

  it('does not widen the allowlist: a non-allowlisted demo host is reported, not stored', async () => {
    isAllowedDemoUrl.mockReturnValue(false);
    const r = await resolveGovCaptureTargets('delivery-1');
    expect(r.demo.status).toBe('not_allowlisted');
    expect(setGovBuildDemo).not.toHaveBeenCalled();
  });

  it('reports no_platform_demo when the build has not produced a demo to adopt', async () => {
    setConnectedDemoShare.mockRejectedValue({ error_class: 'DataModelRequired' });
    const r = await resolveGovCaptureTargets('delivery-1');
    expect(r.demo.status).toBe('no_platform_demo');
    expect(setGovBuildDemo).not.toHaveBeenCalled();
    // The Command Center is independent and still evaluated.
    expect(r.commandCenter.status).toBe('no_durable_url');
  });

  it('uses a durable Command Center URL when setCommandCenterCapturePath finds one', async () => {
    setCommandCenterCapturePath.mockResolvedValue({ status: 'set', commandCenterUrl: 'https://enterprise.colaberry.ai/cc/' });
    const r = await resolveGovCaptureTargets('delivery-1');
    expect(r.commandCenter).toEqual({ status: 'set', url: 'https://enterprise.colaberry.ai/cc/', note: null });
  });

  it('is a no-op when there is no linked student project', async () => {
    trackFindOne.mockResolvedValue(null);
    const r = await resolveGovCaptureTargets('delivery-1');
    expect(r.demo.status).toBe('no_student_project');
    expect(r.commandCenter.status).toBe('no_student_project');
    expect(setConnectedDemoShare).not.toHaveBeenCalled();
    expect(setGovBuildDemo).not.toHaveBeenCalled();
  });
});
