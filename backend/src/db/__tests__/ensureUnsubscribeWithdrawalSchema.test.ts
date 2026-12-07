/**
 * The withdrawal columns must be additive, idempotent, and declared on the model.
 *
 * Two failures this guards against, both of which this repo has shipped before:
 *
 * 1. A statement that is not `IF NOT EXISTS` turns the second boot into an error, or worse
 *    rewrites an existing column on a compliance table.
 * 2. A column declared on the Sequelize model but missing from the DDL breaks EVERY select that
 *    does not name its attributes explicitly, because Sequelize builds the column list from the
 *    model. `contactEvidence.ts` selects without an attributes list, so a drift here would take
 *    the Governor's suppression read down rather than merely losing a field.
 *
 * `sequelize.query` is mocked, so nothing here proves the DDL RAN against Postgres. It proves the
 * statements are safe in shape, that the loop survives a failing statement, and that the model and
 * the DDL agree.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../config/database', () => {
  const { Sequelize } = jest.requireActual('sequelize');
  const sequelize = new Sequelize('postgres://x:y@localhost:1/z', { logging: false, dialect: 'postgres' });
  sequelize.query = jest.fn();
  return { sequelize };
});

import { sequelize } from '../../config/database';
import {
  ensureUnsubscribeWithdrawalSchema,
  UNSUBSCRIBE_WITHDRAWAL_STATEMENTS,
} from '../ensureUnsubscribeWithdrawalSchema';
import UnsubscribeEvent from '../../models/UnsubscribeEvent';

const mockQuery = sequelize.query as unknown as jest.Mock;

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue([]);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('statement shape', () => {
  it('CONTROL: there are statements to check (guards a vacuous pass)', () => {
    expect(UNSUBSCRIBE_WITHDRAWAL_STATEMENTS.length).toBe(4);
  });

  it('every statement is additive and idempotent', () => {
    for (const sql of UNSUBSCRIBE_WITHDRAWAL_STATEMENTS) {
      const additive =
        /ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS/.test(sql) ||
        /CREATE INDEX IF NOT EXISTS/.test(sql);
      expect(additive).toBe(true);
    }
  });

  it('never drops, renames, or rewrites anything', () => {
    for (const sql of UNSUBSCRIBE_WITHDRAWAL_STATEMENTS) {
      expect(sql).not.toMatch(/\bDROP\b/i);
      expect(sql).not.toMatch(/\bRENAME\b/i);
      expect(sql).not.toMatch(/\bUPDATE\b/i);
      expect(sql).not.toMatch(/\bDELETE\b/i);
      expect(sql).not.toMatch(/ALTER COLUMN/i);
      expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    }
  });

  it('touches only unsubscribe_events', () => {
    for (const sql of UNSUBSCRIBE_WITHDRAWAL_STATEMENTS) {
      expect(sql).toMatch(/unsubscribe_events/);
    }
  });

  it('adds no NOT NULL column, so every existing row stays valid and reads as standing', () => {
    // A NOT NULL withdrawal column would either fail on a populated table or need a default,
    // and a default of anything but NULL would withdraw every historical opt-out at once.
    for (const sql of UNSUBSCRIBE_WITHDRAWAL_STATEMENTS) {
      if (/ADD COLUMN/.test(sql)) expect(sql).not.toMatch(/NOT NULL/i);
    }
  });

  it('adds the three withdrawal columns and the standing-rows index', () => {
    const all = UNSUBSCRIBE_WITHDRAWAL_STATEMENTS.join('\n');
    expect(all).toMatch(/withdrawn_at TIMESTAMPTZ/);
    expect(all).toMatch(/withdrawn_reason TEXT/);
    expect(all).toMatch(/withdrawn_by VARCHAR\(120\)/);
    expect(all).toMatch(/WHERE withdrawn_at IS NULL/);
  });
});

describe('the ensure loop', () => {
  it('runs every statement', async () => {
    await ensureUnsubscribeWithdrawalSchema();
    expect(mockQuery).toHaveBeenCalledTimes(UNSUBSCRIBE_WITHDRAWAL_STATEMENTS.length);
  });

  it('is idempotent: running twice issues the same statements and does not throw', async () => {
    await ensureUnsubscribeWithdrawalSchema();
    await ensureUnsubscribeWithdrawalSchema();
    expect(mockQuery).toHaveBeenCalledTimes(UNSUBSCRIBE_WITHDRAWAL_STATEMENTS.length * 2);
  });

  it('self-heals: one failing statement does not stop the rest, and nothing throws', async () => {
    mockQuery.mockRejectedValueOnce(new Error('transient'));
    await expect(ensureUnsubscribeWithdrawalSchema()).resolves.toBeUndefined();
    expect(mockQuery).toHaveBeenCalledTimes(UNSUBSCRIBE_WITHDRAWAL_STATEMENTS.length);
  });

  it('cannot stop the backend binding its port even if every statement fails', async () => {
    mockQuery.mockRejectedValue(new Error('database is on fire'));
    await expect(ensureUnsubscribeWithdrawalSchema()).resolves.toBeUndefined();
  });
});

describe('model and DDL agree', () => {
  const declared = Object.keys(UnsubscribeEvent.getAttributes());

  it('CONTROL: the model parse found the pre-existing columns', () => {
    expect(declared).toContain('lead_id');
    expect(declared).toContain('channel');
    expect(declared).toContain('created_at');
  });

  // The statements array is parsed, NOT the raw source. Scanning the file matched the word "or"
  // out of the module's own prose comment ("ADD COLUMN IF NOT EXISTS or a CREATE INDEX..."), which
  // is exactly why the statements are exported in the first place.
  const ddlCols = UNSUBSCRIBE_WITHDRAWAL_STATEMENTS.flatMap((sql) =>
    [...sql.matchAll(/ADD COLUMN IF NOT EXISTS (\w+)/g)].map((m) => m[1]),
  );

  it('every withdrawal column in the DDL is declared on the model', () => {
    expect(ddlCols).toEqual(['withdrawn_at', 'withdrawn_reason', 'withdrawn_by']);
    for (const c of ddlCols) expect(declared).toContain(c);
  });

  it('the model declares no withdrawal column the DDL does not add', () => {
    for (const c of declared.filter((d) => d.startsWith('withdrawn'))) {
      expect(ddlCols).toContain(c);
    }
  });
});
