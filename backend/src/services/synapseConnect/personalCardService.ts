import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { selectedFor, type SelectedOpportunity } from './connectAnswerService';
import { CARD_TOKEN, assertRecipientSafe, type RecipientCard } from './personalizedCard';

/**
 * SC6.5: the contact's side of a personalized card, /ali/p/<token>. Read only what the contact may see: the frozen
 * recipient payload (checked again for private field names on every read), the sharing switch, the expiry, and the
 * blueprint for each opportunity on the card (the same selectedFor the live card and saved links use, so the page opens
 * the same blueprint). Never the note, the research, the fit, the draft or the contact's details.
 *
 * A card is served only after its follow-up was sent (the link reaches the contact only in that email, and an unsent
 * card is a draft Ali has not approved). Unknown, malformed, unsent or lapsed tokens are all the same "gone": the page
 * shows the standard card and says nothing about why.
 *
 * The switch (kit M0 C7) records whether the contact lets Ali see which ideas they open; off keeps only "opened" (the
 * engagement events that honor it are SC7.1). Setting it is idempotent.
 */
export interface PersonalCardRow { recipient: RecipientCard; expires_at: Date; share_engagement: boolean; sent_at: Date | null }
export interface PersonalCardStore {
  find: (token: string) => Promise<PersonalCardRow | null>;
  /** Sets the switch on a live, sent card; false when there is no such card. */
  setShare: (token: string, share: boolean) => Promise<boolean>;
}
export interface PersonalCardView { card: RecipientCard; share: boolean; expires_at: string; blueprints: SelectedOpportunity[] }
export interface PersonalCardDeps { store: PersonalCardStore; now: () => Date }

const live = (row: PersonalCardRow | null, now: Date): row is PersonalCardRow =>
  !!row && row.sent_at != null && row.expires_at.getTime() > now.getTime();

export async function readPersonalCard(token: string, deps: PersonalCardDeps): Promise<PersonalCardView | null> {
  if (!CARD_TOKEN.test(token)) return null;
  const row = await deps.store.find(token);
  if (!live(row, deps.now())) return null;
  assertRecipientSafe(row.recipient, null);
  const blueprints = row.recipient.opportunities.flatMap((o) => { const s = selectedFor(o.key); return s ? [s] : []; });
  return { card: row.recipient, share: row.share_engagement, expires_at: row.expires_at.toISOString(), blueprints };
}

/** null when the card is gone (same rule as the read); otherwise the switch as stored. */
export async function setPersonalCardShare(token: string, share: boolean, deps: PersonalCardDeps): Promise<boolean | null> {
  if (!CARD_TOKEN.test(token)) return null;
  if (!live(await deps.store.find(token), deps.now())) return null;
  return (await deps.store.setShare(token, share)) ? share : null;
}

type Row = Record<string, unknown>;
export const sequelizePersonalCardStore: PersonalCardStore = {
  find: async (token) => {
    const r = (await sequelize.query('SELECT recipient, expires_at, share_engagement, sent_at FROM connect_cards WHERE token = :token',
      { replacements: { token }, type: QueryTypes.SELECT })) as Row[];
    if (r.length === 0 || r[0].recipient == null) return null;
    const x = r[0];
    return { recipient: x.recipient as RecipientCard, expires_at: new Date(x.expires_at as string), share_engagement: x.share_engagement === true,
      sent_at: x.sent_at ? new Date(x.sent_at as string) : null };
  },
  setShare: async (token, share) => ((await sequelize.query(
    `UPDATE connect_cards SET share_engagement = :share, updated_at = NOW()
     WHERE token = :token AND sent_at IS NOT NULL AND expires_at > NOW() RETURNING id`,
    { replacements: { token, share }, type: QueryTypes.SELECT })) as Row[]).length === 1,
};

export const defaultPersonalCardDeps = (): PersonalCardDeps => ({ store: sequelizePersonalCardStore, now: () => new Date() });
