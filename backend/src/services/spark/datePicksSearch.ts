/**
 * Date Night Picks - the one network call: OpenAI web search for REAL date options near home.
 *
 * Same pattern as enterpriseIntake/companyDossier: the Responses API with the web_search tool on the
 * production OpenAI key (no new service), one call a week, bounded by a timeout and a tool-call cap, no SDK
 * retry (a retry could bill twice), and the answer kept only where its link is a page the search actually
 * returned. A movie needs a showtime from a theater or ticketing page; a place needs its own page or a
 * listing. Nothing the model merely typed survives (datePicksLogic.rejectReason).
 *
 * Failure path: any error or an unreadable answer returns { ok: false } and the weekly job sends nothing
 * that week rather than something invented; the job logs it and the next Monday tries again.
 */
import { z } from 'zod';
import { urlKey, searchedUrls, DOSSIER_MODEL } from '../enterpriseIntake/companyDossier';
import { DateOption, DateWindow, MAX_COST_USD, EASY_MAX_USD, SPECIAL_MIN_USD } from './datePicksLogic';
import { prettyDay, prettyTime } from './sparkLogic';

export const SEARCH_MODEL = process.env.SPARK_DATE_SEARCH_MODEL || DOSSIER_MODEL;
const TIMEOUT_MS = 180_000;
const MAX_SEARCHES = 12;
const MAX_OUTPUT_TOKENS = 6000;
const WORKFLOW = 'spark_date_picks';
export const HOME_AREA = 'Rowlett, Garland, Wylie and Rockwall, northeast of Dallas, Texas';

const KINDS = ['movie', 'massage', 'treat', 'dinner', 'outdoor', 'event', 'other'] as const;
const CandidateSchema = z.object({
  windowId: z.string().max(40),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  title: z.string().min(3).max(120),
  kind: z.enum(KINDS).catch('other'),
  venue: z.string().min(2).max(160),
  url: z.string().max(1000).regex(/^https?:\/\//),
  costUsd: z.number().min(0).max(5000),
  why: z.string().min(3).max(240),
});
const AnswerSchema = z.object({ options: z.array(z.unknown()).max(20) });

export type ResponseLike = { output?: Array<Record<string, any>>; output_text?: string; usage?: { input_tokens?: number; output_tokens?: number } };
export type Create = (body: Record<string, unknown>) => Promise<ResponseLike>;

export function searchPrompt(windows: DateWindow[], avoid: string[]): string {
  const lines = windows.map((w) => `${w.id}: ${prettyDay(w.date)}, free ${prettyTime(w.start)} to ${prettyTime(w.end)} (${w.band})`);
  return `Find real date-night options for a married couple with children who live in ${HOME_AREA}.

Use web search. Every option must be something they can really do in one of these free windows:
${lines.join('\n')}

Propose 9 to 12 options, best first, spread across the windows, mostly on the weekend. Include:
- at least 2 movies now playing at a theater within 20 minutes (for example B&B Theatres Wylie 12), each with a real showtime inside its window, taken from the theater's or a ticketing site's showtimes page;
- at least 1 couples massage at a spa within 25 minutes;
- at least 2 cheap and easy ones under $${EASY_MAX_USD} for two (ice cream, dessert, coffee, a lit lakeside walk);
- at least 1 special one ($${SPECIAL_MIN_USD} or more) and the rest in between (dinner, live music, a local event that week).
Nothing over $${MAX_COST_USD} for two. It is dark by about 5:30 PM in winter, so evening outdoor plans must be lit and busy.
Do not suggest any of these again: ${avoid.length ? avoid.join('; ') : '(none)'}.

Rules:
- "url" is the page that proves it: the showtimes page for a movie, the business's own page or listing for a place, the event page for an event. Never make up a business, showtime, event or URL; leave an option out instead.
- "start" is a 24-hour time inside its window; for a movie it is the real showtime.
- "costUsd" is a realistic estimate for two people.
- "why" is one short sentence on why it makes a good date (no em dashes).

Reply with only this JSON:
{"options": [{"windowId": "<window id>", "start": "HH:MM", "title": "short name", "kind": "${KINDS.join('|')}", "venue": "place name, city", "url": "https://...", "costUsd": 0, "why": "one sentence"}]}`;
}

/** The candidates in the answer, shape-checked one by one (one bad item never sinks the rest). */
export function parseCandidates(text: string, windows: DateWindow[]): DateOption[] {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return [];
  let raw: unknown;
  try { raw = JSON.parse(m[0]); } catch { return []; }
  const top = AnswerSchema.safeParse(raw);
  if (!top.success) return [];
  const out: DateOption[] = [];
  top.data.options.forEach((item, i) => {
    const c = CandidateSchema.safeParse(item);
    if (!c.success) return;
    const w = windows.find((x) => x.id === c.data.windowId);
    out.push({
      id: `o${i + 1}`, windowId: c.data.windowId, band: w ? w.band : 'weekend', date: w ? w.date : '',
      start: c.data.start, title: c.data.title.replace(/[–—]/g, '-'), kind: c.data.kind, venue: c.data.venue.replace(/[–—]/g, '-'),
      url: c.data.url, costUsd: Math.round(c.data.costUsd), why: c.data.why.replace(/[–—]/g, '-'),
    });
  });
  return out;
}

export type SearchOutcome = { ok: true; candidates: DateOption[]; sourced: Set<string>; model: string } | { ok: false; reason: string };

/** One web search for the week. `create` is injectable so tests never reach OpenAI. */
export async function searchDateOptions(windows: DateWindow[], avoid: string[], create?: Create): Promise<SearchOutcome> {
  if (!windows.length) return { ok: false, reason: 'no free windows this week' };
  const { emitAiEvent } = await import('../aiEventService');
  const { ensureTraceId } = await import('../../utils/requestContext');
  const { classifyError } = await import('../../utils/errorClassifier');
  const call: Create = create || (async (body) => {
    const { getInstrumentedOpenAI } = await import('../openaiInstrumented');
    const client = getInstrumentedOpenAI({ workflow_id: WORKFLOW }, { timeout: TIMEOUT_MS, maxRetries: 0 });
    return client.responses.create(body as never) as unknown as ResponseLike;
  });
  const t0 = Date.now();
  const event = { event_type: 'llm.call' as const, external_system: 'openai', workflow_id: WORKFLOW, trace_id: ensureTraceId(), model: SEARCH_MODEL, cache_hit: false };
  let res: ResponseLike;
  try {
    res = await call({
      model: SEARCH_MODEL,
      tools: [{ type: 'web_search', search_context_size: 'medium', user_location: { type: 'approximate', country: 'US', region: 'Texas', city: 'Rowlett' } }],
      include: ['web_search_call.action.sources'],
      input: searchPrompt(windows, avoid),
      max_output_tokens: MAX_OUTPUT_TOKENS,
      max_tool_calls: MAX_SEARCHES,
    });
  } catch (err) {
    emitAiEvent({ ...event, outcome: 'failure', error_class: classifyError(err), duration_ms: Date.now() - t0 }).catch(() => undefined);
    return { ok: false, reason: `search failed: ${String((err as Error)?.message || err).slice(0, 160)}` };
  }
  emitAiEvent({ ...event, outcome: 'success', prompt_tokens: res.usage?.input_tokens ?? null, completion_tokens: res.usage?.output_tokens ?? null,
    duration_ms: Date.now() - t0 }).catch(() => undefined); // telemetry never fails the search
  const candidates = parseCandidates(res.output_text || '', windows);
  if (!candidates.length) return { ok: false, reason: 'the search answer had no readable options' };
  const sourced = new Set(searchedUrls(res).map(urlKey).filter((k): k is string => !!k));
  return { ok: true, candidates, sourced, model: SEARCH_MODEL };
}

export { urlKey };
