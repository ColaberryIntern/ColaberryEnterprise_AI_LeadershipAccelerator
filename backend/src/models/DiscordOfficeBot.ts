import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * DiscordOfficeBot (WC2.0, CC-20261205-sch1): the ONE Discord bot the Work Connect office uses, a single row (id = 1).
 *
 * The bot token is SEALED by credentialVault.seal() (context accountId 'discord-office', credentialType 'bot_token'):
 * `ciphertext`, `iv`, `auth_tag` and `wrapped_data_key` are inert without the master key, which lives only in the process
 * environment. `toJSON` drops them, as ConnectorCredential does, so a row that reaches a response or a log line carries
 * only last4, the server id and when and by whom it was saved.
 *
 * Lazy table: services/discord/officeBotConfig.ts creates `discord_office_bot` on first use (CREATE TABLE IF NOT EXISTS),
 * so this model is NOT registered in models/index.ts and is never synced.
 */
export interface DiscordOfficeBotAttributes {
  id: number;
  ciphertext: string;
  iv: string;
  auth_tag: string;
  wrapped_data_key: string;
  key_id: string;
  last4: string;
  guild_id: string;
  saved_at: Date;
  saved_by: string;
  /** WC3.3-a: the Discord role interns hold (room audiences follow it); null = audiences stay as seeded. */
  intern_role_id?: string | null;
}

class DiscordOfficeBot extends Model<DiscordOfficeBotAttributes> implements DiscordOfficeBotAttributes {
  declare id: number;
  declare ciphertext: string;
  declare iv: string;
  declare auth_tag: string;
  declare wrapped_data_key: string;
  declare key_id: string;
  declare last4: string;
  declare guild_id: string;
  declare saved_at: Date;
  declare saved_by: string;
  declare intern_role_id: string | null;

  /** Metadata only. The sealed columns never leave this object. */
  toJSON(): Record<string, unknown> {
    const { ciphertext, iv, auth_tag, wrapped_data_key, ...safe } = super.toJSON() as unknown as Record<string, unknown>;
    void ciphertext; void iv; void auth_tag; void wrapped_data_key;
    return { ...safe, has_secret: true };
  }
}

DiscordOfficeBot.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true },
    ciphertext: { type: DataTypes.TEXT, allowNull: false },
    iv: { type: DataTypes.STRING(64), allowNull: false },
    auth_tag: { type: DataTypes.STRING(64), allowNull: false },
    wrapped_data_key: { type: DataTypes.TEXT, allowNull: false },
    key_id: { type: DataTypes.STRING(64), allowNull: false },
    last4: { type: DataTypes.STRING(4), allowNull: false },
    guild_id: { type: DataTypes.STRING(20), allowNull: false },
    saved_at: { type: DataTypes.DATE, allowNull: false },
    saved_by: { type: DataTypes.STRING(320), allowNull: false },
    intern_role_id: { type: DataTypes.STRING(20), allowNull: true },
  },
  { sequelize, tableName: 'discord_office_bot', timestamps: false },
);

/** The DDL the service runs once before first use. Columns match the model above exactly. */
export const DISCORD_OFFICE_BOT_DDL = `CREATE TABLE IF NOT EXISTS discord_office_bot (
  id integer PRIMARY KEY CHECK (id = 1), ciphertext text NOT NULL, iv varchar(64) NOT NULL, auth_tag varchar(64) NOT NULL,
  wrapped_data_key text NOT NULL, key_id varchar(64) NOT NULL, last4 varchar(4) NOT NULL, guild_id varchar(20) NOT NULL,
  saved_at timestamptz NOT NULL, saved_by varchar(320) NOT NULL)`;

/** WC3.3-a: additive, run after the DDL on every first use (a table made before WC3.3 gains the column). */
export const DISCORD_OFFICE_BOT_ALTER = 'ALTER TABLE discord_office_bot ADD COLUMN IF NOT EXISTS intern_role_id varchar(20)';

export default DiscordOfficeBot;
