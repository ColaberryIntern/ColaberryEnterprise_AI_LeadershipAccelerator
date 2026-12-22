/**
 * runReviewCycle wiring for the no-guess rails (Orem run, 2026-12-22): the real cycle guards what it SAVES, scopes the
 * case studies it grounds on, and raises each question once. The core applies `guardHtml` (the first-draft builder is covered in createProposalDraft.test.ts).
 */
const reviseDocument = jest.fn();
const draftProposalDocument = jest.fn();
const sqlQuery = jest.fn();
const loadProofCaseStudies = jest.fn();
let docKey = 'technical';

jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => sqlQuery(...a) } }));
jest.mock('../../../../models/ContractRequirement', () => ({ __esModule: true, default: { findAll: jest.fn().mockResolvedValue([
  { canonical_req_id: 'REQ-007', statement: 'Provide a proposed project schedule (e.g., 4, 6, or 8 weeks).' },
  { canonical_req_id: 'REQ-011', statement: 'All responses should be submitted electronically in PDF format emailed directly to buyer@city.example' },
]) } }));
jest.mock('../../../../models/GovProposalBlueprint', () => ({ __esModule: true, default: { findOne: jest.fn().mockResolvedValue(null) } }));
jest.mock('../../../../models/GovQualification', () => ({ __esModule: true, default: { findOne: jest.fn().mockResolvedValue({ tenant_id: 't-9' }) } }));
jest.mock('../govCompanyLibrary', () => ({ approvedPersonnel: jest.fn().mockResolvedValue([]) }));
jest.mock('../proposalFactScope', () => ({
  groundingFactsForBid: jest.fn().mockResolvedValue([]),
  referencesForBid: jest.fn().mockResolvedValue([]),
  bidSubject: jest.fn().mockResolvedValue('software'),
}));
jest.mock('../proposalProofCaseStudies', () => ({ loadProofCaseStudies: (...a: unknown[]) => loadProofCaseStudies(...a) }));
jest.mock('../govProposalSources', () => ({ retrieveRelevantChunks: jest.fn().mockResolvedValue([]) }));
jest.mock('../govProposalDocumentStore', () => ({ listProposalDocuments: jest.fn(async () => [{ key: docKey, title: 'Doc', contentHtml: '<p>x</p>', requirementIds: ['REQ-007'], sections: [] }]) }));
jest.mock('../runProposalDocumentChecks', () => ({ runProposalDocumentChecks: jest.fn().mockResolvedValue({ passes: false, findings: [], scores: {} }) }));
jest.mock('../reviseProposalDocumentAI', () => ({ reviseDocument: (...a: unknown[]) => reviseDocument(...a) }));
jest.mock('../govProposalDocumentActions', () => ({ draftProposalDocument: (...a: unknown[]) => draftProposalDocument(...a) }));
jest.mock('../govProposalReviewRunStore', () => ({ updateRun: jest.fn() }));

import { runReviewCycle, reviewCycleCore, type ReviewCycleDeps } from '../runReviewCycle';
import type { Grounding } from '../proposalGrounding';

const CASE_STUDIES = [
  { title: 'Predictive Maintenance for Power Line Devices', industry: 'Utilities' },
  { title: 'Custom software development for a permits office' },
];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  docKey = 'technical';
  loadProofCaseStudies.mockResolvedValue(CASE_STUDIES);
  sqlQuery.mockImplementation(async (sql: string) => (/^SELECT question/.test(sql) ? [{ question: 'Who will lead the assessment?' }] : []));
});

const savedHtml = (): string => String(draftProposalDocument.mock.calls[0]?.[0]?.manualHtml ?? '');
const insertedQuestions = (): string[] => sqlQuery.mock.calls.filter(([sql]) => /^INSERT INTO gov_proposal_document_gaps/.test(sql)).map(([, o]) => o.bind[3]);

it('saves the revision with its guessed figures and unasked federal markers replaced', async () => {
  reviseDocument.mockResolvedValue({ html: '<p>Fee $1,111. A 6 weeks schedule.</p><p>[PLACEHOLDER: the CAGE code]</p>', gaps: [], changeSummary: 'r' });
  await runReviewCycle('dp-1', 'technical', { maxIterations: 1 });
  const html = savedHtml();
  expect(html).not.toMatch(/\$\d|6 weeks|CAGE/);
  expect(html).toContain('[PLACEHOLDER: the cost or fee amount');
});

it('grounds the technical document only on case studies about the bid\'s kind of work', async () => {
  reviseDocument.mockResolvedValue({ html: '<p>x</p>', gaps: [], changeSummary: '' });
  await runReviewCycle('dp-1', 'technical', { maxIterations: 1 });
  expect(reviseDocument.mock.calls[0][2].caseStudies.map((c: { title: string }) => c.title)).toEqual(['Custom software development for a permits office']);
});

it('gives past performance no case studies at all', async () => {
  docKey = 'past_performance';
  reviseDocument.mockResolvedValue({ html: '<p>x</p>', gaps: [], changeSummary: '' });
  await runReviewCycle('dp-1', 'past_performance', { maxIterations: 1 });
  expect(reviseDocument.mock.calls[0][2].caseStudies).toEqual([]);
});

it('raises only new questions: not already open, not answered by the RFP, not an unasked federal ID', async () => {
  reviseDocument.mockResolvedValue({ html: '<p>y</p>', changeSummary: 'r', gaps: [
    { question: 'Who will lead the assessment', suggestions: [] },
    { question: 'What is the email address to which submissions should be sent?', suggestions: [] },
    { question: 'What is the firm DUNS number?', suggestions: [] },
    { question: 'Which work tracker does the City use?', suggestions: [] },
    { question: 'Which work-tracker does the City use?', suggestions: [] },
  ] });
  await runReviewCycle('dp-1', 'technical', { maxIterations: 1 });
  expect(insertedQuestions()).toEqual(['Which work tracker does the City use?']);
});

it('still dedupes the batch when the open-gap read fails, and logs the failure', async () => {
  sqlQuery.mockImplementation(async (sql: string) => { if (/^SELECT question/.test(sql)) throw new Error('db down'); return []; });
  reviseDocument.mockResolvedValue({ html: '<p>y</p>', changeSummary: 'r', gaps: [{ question: 'Who leads?', suggestions: [] }, { question: 'who leads', suggestions: [] }] });
  await runReviewCycle('dp-1', 'technical', { maxIterations: 1 });
  expect(insertedQuestions()).toEqual(['Who leads?']);
  expect((console.log as jest.Mock).mock.calls.some(([l]) => String(l).includes('review_cycle_open_gaps_read_failed'))).toBe(true);
});

describe('guardHtml in the cycle core', () => {
  const g: Grounding = { title: 't', scoringFactors: [], rules: [], pageBudget: null, requirements: [], sections: [], artifacts: [], facts: [] };
  const upper = (h: string) => h.toUpperCase();

  it('the core saves the guarded revision, and a revision the guard reduces to the current text is not re-saved', async () => {
    const saveVersion = jest.fn(async () => {});
    const deps: ReviewCycleDeps = {
      loadContent: async () => '<P>A</P>', runChecks: async () => ({ scores: {} as never, findings: [], fatal: [], passes: false, pageCount: 1 }),
      gatherGrounding: async () => g, revise: async () => ({ html: '<p>a</p>', gaps: [], changeSummary: 'c' }),
      saveVersion, persistGaps: async () => {}, log: () => {}, guardHtml: upper,
    };
    const r = await reviewCycleCore(deps, { maxIterations: 2 });
    expect(saveVersion).not.toHaveBeenCalled(); // guarded '<P>A</P>' equals the current content: nothing new to save
    expect(r.stoppedBecause).toBe('max_iterations');
  });

});
