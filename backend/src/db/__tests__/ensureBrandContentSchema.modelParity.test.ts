import fs from 'fs';
import path from 'path';
import {
  BRAND_AI_USAGE_KINDS,
  BRAND_CONTENT_SCHEMA_STATEMENTS,
  REQUIRED_INDEXES,
  SLOT_STATES,
  ensureBrandContentSchema,
} from '../ensureBrandContentSchema';
import {
  BrandAiUsage,
  BrandContentProducer,
  BrandYoutubeChannel,
  BrandContentActionToken,
  BrandContentApprovalDigest,
  BrandContentProgram,
  BrandContentProgramEdit,
  ContentPlanSlot,
  ClipSuggestion,
  MediaTranscript,
  VideoBrief,
  ContentPerformanceSnapshot,
  BrandContentScorecard,
} from '../../models/brandContentModels';

/**
 * BE1.1 model and DDL parity for the four Brand Content Engine tables, plus idempotency of the ensure.
 * Column lists are written out literally (never derived from the model, which would only prove the code
 * equals itself) and compared as sets against both the DDL and the Sequelize model.
 */
const SRC = fs.readFileSync(path.join(__dirname, '..', 'ensureBrandContentSchema.ts'), 'utf8');
const DDL = BRAND_CONTENT_SCHEMA_STATEMENTS.join('\n');

function ddlColumns(table: string): string[] {
  const start = DDL.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = DDL.slice(start, DDL.indexOf('\n   )', start));
  return [...body.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]);
}

const PROGRAMS = ['id', 'tenant_id', 'brand_id', 'voice', 'pillars', 'slot_grid', 'series', 'ctas', 'approver_admin_id',
  'channel_account_id', 'landing_page_id', 'link_placement', 'autonomy_level', 'digest_time_local', 'daily_ai_cap_usd',
  'clip_cutter_enabled', 'enabled', 'created_at', 'updated_at'];
const EDITS = ['id', 'program_id', 'actor_admin_id', 'diff', 'created_at'];
const SLOTS = ['id', 'tenant_id', 'brand_id', 'local_date', 'slot_key', 'scheduled_for', 'pillar', 'format', 'fallback_format',
  'cta_audience', 'idea_item_id', 'content_item_id', 'state', 'reason', 'mix_report', 'created_at', 'updated_at'];
const USAGE = ['id', 'brand_id', 'usage_date', 'kind', 'cost_usd', 'calls', 'updated_at'];
const TOKENS = ['id', 'brand_id', 'slot_id', 'content_item_id', 'revision', 'action', 'token_hash', 'actor_admin_id', 'actor_email',
  'expires_at', 'used_at', 'outcome', 'created_at'];
const DIGESTS = ['id', 'brand_id', 'digest_date', 'sent_at', 'message_ref', 'item_ids', 'created_at'];
const TRANSCRIPTS = ['id', 'brand_id', 'media_asset_id', 'provider', 'status', 'segments', 'text', 'duration_s', 'error_class', 'attempts',
  'started_at', 'recording_started_at', 'created_at', 'updated_at'];
const CLIPS = ['id', 'brand_id', 'source_asset_id', 'start_ms', 'end_ms', 'hook', 'problem', 'confidence', 'status', 'derived_asset_id', 'spec',
  'produce_status', 'produce_error', 'produce_attempts', 'created_at', 'updated_at'];
const BRIEFS = ['id', 'tenant_id', 'brand_id', 'slot_id', 'local_date', 'slot_key', 'series_key', 'series_name', 'host', 'format', 'script_kind',
  'script', 'script_hash', 'hook', 'on_screen_text', 'length_s_min', 'length_s_max', 'aspect_ratio', 'next_step', 'source_links', 'due_date',
  'disclosure_line', 'blocked_topics', 'status', 'script_approved_hash', 'script_approved_by', 'script_approved_at', 'master_asset_id', 'delivered_by', 'delivered_at', 'package', 'youtube_url', 'youtube_video_id', 'youtube_published_by', 'youtube_published_at', 'created_at', 'updated_at'];
const PRODUCERS = ['id', 'brand_id', 'admin_id', 'added_by', 'created_at'];
const CHANNELS = ['id', 'brand_id', 'handle', 'channel_url', 'set_by', 'created_at', 'updated_at'];
const SNAPSHOTS = ['id', 'brand_id', 'content_item_id', 'video_brief_id', 'provider', 'source', 'captured_on', 'period_days', 'impressions', 'engagements',
  'reactions', 'comments', 'shares', 'clicks', 'views', 'watch_minutes', 'subscribers_gained', 'external_ref', 'entered_by', 'created_at', 'updated_at'];
const SCORECARDS = ['id', 'brand_id', 'week_start', 'sent_at', 'message_ref', 'numbers', 'created_at'];

const CASES: Array<[string, string[], { getAttributes(): Record<string, unknown> }]> = [
  ['brand_content_programs', PROGRAMS, BrandContentProgram],
  ['brand_content_program_edits', EDITS, BrandContentProgramEdit],
  ['content_plan_slots', SLOTS, ContentPlanSlot],
  ['brand_ai_usage', USAGE, BrandAiUsage],
  ['brand_content_action_tokens', TOKENS, BrandContentActionToken],
  ['content_approval_digests', DIGESTS, BrandContentApprovalDigest],
  ['media_transcripts', TRANSCRIPTS, MediaTranscript],
  ['clip_suggestions', CLIPS, ClipSuggestion],
  ['video_briefs', BRIEFS, VideoBrief],
  ['brand_content_producers', PRODUCERS, BrandContentProducer],
  ['brand_youtube_channels', CHANNELS, BrandYoutubeChannel],
  ['content_performance_snapshots', SNAPSHOTS, ContentPerformanceSnapshot],
  ['brand_content_scorecards', SCORECARDS, BrandContentScorecard],
];

/** A tiny in-memory stand-in for Postgres: CREATE ... IF NOT EXISTS is a no-op the second time. */
function fakeDb() {
  const tables = new Map<string, string[]>();
  const indexes = new Set<string>();
  const indexTable = new Map<string, string>();
  const calls: string[] = [];
  const query = async (sql: string, opts?: { replacements?: Record<string, unknown> }) => {
    calls.push(sql);
    const t = sql.match(/^CREATE TABLE IF NOT EXISTS ([a-z_]+)/);
    if (t) { if (!tables.has(t[1])) tables.set(t[1], ddlColumns(t[1])); return [[], null]; }
    const i = sql.match(/^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS ([a-z_]+) ON ([a-z_]+)/);
    if (i) { indexes.add(i[1]); indexTable.set(i[1], i[2]); return [[], null]; }
    if (sql.includes('information_schema.columns')) {
      const cols = tables.get(String(opts?.replacements?.table)) || [];
      return [cols.map((column_name) => ({ column_name })), null];
    }
    if (sql.includes('pg_indexes')) {
      // Filter the way Postgres would, so a lookup that cannot see an index fails here too.
      let found = [...indexes];
      const names = opts?.replacements?.names;
      if (Array.isArray(names)) found = found.filter((n) => names.includes(n));
      const tableList = /tablename IN \(([^)]*)\)/.exec(sql);
      if (tableList) {
        const allowed = tableList[1].split(',').map((s) => s.trim().replace(/'/g, ''));
        found = found.filter((n) => allowed.includes(indexTable.get(n) || ''));
      }
      return [found.map((indexname) => ({ indexname })), null];
    }
    // The one DO block (BE7.6) replaces brand_ai_usage_kind_check; its content is pinned by the tests below.
    if (sql.startsWith('DO $$') && sql.includes('brand_ai_usage_kind_check')) return [[], null];
    throw new Error(`unexpected SQL: ${sql.slice(0, 40)}`);
  };
  return { query, tables, indexes, calls };
}

describe('BE1.1 ensureBrandContentSchema', () => {
  it.each(CASES)('%s: DDL, model and the literal list agree', (table, literal, model) => {
    expect(ddlColumns(table).sort()).toEqual([...literal].sort());
    expect(Object.keys(model.getAttributes()).sort()).toEqual([...literal].sort());
  });

  it('is additive: thirteen CREATE TABLE IF NOT EXISTS (action tokens BE4.1, approval digests BE4.2, transcripts BE5.2, clips BE5.3, briefs BE6.1, producers BE6.2, YouTube channels BE6.4, snapshots and scorecards BE7.3), every index IF NOT EXISTS, no ALTER or DROP', () => {
    expect(SRC).not.toMatch(/DROP TABLE|DROP INDEX/);
    // The only ALTERs allowed are the two that replace brand_ai_usage_kind_check (BE7.6: talent_review).
    const alters = SRC.match(/ALTER TABLE[^;]*;/g) ?? [];
    expect(alters).toEqual([
      'ALTER TABLE brand_ai_usage DROP CONSTRAINT IF EXISTS brand_ai_usage_kind_check;',
      expect.stringMatching(/^ALTER TABLE brand_ai_usage ADD CONSTRAINT brand_ai_usage_kind_check CHECK \(kind IN \(/),
    ]);
    expect(DDL.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(13);
    // Every statement is a CREATE ... IF NOT EXISTS, except the one idempotent CHECK replacement for brand_ai_usage.kind.
    const others = BRAND_CONTENT_SCHEMA_STATEMENTS.filter((sql) => !sql.startsWith('DO $$'));
    for (const sql of others) expect(sql).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
    expect(BRAND_CONTENT_SCHEMA_STATEMENTS.length - others.length).toBe(1);
  });

  it('pins the planner idempotency key UNIQUE (brand_id, local_date, slot_key) and the other unique keys', () => {
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_content_plan_slots_brand_date_slot ON content_plan_slots (brand_id, local_date, slot_key)');
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_programs_brand ON brand_content_programs (brand_id)');
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_ai_usage_brand_date_kind ON brand_ai_usage (brand_id, usage_date, kind)');
    // BE4.1: a token hash names exactly one token, so a lookup can never act on two rows.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_action_tokens_hash ON brand_content_action_tokens (token_hash)');
    expect(DDL).toContain("CHECK (action IN ('approve', 'skip', 'edit'))");
    // BE4.2: one evening email per brand per day.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_content_approval_digests_brand_date ON content_approval_digests (brand_id, digest_date)');
    // BE5.2: one transcript per media asset, so a re-queue or a race never makes a second.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_media_transcripts_asset ON media_transcripts (media_asset_id)');
    // BE5.3: a second suggest run over the same windows inserts nothing.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_clip_suggestions_source_range ON clip_suggestions (source_asset_id, start_ms, end_ms)');
    expect(DDL).toContain('CHECK (end_ms - start_ms BETWEEN 30000 AND 90000)');
    // BE6.1: one brief per brand, date and slot, so the brief job can run twice; and no released avatar brief
    // whose approved script is not the one it holds.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_video_briefs_brand_date_slot ON video_briefs (brand_id, local_date, slot_key)');
    expect(DDL).toContain("CHECK (host <> 'avatar' OR status IN ('waiting_on_ali', 'cancelled') OR (script_approved_hash IS NOT NULL AND script_approved_hash = script_hash))");
    // BE6.2: one row per brand and producer, so saving the same list twice never duplicates a producer; and a deleted
    // library file unlinks from its brief instead of blocking the delete.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_producers_brand_admin ON brand_content_producers (brand_id, admin_id)');
    expect(DDL).toContain('master_asset_id UUID REFERENCES media_assets(id) ON DELETE SET NULL');
    // BE6.4: one YouTube video per brand is recorded once, a published brief always carries its video, and one channel per brand.
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_video_briefs_brand_youtube ON video_briefs (brand_id, youtube_video_id) WHERE youtube_video_id IS NOT NULL');
    expect(DDL).toContain("CHECK (status <> 'published' OR (youtube_video_id IS NOT NULL AND youtube_url IS NOT NULL))");
    expect(DDL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_youtube_channels_brand ON brand_youtube_channels (brand_id)');
    expect(REQUIRED_INDEXES).toHaveLength(13);
  });

  it('limits slot states and autonomy levels in the database', () => {
    expect(SLOT_STATES).toHaveLength(10);
    for (const s of SLOT_STATES) expect(DDL).toContain(`'${s}'`);
    expect(DDL).toContain('CHECK (autonomy_level IN (1, 2))');
  });

  it('running it twice leaves the same schema and reports ok both times', async () => {
    const db = fakeDb();
    const first = await ensureBrandContentSchema(db.query);
    const snapshot = JSON.stringify([...db.tables.entries()]) + [...db.indexes].sort().join(',');
    const second = await ensureBrandContentSchema(db.query);
    expect(first).toEqual({ ok: true, missing: [], missingIndexes: [] });
    expect(second).toEqual(first);
    expect(JSON.stringify([...db.tables.entries()]) + [...db.indexes].sort().join(',')).toBe(snapshot);
    expect(db.tables.size).toBe(13);
  });

  it('failure path: a failed statement is skipped and the postcondition reports what is missing', async () => {
    const db = fakeDb();
    const errors: string[] = [];
    const errSpy = jest.spyOn(console, 'error').mockImplementation((l: string) => { errors.push(l); });
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failing = async (sql: string, opts?: { replacements?: Record<string, unknown> }) => {
      if (sql.startsWith('CREATE UNIQUE INDEX IF NOT EXISTS uq_content_plan_slots')) throw new Error('lock timeout');
      return db.query(sql, opts);
    };
    const res = await ensureBrandContentSchema(failing);
    errSpy.mockRestore();
    warnSpy.mockRestore();
    expect(res.ok).toBe(false);
    expect(res.missingIndexes).toEqual(['uq_content_plan_slots_brand_date_slot']);
    expect(errors.some((l) => JSON.parse(l).error_class === 'SchemaInvariantViolation')).toBe(true);
  });

  it('the index check sees every required index on every table that owns one (R2 boot false alarm)', async () => {
    const db = fakeDb();
    const res = await ensureBrandContentSchema(db.query);
    expect(res.missingIndexes).toEqual([]);
    const owners = new Set(BRAND_CONTENT_SCHEMA_STATEMENTS
      .map((sql) => /^CREATE UNIQUE INDEX IF NOT EXISTS (\w+) ON (\w+)/.exec(sql))
      .filter((m): m is RegExpExecArray => !!m && REQUIRED_INDEXES.includes(m[1]))
      .map((m) => m[2]));
    expect([...owners].sort()).toEqual(['brand_ai_usage', 'brand_content_action_tokens', 'brand_content_programs', 'clip_suggestions', 'content_approval_digests', 'content_plan_slots', 'media_transcripts', 'video_briefs', 'brand_content_producers', 'brand_youtube_channels', 'content_performance_snapshots', 'brand_content_scorecards'].sort());
    expect(REQUIRED_INDEXES.every((n) => BRAND_CONTENT_SCHEMA_STATEMENTS.some((s) => s.includes(`INDEX IF NOT EXISTS ${n} `)))).toBe(true);
  });

  it('every UNIQUE index the schema creates is a required index, so a new lock can never go unchecked (R2 carry-forward)', () => {
    // The unique indexes are the safety locks (one email link use, one digest a day, one video per brand). The boot
    // check reads REQUIRED_INDEXES, so a lock added to the DDL but not to the list would be created but never verified.
    const created = BRAND_CONTENT_SCHEMA_STATEMENTS
      .map((sql) => /^CREATE UNIQUE INDEX IF NOT EXISTS (\w+) /.exec(sql))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => m[1]);
    expect([...created].sort()).toEqual([...REQUIRED_INDEXES].sort());
  });

  it('is awaited at boot, after the brands and content_items schemas it references', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');
    const at = server.indexOf('await ensureBrandContentSchema();');
    expect(at).toBeGreaterThan(0);
    expect(server.indexOf('await ensureContentOsSchema();')).toBeLessThan(at);
    expect(server.indexOf('await ensureBrandGovernanceSchema();')).toBeLessThan(at);
  });
  it('the brand undo clears every table that points at brands, directly or through a slot cascade (BE4.2)', () => {
    const seed = fs.readFileSync(path.join(__dirname, '..', '..', 'seeds', 'seedBrandContentEngine.ts'), 'utf8');
    const brandsAt = seed.indexOf('DELETE FROM brands WHERE');
    expect(brandsAt).toBeGreaterThan(0);
    const referencing = BRAND_CONTENT_SCHEMA_STATEMENTS
      .filter((sql) => /REFERENCES brands\(id\)/.test(sql))
      .map((sql) => ({ table: (/CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql) as RegExpExecArray)[1], viaSlot: /REFERENCES content_plan_slots\(id\) ON DELETE CASCADE/.test(sql) }));
    expect(referencing.map((r) => r.table)).toEqual(expect.arrayContaining(['content_plan_slots', 'brand_content_action_tokens', 'content_approval_digests', 'media_transcripts', 'clip_suggestions']));
    for (const { table, viaSlot } of referencing) {
      const at = seed.indexOf(`DELETE FROM ${viaSlot ? 'content_plan_slots' : table} WHERE`);
      expect({ table, cleared: at > 0 && at < brandsAt }).toEqual({ table, cleared: true });
    }
  });

  it('BE7.6: brand_ai_usage.kind allows exactly BRAND_AI_USAGE_KINDS, in the CREATE and in the replacement for old tables', () => {
    const list = BRAND_AI_USAGE_KINDS.map((k) => `'${k}'`).join(', ');
    expect(BRAND_AI_USAGE_KINDS).toEqual(['draft', 'transcribe', 'talent_review']);
    expect(DDL).toContain(`kind VARCHAR(16) NOT NULL CONSTRAINT brand_ai_usage_kind_check CHECK (kind IN (${list}))`);
    const replace = BRAND_CONTENT_SCHEMA_STATEMENTS.find((sql) => sql.startsWith('DO $$'))!;
    expect(replace).toContain('ALTER TABLE brand_ai_usage DROP CONSTRAINT IF EXISTS brand_ai_usage_kind_check;');
    expect(replace).toContain(`ALTER TABLE brand_ai_usage ADD CONSTRAINT brand_ai_usage_kind_check CHECK (kind IN (${list}));`);
    // The replacement runs after the table exists.
    const create = BRAND_CONTENT_SCHEMA_STATEMENTS.findIndex((sql) => sql.startsWith('CREATE TABLE IF NOT EXISTS brand_ai_usage'));
    expect(BRAND_CONTENT_SCHEMA_STATEMENTS.indexOf(replace)).toBeGreaterThan(create);
    // Every kind fits the column.
    for (const k of BRAND_AI_USAGE_KINDS) expect(k.length).toBeLessThanOrEqual(16);
  });
});
