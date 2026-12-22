/**
 * companyDossier - the public research on a prospect, with a source for every fact (2026-12-22).
 *
 *     "the Company research was really weak and really only used to find out the 3 services we
 *      would offer them ... it's half assed"  (Ali, 2026-12-22; he chose the full dossier)
 *
 * WHY. The research step read one page (the homepage) and two Google News feeds. For W.T. Kenney
 * the homepage answered our server with a Cloudflare 403, a 50-project painting firm has no news,
 * and the industry query fell back to "business operations", so the model had the form and a thin
 * interview and nothing else. This asks OpenAI's web search (the tool Weekly Live already uses, on
 * the same key) to read what is public about the company and its industry, then returns a dossier
 * in fixed sections.
 *
 * HONESTY. A fact is kept only when its source is the interview or a URL the search itself returned
 * (`web_search_call.action.sources` and the answer's own citations). A URL the model wrote but did
 * not search is dropped with its fact, so the dossier cannot cite a page nobody read.
 *
 * COST. One call, at most MAX_SEARCHES searches, MAX_OUTPUT_TOKENS out: about $0.10 to $0.40 at the
 * listed price. DAILY_MAX dossiers a day across all clients (ENTERPRISE_DOSSIER_DAILY_MAX), and
 * ENTERPRISE_DOSSIER_ENABLED=false turns it off. The cost is recorded as an ai_event like every call.
 *
 * FAILURE. A timeout, an API error, unreadable JSON or the daily cap returns null with a reason, and
 * research carries on exactly as it did before this existed. Never throws. No retry here: research
 * itself is retried up to MAX_RESEARCH_ATTEMPTS, and a retry inside could bill twice.
 */
import { z } from 'zod';
import { redactSensitive } from '../../utils/piiRedaction';
import { ensureTraceId } from '../../utils/requestContext';
import { classifyError } from '../../utils/errorClassifier';
import { callCost } from '../weeklyLive/modelPrices';

export const DOSSIER_MODEL = process.env.ENTERPRISE_DOSSIER_MODEL || process.env.WEEKLY_LIVE_SEARCH_MODEL || 'gpt-6.2-sol';
const WORKFLOW = 'enterprise_company_dossier';
const MAX_SEARCHES = 12;
const MAX_OUTPUT_TOKENS = 6000;
const TIMEOUT_MS = 180_000;
const WEB_SEARCH_CALL_USD = 0.01;
/** Charged when usage is missing: the worst case, never zero. */
const RESERVE_USD = 0.6;

export const dossierEnabled = (): boolean => (process.env.ENTERPRISE_DOSSIER_ENABLED || 'true').toLowerCase() !== 'false';
export const dossierDailyMax = (): number => {
  const n = Number(process.env.ENTERPRISE_DOSSIER_DAILY_MAX || 20);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 20;
};

/** The sections, in reading order. The key is stored; the label is what a person reads. */
export const SECTIONS = [
  ['profile', 'The company'],
  ['customers_and_work', 'Customers and typical work'],
  ['how_they_work', 'How they work today'],
  ['industry_problem', 'How their industry handles this problem'],
  ['ai_in_industry', 'AI in their industry'],
  ['competitors', 'Peers and competitors'],
  ['unknowns', 'What we could not confirm'],
] as const;
export type SectionKey = (typeof SECTIONS)[number][0];
const SECTION_KEYS = SECTIONS.map(([k]) => k) as [SectionKey, ...SectionKey[]];
const MAX_FACTS = 10;

const fact = z.object({
  text: z.string().trim().min(3).max(500),
  /** A URL from this search, or "interview" for what the client told us. */
  source: z.string().trim().min(1).max(1000),
});
export type DossierFact = z.infer<typeof fact>;

/** A section's list: malformed facts dropped one by one, long lists cut, never the whole answer rejected. */
const facts = z.preprocess(
  (v) => (Array.isArray(v) ? v.filter((x) => fact.safeParse(x).success).slice(0, MAX_FACTS) : []),
  z.array(fact),
);
const sectionsShape = z.object({
  profile: facts, customers_and_work: facts, how_they_work: facts, industry_problem: facts,
  ai_in_industry: facts, competitors: facts, unknowns: facts,
} satisfies Record<SectionKey, unknown>);

export const dossierAnswerSchema = z.object({
  industry: z.string().trim().max(200).catch('not stated').default('not stated'),
  location: z.string().trim().max(200).catch('not stated').default('not stated'),
  sections: z.preprocess((v) => (v && typeof v === 'object' ? v : {}), sectionsShape),
});

export interface Dossier {
  industry: string;
  location: string;
  sections: Partial<Record<SectionKey, DossierFact[]>>;
  sources: string[];
  dropped: number;
  model: string;
  cost_usd: number;
  generated_at: string;
}

export interface DossierInput {
  company: string;
  website: string | null;
  department: string;
  process: string;
  /** The interview write-up, one line per item. */
  interview: string[];
}

export type DossierOutcome = { ok: true; dossier: Dossier } | { ok: false; reason: 'off' | 'daily_cap' | 'failed' | 'unreadable'; message: string };

/** Host plus path, lower case, no query, no trailing slash: how two spellings of one page compare. */
export function urlKey(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return null;
  }
}

type ResponseLike = { output?: Array<Record<string, any>>; output_text?: string; usage?: { input_tokens?: number; output_tokens?: number } };

/** Every URL the search returned or the answer cited. Nothing the model merely typed. */
export function searchedUrls(res: ResponseLike): string[] {
  const out = new Set<string>();
  for (const item of res.output || []) {
    if (item.type === 'web_search_call') {
      for (const s of item.action?.sources || []) if (typeof s?.url === 'string') out.add(s.url);
    }
    if (item.type === 'message') {
      for (const c of item.content || []) {
        for (const a of c?.annotations || []) if (a?.type === 'url_citation' && typeof a.url === 'string') out.add(a.url);
      }
    }
  }
  return [...out];
}

/** Keep a fact only when its source is the interview or a page this search returned. */
export function keepSourced(
  sections: Partial<Record<SectionKey, DossierFact[]>>,
  searched: string[],
): { sections: Partial<Record<SectionKey, DossierFact[]>>; dropped: number; used: string[] } {
  const allowed = new Map<string, string>();
  for (const u of searched) {
    const k = urlKey(u);
    if (k) allowed.set(k, u);
  }
  const used = new Set<string>();
  let dropped = 0;
  const kept: Partial<Record<SectionKey, DossierFact[]>> = {};
  for (const [key] of SECTIONS) {
    const facts: DossierFact[] = [];
    for (const f of sections[key] || []) {
      const plain = { text: f.text.replace(/[–—]/g, '-'), source: f.source };
      if (/^interview$/i.test(f.source)) { facts.push({ ...plain, source: 'interview' }); continue; }
      const k = urlKey(f.source);
      const real = k ? allowed.get(k) : undefined;
      if (!real) { dropped += 1; continue; }
      used.add(real);
      facts.push({ ...plain, source: real });
    }
    if (facts.length) kept[key] = facts;
  }
  return { sections: kept, dropped, used: [...used] };
}

/** The first {...} in the answer, parsed and checked. null when there is none or it is the wrong shape. */
export function parseAnswer(text: string): z.infer<typeof dossierAnswerSchema> | null {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const parsed = dossierAnswerSchema.safeParse(JSON.parse(m[0]));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function dossierPrompt(d: DossierInput): string {
  const where = d.website ? `Their website is ${d.website}. If it cannot be opened, find what other public pages say about them.` : 'No website was given; find them by name.';
  return `Research this company for a consultant who meets them next week. Search the web: their own site, directories, trade associations, project listings, press, job postings, public records and industry sources.
Company: ${JSON.stringify(d.company)}. ${where}
Area they want help with: ${JSON.stringify(d.department || 'not stated')}. The process they described: ${JSON.stringify(d.process || 'not stated')}.
What they told us in their interview (source "interview"):
${d.interview.length ? d.interview.map((x) => `- ${x}`).join('\n') : '- nothing recorded'}

Fill these sections, up to 8 facts each, most useful first:
${SECTIONS.map(([k, label]) => `- ${k}: ${label}`).join('\n')}
For profile: what they do, where, roughly how big, how long in business, ownership. For customers_and_work: who they work for and notable projects. For how_they_work: the systems, roles and handoffs from the interview plus anything public (job postings name tools). For industry_problem: how companies like this usually handle the problem they described, where it typically fails, and any rule, contract term or deadline that applies. For ai_in_industry: who in their industry is using AI or software for this, and what it does. For competitors: named peers in their market. For unknowns: what you looked for and could not confirm.

Rules: every fact is one plain sentence with ONE source, either the exact URL of a page you found in this search or "interview". Never state anything you did not find. If a section has nothing, leave it empty. A different company with a similar name is NOT this company; skip it. No em or en dashes.
Return JSON only: {"industry":"short label","location":"city and state or not stated","sections":{${SECTION_KEYS.map((k) => `"${k}":[{"text":"","source":""}]`).join(',')}}}`;
}

export function dossierCost(usage: ResponseLike['usage'], searches: number): number {
  return callCost(DOSSIER_MODEL, usage, RESERVE_USD) + searches * WEB_SEARCH_CALL_USD;
}

/** The one network call. `create` is injectable so tests never reach OpenAI. */
export async function buildDossier(
  d: DossierInput,
  opts: { usedToday: () => Promise<number>; create?: (body: Record<string, unknown>) => Promise<ResponseLike> },
): Promise<DossierOutcome> {
  if (!dossierEnabled()) return { ok: false, reason: 'off', message: 'ENTERPRISE_DOSSIER_ENABLED is false' };
  if ((await opts.usedToday()) >= dossierDailyMax()) return { ok: false, reason: 'daily_cap', message: `the limit of ${dossierDailyMax()} dossiers a day is reached` };

  // Loaded here, not at the top: the event logger opens the database, and research (which imports
  // this module) is loaded by code and tests that have none.
  const { emitAiEvent } = await import('../aiEventService');
  const create = opts.create || (async (body: Record<string, unknown>) => {
    const { getInstrumentedOpenAI } = await import('../openaiInstrumented');
    const client = getInstrumentedOpenAI({ workflow_id: WORKFLOW }, { timeout: TIMEOUT_MS, maxRetries: 0 });
    return client.responses.create(body as never) as unknown as ResponseLike;
  });
  const t0 = Date.now();
  const event = { event_type: 'llm.call' as const, external_system: 'openai', workflow_id: WORKFLOW, trace_id: ensureTraceId(), model: DOSSIER_MODEL, cache_hit: false };
  let res: ResponseLike;
  try {
    res = await create({
      model: DOSSIER_MODEL,
      tools: [{ type: 'web_search', search_context_size: 'medium' }],
      include: ['web_search_call.action.sources'],
      input: redactSensitive(dossierPrompt(d)),
      max_output_tokens: MAX_OUTPUT_TOKENS,
      max_tool_calls: MAX_SEARCHES,
    });
  } catch (err) {
    emitAiEvent({ ...event, outcome: 'failure', error_class: classifyError(err), duration_ms: Date.now() - t0 }).catch(() => undefined);
    return { ok: false, reason: 'failed', message: String((err as Error)?.message || err).slice(0, 200) };
  }
  const searches = (res.output || []).filter((o) => o.type === 'web_search_call').length;
  const costUsd = dossierCost(res.usage, searches);
  emitAiEvent({ ...event, outcome: 'success', prompt_tokens: res.usage?.input_tokens ?? null, completion_tokens: res.usage?.output_tokens ?? null,
    cost_usd: costUsd, duration_ms: Date.now() - t0 }).catch(() => undefined); // telemetry never fails the research

  const answer = parseAnswer(res.output_text || '');
  if (!answer) return { ok: false, reason: 'unreadable', message: 'the search answer was not the expected JSON' };
  const kept = keepSourced(answer.sections, searchedUrls(res));
  return {
    ok: true,
    dossier: {
      industry: answer.industry, location: answer.location, sections: kept.sections, sources: kept.used,
      dropped: kept.dropped, model: DOSSIER_MODEL, cost_usd: Math.round(costUsd * 10000) / 10000, generated_at: new Date().toISOString(),
    },
  };
}

/** The dossier as plain lines for the research prompt. Sources travel with each fact. */
export function dossierForPrompt(d: Dossier | null | undefined): string {
  if (!d) return 'No public research could be done.';
  const lines = [`Industry: ${d.industry}. Location: ${d.location}.`];
  for (const [key, label] of SECTIONS) {
    const facts = d.sections[key] || [];
    if (!facts.length) continue;
    lines.push(`${label}:`, ...facts.map((f) => `- ${f.text} (${f.source === 'interview' ? 'interview' : 'public source'})`));
  }
  return lines.join('\n');
}

/** Count of facts across all sections. */
export const factCount = (d: Pick<Dossier, 'sections'> | null | undefined): number =>
  d ? Object.values(d.sections).reduce((n, xs) => n + (xs?.length || 0), 0) : 0;
