/**
 * The 30-minute rule everywhere (BE4.5, BCE-22): the guard the composer's approve, schedule and post-now call.
 * The lookup is injected, so no model is touched here.
 */
jest.mock('../../../models', () => ({ ContentPlanSlot: { findAll: jest.fn(async () => []) } }));

import { assertBrandSlotOpen, BRAND_SLOT_APPROVAL_CUTOFF_MS, type GuardSlot } from '../brandSlotGuard';
import { APPROVAL_CUTOFF_MS } from '../../brandContent/missedSlot';

const AT = new Date('2026-12-14T15:00:00Z');
const minutesBefore = (m: number) => new Date(AT.getTime() - m * 60_000);
const lookup = (slots: GuardSlot[]) => async () => slots;

describe('assertBrandSlotOpen', () => {
  it('a post on no brand slot passes', async () => {
    await expect(assertBrandSlotOpen('i-1', minutesBefore(1), { lookup: lookup([]) })).resolves.toBeUndefined();
  });

  it('31 minutes before: passes', async () => {
    await expect(assertBrandSlotOpen('i-1', minutesBefore(31), { lookup: lookup([{ state: 'drafted', scheduled_for: AT }]) })).resolves.toBeUndefined();
  });

  it.each([30, 29, 0])('%i minutes before: ApprovalCutoff, 409', async (m) => {
    await expect(assertBrandSlotOpen('i-1', minutesBefore(m), { lookup: lookup([{ state: 'drafted', scheduled_for: AT }]) }))
      .rejects.toMatchObject({ status: 409, errorClass: 'ApprovalCutoff' });
  });

  it('after the slot time: ApprovalCutoff', async () => {
    await expect(assertBrandSlotOpen('i-1', new Date(AT.getTime() + 60_000), { lookup: lookup([{ state: 'approved', scheduled_for: AT }]) }))
      .rejects.toMatchObject({ errorClass: 'ApprovalCutoff' });
  });

  it('a missed slot is refused even days ahead of a rescheduled time', async () => {
    await expect(assertBrandSlotOpen('i-1', minutesBefore(5000), { lookup: lookup([{ state: 'missed', scheduled_for: AT }]) }))
      .rejects.toMatchObject({ status: 409, errorClass: 'SlotMissed' });
  });

  it('reads scheduled_for given as a string (raw rows)', async () => {
    await expect(assertBrandSlotOpen('i-1', minutesBefore(10), { lookup: lookup([{ state: 'drafted', scheduled_for: AT.toISOString() }]) }))
      .rejects.toMatchObject({ errorClass: 'ApprovalCutoff' });
    await expect(assertBrandSlotOpen('i-1', minutesBefore(31), { lookup: lookup([{ state: 'drafted', scheduled_for: AT.toISOString() }]) }))
      .resolves.toBeUndefined();
  });

  it('any one of several slots closing refuses', async () => {
    const slots = [{ state: 'drafted', scheduled_for: new Date(AT.getTime() + 86_400_000) }, { state: 'missed', scheduled_for: AT }];
    await expect(assertBrandSlotOpen('i-1', minutesBefore(500), { lookup: lookup(slots) })).rejects.toMatchObject({ errorClass: 'SlotMissed' });
  });

  it('a publish time after the slot time is refused (AfterSlotTime); at or before it passes', async () => {
    const slot = [{ state: 'approved', scheduled_for: AT }];
    await expect(assertBrandSlotOpen('i-1', minutesBefore(120), { lookup: lookup(slot), publishAt: new Date(AT.getTime() + 60_000) }))
      .rejects.toMatchObject({ status: 409, errorClass: 'AfterSlotTime' });
    await expect(assertBrandSlotOpen('i-1', minutesBefore(120), { lookup: lookup(slot), publishAt: AT })).resolves.toBeUndefined();
    await expect(assertBrandSlotOpen('i-1', minutesBefore(120), { lookup: lookup(slot), publishAt: minutesBefore(60) })).resolves.toBeUndefined();
  });

  it('a lookup failure fails closed: it propagates, never read as "no slot"', async () => {
    const failing = async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); };
    await expect(assertBrandSlotOpen('i-1', minutesBefore(500), { lookup: failing })).rejects.toThrow('db down');
  });

  it('is the same 30 minutes the brand queue and the missed-slot job use', () => {
    expect(BRAND_SLOT_APPROVAL_CUTOFF_MS).toBe(30 * 60_000);
    expect(APPROVAL_CUTOFF_MS).toBe(BRAND_SLOT_APPROVAL_CUTOFF_MS);
  });
});
