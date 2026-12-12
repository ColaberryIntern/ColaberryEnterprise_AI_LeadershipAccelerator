/**
 * CommercialOffer — one thing Colaberry sells, for money.
 *
 * Distinct from `ServiceOffering`, which is a CAPABILITY: something the company can do, matched against
 * government opportunities. An offer is a commercial shape — a price, a unit, a term, a deposit — and the two
 * cannot share a table because `service_offerings.status` already drives four live surfaces at once and has no
 * value meaning "quotable but not a bid capability". Full reasoning: db/ensureCommercialOfferSchema.ts.
 *
 * NUMERIC columns arrive from pg as strings, so every money field is `string | number | null`, matching
 * ServiceOffering's pricing fields.
 *
 * NO REAL PRICE IS EVER COMMITTED. This repo is public; prices are entered by a person in the admin page and
 * live only in the database. Every price field here is nullable, and empty means "not priced yet".
 *
 * Schema: db/ensureCommercialOfferSchema.ts.
 */
import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/** A plan rung on the ladder, or an extra sold alongside one. */
export const COMMERCIAL_OFFER_KINDS = ['plan', 'add_on'] as const;
export type CommercialOfferKind = typeof COMMERCIAL_OFFER_KINDS[number];

/** Offers are RETIRED by a status flip, never hard-deleted, so a past quote still resolves. */
export const COMMERCIAL_OFFER_STATUSES = ['draft', 'active', 'retired'] as const;
export type CommercialOfferStatus = typeof COMMERCIAL_OFFER_STATUSES[number];

/**
 * `price_unit` deliberately has NO constant list of its own.
 *
 * `services/factory/serviceOfferingPricing.ts` already owns the canonical vocabulary — PRICE_UNITS, currently
 * project/month/hour/person — and validates against it at the route boundary, rejecting anything else with a
 * 400. A second list here would be a second source of truth for the same idea, and the two would drift the
 * first time one of them gained a unit: a row the database stores happily while a type says it cannot exist.
 * The column is plain TEXT with no CHECK constraint, exactly as it is on the capability catalog, so the admin
 * entry phase reuses that validator rather than inventing a parallel one.
 */
export interface CommercialOfferAttributes {
  id?: string;
  tenant_id: string;
  /** Stable key a published price can later be tied to. `name` is free to be reworded; this is not. */
  slug: string;
  name: string;
  summary?: string | null;
  kind?: CommercialOfferKind;
  ladder_rank?: number | null;
  /** The recurring charge, per `price_unit`. */
  price_monthly?: string | number | null;
  /** A charge that is the WHOLE price and recurs never — an audit, a one-off assessment. */
  price_once?: string | number | null;
  /** A down payment taken once ON TOP of the recurring price. Not the same thing as `price_once`. */
  deposit_usd?: string | number | null;
  price_unit?: string | null;
  /** Fixed-length engagements carry a term; an open-ended retainer leaves this null. */
  term_months?: number | null;
  /** Internal hour budget the margin is computed from. Null because no delivery hour has been time-tracked. */
  delivery_hours_monthly?: string | number | null;
  status?: CommercialOfferStatus;
  /** Where a published price will later be tied back to this row. Read by nothing today. */
  claim_key?: string | null;
  notes?: string | null;
  created_by?: string | null;
  /**
   * NO `created_at` / `updated_at` HERE, and none declared on the class below.
   *
   * With `timestamps: true, underscored: true` Sequelize manages the attributes under the names
   * `createdAt` / `updatedAt`, mapping them to the snake_case COLUMNS. A `declare created_at: Date`
   * would therefore be a type-only declaration with no runtime property behind it: `tsc` types the
   * read as a Date and the value is `undefined`. That exact lie was found in production in
   * `Project.ts` on 2026-10-17, where it silently refused all 62 legacy student projects, and
   * `models/__tests__/modelTimestampTypeLies.test.ts` now sweeps for it. This model does not join
   * that list. Read the timestamps off the instance as `createdAt` / `updatedAt`.
   */
}

export class CommercialOffer extends Model<CommercialOfferAttributes> implements CommercialOfferAttributes {
  declare id: string;
  declare tenant_id: string;
  declare slug: string;
  declare name: string;
  declare summary: string | null;
  declare kind: CommercialOfferKind;
  declare ladder_rank: number | null;
  declare price_monthly: string | number | null;
  declare price_once: string | number | null;
  declare deposit_usd: string | number | null;
  declare price_unit: string | null;
  declare term_months: number | null;
  declare delivery_hours_monthly: string | number | null;
  declare status: CommercialOfferStatus;
  declare claim_key: string | null;
  declare notes: string | null;
  declare created_by: string | null;
}

CommercialOffer.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenant_id: { type: DataTypes.UUID, allowNull: false },
    slug: { type: DataTypes.TEXT, allowNull: false },
    name: { type: DataTypes.TEXT, allowNull: false },
    summary: { type: DataTypes.TEXT, allowNull: true },
    kind: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'plan' },
    ladder_rank: { type: DataTypes.INTEGER, allowNull: true },
    price_monthly: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    price_once: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    deposit_usd: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    price_unit: { type: DataTypes.TEXT, allowNull: true },
    term_months: { type: DataTypes.INTEGER, allowNull: true },
    delivery_hours_monthly: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'draft' },
    claim_key: { type: DataTypes.TEXT, allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    created_by: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    sequelize,
    modelName: 'CommercialOffer',
    tableName: 'commercial_offers',
    timestamps: true,
    underscored: true,
  },
);

export default CommercialOffer;
