/**
 * AB3.2: knowledge sources and entries an admin manages in the console (voice_knowledge_sources /
 * voice_knowledge_entries), and the keyword search a call uses. Every write is audited (audit_logs,
 * entity 'voice_knowledge') in the same transaction. Search reads ONLY the sources it is given (a version's
 * kb_refs) and only active entries, so an agent without a source cannot read it.
 *
 * Search is deliberately simple and deterministic, the same kind as Maya's admissions lookup: each query word
 * of 3+ letters is matched case-insensitively against title and content (bound ILIKE patterns, never SQL
 * text), ranked by how many words match, newest first on ties.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import { voiceAudit } from '../ops/voiceAudit';

export interface KnowledgeSource { source_key: string; name: string; brand_slug: string; entries: number }
export interface KnowledgeEntry { id: string; source_key: string; title: string; content: string; status: 'active' | 'retired'; updated_at: string }

const T = LEGACY_TENANT_ID;
const MAX_WORDS = 8;

/** The words a search matches on: 3+ letters, lower-cased, de-duplicated, at most 8. Pure. */
export function searchWords(question: string): string[] {
  return [...new Set(question.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, MAX_WORDS);
}
const like = (w: string) => `%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export const knowledgeStore = {
  listSources: () => sequelize.query<KnowledgeSource>(
    `SELECT s.source_key, s.name, s.brand_slug, COUNT(e.id) FILTER (WHERE e.status = 'active')::int AS entries
       FROM voice_knowledge_sources s LEFT JOIN voice_knowledge_entries e ON e.tenant_id = s.tenant_id AND e.source_key = s.source_key
      WHERE s.tenant_id = :t GROUP BY s.source_key, s.name, s.brand_slug ORDER BY s.name`, { replacements: { t: T }, type: QueryTypes.SELECT }),

  sourceKeys: async (): Promise<Set<string>> => new Set((await sequelize.query<{ source_key: string }>(
    'SELECT source_key FROM voice_knowledge_sources WHERE tenant_id = :t', { replacements: { t: T }, type: QueryTypes.SELECT })).map((r) => r.source_key)),

  createSource: (s: { key: string; name: string; brandSlug: string }, actor: string) => sequelize.transaction(async (t) => {
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO voice_knowledge_sources (tenant_id, source_key, name, brand_slug, created_by) VALUES (:t, :k, :n, :b, :a)
       ON CONFLICT (tenant_id, source_key) DO NOTHING RETURNING id`,
      { replacements: { t: T, k: s.key, n: s.name, b: s.brandSlug, a: actor }, type: QueryTypes.SELECT, transaction: t });
    if (rows[0]) await voiceAudit({ actor, action: 'voice_knowledge_source_created', entity: 'voice_knowledge', id: rows[0].id, newValues: { sourceKey: s.key, name: s.name } }, t);
    return { created: rows.length === 1 };
  }),

  listEntries: (key: string) => sequelize.query<KnowledgeEntry>(
    `SELECT id, source_key, title, content, status, updated_at FROM voice_knowledge_entries
      WHERE tenant_id = :t AND source_key = :k ORDER BY status, updated_at DESC LIMIT 500`, { replacements: { t: T, k: key }, type: QueryTypes.SELECT }),

  addEntry: (key: string, e: { title: string; content: string }, actor: string) => sequelize.transaction(async (t) => {
    const [row] = await sequelize.query<{ id: string }>(
      'INSERT INTO voice_knowledge_entries (tenant_id, source_key, title, content, updated_by) VALUES (:t, :k, :ti, :c, :a) RETURNING id',
      { replacements: { t: T, k: key, ti: e.title, c: e.content, a: actor }, type: QueryTypes.SELECT, transaction: t });
    await voiceAudit({ actor, action: 'voice_knowledge_entry_added', entity: 'voice_knowledge', id: row.id, newValues: { sourceKey: key, title: e.title, chars: e.content.length } }, t);
    return { id: row.id };
  }),

  /** Edit or retire one entry of a source. Returns false (and writes nothing) when no such entry. */
  changeEntry: (key: string, id: string, change: { title?: string; content?: string; status?: 'active' | 'retired' }, actor: string) => sequelize.transaction(async (t) => {
    const rows = await sequelize.query<{ id: string }>(
      `UPDATE voice_knowledge_entries SET title = COALESCE(:ti, title), content = COALESCE(:c, content), status = COALESCE(:s, status), updated_by = :a, updated_at = NOW()
        WHERE tenant_id = :t AND source_key = :k AND id = :id RETURNING id`,
      { replacements: { t: T, k: key, id, ti: change.title ?? null, c: change.content ?? null, s: change.status ?? null, a: actor }, type: QueryTypes.SELECT, transaction: t });
    if (rows.length !== 1) return false;
    await voiceAudit({ actor, action: change.status === 'retired' ? 'voice_knowledge_entry_retired' : 'voice_knowledge_entry_changed', entity: 'voice_knowledge', id, newValues: { sourceKey: key, fields: Object.keys(change) } }, t);
    return true;
  }),

  /** Active entries of the GIVEN sources that match the question, best first. No sources = nothing. */
  search: async (sources: readonly string[], question: string, limit: number): Promise<Array<{ id: string; title: string; content: string }>> => {
    const words = searchWords(question);
    if (sources.length === 0 || words.length === 0) return [];
    const reps: Record<string, unknown> = { t: T, limit };
    const sourceParams = sources.map((s, i) => { reps[`s${i}`] = s; return `:s${i}`; });
    const score = words.map((w, i) => { reps[`w${i}`] = like(w); return `(CASE WHEN title ILIKE :w${i} OR content ILIKE :w${i} THEN 1 ELSE 0 END)`; }).join(' + ');
    return sequelize.query<{ id: string; title: string; content: string }>(
      `SELECT id, title, content FROM (SELECT id, title, content, updated_at, (${score}) AS score FROM voice_knowledge_entries
          WHERE tenant_id = :t AND status = 'active' AND source_key IN (${sourceParams.join(', ')})) m
        WHERE score > 0 ORDER BY score DESC, updated_at DESC LIMIT :limit`, { replacements: reps, type: QueryTypes.SELECT });
  },
};
