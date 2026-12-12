const queryMock = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => queryMock(...a) } }));

import * as fs from 'fs';
import * as path from 'path';
import { backfillLastHumanReached } from '../backfillLastHumanReached';
import { BACKFILL_LAST_HUMAN_REACHED_SQL } from '../../services/explorerGrowth/explorerHumanContactRule';

/**
 * The boot backfill for the Explorer outreach pause. Its Postgres behaviour (which stored calls
 * it fills, idempotency) is proved in explorerContactActivity.integration.test.ts against the
 * same exported constant. This suite owns the boot contract: one statement, never throws, and
 * boot runs it after the column exists.
 */
let logSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  queryMock.mockReset();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  logSpy.mockRestore();
  errSpy.mockRestore();
});

it('runs exactly the shared backfill statement once', async () => {
  queryMock.mockResolvedValue([[], { rowCount: 3 }]);
  await backfillLastHumanReached();
  expect(queryMock).toHaveBeenCalledTimes(1);
  expect(queryMock.mock.calls[0][0]).toBe(BACKFILL_LAST_HUMAN_REACHED_SQL);
  expect(String(logSpy.mock.calls[0][0])).toContain('"profiles_filled":3');
});

it('the statement only fills an empty column and never names cora_ai', () => {
  expect(BACKFILL_LAST_HUMAN_REACHED_SQL).toMatch(/WHERE last_human_reached_at IS NULL/);
  expect(BACKFILL_LAST_HUMAN_REACHED_SQL).not.toContain('cora_ai');
});

it('a database failure is logged with its class and does not stop boot', async () => {
  class ConnectionError extends Error { name = 'ConnectionError'; }
  queryMock.mockRejectedValue(new ConnectionError('connection terminated'));
  await expect(backfillLastHumanReached()).resolves.toBeUndefined();
  const line = String(errSpy.mock.calls[0][0]);
  expect(line).toContain('"outcome":"failure"');
  expect(line).toContain('"error_class":"ConnectionError"');
});

it('boot runs it AFTER ensureExplorerGrowthSchema, which adds the column', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');
  const schemaAt = server.indexOf('await ensureExplorerGrowthSchema();');
  const backfillAt = server.indexOf('await backfillLastHumanReached();');
  expect(schemaAt).toBeGreaterThan(-1);
  expect(backfillAt).toBeGreaterThan(schemaAt);
});
