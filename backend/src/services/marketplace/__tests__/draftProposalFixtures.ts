/** Shared fixtures for the MK2.4 drafter tests. All data is fake (public repo: no real prices or clients). */
import type { DraftGrounding } from '../draftProposalCheck';
import type { Opportunity } from '../opportunityRepo';

export const JOB = 'We need a chatbot that answers staff questions from our 300 policy PDFs. Budget is $8,000. '
  + 'Please answer: 1. Have you built retrieval assistants before? 2. Which vector database would you use?';

export const grounding = (over: Partial<DraftGrounding> = {}): DraftGrounding => ({
  job: { platform: 'Upwork', title: 'Policy chatbot', description: JOB },
  services: [{ id: 's1', name: 'Document Q&A Assistant', description: 'Answers questions from your own files, with sources shown.',
    priceMin: 6000, priceMax: 12000, priceUnit: 'project', typicalWeeks: 6, demoUrl: 'https://demo.example.com/qa' }],
  // C0.7 phase 3: prices come from offers, not from the service row above (whose price columns the drafter no
  // longer reads). The figures are fake, as everything in this file is: the repo is public.
  offers: [
    { id: 'o1', slug: 'fake-pilot', name: 'Fake Pilot', kind: 'plan',
      priceMonthly: 6000, priceOnce: null, deposit: null, priceUnit: 'project', termMonths: null },
    { id: 'o2', slug: 'fake-audit', name: 'Fake Audit', kind: 'add_on',
      priceMonthly: null, priceOnce: 9999, deposit: null, priceUnit: null, termMonths: null },
  ],
  caseStudies: [{ title: 'Claims Document Assistant', industry: 'Insurance', year: 2025, capability: 'Retrieval assistant',
    metricLabel: 'Average claim review time reduced', metricValue: '62%', metricVerified: true }],
  facts: ['Delivery model: every build is led by a named Colaberry engineer and reviewed weekly with the client'],
  personnel: [{ name: 'Ali Muwwakkil', role: 'Delivery lead', summary: null }],
  proofUrl: 'https://enterprise.example.com/proof',
  ...over,
});

export const GOOD_LETTER = 'Your staff lose time hunting through hundreds of policy files for answers. We would build an assistant that answers '
  + 'from your own documents and shows its sources. On a claims project, average review time dropped 62%. '
  + 'The plan is 6 weeks at $6,000, with a demo at https://demo.example.com/qa.';

export const modelJson = (over: Record<string, unknown> = {}): string => JSON.stringify({
  coverLetter: GOOD_LETTER,
  milestones: [{ name: 'Build and test the assistant', weeks: 4, price: 6000 }, { name: 'Handover', weeks: 2, price: null }],
  screeningAnswers: [{ question: 1, answer: 'Yes, we built a retrieval assistant for claims documents.' }, { question: 2, answer: 'Postgres with pgvector, so it lives with your data.' }],
  citations: [{ claim: 'review time dropped 62%', quote: 'Average claim review time reduced: 62%', source: 'case studies' }],
  deliveredBy: ['Ali Muwwakkil'],
  ...over,
});

export const opportunity = (over: Partial<Opportunity> = {}): Opportunity => ({
  id: '11111111-1111-4111-8111-111111111111', source: 'upwork', sourceJobId: '~0123', url: 'https://www.upwork.com/jobs/~0123',
  title: 'Policy chatbot', description: JOB, budgetType: 'fixed', budgetMin: 8000, budgetMax: 8000, client: null, skills: [],
  proposalsCount: 5, postedAt: null, status: 'opened', score: 74, band: 'go', scoreBreakdown: [], matchedServiceIds: ['s1'],
  matchedCaseStudyIds: [], bcListId: '900', bcListUrl: 'https://3.basecamp.com/3945211/buckets/49814305/todolists/900',
  pulledBy: 'ali@colaberry.com', createdAt: new Date('2026-12-06T12:00:00Z'), updatedAt: new Date('2026-12-06T12:00:00Z'),
  contentFetchedAt: new Date('2026-12-06T12:00:00Z'), contentPurgedAt: null, contentExpired: false,
  ...over,
});
