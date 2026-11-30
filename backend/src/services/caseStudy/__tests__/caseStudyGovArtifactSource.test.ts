/**
 * caseStudyGovArtifactSource — the gov-build-screenshot → Case Study artifact bridge (M1 T4). Models mocked; the
 * check-then-create idempotency runs for real.
 */
const govFindAll = jest.fn();
const csFindAll = jest.fn();
const csCreate = jest.fn();
const trackFindOne = jest.fn();

jest.mock('../../../models/GovBuildArtifact', () => ({ __esModule: true, default: { findAll: (...a: any[]) => govFindAll(...a) } }));
jest.mock('../../../models/CaseStudyArtifact', () => ({ __esModule: true, default: { findAll: (...a: any[]) => csFindAll(...a), create: (...a: any[]) => csCreate(...a) } }));
jest.mock('../../../models/ContractTrack', () => ({ __esModule: true, default: { findOne: (...a: any[]) => trackFindOne(...a) } }));
jest.mock('../../factory/proposal/captureArtifactPaths', () => ({
  __esModule: true,
  COMMAND_CENTER_STORY_ID: 'STORY-000',
  artifactImagePath: (p: string, a: string) => `/api/admin/gov-contracts/${p}/artifacts/${a}/image`,
}));

import { linkGovBuildArtifacts, GOV_ARTIFACT_SOURCE_TYPE } from '../caseStudyGovArtifactSource';

beforeEach(() => {
  jest.clearAllMocks();
  csCreate.mockResolvedValue({ id: 'cs-art' });
  trackFindOne.mockResolvedValue(null); // default: no student -> delivery translation needed
});

const GOV_ROWS = [
  { id: 'g1', story_id: 'STORY-REQ-1', commit_sha: 'abc1234', file_path: '1.png', caption: 'Demo one', status: 'captured' },
  { id: 'g2', story_id: 'STORY-REQ-2', commit_sha: 'def5678', file_path: '2.png', caption: null, status: 'captured' },
  { id: 'g3', story_id: 'STORY-000', commit_sha: null, file_path: '3.png', caption: 'The Command Center', status: 'captured' },
  { id: 'g4', story_id: 'STORY-REQ-9', commit_sha: null, file_path: null, caption: null, status: 'captured' }, // no image -> skipped
];

describe('linkGovBuildArtifacts', () => {
  it('bridges N captured gov artifacts into N candidate CaseStudyArtifact rows', async () => {
    govFindAll.mockResolvedValue(GOV_ROWS);
    csFindAll.mockResolvedValue([]); // nothing linked yet

    const r = await linkGovBuildArtifacts({ caseStudyId: 'cs-1', deliveryProjectId: 'dp-1' });

    expect(r).toEqual({ created: 3, alreadyLinked: 0, scanned: 3 }); // g4 (no file) is filtered out
    expect(csCreate).toHaveBeenCalledTimes(3);
    expect(csCreate).toHaveBeenCalledWith(expect.objectContaining({
      case_study_id: 'cs-1', artifact_type: 'screenshot', source_type: GOV_ARTIFACT_SOURCE_TYPE,
      source_ref: 'g1', source_commit_sha: 'abc1234', title: 'Build evidence: REQ-1',
      status: 'candidate', visibility: 'private', public_url: null,
      preview_url: '/api/admin/gov-contracts/dp-1/artifacts/g1/image',
    }));
    // The Command Center gets its own name.
    expect(csCreate).toHaveBeenCalledWith(expect.objectContaining({ source_ref: 'g3', title: 'Command Center' }));
  });

  it('is idempotent: a second run over already-linked artifacts creates none', async () => {
    govFindAll.mockResolvedValue(GOV_ROWS);
    csFindAll.mockResolvedValue([
      { source_ref: 'g1' }, { source_ref: 'g2' }, { source_ref: 'g3' },
    ]);

    const r = await linkGovBuildArtifacts({ caseStudyId: 'cs-1', deliveryProjectId: 'dp-1' });

    expect(r).toEqual({ created: 0, alreadyLinked: 3, scanned: 3 });
    expect(csCreate).not.toHaveBeenCalled();
  });

  it('is a no-op for a project with no gov build artifacts (and no build track to translate)', async () => {
    govFindAll.mockResolvedValue([]);
    csFindAll.mockResolvedValue([]);

    const r = await linkGovBuildArtifacts({ caseStudyId: 'cs-1', deliveryProjectId: 'dp-1' });

    expect(r).toEqual({ created: 0, alreadyLinked: 0, scanned: 0 });
    expect(csCreate).not.toHaveBeenCalled();
  });

  it('translates a STUDENT project id to its DELIVERY id when the given id finds nothing', async () => {
    // First lookup (by the given STUDENT id) is empty; after resolving the delivery id, the second lookup finds rows.
    govFindAll.mockResolvedValueOnce([]).mockResolvedValueOnce(GOV_ROWS);
    trackFindOne.mockResolvedValue({ delivery_project_id: 'delivery-1' });
    csFindAll.mockResolvedValue([]);

    const r = await linkGovBuildArtifacts({ caseStudyId: 'cs-1', deliveryProjectId: 'student-1' });

    expect(r).toEqual({ created: 3, alreadyLinked: 0, scanned: 3 });
    // Resolved via the solution_build track keyed on the STUDENT project id.
    expect(trackFindOne).toHaveBeenCalledWith({
      where: { solution_student_project_id: 'student-1', track_type: 'solution_build' },
    });
    // Both reads used the delivery id (the first by the given id was empty, the second by the resolved id).
    expect(govFindAll).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { delivery_project_id: 'student-1', status: 'captured' } }));
    expect(govFindAll).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { delivery_project_id: 'delivery-1', status: 'captured' } }));
    // preview_url is keyed on the RESOLVED delivery id so the admin image route can serve it.
    expect(csCreate).toHaveBeenCalledWith(expect.objectContaining({
      source_ref: 'g1', preview_url: '/api/admin/gov-contracts/delivery-1/artifacts/g1/image',
    }));
  });

  it('does not translate when the given id already has artifacts (no needless track lookup)', async () => {
    govFindAll.mockResolvedValue(GOV_ROWS);
    csFindAll.mockResolvedValue([]);

    const r = await linkGovBuildArtifacts({ caseStudyId: 'cs-1', deliveryProjectId: 'dp-1' });

    expect(r.created).toBe(3);
    expect(trackFindOne).not.toHaveBeenCalled();
    expect(csCreate).toHaveBeenCalledWith(expect.objectContaining({
      source_ref: 'g1', preview_url: '/api/admin/gov-contracts/dp-1/artifacts/g1/image',
    }));
  });
});
