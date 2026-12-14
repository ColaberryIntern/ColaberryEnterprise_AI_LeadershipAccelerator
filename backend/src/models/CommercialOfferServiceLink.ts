/**
 * CommercialOfferServiceLink — which capability a commercial offer delivers.
 *
 * Many-to-many on purpose, because both directions get asked: an offer asks which capabilities it delivers, and
 * a capability asks which offers sell it. A JSONB array on either side would answer one question, lose the
 * other, and hold no referential integrity. It is also the reason this table exists at all: a system build and
 * an application build are separate offers at separate prices that deliver the SAME capability, so a direct
 * column on `service_offerings` would make one of the two overwrite the other.
 *
 * STATE, because a mapping is not a decision. A link begins `suggested`, carrying in `rationale` the reasoning
 * that produced it, and only a person moves it to `confirmed`. The first draft of this mapping was one
 * engineer's reading of 23 capability names; shown as approved, it would put an offer's hour budget against the
 * wrong work and carry a margin nobody checked. `rejected` is kept rather than deleted, so a mapping already
 * judged wrong is not proposed again.
 *
 * Schema: db/ensureCommercialOfferSchema.ts.
 */
import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/** A proposal, a human decision, or a human refusal. Nothing else is a valid state. */
export const COMMERCIAL_OFFER_LINK_STATES = ['suggested', 'confirmed', 'rejected'] as const;
export type CommercialOfferLinkState = typeof COMMERCIAL_OFFER_LINK_STATES[number];

export interface CommercialOfferServiceLinkAttributes {
  id?: string;
  offer_id: string;
  service_offering_id: string;
  state?: CommercialOfferLinkState;
  /** Why this capability was paired with this offer. Prose, written by whoever proposed it. */
  rationale?: string | null;
  decided_by?: string | null;
  decided_at?: Date | null;
  /** No `created_at` / `updated_at`: see the note in CommercialOffer.ts. Sequelize names them
   *  `createdAt` / `updatedAt` at runtime, so declaring the snake_case form types a value that is
   *  `undefined` — the lie modelTimestampTypeLies.test.ts exists to stop spreading. */
}

export class CommercialOfferServiceLink
  extends Model<CommercialOfferServiceLinkAttributes>
  implements CommercialOfferServiceLinkAttributes {
  declare id: string;
  declare offer_id: string;
  declare service_offering_id: string;
  declare state: CommercialOfferLinkState;
  declare rationale: string | null;
  declare decided_by: string | null;
  declare decided_at: Date | null;
}

CommercialOfferServiceLink.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    offer_id: { type: DataTypes.UUID, allowNull: false },
    service_offering_id: { type: DataTypes.UUID, allowNull: false },
    state: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'suggested' },
    rationale: { type: DataTypes.TEXT, allowNull: true },
    decided_by: { type: DataTypes.TEXT, allowNull: true },
    decided_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    sequelize,
    modelName: 'CommercialOfferServiceLink',
    tableName: 'commercial_offer_service_links',
    timestamps: true,
    underscored: true,
  },
);

export default CommercialOfferServiceLink;
