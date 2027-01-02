import { QueryTypes, UniqueConstraintError, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { DuplicateRequestError } from './flyerJobTypes';
import type {
  CardRow, Decide, DropRequest, DropRow, FlyerStore, JobRow, JobSummary, Pickup, PhotoCandidate, RecordResult, SourceLite,
} from './flyerJobTypes';
import type { Point } from './flyerDropRules';

/**
 * Data access for flyer jobs (FJ1). Parameterized SQL only (no models exist for these tables; every result is typed at
 * the call site). Rules live in flyerDropRules / flyerJobService; this file only reads and writes.
 *
 * recordDrop is the one place a drop is written. It runs in ONE transaction that first takes the job row lock
 * (SELECT ... FOR UPDATE), so two drops for the same job are decided one after the other: a double submit of a card sees
 * the first drop and returns it, and two cards posted 10 m apart a second apart cannot both pass the 150 m rule.
 * uq_flyer_drops_one_counted backs the first rule up if a writer ever skips the lock; a violation is answered with the
 * existing drop. statement_timeout 5 s, so a stuck lock ends as an error the route logs (500), never a hang. No retry:
 * the phone keeps the drop and the tasker taps Save again, which is idempotent.
 */
export const STORE_TIMEOUT_MS = 5000;
const JOB_COLS = `j.id, j.name, j.status, j.paid_at, j.created_at, j.area, j.budget_cents, j.pickup_name, j.pickup_store, j.pickup_address, j.pickup_order_ref, j.pickup_notes`;
const DROP_COLS = `id, job_id, card_id, field_lead_source_id, outcome, lat, lng, accuracy_m, place_type, photo_ref, reject_reason, skip_reason, created_at`;

type Raw = Record<string, unknown>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function jobOf(r: Raw): JobRow {
  return {
    id: String(r.id), name: String(r.name), status: r.status as JobRow['status'], paid_at: iso(r.paid_at), created_at: iso(r.created_at) as string,
    area: str(r.area), budget_cents: num(r.budget_cents),
    pickup: { name: str(r.pickup_name), store: str(r.pickup_store), address: str(r.pickup_address), order_ref: str(r.pickup_order_ref), notes: str(r.pickup_notes) },
  };
}
export function dropOf(r: Raw): DropRow {
  return {
    id: String(r.id), job_id: String(r.job_id), card_id: String(r.card_id), source_id: String(r.field_lead_source_id),
    outcome: r.outcome as DropRow['outcome'], lat: num(r.lat), lng: num(r.lng), accuracy_m: num(r.accuracy_m),
    place_type: str(r.place_type), photo_ref: str(r.photo_ref), reject_reason: str(r.reject_reason), skip_reason: str(r.skip_reason),
    created_at: iso(r.created_at) as string,
  };
}

async function select<T extends object = Raw>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}

const pickupRepl = (p: Pickup) => ({ pickupName: p.name, store: p.store, address: p.address, orderRef: p.order_ref, notes: p.notes });

async function counted(cardId: string, t?: Transaction): Promise<DropRow | null> {
  const rows = await select(`SELECT ${DROP_COLS} FROM flyer_drops WHERE card_id = :cardId AND outcome <> 'rejected'`, { cardId }, t);
  return rows[0] ? dropOf(rows[0]) : null;
}

async function insertDrop(t: Transaction, jobId: string, card: { id: string; source: string }, req: DropRequest, decide: Decide,
  area: (p: Point) => string): Promise<DropRow> {
  const placed = req.kind === 'placed' ? req : null;
  let outcome: DropRow['outcome'] = 'skipped';
  let reason: string | null = null;
  if (placed) {
    const pts = await select<{ lat: number; lng: number }>(
      `SELECT lat, lng FROM flyer_drops WHERE job_id = :jobId AND outcome = 'verified'`, { jobId }, t);
    const verdict = decide(pts.map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) })));
    outcome = verdict.outcome;
    reason = verdict.outcome === 'rejected' ? verdict.reason : null;
  }
  const [row] = await select(
    `INSERT INTO flyer_drops (job_id, card_id, field_lead_source_id, outcome, lat, lng, accuracy_m, place_type, photo_ref, reject_reason, skip_reason, correlation_id)
     VALUES (:jobId, :cardId, :sourceId, :outcome, :lat, :lng, :acc, :place, :photo, :reason, :skip, :cid) RETURNING ${DROP_COLS}`,
    { jobId, cardId: card.id, sourceId: card.source, outcome, lat: placed?.lat ?? null, lng: placed?.lng ?? null, acc: placed?.accuracy_m ?? null,
      place: placed?.place_type ?? null, photo: placed?.photo_ref ?? null, reason, skip: req.kind === 'skipped' ? req.reason : null, cid: req.correlation_id }, t);
  if (outcome === 'verified' && placed) {
    await sequelize.query(`UPDATE field_lead_sources SET area = :area, updated_at = NOW() WHERE id = :id`,
      { replacements: { area: area({ lat: placed.lat, lng: placed.lng }), id: card.source }, transaction: t });
  }
  if (outcome !== 'rejected') {
    await sequelize.query(
      `UPDATE flyer_jobs SET status = 'complete', updated_at = NOW() WHERE id = :jobId AND status = 'open' AND NOT EXISTS (
         SELECT 1 FROM flyer_job_cards c WHERE c.job_id = :jobId
           AND NOT EXISTS (SELECT 1 FROM flyer_drops d WHERE d.card_id = c.id AND d.outcome <> 'rejected'))`,
      { replacements: { jobId }, transaction: t });
  }
  return dropOf(row);
}

export const sequelizeFlyerStore: FlyerStore = {
  async findSources(ids) {
    if (ids.length === 0) return [];
    return select<SourceLite>(`SELECT id, slug, name, code FROM field_lead_sources WHERE id IN (:ids) ORDER BY slug`, { ids });
  },
  async findSourcesBySlugPrefix(prefix, limit) {
    return select<SourceLite>(`SELECT id, slug, name, code FROM field_lead_sources WHERE slug LIKE :p ORDER BY slug LIMIT :limit`, { p: `${prefix}%`, limit });
  },
  async createJob({ name, tokenHash, pickup, createdBy, sourceIds, area = null, budgetCents = null, requestId = null, stops = [] }) {
    return sequelize.transaction(async (t) => {
      const [job] = await select(
        `INSERT INTO flyer_jobs (name, token_hash, area, budget_cents, request_id, pickup_name, pickup_store, pickup_address, pickup_order_ref, pickup_notes, created_by)
         VALUES (:name, :tokenHash, :area, :budgetCents, :requestId, :pickupName, :store, :address, :orderRef, :notes, :createdBy) RETURNING ${JOB_COLS.replace(/j\./g, '')}`,
        { name, tokenHash, createdBy, area, budgetCents, requestId, ...pickupRepl(pickup) }, t);
      for (const [i, sid] of sourceIds.entries()) {
        await sequelize.query(
          `INSERT INTO flyer_job_cards (job_id, field_lead_source_id, position, stop_name, stop_address) VALUES (:jobId, :sid, :pos, :stopName, :stopAddress) ON CONFLICT DO NOTHING`,
          { replacements: { jobId: job.id, sid, pos: i, stopName: stops[i]?.name ?? null, stopAddress: stops[i]?.address ?? null }, transaction: t });
      }
      return jobOf(job);
    }).catch((err: unknown) => {
      const hit = String((err as { parent?: { constraint?: string } })?.parent?.constraint ?? '');
      if (err instanceof UniqueConstraintError && hit === 'uq_flyer_jobs_request_id') throw new DuplicateRequestError('This job was already created.');
      throw err;
    });
  },
  async findJobByRequestId(requestId) {
    const rows = await select(`SELECT ${JOB_COLS} FROM flyer_jobs j WHERE j.request_id = :requestId`, { requestId });
    return rows[0] ? jobOf(rows[0]) : null;
  },
  async rotateToken(id, tokenHash) {
    const rows = await select(
      `UPDATE flyer_jobs SET token_hash = :tokenHash, updated_at = NOW() WHERE id = :id AND status <> 'paid' RETURNING ${JOB_COLS.replace(/j\./g, '')}`,
      { id, tokenHash });
    return rows[0] ? jobOf(rows[0]) : null;
  },
  async findJobByTokenHash(hash) {
    const rows = await select(`SELECT ${JOB_COLS} FROM flyer_jobs j WHERE j.token_hash = :hash`, { hash });
    return rows[0] ? jobOf(rows[0]) : null;
  },
  async getJob(id) {
    const rows = await select(`SELECT ${JOB_COLS} FROM flyer_jobs j WHERE j.id = :id`, { id });
    return rows[0] ? jobOf(rows[0]) : null;
  },
  async listJobs(limit) {
    const rows = await select(
      `SELECT ${JOB_COLS},
         (SELECT COUNT(*)::int FROM flyer_job_cards c WHERE c.job_id = j.id) AS total,
         (SELECT COUNT(*)::int FROM flyer_drops d WHERE d.job_id = j.id AND d.outcome = 'verified') AS verified,
         (SELECT COUNT(*)::int FROM flyer_drops d WHERE d.job_id = j.id AND d.outcome = 'skipped') AS skipped
       FROM flyer_jobs j ORDER BY j.created_at DESC LIMIT :limit`, { limit });
    return rows.map((r): JobSummary => ({ ...jobOf(r), total: Number(r.total), verified: Number(r.verified), skipped: Number(r.skipped) }));
  },
  async cards(jobId) {
    const rows = await select(
      `SELECT c.id AS card_id, s.id AS source_id, s.name AS source_name, s.code, c.position, c.stop_name, c.stop_address
       FROM flyer_job_cards c JOIN field_lead_sources s ON s.id = c.field_lead_source_id WHERE c.job_id = :jobId ORDER BY c.position, s.slug`, { jobId });
    return rows.map((r): CardRow => ({ card_id: String(r.card_id), source_id: String(r.source_id), source_name: String(r.source_name), code: String(r.code), position: Number(r.position),
      stop: r.stop_name && r.stop_address ? { name: String(r.stop_name), address: String(r.stop_address) } : null }));
  },
  async setStops(jobId, stops) {
    return sequelize.transaction(async (t) => {
      await sequelize.query(`SET LOCAL statement_timeout = ${STORE_TIMEOUT_MS}`, { transaction: t });
      const [job] = await select<{ status: string }>(`SELECT status FROM flyer_jobs WHERE id = :jobId FOR UPDATE`, { jobId }, t);
      if (!job) return 'no_job' as const;
      if (job.status === 'paid') return 'paid' as const;
      // The same order cards() shows, so stop 1 is the first card on the sheet and on the phone.
      const rows = await select<{ id: string }>(
        `SELECT c.id FROM flyer_job_cards c JOIN field_lead_sources s ON s.id = c.field_lead_source_id WHERE c.job_id = :jobId ORDER BY c.position, s.slug`, { jobId }, t);
      if (stops.length > rows.length) return 'too_many' as const;
      for (const [i, c] of rows.entries()) {
        await sequelize.query(`UPDATE flyer_job_cards SET stop_name = :name, stop_address = :address WHERE id = :id`,
          { replacements: { id: c.id, name: stops[i]?.name ?? null, address: stops[i]?.address ?? null }, transaction: t });
      }
      return 'saved' as const;
    });
  },
  async drops(jobId) {
    return (await select(`SELECT ${DROP_COLS} FROM flyer_drops WHERE job_id = :jobId ORDER BY created_at, id`, { jobId })).map(dropOf);
  },
  async updatePickup(id, pickup) {
    const rows = await select(
      `UPDATE flyer_jobs SET pickup_name = :pickupName, pickup_store = :store, pickup_address = :address, pickup_order_ref = :orderRef, pickup_notes = :notes, updated_at = NOW()
       WHERE id = :id RETURNING ${JOB_COLS.replace(/j\./g, '')}`, { id, ...pickupRepl(pickup) });
    return rows[0] ? jobOf(rows[0]) : null;
  },
  async markPaid(id) {
    await sequelize.query(`UPDATE flyer_jobs SET status = 'paid', paid_at = NOW(), updated_at = NOW() WHERE id = :id AND paid_at IS NULL`, { replacements: { id } });
    return sequelizeFlyerStore.getJob(id);
  },
  async recordDrop(jobId, cardId, req, decide, area): Promise<RecordResult> {
    try {
      return await sequelize.transaction(async (t) => {
        await sequelize.query(`SET LOCAL statement_timeout = ${STORE_TIMEOUT_MS}`, { transaction: t });
        const [job] = await select<{ status: string }>(`SELECT status FROM flyer_jobs WHERE id = :jobId FOR UPDATE`, { jobId }, t);
        const [card] = await select<{ id: string; source: string }>(
          `SELECT id, field_lead_source_id AS source FROM flyer_job_cards WHERE id = :cardId AND job_id = :jobId`, { cardId, jobId }, t);
        if (!job || !card) return { kind: 'no_card' } as const;
        const existing = await counted(cardId, t);
        if (existing) return { kind: 'recorded', drop: existing, created: false } as const;
        if (job.status === 'paid') return { kind: 'paid' } as const;
        return { kind: 'recorded', drop: await insertDrop(t, jobId, card, req, decide, area), created: true } as const;
      });
    } catch (err) {
      if (!(err instanceof UniqueConstraintError)) throw err;
      const existing = await counted(cardId);
      if (!existing) throw err;
      return { kind: 'recorded', drop: existing, created: false };
    }
  },
  async findDrop(jobId, dropId) {
    const rows = await select(`SELECT ${DROP_COLS} FROM flyer_drops WHERE id = :dropId AND job_id = :jobId`, { dropId, jobId });
    return rows[0] ? dropOf(rows[0]) : null;
  },
  async photoCandidates() {
    const rows = await select(
      `SELECT d.id AS drop_id, d.photo_ref, j.paid_at FROM flyer_drops d JOIN flyer_jobs j ON j.id = d.job_id
       WHERE d.photo_ref IS NOT NULL AND j.paid_at IS NOT NULL`);
    return rows.map((r): PhotoCandidate => ({ drop_id: String(r.drop_id), photo_ref: String(r.photo_ref), paid_at: iso(r.paid_at) }));
  },
  async markPhotoPurged(dropId) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`UPDATE flyer_drops SET photo_ref = NULL, lat = NULL, lng = NULL, accuracy_m = NULL, photo_purged_at = NOW() WHERE id = :dropId`,
        { replacements: { dropId }, transaction });
      await sequelize.query(`UPDATE flyer_jobs SET pickup_name = NULL WHERE id = (SELECT job_id FROM flyer_drops WHERE id = :dropId) AND pickup_name IS NOT NULL`,
        { replacements: { dropId }, transaction });
    });
  },
};
