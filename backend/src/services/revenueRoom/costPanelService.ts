import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { tableExists } from '../revenueFlow/tableExists';
import {
  ASSUMPTION_KEYS,
  AssumptionKey,
  SEED_ASSUMPTIONS,
  SEED_LINES,
  SEED_PEOPLE,
  SEED_REVENUE,
} from './costInputsSeed';
import type { Confidence, CostAssumptions, CostInputs, PayUnit, PersonCost, Region } from './costModel';

/**
 * R28 — read the cost inputs, with whatever Ali or Ram has adjusted laid over the seed.
 *
 * The seed is the measurement; the tables are the corrections. Merging in that order means a
 * figure nobody has touched still carries its evidence, and a figure somebody has corrected
 * carries their name and the time they corrected it.
 *
 * Absent tables are treated as "no overrides yet" rather than as an error, so the panel works
 * on a database where `ensureCostPanelSchema` has not run. A missing instrument is not a zero
 * here either, but in this one case the honest reading genuinely is "nothing has been edited".
 */

export interface EditAudit {
  key: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

const VALID_UNITS: PayUnit[] = ['yr', 'mo', 'hr'];
const VALID_REGIONS: Region[] = ['US', 'India', 'Other'];
const VALID_CONFIDENCE: Confidence[] = ['measured', 'estimate', 'unknown'];

interface AssumptionRow { key: string; value: string | number; updated_by: string | null; updated_at: string }
interface PersonRow {
  person_id: string; amount: string | number | null; unit: string | null; region: string | null;
  full_time: boolean | null; active: boolean | null; confidence: string | null;
  updated_by: string | null; updated_at: string;
}

const numOr = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** The dials, seed values overridden by anything stored. */
export async function getAssumptions(): Promise<{ assumptions: CostAssumptions; audit: EditAudit[] }> {
  const assumptions: CostAssumptions = { ...SEED_ASSUMPTIONS };
  const audit: EditAudit[] = [];
  if (!(await tableExists('cost_panel_assumptions'))) return { assumptions, audit };

  const rows = await sequelize.query<AssumptionRow>(
    'SELECT key, value, updated_by, updated_at::text AS updated_at FROM cost_panel_assumptions',
    { type: QueryTypes.SELECT },
  );
  for (const r of rows) {
    if (!(ASSUMPTION_KEYS as readonly string[]).includes(r.key)) continue;
    assumptions[r.key as AssumptionKey] = numOr(r.value, assumptions[r.key as AssumptionKey]);
    audit.push({ key: r.key, updatedBy: r.updated_by, updatedAt: r.updated_at?.slice(0, 19) ?? null });
  }
  return { assumptions, audit };
}

/** The roster, seed values overridden per person. */
export async function getPeople(): Promise<{ people: PersonCost[]; audit: EditAudit[] }> {
  const people = SEED_PEOPLE.map((p) => ({ ...p }));
  const audit: EditAudit[] = [];
  if (!(await tableExists('cost_panel_people'))) return { people, audit };

  const rows = await sequelize.query<PersonRow>(
    `SELECT person_id, amount, unit, region, full_time, active, confidence, updated_by,
            updated_at::text AS updated_at
       FROM cost_panel_people`,
    { type: QueryTypes.SELECT },
  );
  const byId = new Map(rows.map((r) => [r.person_id, r]));
  for (const p of people) {
    const r = byId.get(p.id);
    if (!r) continue;
    if (r.amount !== null) p.amount = numOr(r.amount, p.amount);
    if (r.unit && VALID_UNITS.includes(r.unit as PayUnit)) p.unit = r.unit as PayUnit;
    if (r.region && VALID_REGIONS.includes(r.region as Region)) p.region = r.region as Region;
    if (r.full_time !== null) p.fullTime = Boolean(r.full_time);
    if (r.active !== null) p.active = Boolean(r.active);
    // Checked against the allowlist for the same reason unit and region are: a value edited
    // straight into the database must not become an arbitrary label in the panel.
    if (r.confidence && VALID_CONFIDENCE.includes(r.confidence as Confidence)) {
      p.confidence = r.confidence as Confidence;
    }
    audit.push({ key: p.id, updatedBy: r.updated_by, updatedAt: r.updated_at?.slice(0, 19) ?? null });
  }
  return { people, audit };
}

/** Everything the model needs, plus who last changed what. */
export async function getCostInputs(): Promise<{ inputs: CostInputs; audit: EditAudit[] }> {
  const [a, p] = await Promise.all([getAssumptions(), getPeople()]);
  return {
    inputs: {
      people: p.people,
      lines: SEED_LINES.map((l) => ({ ...l })),
      revenue: SEED_REVENUE.map((r) => ({ ...r })),
      assumptions: a.assumptions,
    },
    audit: [...a.audit, ...p.audit],
  };
}

/**
 * Store one dial.
 *
 * The key is checked against the allowlist before it reaches SQL, so an arbitrary key can
 * never create a row that a later reader would merge into the assumptions object.
 */
export async function setAssumption(
  key: string, value: number, actor: string,
): Promise<boolean> {
  if (!(ASSUMPTION_KEYS as readonly string[]).includes(key)) return false;
  if (!Number.isFinite(value)) return false;
  await sequelize.query(
    `INSERT INTO cost_panel_assumptions (key, value, updated_by, updated_at)
     VALUES (:key, :value, :actor, now())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    { type: QueryTypes.INSERT, replacements: { key, value, actor } },
  );
  return true;
}

export interface PersonPatch {
  amount?: number;
  unit?: string;
  region?: string;
  fullTime?: boolean;
  active?: boolean;
  /** Only settable alongside, or on top of, an amount this table already holds. See setPerson. */
  confidence?: string;
}

/**
 * Raised when a confidence patch is refused. A distinct class rather than a `false` return,
 * because `false` already means "no such person" and a refusal that reports the wrong reason
 * sends the reader looking for a bug that is not there.
 */
export class ConfidenceNotVouchable extends Error {
  readonly error_class = 'ValidationError';
  constructor(message: string) {
    super(message);
    this.name = 'ConfidenceNotVouchable';
  }
}

/**
 * Has this table already got a real amount for this person? Used only by the confidence rule
 * below, which is why it reads one column and not the row.
 */
async function hasStoredAmount(personId: string): Promise<boolean> {
  const rows = await sequelize.query<{ amount: string | number | null }>(
    'SELECT amount FROM cost_panel_people WHERE person_id = :personId',
    { type: QueryTypes.SELECT, replacements: { personId } },
  );
  return rows.length > 0 && rows[0].amount !== null;
}

/**
 * Store one person's correction. Unknown ids are refused rather than inserted.
 *
 * ── YOU MAY ONLY VOUCH FOR A NUMBER YOU ENTERED ─────────────────────────────────────────
 *
 * A confidence patch is refused unless the same patch carries an amount, or this table
 * already holds an amount for that person. Promoting the SEED's figure to `measured` without
 * correcting it would be a claim about a number the claimant never supplied, and the panel's
 * whole purpose is to say which figures are solid. Relabelling is not evidence.
 *
 * The weaker version of this rule, letting any full-tier editor set any label, is the one that
 * makes the panel look more certain than the business is, which is the single most expensive
 * way for this screen to be wrong.
 */
export async function setPerson(
  personId: string, patch: PersonPatch, actor: string,
): Promise<boolean> {
  if (!SEED_PEOPLE.some((p) => p.id === personId)) return false;
  if (patch.unit !== undefined && !VALID_UNITS.includes(patch.unit as PayUnit)) return false;
  if (patch.region !== undefined && !VALID_REGIONS.includes(patch.region as Region)) return false;
  if (patch.amount !== undefined && !Number.isFinite(patch.amount)) return false;
  if (patch.confidence !== undefined
      && !VALID_CONFIDENCE.includes(patch.confidence as Confidence)) return false;
  if (patch.confidence !== undefined && patch.amount === undefined
      && !(await hasStoredAmount(personId))) {
    throw new ConfidenceNotVouchable(
      'Set the amount in the same change. A confidence may only be set on a figure this panel '
      + 'holds, not on the seeded estimate.',
    );
  }

  await sequelize.query(
    `INSERT INTO cost_panel_people (person_id, amount, unit, region, full_time, active,
            confidence, updated_by, updated_at)
     VALUES (:personId, :amount, :unit, :region, :fullTime, :active, :confidence, :actor, now())
     ON CONFLICT (person_id) DO UPDATE SET
       amount     = COALESCE(EXCLUDED.amount, cost_panel_people.amount),
       unit       = COALESCE(EXCLUDED.unit, cost_panel_people.unit),
       region     = COALESCE(EXCLUDED.region, cost_panel_people.region),
       full_time  = COALESCE(EXCLUDED.full_time, cost_panel_people.full_time),
       active     = COALESCE(EXCLUDED.active, cost_panel_people.active),
       confidence = COALESCE(EXCLUDED.confidence, cost_panel_people.confidence),
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    {
      type: QueryTypes.INSERT,
      replacements: {
        personId,
        amount: patch.amount ?? null,
        unit: patch.unit ?? null,
        region: patch.region ?? null,
        fullTime: patch.fullTime ?? null,
        active: patch.active ?? null,
        confidence: patch.confidence ?? null,
        actor,
      },
    },
  );
  return true;
}
