/**
 * ideaStore - where Brand Content Engine ideas live (BE3.1).
 *
 * An idea is a content_items row with status 'idea' ('idea' is the table's default and a legal
 * status in contentWorkflow.ts). Everything idea-specific sits under metadata.idea, so no column
 * is added to the shared table. Voice notes are bytes on the persistent uploads volume, one folder
 * per idea, until they are transcribed (then removed).
 *
 * Interfaces first so the inbox's tests run on in-memory fakes; the Sequelize and disk versions
 * below are the production ones, exercised by brandIdeas.integration.test.ts on a real Postgres.
 */
import fs from 'fs';
import path from 'path';
import { Op } from 'sequelize';
import ContentItem from '../../models/ContentItem';

export type IdeaState = 'new' | 'planned' | 'used' | 'dismissed';
export const IDEA_STATES: readonly IdeaState[] = ['new', 'planned', 'used', 'dismissed'];
export type IdeaSource = 'typed' | 'voice' | 'monday_session' | 'shipped_work' | 'backlog';
/** Which of the Monday session's six posts an idea is for (BE5.4, mondaySixPack.ts). */
export type SixRole = 'promo' | 'recap' | 'clip_hook' | 'clip_control' | 'clip_result' | 'teaser';
export const SIX_ROLES: readonly SixRole[] = ['promo', 'recap', 'clip_hook', 'clip_control', 'clip_result', 'teaser'];
export type TranscriptionStatus = 'pending' | 'done' | 'failed' | 'paused_cap';

export interface Transcription { status: TranscriptionStatus; error_class: string | null; attempts: number; updated_at: string }

export interface IdeaMeta {
  source: IdeaSource;
  source_ref: string | null;
  pillar: string | null;
  state: IdeaState;
  capture_id: string | null;
  audio_key: string | null;
  transcription: Transcription | null;
  /** A note to Ali (e.g. which Monday-session inputs were missing), not an idea: listed, never planned (BE3.2). */
  note: boolean;
  /** Set on the six Monday-session ideas (BE5.4): the planner puts each only into its own slot. */
  six_role?: SixRole | null;
}

export interface IdeaRow { id: string; brand_id: string; title: string; body: string; meta: IdeaMeta; created_at: Date }

export interface NewIdea { tenant_id: string; brand_id: string; title: string; body: string; actor_admin_id: string | null; meta: IdeaMeta }

export interface IdeaStore {
  create(row: NewIdea): Promise<IdeaRow>;
  get(brandId: string, id: string): Promise<IdeaRow | null>;
  list(brandId: string, states: readonly IdeaState[], limit: number): Promise<IdeaRow[]>;
  findByCapture(brandId: string, captureId: string): Promise<IdeaRow | null>;
  /** Any state, dismissed included: a sourced idea Ali dismissed must never be made again (BE3.2). */
  findBySourceRef(brandId: string, sourceRef: string): Promise<IdeaRow | null>;
  findSameText(brandId: string, body: string, since: Date): Promise<IdeaRow | null>;
  update(brandId: string, id: string, patch: { title?: string; body?: string; meta: IdeaMeta }): Promise<IdeaRow>;
}

export interface AudioStore {
  /** Writes the note and returns its key (`<ideaId>/note<ext>`). */
  save(ideaId: string, bytes: Buffer, ext: string): Promise<string>;
  /** Absolute path of a saved note, or null when it is gone. */
  pathOf(key: string): Promise<string | null>;
  /** Removes the note's folder. Never throws for a missing folder. */
  remove(key: string): Promise<void>;
}

type Row = { id: string; brand_id: string | null; title: string; canonical_body: string | null; metadata: Record<string, unknown>; created_at?: Date };

function toIdea(r: Row): IdeaRow {
  const m = ((r.metadata ?? {}) as { idea?: Partial<IdeaMeta> }).idea ?? {};
  return {
    id: r.id, brand_id: r.brand_id ?? '', title: r.title, body: r.canonical_body ?? '', created_at: r.created_at ?? new Date(0),
    meta: {
      source: (m.source ?? 'typed') as IdeaSource, source_ref: m.source_ref ?? null, pillar: m.pillar ?? null,
      state: (IDEA_STATES as readonly string[]).includes(String(m.state)) ? (m.state as IdeaState) : 'new',
      capture_id: m.capture_id ?? null, audio_key: m.audio_key ?? null, transcription: m.transcription ?? null, note: m.note === true,
      six_role: (SIX_ROLES as readonly string[]).includes(String(m.six_role)) ? (m.six_role as SixRole) : null,
    },
  };
}

const ideaWhere = (brandId: string) => ({ brand_id: brandId, status: 'idea', archived_at: null });

export const sequelizeIdeaStore: IdeaStore = {
  async create(n) {
    const row = await ContentItem.create({
      tenant_id: n.tenant_id, brand_id: n.brand_id, title: n.title, canonical_body: n.body, status: 'idea', content_type: 'social_post',
      owner_admin_id: n.actor_admin_id, created_by: n.actor_admin_id, metadata: { idea: n.meta },
    } as never);
    return toIdea(row.get({ plain: true }) as Row);
  },
  async get(brandId, id) {
    const row = await ContentItem.findOne({ where: { ...ideaWhere(brandId), id } });
    return row ? toIdea(row.get({ plain: true }) as Row) : null;
  },
  async list(brandId, states, limit) {
    const rows = await ContentItem.findAll({
      where: { ...ideaWhere(brandId), 'metadata.idea.state': { [Op.in]: [...states] } } as never,
      order: [['created_at', 'DESC']], limit,
    });
    return rows.map((r) => toIdea(r.get({ plain: true }) as Row));
  },
  async findByCapture(brandId, captureId) {
    const row = await ContentItem.findOne({ where: { ...ideaWhere(brandId), 'metadata.idea.capture_id': captureId } as never });
    return row ? toIdea(row.get({ plain: true }) as Row) : null;
  },
  async findBySourceRef(brandId, sourceRef) {
    const row = await ContentItem.findOne({ where: { ...ideaWhere(brandId), 'metadata.idea.source_ref': sourceRef } as never });
    return row ? toIdea(row.get({ plain: true }) as Row) : null;
  },
  async findSameText(brandId, body, since) {
    const row = await ContentItem.findOne({ where: { ...ideaWhere(brandId), canonical_body: body, created_at: { [Op.gte]: since } } as never });
    return row ? toIdea(row.get({ plain: true }) as Row) : null;
  },
  async update(brandId, id, patch) {
    const row = await ContentItem.findOne({ where: { ...ideaWhere(brandId), id } });
    if (!row) throw new Error(`idea ${id} not found`);
    const plain = row.get({ plain: true }) as Row;
    await row.update({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.body !== undefined ? { canonical_body: patch.body } : {}),
      metadata: { ...(plain.metadata ?? {}), idea: patch.meta },
    } as never);
    return toIdea(row.get({ plain: true }) as Row);
  },
};

/** Voice notes on the persistent uploads volume (survives deploys), like the other upload dirs in config/upload.ts. */
export function diskAudioStore(dir = process.env.BRAND_IDEA_AUDIO_DIR || path.resolve('/app/uploads/brand-idea-audio')): AudioStore {
  const safe = (key: string): string => {
    const full = path.resolve(dir, key);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('audio key escapes its folder');
    return full;
  };
  return {
    async save(ideaId, bytes, ext) {
      const key = `${ideaId}/note${/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '.bin'}`;
      await fs.promises.mkdir(path.dirname(safe(key)), { recursive: true });
      await fs.promises.writeFile(safe(key), bytes);
      return key;
    },
    async pathOf(key) {
      const full = safe(key);
      try { await fs.promises.access(full); return full; } catch { return null; }
    },
    async remove(key) {
      await fs.promises.rm(path.dirname(safe(key)), { recursive: true, force: true });
    },
  };
}
