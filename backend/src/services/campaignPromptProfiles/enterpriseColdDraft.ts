/**
 * One enterprise cold draft: screen it, rewrite once with the problems stated, and report
 * whether it may be sent (2026-12-06, session CC-20261125-k4vd).
 *
 * Kept out of schedulerService (already far past the size ceiling) so the rule can be tested
 * without the scheduler. The generator is injected, so tests never call OpenAI.
 * Bounded: at most ONE extra generation per email, never a loop.
 */
import type { GenerateMessageParams, GenerateMessageResult } from '../aiMessageService';
import { parseFactBank, profileLinksFor, rewriteInstruction, screenEnterpriseColdDraft } from './enterpriseColdProfile';
import { stepWantsCaseStudy } from './enterpriseColdIndustry';

export interface ColdDraftOutcome {
  ok: boolean;
  result: GenerateMessageResult;
  problems: string[];
  rewrites: number;
}

interface ScreenRules { links: string[]; previousSubjects: string[]; othersSubjects: string[]; facts: string[]; requiredOneOf: string[]; company: string | null }

function screen(r: GenerateMessageResult, rules: ScreenRules): string[] {
  return screenEnterpriseColdDraft({
    subject: r.subject || '',
    body: r.body || '',
    ...rules,
    bannedRuleIds: (r.copy_flags || []).map((f) => f.rule_id),
  });
}

export async function draftEnterpriseCold(
  params: GenerateMessageParams,
  first: GenerateMessageResult,
  generate: (p: GenerateMessageParams) => Promise<GenerateMessageResult>,
): Promise<ColdDraftOutcome> {
  const rules: ScreenRules = {
    links: profileLinksFor(params.compositeContext),
    previousSubjects: params.compositeContext?.campaign?.enterpriseCold?.seriesSubjects || [],
    othersSubjects: params.compositeContext?.campaign?.enterpriseCold?.othersSubjects || [],
    facts: parseFactBank(params.campaignContext?.system_prompt || ''),
    requiredOneOf: stepWantsCaseStudy(params.ai_instructions)
      ? (params.compositeContext?.campaign?.enterpriseCold?.caseStudies || []).map((c) => c.url)
      : [],
    company: params.compositeContext?.lead?.company || null,
  };
  const problems = screen(first, rules);
  if (problems.length === 0) return { ok: true, result: first, problems: [], rewrites: 0 };

  const second = await generate({ ...params, ai_instructions: `${params.ai_instructions}${rewriteInstruction(problems)}` });
  const left = screen(second, rules);
  const tokens = (first.tokens_used || 0) + (second.tokens_used || 0);
  return { ok: left.length === 0, result: { ...second, tokens_used: tokens }, problems: left, rewrites: 1 };
}
