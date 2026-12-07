/**
 * One enterprise cold draft: screen it, rewrite once with the problems stated, and report
 * whether it may be sent (2026-12-06, session CC-20261125-k4vd).
 *
 * Kept out of schedulerService (already far past the size ceiling) so the rule can be tested
 * without the scheduler. The generator is injected, so tests never call OpenAI.
 * Bounded: at most ONE extra generation per email, never a loop.
 */
import type { GenerateMessageParams, GenerateMessageResult } from '../aiMessageService';
import { profileAllowedLinks, rewriteInstruction, screenEnterpriseColdDraft } from './enterpriseColdProfile';

export interface ColdDraftOutcome {
  ok: boolean;
  result: GenerateMessageResult;
  problems: string[];
  rewrites: number;
}

function screen(r: GenerateMessageResult, links: string[]): string[] {
  return screenEnterpriseColdDraft({
    subject: r.subject || '',
    body: r.body || '',
    links,
    bannedRuleIds: (r.copy_flags || []).map((f) => f.rule_id),
  });
}

export async function draftEnterpriseCold(
  params: GenerateMessageParams,
  first: GenerateMessageResult,
  generate: (p: GenerateMessageParams) => Promise<GenerateMessageResult>,
): Promise<ColdDraftOutcome> {
  const links = profileAllowedLinks(params.compositeContext?.campaign?.allowedLinks);
  const problems = screen(first, links);
  if (problems.length === 0) return { ok: true, result: first, problems: [], rewrites: 0 };

  const second = await generate({ ...params, ai_instructions: `${params.ai_instructions}${rewriteInstruction(problems)}` });
  const left = screen(second, links);
  const tokens = (first.tokens_used || 0) + (second.tokens_used || 0);
  return { ok: left.length === 0, result: { ...second, tokens_used: tokens }, problems: left, rewrites: 1 };
}
