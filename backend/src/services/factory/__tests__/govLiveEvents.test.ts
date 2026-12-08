/**
 * GV3.3 live emitters: each call site hands ONE event to govBasecampRunner.emitGovEvent, and none of them can fail the
 * caller. Unit tests of the emitters themselves; the call-site tests are govLiveEventsCallSites.test.ts.
 */
import { emitNeedsCount, emitPhaseEnds, resetGovLiveEventsForTests, type GovLiveDeps } from '../govLiveEvents';

const P = '11111111-2222-4333-8444-555555555555';
const deps = (over: Partial<GovLiveDeps> = {}): GovLiveDeps => ({
  emit: jest.fn(async () => ({ outcome: 'posted' })), title: jest.fn(async () => 'City of Herriman ERP'), openNeeds: jest.fn(async () => 3), ...over,
});

let logSpy: jest.SpyInstance;
beforeEach(() => { resetGovLiveEventsForTests(); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

describe('emitNeedsCount', () => {
  it('needs_open carries the open count', async () => {
    const d = deps();
    await emitNeedsCount(P, 'needs_open', d);
    expect(d.emit).toHaveBeenCalledTimes(1);
    expect(d.emit).toHaveBeenCalledWith({ type: 'needs_open', projectId: P, contractTitle: 'City of Herriman ERP', count: 3 });
  });
  it('needs_answered carries what remains, 0 included (the to-do then says "Nothing waiting")', async () => {
    const d = deps({ openNeeds: jest.fn(async () => 0) });
    await emitNeedsCount(P, 'needs_answered', d);
    expect(d.emit).toHaveBeenCalledWith({ type: 'needs_answered', projectId: P, contractTitle: 'City of Herriman ERP', remaining: 0 });
  });
  it('no such project: nothing is emitted', async () => {
    const d = deps({ title: jest.fn(async () => null) });
    await emitNeedsCount(P, 'needs_open', d);
    expect(d.emit).not.toHaveBeenCalled();
  });
  it('never throws: a failed count or emit is logged with its class', async () => {
    const d = deps({ openNeeds: jest.fn(async () => { throw new TypeError('db down'); }) });
    await expect(emitNeedsCount(P, 'needs_answered', d)).resolves.toBeUndefined();
    expect(d.emit).not.toHaveBeenCalled();
    expect(String(logSpy.mock.calls[0][0])).toContain('"error_class":"TypeError"');
    const e = deps({ emit: jest.fn(async () => { throw new RangeError('bc'); }) });
    await expect(emitNeedsCount(P, 'needs_open', e)).resolves.toBeUndefined();
  });
});

describe('emitPhaseEnds', () => {
  const tabs = (states: string[]) => (['orient', 'draft', 'package'] as const).map((key, i) => ({ key, state: states[i] }));
  it('one phase_end per done tab, takeaway first; locked and open tabs emit nothing', async () => {
    const emit = jest.fn(async () => ({ outcome: 'posted' }));
    expect(await emitPhaseEnds(P, 'Herriman', tabs(['done', 'open', 'locked']), { emit })).toBe(1);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'phase_end', projectId: P, contractTitle: 'Herriman', phase: 'orient',
      takeaway: expect.stringContaining('Orient is done') }));
  });
  it('a later read does not hand the same phase over again (idempotent per contract and phase)', async () => {
    const emit = jest.fn(async () => ({ outcome: 'posted' }));
    await emitPhaseEnds(P, 'Herriman', tabs(['done', 'open', 'locked']), { emit });
    await emitPhaseEnds(P, 'Herriman', tabs(['done', 'done', 'open']), { emit });
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls.map((c) => (c as unknown as [{ phase: string }])[0].phase)).toEqual(['orient', 'draft']);
  });
  it('a failed post is retried on the next read, not remembered', async () => {
    const emit = jest.fn().mockResolvedValueOnce({ outcome: 'failed' }).mockResolvedValueOnce({ outcome: 'posted' });
    await emitPhaseEnds(P, 'Herriman', tabs(['done', 'open', 'locked']), { emit });
    await emitPhaseEnds(P, 'Herriman', tabs(['done', 'open', 'locked']), { emit });
    await emitPhaseEnds(P, 'Herriman', tabs(['done', 'open', 'locked']), { emit });
    expect(emit).toHaveBeenCalledTimes(2);
  });
  it('never throws', async () => {
    const emit = jest.fn(async () => { throw new Error('x'); });
    await expect(emitPhaseEnds(P, 'Herriman', tabs(['done', 'open', 'locked']), { emit })).resolves.toBe(0);
  });
});
