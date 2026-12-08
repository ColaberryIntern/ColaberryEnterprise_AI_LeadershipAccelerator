/**
 * govBriefPdf (GV3.5 integration, CC-20261205-sch1): the Brief PDF the gov Basecamp events attach (GV3.3) when the caller
 * gives none: phase_end, submitted and result_recorded. It is the contract Brief (GV3.1) as Ali sees it, printed with the
 * backend image's Playwright chromium (boardBriefPdf, 30 s bound, browser always closed).
 *
 * Failure: a contract that is not on file, or a Brief that cannot be built, throws; the runner turns that into a
 * BriefRenderError and leaves the event retryable (nothing posted, nothing marked done).
 */
import type { BoardIdentity } from '../board/boardIdentity';
import type { GovBriefModel } from '../board/govBriefs';
import type { LoadResult } from '../board/govBriefsLoad';

export interface GovBriefPdfDeps {
  load(who: BoardIdentity, projectId: string): Promise<LoadResult>;
  html(model: GovBriefModel): string;
  pdf(html: string): Promise<Buffer>;
}

/** The identity the Brief is built as: the first gov decider (Ali), scoped to this one contract. */
export function deciderIdentity(projectId: string, raw: string | undefined = process.env.GOV_DECIDERS): BoardIdentity {
  const email = (raw || '').split(',').map((e) => e.trim().toLowerCase()).find(Boolean) || 'ali@colaberry.com';
  return { email, name: 'Ali', known: true, isApprover: true, sections: [], govMember: true, govProjects: [projectId], agentDomains: [], govTeam: true };
}

export class BriefUnavailable extends Error {
  constructor(message: string) { super(message); this.name = 'BriefUnavailable'; }
}

export async function renderGovContractBriefPdf(input: { projectId: string }, deps?: GovBriefPdfDeps): Promise<Buffer> {
  const d = deps ?? await liveDeps();
  const out = await d.load(deciderIdentity(input.projectId), input.projectId);
  if (out.status !== 'ok') throw new BriefUnavailable(`The contract Brief could not be built (${out.status}).`);
  return d.pdf(d.html(out.model));
}

async function liveDeps(): Promise<GovBriefPdfDeps> {
  const [{ loadGovBriefModel }, { renderGovBriefHtml }, { renderBriefPdf }] = await Promise.all([
    import('../board/govBriefsLoad'), import('../board/govBriefHtml'), import('../board/boardBriefPdf'),
  ]);
  return { load: (who, id) => loadGovBriefModel('contract', who, id), html: renderGovBriefHtml, pdf: renderBriefPdf };
}
