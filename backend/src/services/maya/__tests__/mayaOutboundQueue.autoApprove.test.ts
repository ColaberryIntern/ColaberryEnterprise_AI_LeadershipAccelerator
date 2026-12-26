/**
 * `autoApproveExplorerOutbound`, the ONE STATED EXCEPTION to "a person decides every message"
 * (Ali, 2026-12-21). It must still run every check `approveOutbound` runs after the approver
 * check: the body hash, pacing, and the conditional claim that lets only one caller deliver.
 * It records the setting, never a person and never a `system:` decider, as who decided.
 */

interface Row { id: string; [k: string]: unknown }
const store: Row[] = [];

jest.mock('../../../models/MayaOutboundApproval', () => ({
  __esModule: true,
  default: {
    findByPk: jest.fn(async (id: string) => store.find((r) => r.id === id) ?? null),
    update: jest.fn(async (values: Record<string, unknown>, opts: { where: Record<string, unknown> }) => {
      const hit = store.filter((r) => Object.entries(opts.where).every(([k, v]) => r[k] === v));
      for (const r of hit) Object.assign(r, values);
      return [hit.length];
    }),
  },
}));
jest.mock('../../agentDomain/recordedHumans', () => ({ resolveRecordedHumans: jest.fn() }));
jest.mock('../../../config/database', () => ({ sequelize: {} }));
jest.mock('../mayaOutboundDelivery', () => ({ deliverOutboundRow: jest.fn() }));

import { autoApproveExplorerOutbound, computeBodyHash, type MayaOutboundQueueDeps } from '../mayaOutboundQueue';
import { AUTO_APPROVE_DECIDER } from '../autoApprove/autoApproveSettings';

const NOW = new Date('2026-12-21T16:00:00Z');
const deliver = jest.fn();
const deps = (over: Partial<MayaOutboundQueueDeps> = {}): MayaOutboundQueueDeps => ({
  recordedHumans: async () => [],
  deliver: deliver as unknown as MayaOutboundQueueDeps['deliver'],
  pacing: async () => ({ allowed: true, checks: [] }),
  now: () => NOW,
  ...over,
});

function queue(over: Record<string, unknown> = {}): string {
  const body = '<p>Hi Sam</p>';
  store.push({
    id: 'row-1', status: 'pending_approval', composed_by: 'explorer_growth:day2', body,
    body_hash: computeBodyHash(body), reload: async () => undefined, ...over,
  });
  return 'row-1';
}

beforeEach(() => {
  store.length = 0;
  jest.clearAllMocks();
  deliver.mockResolvedValue({ providerRef: 'prov-1' });
});

it('delivers once and records the setting as the decider', async () => {
  const res = await autoApproveExplorerOutbound(queue(), 'auto', deps());
  expect(res).toMatchObject({ ok: true, status: 'sent' });
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(store[0]).toMatchObject({ status: 'sent', decided_by: AUTO_APPROVE_DECIDER });
  expect(AUTO_APPROVE_DECIDER.startsWith('system:')).toBe(false);
});

it('refuses anything that is not Explorer Growth', async () => {
  const res = await autoApproveExplorerOutbound(queue({ composed_by: 'send_document' }), 'auto', deps());
  expect(res).toMatchObject({ ok: false, refusal: 'approver_is_non_human' });
  expect(deliver).not.toHaveBeenCalled();
});

it('refuses a body that changed after it was composed', async () => {
  const id = queue();
  store[0].body = '<p>something else</p>';
  expect(await autoApproveExplorerOutbound(id, 'auto', deps())).toMatchObject({ ok: false, refusal: 'body_changed_since_review' });
  expect(deliver).not.toHaveBeenCalled();
});

it('obeys the pacing rules', async () => {
  const paced = deps({ pacing: async () => ({ allowed: false, refusal: 'sending_too_soon', message: 'wait', checks: [] }) });
  expect(await autoApproveExplorerOutbound(queue(), 'auto', paced)).toMatchObject({ ok: false, refusal: 'sending_too_soon' });
  expect(store[0].status).toBe('pending_approval');
  expect(deliver).not.toHaveBeenCalled();
});

it('idempotent: a second call sends nothing', async () => {
  const id = queue();
  await autoApproveExplorerOutbound(id, 'auto', deps());
  expect(await autoApproveExplorerOutbound(id, 'auto', deps())).toMatchObject({ ok: false, refusal: 'not_awaiting_approval' });
  expect(deliver).toHaveBeenCalledTimes(1);
});

it('two concurrent calls produce one delivery', async () => {
  const id = queue();
  const [a, b] = await Promise.all([autoApproveExplorerOutbound(id, 'auto', deps()), autoApproveExplorerOutbound(id, 'auto', deps())]);
  expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  expect(deliver).toHaveBeenCalledTimes(1);
});

it('a missing row is refused', async () => {
  expect(await autoApproveExplorerOutbound('nope', 'auto', deps())).toMatchObject({ ok: false, refusal: 'row_not_found' });
});

it('passes the pacing dials to the pacing check, in the Explorer auto lane it alone can name', async () => {
  const seen: unknown[] = [];
  const d = deps({ pacing: async (_row, stricter) => { seen.push(stricter); return { allowed: true, checks: [] }; } });
  await autoApproveExplorerOutbound(queue(), 'auto', d, { minGapMinutes: 30 });
  expect(seen).toEqual([{ minGapMinutes: 30, lane: 'explorer_auto' }]);
});
