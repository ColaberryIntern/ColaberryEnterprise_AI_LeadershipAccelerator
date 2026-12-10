/**
 * WC3.1b (CC-20261205-sch1): the gateway's boot read never creates the bot table. No table = no bot saved = dormant, and
 * the board boot leaves the schema as it found it (libraryStartup.integration checks the table set against Postgres).
 */
const mockQuery = jest.fn();
const mockFindByPk = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models/DiscordOfficeBot', () => ({
  __esModule: true,
  DISCORD_OFFICE_BOT_DDL: 'CREATE TABLE IF NOT EXISTS discord_office_bot (...)',
  default: { sequelize: { query: (...a: unknown[]) => mockQuery(...a) }, findByPk: (...a: unknown[]) => mockFindByPk(...a) },
}));

import { sqlBotReadOnlyStore } from '../officeBotConfig';

beforeEach(() => { mockQuery.mockReset(); mockFindByPk.mockReset(); });

it('no table: null, and the only statement run is the existence check (no CREATE)', async () => {
  mockQuery.mockResolvedValueOnce([[{ present: false }], undefined]);
  expect(await sqlBotReadOnlyStore.get()).toBeNull();
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(String(mockQuery.mock.calls[0][0])).toContain("to_regclass('public.discord_office_bot')");
  expect(mockQuery.mock.calls.some((c) => /CREATE/i.test(String(c[0])))).toBe(false);
  expect(mockFindByPk).not.toHaveBeenCalled();
});

it('table present: the ordinary read (a saved row comes back; an empty table is null)', async () => {
  const at = new Date('2026-12-08T15:00:00Z');
  mockQuery.mockImplementation(async (sql: string) => (/to_regclass/.test(sql) ? [[{ present: true }], undefined] : [[], undefined]));
  mockFindByPk.mockResolvedValueOnce({ ciphertext: 'c', iv: 'i', auth_tag: 't', wrapped_data_key: 'w', key_id: 'k', last4: 'abcd', guild_id: '123456789012345678', saved_at: at, saved_by: 'owner' });
  expect(await sqlBotReadOnlyStore.get()).toMatchObject({ guildId: '123456789012345678', last4: 'abcd' });
  mockFindByPk.mockResolvedValueOnce(null);
  expect(await sqlBotReadOnlyStore.get()).toBeNull();
});

it('a database error propagates (the gateway boot logs it as discord_gateway_boot_failed)', async () => {
  mockQuery.mockRejectedValueOnce(Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }));
  await expect(sqlBotReadOnlyStore.get()).rejects.toMatchObject({ name: 'SequelizeConnectionError' });
});
