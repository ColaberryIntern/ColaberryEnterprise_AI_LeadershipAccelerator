/**
 * Voice Studio website import, step 3: the import record (voice_knowledge_imports) and applying approved drafts
 * to a knowledge source. The background run itself is siteImportRun.ts.
 *
 *   start   a full admin gives a source and a website address. ONE run per source at a time (a partial unique
 *           index): pressing Import again while one runs returns that run. The run itself is in-process and
 *           not awaited by the request (reading ~25 pages and drafting takes about a minute).
 *   run     crawl (siteCrawl.ts), draft (siteImportDrafts.ts), then the record is 'ready' with its drafts, or
 *           'failed' with an error class. A run whose process died is 'running' forever, so any read marks a run
 *           older than STALE_MINUTES 'failed' (Abandoned) and a new one can start. No retry: the admin presses
 *           Import again.
 *   apply   the drafts the admin ticked become entries through knowledgeStore (the same audited add/edit as the
 *           Knowledge screen): new -> added, changed -> that entry's wording replaced, same -> nothing to write.
 *           Idempotent: an applied draft is skipped, and add/edit are themselves idempotent, so a double click or
 *           a retry after a failure writes nothing twice. Calls see an applied answer on their next lookup.
 *
 * Nothing a caller said is stored here: only the address, page titles and the drafted answers.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import { voiceAudit } from '../ops/voiceAudit';
import { knowledgeStore } from './knowledgeStore';
import { productionCrawlDeps } from './siteCrawl';
import { reviewDrafts, type Draft, type ReviewedDraft } from './siteImportDrafts';
import { productionDraftModel, type RunDeps } from './siteImportRun';

const T = LEGACY_TENANT_ID;
export const STALE_MINUTES = 10;

export interface ImportView {
  id: string; url: string; state: 'running' | 'ready' | 'failed'; errorClass: string | null;
  pages: Array<{ url: string; title: string }>; failedPages: number; dropped: number;
  drafts: ReviewedDraft[]; createdAt: string;
}
interface Row {
  id: string; url: string; state: ImportView['state']; error_class: string | null; pages: ImportView['pages'];
  drafts: Draft[]; applied: string[]; failed_pages: number; dropped: number; created_at: string;
}

const q = <R extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<R>(sql, { replacements: { t: T, ...replacements }, type: QueryTypes.SELECT });

async function abandonStale(key: string): Promise<void> {
  await q(`UPDATE voice_knowledge_imports SET state = 'failed', error_class = 'Abandoned', updated_at = NOW()
            WHERE tenant_id = :t AND source_key = :k AND state = 'running' AND created_at < NOW() - make_interval(mins => :m) RETURNING id`, { k: key, m: STALE_MINUTES });
}

export const siteImportStore = {
  /** Start a run, or return the one already running for this source. */
  start: async (key: string, url: string, actor: string): Promise<{ id: string; started: boolean }> => {
    await abandonStale(key);
    const [row] = await q<{ id: string }>(
      `INSERT INTO voice_knowledge_imports (tenant_id, source_key, url, created_by) VALUES (:t, :k, :u, :a)
         ON CONFLICT (tenant_id, source_key) WHERE state = 'running' DO NOTHING RETURNING id`, { k: key, u: url, a: actor });
    if (row) { await voiceAudit({ actor, action: 'voice_knowledge_import_started', entity: 'voice_knowledge', id: row.id, newValues: { sourceKey: key, url } }); return { id: row.id, started: true }; }
    const [running] = await q<{ id: string }>("SELECT id FROM voice_knowledge_imports WHERE tenant_id = :t AND source_key = :k AND state = 'running'", { k: key });
    return { id: running.id, started: false };
  },

  finish: (id: string, r: { pages: ImportView['pages']; drafts: Draft[]; dropped: number; failedPages: number }) => q(
    `UPDATE voice_knowledge_imports SET state = 'ready', pages = CAST(:p AS jsonb), drafts = CAST(:d AS jsonb), dropped = :dr, failed_pages = :f, updated_at = NOW()
      WHERE tenant_id = :t AND id = :id AND state = 'running' RETURNING id`,
    { id, p: JSON.stringify(r.pages), d: JSON.stringify(r.drafts), dr: r.dropped, f: r.failedPages }),

  fail: (id: string, errorClass: string, failedPages = 0) => q(
    `UPDATE voice_knowledge_imports SET state = 'failed', error_class = :e, failed_pages = :f, updated_at = NOW()
      WHERE tenant_id = :t AND id = :id AND state = 'running' RETURNING id`, { id, e: errorClass.slice(0, 80), f: failedPages }),

  /** The newest run for the source, its drafts compared with the source's active entries. null when none. */
  latest: async (key: string): Promise<ImportView | null> => {
    await abandonStale(key);
    const [row] = await q<Row>(
      `SELECT id, url, state, error_class, pages, drafts, applied, failed_pages, dropped, created_at FROM voice_knowledge_imports
        WHERE tenant_id = :t AND source_key = :k ORDER BY created_at DESC LIMIT 1`, { k: key });
    if (!row) return null;
    const active = (await knowledgeStore.listEntries(key)).filter((e) => e.status === 'active');
    return {
      id: row.id, url: row.url, state: row.state, errorClass: row.error_class, pages: row.pages, failedPages: row.failed_pages, dropped: row.dropped,
      drafts: reviewDrafts(row.drafts, active, new Set(row.applied)), createdAt: row.created_at,
    };
  },

  /** Apply the ticked drafts of a READY run (see the header). Unknown ids are ignored. */
  apply: async (key: string, importId: string, draftIds: readonly string[], actor: string): Promise<{ added: number; changed: number; unchanged: number } | 'not_ready'> => {
    const view = await siteImportStore.latest(key);
    if (!view || view.id !== importId || view.state !== 'ready') return 'not_ready';
    const pick = new Set(draftIds);
    const out = { added: 0, changed: 0, unchanged: 0 };
    const done: string[] = [];
    for (const d of view.drafts) {
      if (!pick.has(d.id) || d.applied) continue;
      if (d.state === 'new') {
        const r = await knowledgeStore.addEntry(key, { title: d.title, content: d.content }, actor);
        if (r.created) out.added += 1; else if (r.sameContent) out.unchanged += 1; else continue; // another title holder appeared: leave it for review
      } else if (d.state === 'changed' && d.entryId) {
        const r = await knowledgeStore.changeEntry(key, d.entryId, { content: d.content }, actor);
        if (r !== true) continue;
        out.changed += 1;
      } else out.unchanged += 1;
      done.push(d.id);
    }
    if (done.length > 0) {
      await q(`UPDATE voice_knowledge_imports SET applied = (SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements(applied || CAST(:ids AS jsonb)) v), updated_at = NOW()
                WHERE tenant_id = :t AND id = :id RETURNING id`, { id: importId, ids: JSON.stringify(done) });
    }
    return out;
  },
};

export const productionRunDeps = (): RunDeps => ({ crawl: productionCrawlDeps(), model: productionDraftModel(), store: siteImportStore });
