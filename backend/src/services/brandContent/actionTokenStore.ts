/**
 * The production side of the email action tokens (BE4.1): the Sequelize token store and the decision deps wired to
 * the BE2.1 approval queue and the brand's approver rule. Kept apart from actionTokens.ts so that module stays pure.
 *
 * claim is ONE conditional UPDATE (id, used_at IS NULL, expires_at > now): Postgres row locking makes two concurrent
 * claims serialize, and the second matches zero rows. release only undoes a claim that has no recorded outcome.
 */
import { Op } from 'sequelize';
import { BrandContentActionToken, ContentPlanSlot } from '../../models/brandContentModels';
import { ContentItem } from '../../models';
import { approveSlot, skipSlot } from './approvalQueue';
import { sequelizeProgramStore } from './programStore';
import { isProgramApprover } from './approverRule';
import type { DecisionDeps, TokenRow, TokenStore } from './actionTokens';

const rowOf = (r: BrandContentActionToken): TokenRow => ({
  id: r.id, brand_id: r.brand_id, slot_id: r.slot_id, content_item_id: r.content_item_id, revision: r.revision,
  action: r.action, actor_admin_id: r.actor_admin_id, actor_email: r.actor_email,
  expires_at: new Date(r.expires_at), used_at: r.used_at ? new Date(r.used_at) : null, outcome: r.outcome,
});

export const sequelizeTokenStore: TokenStore = {
  async insert(row) {
    const created = await BrandContentActionToken.create(row as never); // `as never`: Sequelize's create typing wants the full attribute set; DB defaults fill id and created_at
    return created.id;
  },
  async findByHash(hash) {
    const r = await BrandContentActionToken.findOne({ where: { token_hash: hash } });
    return r ? rowOf(r) : null;
  },
  async claim(id, now) {
    const [n] = await BrandContentActionToken.update({ used_at: now }, { where: { id, used_at: null, expires_at: { [Op.gt]: now } } });
    return n === 1;
  },
  async finish(id, outcome) {
    await BrandContentActionToken.update({ outcome }, { where: { id } });
  },
  async release(id) {
    await BrandContentActionToken.update({ used_at: null }, { where: { id, outcome: null } });
  },
};

const logJson = (event: string, context: Record<string, unknown>, level: 'info' | 'warn' | 'error' = 'info') => {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: level === 'info' ? 'success' : 'failure', context });
  if (level === 'error') console.error(line); else console.log(line);
};

export function defaultDecisionDeps(): DecisionDeps {
  return {
    store: sequelizeTokenStore,
    async current(brandId, slotId) {
      const slot = await ContentPlanSlot.findByPk(slotId);
      if (!slot || slot.brand_id !== brandId) return null;
      if (!slot.content_item_id) return { itemId: null, revision: 0 };
      const item = (await ContentItem.findByPk(slot.content_item_id)) as unknown as { id: string; revision?: number | null } | null; // ContentItem's model typing omits revision; read as the row it is
      return item ? { itemId: item.id, revision: item.revision ?? 1 } : null;
    },
    async isApprover(brandId, actor) {
      const program = await sequelizeProgramStore.getByBrand(brandId);
      return !!program && isProgramApprover({ sub: actor.adminId ?? undefined, email: actor.email ?? undefined }, program);
    },
    approve: (brandId, slotId, revision, actor, now) => approveSlot(brandId, slotId, revision, actor, now),
    skip: (brandId, slotId, actor) => skipSlot(brandId, slotId, actor),
    log: logJson,
  };
}
