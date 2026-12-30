/**
 * Voice Studio website import: the background run (crawl, then draft, then record the outcome). Kept apart from
 * siteImportStore.ts so it holds no database code: the store it writes to is passed in.
 * Never throws: every outcome ends as 'ready' or 'failed' on the import record. No retry (the admin presses
 * Import again); a run whose process dies is marked Abandoned by siteImportStore after STALE_MINUTES.
 */
import { tapVoiceLog } from '../ops/opsMetrics';
import { crawlSite, type CrawlDeps } from './siteCrawl';
import { draftAnswers, DRAFT_TIMEOUT_MS, PROMPT_VERSION, type Draft, type DraftModel } from './siteImportDrafts';

export interface ImportOutcomeStore {
  finish: (id: string, r: { pages: Array<{ url: string; title: string }>; drafts: Draft[]; dropped: number; failedPages: number }) => Promise<unknown>;
  fail: (id: string, errorClass: string, failedPages?: number) => Promise<unknown>;
}

const log = (event: string, outcome: 'success' | 'failure', context: object, errorClass?: string) =>
  console.log(JSON.stringify(tapVoiceLog({ level: outcome === 'success' ? 'info' : 'warn', service: 'voice-studio', event, outcome, ...(errorClass ? { error_class: errorClass } : {}), context })));

export interface RunDeps { crawl: CrawlDeps; model: DraftModel; store: ImportOutcomeStore }

/** The background run. Never throws: every outcome ends as 'ready' or 'failed' on the record. */
export async function runSiteImport(id: string, url: string, d: RunDeps): Promise<void> {
  const t0 = Date.now();
  let failedPages = 0;
  try {
    const crawl = await crawlSite(url, d.crawl);
    failedPages = crawl.failed;
    if (crawl.pages.length === 0) { await d.store.fail(id, 'SiteUnreadable', failedPages); log('voice_knowledge_import_failed', 'failure', { id, duration_ms: Date.now() - t0 }, 'SiteUnreadable'); return; }
    const { drafts, dropped } = await draftAnswers(crawl.pages, d.model);
    await d.store.finish(id, { pages: crawl.pages.map((p) => ({ url: p.url, title: p.title })), drafts, dropped, failedPages });
    log('voice_knowledge_import_ready', 'success', { id, pages: crawl.pages.length, drafts: drafts.length, dropped, failedPages, duration_ms: Date.now() - t0 });
  } catch (e) {
    const errorClass = (e as { name?: string })?.name || 'ImportError';
    log('voice_knowledge_import_failed', 'failure', { id, duration_ms: Date.now() - t0 }, errorClass);
    await d.store.fail(id, errorClass, failedPages).catch((err: unknown) => log('voice_knowledge_import_fail_write_failed', 'failure', { id }, (err as { name?: string })?.name || 'DbError'));
  }
}

/** The production model: the repo default text model, JSON reply, temperature 0, no client retries. */
export const productionDraftModel = (): DraftModel => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the instrumented client loads the ai_events model
  const { getInstrumentedOpenAI } = require('../../openaiInstrumented') as typeof import('../../openaiInstrumented');
  const client = getInstrumentedOpenAI({ workflow_id: 'voice_knowledge_import', prompt_version: PROMPT_VERSION });
  return async (req, signal) => {
    const resp = await client.chat.completions.create({
      model: process.env.AI_MODEL || 'gpt-4o-mini', max_tokens: req.maxTokens, temperature: 0, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
    }, { signal, timeout: DRAFT_TIMEOUT_MS, maxRetries: 0 });
    return resp.choices[0]?.message?.content ?? null;
  };
};
