import api from '../utils/api';

/**
 * adminGovSectionApi (GV2.2) — the gov proposals lead's "Gov Contracts" section. Both calls are gated
 * `gov_contracts` server-side (owner, admin, gov_proposals); the shapes mirror the backend SectionOut
 * (backend/src/routes/admin/govSharathSectionRoutes.ts) field for field.
 */
export interface GovSectionNeed {
  projectId: string; contract: string; key: string; ask: string; why: string; kind: string; format: string;
  blocking: 'fatal' | 'score'; options: string[]; recordFields: string[]; example: string | null;
  waitingSince: string | null; waitingSinceCt: string | null; daysWaiting: number | null;
}
export interface GovSectionPackage {
  projectId: string; contract: string; agency: string | null; documents: number; readySince: string | null; readySinceCt: string | null;
  closeDate: string | null; closeDateCt: string | null; daysLeft: number | null;
}
export interface GovSectionFiling {
  projectId: string; contract: string; agency: string | null; closeDate: string; closeDateCt: string; daysLeft: number; status: string;
}
export interface GovSectionResult {
  projectId: string; contract: string; agency: string | null; submittedAt: string | null; submittedAtCt: string | null; externalRef: string | null;
}
export interface GovSection {
  generatedAt: string; generatedAtCt: string; week: { from: string; to: string };
  needs: GovSectionNeed[]; packages: GovSectionPackage[]; filings: GovSectionFiling[]; results: GovSectionResult[]; problems: string[];
}
export interface GovSectionAnswer { value?: string; approve?: boolean; note?: string; record?: Record<string, string> }
export interface GovSectionAnswerResult { answered: boolean; already: boolean; answeredAt: string | null; answeredAtCt: string | null }

export async function fetchGovSection(): Promise<GovSection> {
  const { data } = await api.get('/api/admin/gov-contracts/my-section');
  return data as GovSection;
}

/** Answer one need. Answering twice is one answer: the second call comes back `already: true`. */
export async function answerGovSectionNeed(projectId: string, key: string, submission: GovSectionAnswer): Promise<GovSectionAnswerResult> {
  const { data } = await api.post('/api/admin/gov-contracts/my-section/needs/answer', { projectId, key, submission });
  return data as GovSectionAnswerResult;
}
