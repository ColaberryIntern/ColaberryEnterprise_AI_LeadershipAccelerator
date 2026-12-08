/**
 * Admin Gov-Contracts — the Proposal Studio P2–P6 routes (blueprint, gates, artifacts, package). Proves the ROUTE
 * wiring: the `gov_contracts` section gate fronts every action (403 without it); a non-gov/missing project is 404;
 * and each service error class maps to the right status — a missing solicitation bundle is 409, a Gold
 * separation-of-duties violation is 403, an out-of-order gate is 409, and a blocked package export is 409. The
 * services + their guards are unit-tested elsewhere; this is the HTTP contract.
 */
let sectionAllows = true;
let adminObj: any = { email: 'ali@colaberry.com' };
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireSection: () => (req: any, res: any, next: any) => { if (sectionAllows) { req.admin = adminObj; next(); } else { res.status(403).json({ error: 'Forbidden' }); } },
  adminAllowedSections: () => ['gov_contracts'],
  requireFullAdmin: (_req: any, _res: any, next: any) => next(),
}));
jest.mock('../../../middlewares/govProjectAccess', () => ({ resolveGovProjectActor: async () => ({ platformIdentityId: 'admin-1', email: 'ali@colaberry.com' }) }));
const getStudentGovProjectView = jest.fn();
jest.mock('../../../services/factory/govProjectProjection', () => ({ getStudentGovProjectView: (...a: any[]) => getStudentGovProjectView(...a) }));
jest.mock('../../../config/upload', () => ({ signedDocumentUpload: { single: () => (_q: any, _s: any, n: any) => n() }, GOV_BUILD_ARTIFACT_DIR: '/tmp/gov-artifacts' }));
jest.mock('../../../services/factory/govContractsList', () => ({ listGovContractsFor: jest.fn() }));

const reanalyzeProposalBlueprint = jest.fn();
jest.mock('../../../services/factory/proposal/reanalyzeProposalBlueprint', () => ({ reanalyzeProposalBlueprint: (...a: any[]) => reanalyzeProposalBlueprint(...a) }));
const docIdFor = jest.fn();
const decideGate = jest.fn();
const recordProjectGold = jest.fn();
jest.mock('../../../services/factory/proposal/govProposalReviewStore', () => ({
  docIdFor: (...a: any[]) => docIdFor(...a), decideGate: (...a: any[]) => decideGate(...a), recordProjectGold: (...a: any[]) => recordProjectGold(...a),
  listDocumentVersions: jest.fn(async () => []), listGateReviews: jest.fn(async () => []), diffVersions: jest.fn(async () => []),
}));
// GV2.3: the gold gate waits for Sharath's facts review (govApprovalsService.goldGateGuard); null = it may pass.
const goldGateGuard = jest.fn(async (..._a: any[]): Promise<any> => null);
const recordGoldGiven = jest.fn(async (..._a: any[]) => undefined);
jest.mock('../../../services/factory/govApprovalsService', () => ({ goldGateGuard: (...a: any[]) => goldGateGuard(...a), recordGoldGiven: (...a: any[]) => recordGoldGiven(...a) }));
const assembleProposalPackage = jest.fn();
jest.mock('../../../services/factory/proposal/buildProposalPackage', () => ({ assembleProposalPackage: (...a: any[]) => assembleProposalPackage(...a) }));
const artifactFindByPk = jest.fn();
jest.mock('../../../models/GovBuildArtifact', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => artifactFindByPk(...a) } }));

import express from 'express';
import request from 'supertest';
import router from '../govContractsRoutes';

const app = express();
app.use(express.json());
app.use(router);
const VIEW = { projectId: 'dp-A', name: 'Saratoga', viewerCanVerify: true };
const err = (name: string, reason: string) => Object.assign(new Error(reason), { name, reason });

beforeEach(() => { jest.clearAllMocks(); sectionAllows = true; getStudentGovProjectView.mockResolvedValue(VIEW); });

describe('blueprint/reanalyze', () => {
  it('403 without the section (service never called)', async () => {
    sectionAllows = false;
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/blueprint/reanalyze').send({});
    expect(res.status).toBe(403);
    expect(reanalyzeProposalBlueprint).not.toHaveBeenCalled();
  });
  it('404 for a non-gov / missing project', async () => {
    getStudentGovProjectView.mockResolvedValue(null);
    expect((await request(app).post('/api/admin/gov-contracts/dp-A/blueprint/reanalyze').send({})).status).toBe(404);
  });
  it('409 when the stored solicitation bundle is missing', async () => {
    reanalyzeProposalBlueprint.mockRejectedValue(err('BlueprintReanalysisError', 'bundle_missing'));
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/blueprint/reanalyze').send({});
    expect(res.status).toBe(409);
    expect(res.body.reason).toBe('bundle_missing');
  });
  it('200 returns the new version + diff', async () => {
    reanalyzeProposalBlueprint.mockResolvedValue({ version: 2, blueprint: {}, diff: { summary: [] }, documentCount: 5 });
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/blueprint/reanalyze').send({});
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);
    expect(reanalyzeProposalBlueprint).toHaveBeenCalledWith('dp-A', 'admin-1');
  });
});

describe('GV2.3: the package Gold decision waits for the facts review and is recorded on the chain', () => {
  const gold = () => request(app).post('/api/admin/gov-contracts/dp-A/gold').send({ decision: 'go' });
  it("409 before Sharath's facts review (403 for someone other than Ali): nothing is approved or recorded", async () => {
    goldGateGuard.mockResolvedValueOnce({ status: 409, body: { error: 'waits', error_class: 'FactsReviewMissing' } });
    expect((await gold()).status).toBe(409);
    goldGateGuard.mockResolvedValueOnce({ status: 403, body: { error: 'Only Ali', error_class: 'NotAGovDecider' } });
    expect((await gold()).status).toBe(403);
    expect(recordProjectGold).not.toHaveBeenCalled(); expect(recordGoldGiven).not.toHaveBeenCalled();
  });
  it('every document approved: step 3 is recorded on the chain', async () => {
    recordProjectGold.mockResolvedValueOnce({ approved: ['technical', 'cost'], skipped: [] });
    const r = await gold();
    expect(r.status).toBe(200); expect(r.body.approved).toEqual(['technical', 'cost']);
    expect(recordGoldGiven).toHaveBeenCalledWith('dp-A', 'ali@colaberry.com', 'ali@colaberry.com');
  });
  it('a skipped document (or none): the chain is not recorded', async () => {
    recordProjectGold.mockResolvedValueOnce({ approved: ['technical'], skipped: [{ docKey: 'cost', reason: 'checks_not_met' }] });
    expect((await gold()).status).toBe(200);
    recordProjectGold.mockResolvedValueOnce({ approved: [], skipped: [] });
    expect((await gold()).status).toBe(200);
    expect(recordGoldGiven).not.toHaveBeenCalled();
  });
  it('the chain unreadable is a 500 (logged), never a pass', async () => {
    goldGateGuard.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await gold()).status).toBe(500);
    expect(recordProjectGold).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('gate decide', () => {
  beforeEach(() => docIdFor.mockResolvedValue('doc-1'));
  it('400 on an unknown gate', async () => {
    expect((await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/purple').send({ decision: 'approve' })).status).toBe(400);
  });
  it('400 on an invalid decision', async () => {
    expect((await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/gold').send({ decision: 'maybe' })).status).toBe(400);
  });
  it('403 on a Gold separation-of-duties violation', async () => {
    decideGate.mockRejectedValue(err('ProposalReviewError', 'separation_of_duties'));
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/gold').send({ decision: 'approve' });
    expect(res.status).toBe(403);
    expect(res.body.reason).toBe('separation_of_duties');
  });
  it('409 when a gate is approved out of order', async () => {
    decideGate.mockRejectedValue(err('ProposalReviewError', 'gate_order'));
    expect((await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/gold').send({ decision: 'approve' })).status).toBe(409);
  });
  it("GV2.3: 409 on a Gold approve before Sharath's facts review; the gate is never decided", async () => {
    goldGateGuard.mockResolvedValueOnce({ status: 409, body: { error: "The gold gate waits for Sharath's facts review of this package.", error_class: 'FactsReviewMissing' } });
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/gold').send({ decision: 'approve' });
    expect(res.status).toBe(409);
    expect(res.body.error_class).toBe('FactsReviewMissing');
    expect(goldGateGuard).toHaveBeenCalledWith('dp-A', 'ali@colaberry.com');
    expect(decideGate).not.toHaveBeenCalled();
  });
  it('GV2.3: returning Gold and approving another gate never consult the chain', async () => {
    decideGate.mockResolvedValue([]);
    await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/gold').send({ decision: 'return', note: 'x' });
    await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/pink').send({ decision: 'approve' });
    expect(goldGateGuard).not.toHaveBeenCalled();
  });
  it('200 records a valid decision', async () => {
    decideGate.mockResolvedValue([{ gate: 'pink', status: 'approved' }]);
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/documents/technical/gates/pink').send({ decision: 'approve' });
    expect(res.status).toBe(200);
    expect(res.body.gates[0].status).toBe('approved');
  });
});

describe('artifact image', () => {
  it('404 when the artifact is not this project\'s', async () => {
    artifactFindByPk.mockResolvedValue({ id: 'a1', delivery_project_id: 'OTHER', file_path: 'x.png' });
    expect((await request(app).get('/api/admin/gov-contracts/dp-A/artifacts/a1/image')).status).toBe(404);
  });
});

describe('package assemble', () => {
  it('409 with the blocking reasons when not ready', async () => {
    assembleProposalPackage.mockResolvedValue({ ok: false, blocking: ['gold_gate_unapproved:technical'] });
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/package/assemble').send({});
    expect(res.status).toBe(409);
    expect(res.body.blocking).toContain('gold_gate_unapproved:technical');
  });
  it('200 with the manifest when ready', async () => {
    assembleProposalPackage.mockResolvedValue({ ok: true, blocking: [], manifest: { fileCount: 3, items: [] }, rendered: 2 });
    const res = await request(app).post('/api/admin/gov-contracts/dp-A/package/assemble').send({});
    expect(res.status).toBe(200);
    expect(res.body.manifest.fileCount).toBe(3);
  });
});
