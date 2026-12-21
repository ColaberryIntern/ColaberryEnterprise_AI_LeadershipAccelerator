/** runReviewCycle wiring: what the reviser is grounded on comes from proposalFactScope, narrowed to THIS bid. */
const groundingFactsForBid = jest.fn();
const referencesForBid = jest.fn();
const reviseDocument = jest.fn();

jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../../models/ContractRequirement', () => ({ __esModule: true, default: { findAll: jest.fn().mockResolvedValue([]) } }));
jest.mock('../../../../models/GovProposalBlueprint', () => ({ __esModule: true, default: { findOne: jest.fn().mockResolvedValue(null) } }));
jest.mock('../../../../models/GovQualification', () => ({ __esModule: true, default: { findOne: jest.fn().mockResolvedValue({ tenant_id: 't-9' }) } }));
jest.mock('../govCompanyLibrary', () => ({
  approvedGroundingFacts: jest.fn().mockResolvedValue(['Number Of Buildings: 9']), // the tenant-wide list, which must not be used
  approvedPersonnel: jest.fn().mockResolvedValue([]),
}));
jest.mock('../proposalFactScope', () => ({
  groundingFactsForBid: (...a: unknown[]) => groundingFactsForBid(...a),
  referencesForBid: (...a: unknown[]) => referencesForBid(...a),
}));
jest.mock('../proposalProofCaseStudies', () => ({ loadProofCaseStudies: jest.fn().mockResolvedValue([]) }));
jest.mock('../govProposalSources', () => ({ retrieveRelevantChunks: jest.fn().mockResolvedValue([]) }));
jest.mock('../govProposalDocumentStore', () => ({ listProposalDocuments: jest.fn().mockResolvedValue([{ key: 'technical', title: 'Technical', contentHtml: '<p>x</p>', requirementIds: [], sections: [] }]) }));
jest.mock('../runProposalDocumentChecks', () => ({ runProposalDocumentChecks: jest.fn().mockResolvedValue({ passes: false, findings: [], scores: {} }) }));
jest.mock('../reviseProposalDocumentAI', () => ({ reviseDocument: (...a: unknown[]) => reviseDocument(...a) }));
jest.mock('../govProposalDocumentActions', () => ({ draftProposalDocument: jest.fn() }));
jest.mock('../govProposalReviewRunStore', () => ({ updateRun: jest.fn() }));

import { runReviewCycle } from '../runReviewCycle';

it('grounds the draft on this bid\'s facts and references, not the tenant-wide list', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  groundingFactsForBid.mockResolvedValue(['UEI: ABC']);
  referencesForBid.mockResolvedValue([]);
  reviseDocument.mockResolvedValue({ html: '<p>x</p>', gaps: [], changeSummary: '' });
  await runReviewCycle('orem', 'technical', { maxIterations: 1 });
  expect(groundingFactsForBid).toHaveBeenCalledWith('t-9', 'orem');
  expect(referencesForBid).toHaveBeenCalledWith('t-9', 'orem');
  const grounding = JSON.stringify(reviseDocument.mock.calls[0][2]);
  expect(grounding).toContain('UEI: ABC');
  expect(grounding).not.toContain('Number Of Buildings');
});
