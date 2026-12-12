/**
 * draftProposalIo - production I/O for draftProposal (MK2.4, CC-20261206-ab28): the model call, the grounding reads,
 * the Basecamp writers bound to the Marketplace Builds project, and the one-process inflight guard. Dynamic imports, so
 * route tests mock each piece and nothing opens a connection at import time.
 *
 * Model: as govCapabilityFit (DEFAULT_MODEL, JSON mode) but with a tighter clock: MODEL_TIMEOUT_MS per call and no
 * client retry, because the whole request must finish inside Cloudflare's 100 s edge limit (nginx /api/ allows 120 s).
 * Worst case: two calls (draft + the one regeneration) = 70 s, plus the Basecamp post. The regeneration is the retry.
 * Changing the model class is an escalation (CLAUDE.md). Grounding: the gov-contracts catalog tenant's APPROVED company facts and
 * personnel and CONFIRMED proof case studies (the Claim Registry lives in Basecamp; approved rows are how it is
 * enforced here), plus the opportunity's matched services and - since C0.7 phase 3 - the ACTIVE offers a person
 * has CONFIRMED against those services, which is where every price a proposal may state now comes from.
 */
import { esc } from '../board/boardBriefHtml';
import { draftProposalWith, type DraftDeps, type DraftOptions, type DraftOutcome, type StoredDraft } from './draftProposal';
import { summaryPage, checkPage, flagsOf, type DraftLabel } from './draftProposalRender';
import { platformName } from './marketplaceTicket';
import type { Opportunity } from './opportunityRepo';

export const PROOF_CASE_STUDY_LIMIT = 6;
export const MODEL_TIMEOUT_MS = 35000;
const APP_URL = () => (process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, '');
const safeName = (s: string) => s.replace(/[^A-Za-z0-9~-]/g, '');

const label = (d: StoredDraft, o: Opportunity): DraftLabel => ({ platform: platformName(o.source), jobId: o.sourceJobId, version: d.version, by: d.createdBy });

/**
 * The Basecamp comment body: a note that the draft is ready, its word count and flags, and the two letter-free PDFs.
 * Never the draft text (Ali, 2026-12-06, option A): a draft can echo the client's post, and Basecamp outlives 24 hours.
 */
export function draftComment(d: StoredDraft, o: Opportunity, sgids: string[]): string {
  const flags = flagsOf(d.checks);
  return `<div><strong>✍️ Draft proposal v${d.version} ready in SYNAPSE</strong> for ${esc(platformName(o.source))} job ${esc(o.sourceJobId)}: ${d.checks.wordCount} words, ${flags.length ? `${flags.length} thing(s) to check` : 'checks clean'}. Open the Market tab and press Copy. Not submitted: read, edit, then submit it yourself and mark it submitted in SYNAPSE.</div>`
    + (flags.length ? `<div><strong>Check before pasting:</strong><ul>${flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : '')
    + sgids.map((s) => `<bc-attachment sgid="${s}"></bc-attachment>`).join('');
}

export async function callDraftModel(prompt: { system: string; user: string }): Promise<string> {
  const { getInstrumentedOpenAI } = await import('../openaiInstrumented');
  const { DEFAULT_MODEL } = await import('../components/costEstimationService');
  const client = getInstrumentedOpenAI({ workflow_id: 'marketplace_proposal_draft' }, { timeout: MODEL_TIMEOUT_MS, maxRetries: 0 });
  const res = await client.chat.completions.create({
    model: DEFAULT_MODEL, temperature: 0.3, max_tokens: 1800, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
  });
  return res.choices?.[0]?.message?.content ?? '';
}

export async function defaultDraftDeps(): Promise<DraftDeps> {
  const repo = await import('./opportunityRepo');
  const store = await import('../board/ticketStore');
  const drafts = await import('./draftProposalStore');
  const mb = await import('../ops/marketplaceBasecamp');
  const { briefLoadDeps } = await import('./marketplaceBriefData');
  const { renderBriefPdf } = await import('../board/boardBriefPdf');
  const lib = await import('../factory/proposal/govCompanyLibrary');
  const { loadProofCaseStudies } = await import('../factory/proposal/proposalProofCaseStudies');
  const { lookupGovContractsContainer } = await import('../../scripts/lib/factoryDemoContainer');
  const { offersForServices } = await import('../offerCatalog/commercialOfferCatalog');
  const upload = async (name: string, html: string, pdf: boolean) =>
    mb.uploadAttachment(name, pdf ? await renderBriefPdf(html) : Buffer.from(html, 'utf8'), pdf ? 'application/pdf' : 'text/html');
  return {
    opportunity: (id) => repo.getOpportunity(id),
    ticket: (id) => store.getTicket('marketplace', id),
    async grounding(o) {
      const services = o.matchedServiceIds.length ? await briefLoadDeps.services(o.matchedServiceIds) : [];
      const tenantId = (await lookupGovContractsContainer())?.tenant.id ?? null;
      // No tenant means no catalog to price from, so `offers` is empty and every milestone becomes the
      // placeholder. That is the same outcome this branch already produced for facts and case studies.
      if (!tenantId) return { services, offers: [], caseStudies: [], facts: [], personnel: [], proofUrl: `${APP_URL()}/proof` };
      const [facts, personnel, caseStudies, offers] = await Promise.all([
        lib.approvedGroundingFacts(tenantId), lib.approvedPersonnel(tenantId), loadProofCaseStudies(tenantId, PROOF_CASE_STUDY_LIMIT),
        offersForServices({ tenantId, serviceIds: o.matchedServiceIds }),
      ]);
      return { services, offers, caseStudies, facts, personnel, proofUrl: `${APP_URL()}/proof` };
    },
    latest: (id) => drafts.latestDraft(id),
    save: (id, d, c, by) => drafts.saveDraft(id, d, c, by),
    model: callDraftModel,
    transition: (id, to, actor, note) => repo.transitionOpportunity(id, to, actor, note),
    todos: (listId) => mb.todosIn(listId),
    posted: (ticketId) => store.postedKeys(ticketId),
    claim: (t, k) => store.claimEvent(t, k),
    release: (t, k) => store.releaseEvent(t, k),
    async postDraft(todoId, d, o) {
      const now = new Date(); const l = label(d, o); const base = `${safeName(o.sourceJobId)}-v${d.version}`;
      // Two letter-free PDFs (the close gate needs two): the summary and the checks. No draft text, no HTML copy.
      const sgids = [
        await upload(`draft-summary-${base}.pdf`, summaryPage(d.draft, d.checks, l, now).html, true),
        await upload(`draft-check-${base}.pdf`, checkPage(d.checks, l, now).html, true),
      ];
      await mb.postComment(todoId, draftComment(d, o, sgids));
    },
    async postAiFlag(todoId, o) {
      await mb.postComment(todoId, `<div><strong>⚠️ No draft: the client restricts AI.</strong> The ${esc(platformName(o.source))} post for job ${esc(o.sourceJobId)} says AI-written proposals are not wanted, so nothing was drafted. Write it yourself, or press Draft anyway in SYNAPSE to override (the override is recorded on the draft).</div>`);
    },
    close: (todoId) => mb.closeThroughGate(todoId),
  };
}

const inflight = new Map<string, Promise<DraftOutcome>>();

/** Draft one opportunity. Two presses at once in this process share ONE run (one model call, one version). */
export async function draftProposal(id: string, by: string, opts: DraftOptions = {}, deps?: DraftDeps): Promise<DraftOutcome> {
  const running = inflight.get(id);
  if (running) return running;
  const p = (async () => draftProposalWith(id, by, opts, deps ?? await defaultDraftDeps()))();
  inflight.set(id, p);
  try { return await p; } finally { inflight.delete(id); }
}
