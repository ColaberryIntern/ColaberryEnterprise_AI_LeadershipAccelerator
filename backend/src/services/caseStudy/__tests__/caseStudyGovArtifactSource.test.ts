/**
 * caseStudyGovArtifactSource — the gov-build-screenshot → Case Study artifact bridge (M1 T4). Models mocked; the
 * check-then-create idempotency runs for real.
 */
const govFindAll = jest.fn();
const csFindAll = jest.fn();
const csCreate = jest.fn();

jest.mock('../../../models/GovBuildArtifact', () => ({ __esModule: true, default: { findAll: (...a: any[]) => govFindAll(...a) } }));
jest.mock('../../../models/CaseStudyArtifact', () => ({ __esModule: true, default: { findAll: (...a: any[]) => csFindAll(...a), create: (...a: any[]) => csCreate(...a) } }));
jest.mock('../../factory/proposal/captureStoryArtifact', () => ({
  __esModule: true,
  COMMAND_CENTER_STORY_ID: 'STORY-000',
  artifactImagePath: (p: string, a: string) => `/api/admin/gov-contracts/${p}/artifacts/${a}/image`,
}));

import { linkGovBuildArtifacts, GOV_ARTIFACT_SOURCE_TYPE } from '../caseStudyGovArtifactSource';

beforeEach(() => {
  jest.clearAllMocks();
  csCreate.mockResolvedValue({ id: 'cs-art' });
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

  it('is a no-op for a project with no gov build artifacts', async () => {
    govFindAll.mockResolvedValue([]);
    csFindAll.mockResolvedValue([]);

    const r = await linkGovBuildArtifacts({ caseStudyId: 'cs-1', deliveryProjectId: 'dp-1' });

    expect(r).toEqual({ created: 0, alreadyLinked: 0, scanned: 0 });
    expect(csCreate).not.toHaveBeenCalled();
  });
});
