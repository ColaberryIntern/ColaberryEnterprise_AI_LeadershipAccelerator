/**
 * Stop-guard R3 (X5): holding a scheduled item cancels its jobs AND moves the item back to
 * `approved` inside ONE transaction, so a failure part-way cannot leave cancelled jobs behind
 * an item that still says `scheduled` (or the reverse).
 */
const mockTransaction = jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn('TX'));
const mockItem = { id: 'i1', status: 'scheduled', update: jest.fn(async () => undefined) };
const mockJob = { id: 'j1', content_item_id: 'i1', provider: 'x', policy_snapshot: {}, update: jest.fn(async () => undefined) };
const mockSibling = { id: 'j2', content_item_id: 'i1', provider: 'li', policy_snapshot: {}, update: jest.fn(async () => undefined) };
jest.mock('../../../models', () => ({
  ContentItem: { findByPk: jest.fn(async () => mockItem) },
  PlatformDeliveryEvent: { create: jest.fn(async () => undefined) },
  PublishingJob: { sequelize: { transaction: (fn: any) => mockTransaction(fn) }, findAll: jest.fn(async () => [mockJob, mockSibling]) },
}));

import { holdPublishingJob } from '../publishingHold';
import { PlatformDeliveryEvent, PublishingJob } from '../../../models';

it('runs every write of the item path in the same transaction', async () => {
  const mode = await holdPublishingJob(mockJob as any, 'pending', 'kill_switch', new Date('2026-12-08T00:00:00Z'));
  expect(mode).toBe('item_returned_to_approved');
  expect(mockTransaction).toHaveBeenCalledTimes(1);
  expect((PublishingJob.findAll as jest.Mock).mock.calls[0][0]).toMatchObject({ transaction: 'TX' });
  for (const j of [mockJob, mockSibling]) {
    expect(j.update).toHaveBeenCalledWith(expect.objectContaining({ state: 'cancelled' }), { transaction: 'TX' });
  }
  expect(mockItem.update).toHaveBeenCalledWith({ status: 'approved' }, { transaction: 'TX' });
  for (const call of (PlatformDeliveryEvent.create as jest.Mock).mock.calls) expect(call[1]).toEqual({ transaction: 'TX' });
});
