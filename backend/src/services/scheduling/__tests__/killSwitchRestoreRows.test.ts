/**
 * Stop guard R2 (trace 2.10 step 3): one campaign's held rows, with the database mocked.
 * The same flow runs against Postgres in killSwitchRestore.integration.test.ts.
 */
const mk = { query: jest.fn(), cancel: jest.fn(), ledger: jest.fn() };
const tx = { tx: true };
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mk.query(...a), transaction: async (w: (t: unknown) => Promise<unknown>) => w(tx) },
}));
jest.mock('../cancelScheduledMessage', () => ({ cancelScheduledMessagesWhere: (...a: unknown[]) => mk.cancel(...a) }));
jest.mock('../killSwitchQueueHold', () => ({ insertKillSwitchLedger: (...a: unknown[]) => mk.ledger(...a) }));

import { restoreHeldRows, originalTimeOf } from '../killSwitchRestoreRows';

const NOW = new Date('2026-12-08T15:00:00.000Z');
const DAY = 86_400_000;
const iso = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const held = (id: string, metadata: Record<string, unknown>) => ({ id, campaign_id: 'c1', scheduled_for: iso(1), metadata });
const input = { activationId: 'a1', campaignId: 'c1', perHour: 30, maxAgeDays: 14, now: NOW, restoredBy: 'ops@example.com' };
const sqls = () => mk.query.mock.calls.map(([s]) => String(s));

function db(opts: { done?: boolean; rows?: unknown[]; sent?: string[]; superseded?: string[] }) {
  mk.query.mockImplementation(async (sql: string) => {
    if (sql.includes('pg_advisory_xact_lock')) return [[], {}];
    if (sql.includes('FROM event_ledger')) return opts.done ? [{ found: 1 }] : [];
    if (sql.includes('FOR UPDATE')) return opts.rows ?? [];
    if (sql.includes("SET status = 'sent'")) return (opts.sent ?? []).map((id) => ({ id }));
    if (sql.includes('n.created_at > h.created_at')) return (opts.superseded ?? []).map((id) => ({ id }));
    if (sql.includes("SET status = 'pending'")) return [[], { rowCount: 1 }];
    return [];
  });
}

beforeEach(() => { jest.clearAllMocks(); mk.cancel.mockResolvedValue(1); });

it('already restored (marker present, checked under the lock): nothing selected or changed', async () => {
  db({ done: true });
  expect(await restoreHeldRows(input)).toMatchObject({ already_restored: true, released: 0 });
  expect(sqls().some((s) => s.includes('FOR UPDATE') || s.includes('UPDATE scheduled_emails'))).toBe(false);
  expect(mk.ledger).not.toHaveBeenCalled();
});

it('sorts every held row into exactly one outcome, never touches attempts, and writes the marker last', async () => {
  db({
    rows: [
      held('sent1', { held_scheduled_for: iso(1) }),
      held('dup1', { held_scheduled_for: iso(1) }),
      held('old1', { held_scheduled_for: iso(20) }),
      held('late1', { held_scheduled_for: iso(2), event_countdown: true, event_starts_at: iso(1) }),
      held('ok1', { held_scheduled_for: iso(1) }),
    ],
    sent: ['sent1'],
    superseded: ['dup1'],
  });
  const r = await restoreHeldRows(input);
  expect(r).toEqual({ already_restored: false, held: 5, already_sent: 1, superseded: 1, expired: 1, dropped_late_event: 1, released: 1 });
  expect(mk.cancel.mock.calls.map(([w, why, o]) => [w.id, why, o.statuses])).toEqual([
    [['dup1'], 'sequence_reenrolled', ['paused']],
    [['old1'], 'auto_expired_stale', ['paused']],
    [['late1'], 'event_already_started', ['paused']],
  ]);
  const [releaseSql, releaseOpts] = mk.query.mock.calls.find(([s]) => String(s).includes("SET status = 'pending'"))!;
  expect(releaseOpts.replacements).toMatchObject({ ids: ['ok1'], slots: [NOW.toISOString()], by: 'ops@example.com' });
  expect(releaseSql).toContain("'original_scheduled_for'");
  expect(sqls().join('\n')).not.toMatch(/attempts_made/);
  expect(mk.ledger).toHaveBeenCalledWith('kill_switch_campaign_restored', 'campaign', 'c1', expect.objectContaining({ activation_id: 'a1', released: 1 }), tx);
  expect(sqls()[0]).toContain('pg_advisory_xact_lock');
});

it('the no-campaign group selects campaign_id IS NULL and marks entity no_campaign', async () => {
  db({ rows: [] });
  await restoreHeldRows({ ...input, campaignId: null });
  expect(sqls().find((s) => s.includes('FOR UPDATE'))).toContain('campaign_id IS NULL');
  expect(mk.ledger.mock.calls[0][1]).toBe('system');
  expect(mk.ledger.mock.calls[0][2]).toBe('no_campaign');
});

it('the original time survives a second stop: original_scheduled_for wins over held_scheduled_for', () => {
  const r = { id: 'x', campaign_id: 'c1', scheduled_for: iso(0), metadata: { original_scheduled_for: iso(10), held_scheduled_for: iso(1) } };
  expect(originalTimeOf(r).toISOString()).toBe(iso(10));
});
