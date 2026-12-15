/**
 * Stop guard (gate G review, mutation M7): when the shared stop reader cannot even be
 * loaded, the Comms Hub worker must still count automated contact as STOPPED (fail
 * closed) and say so in one structured error line. Kept in its own file because the
 * module mock below makes every import of the reader fail.
 */
jest.mock('../../../automatedSendStop', () => {
  // Other modules import the reader statically, so the module itself must load. Reaching
  // for the reader throws, which is what the worker's lazy import sees as a load failure.
  const actual = jest.requireActual('../../../automatedSendStop');
  return Object.defineProperty({ ...actual }, 'readAutomatedSendStop', {
    enumerable: true,
    get() { throw new Error('simulated load failure'); },
  });
});

import { runDeliveryTick, type WorkerDeps } from '../deliveryWorker';
import { FakeRepo } from './fakeRepo';

const T0 = new Date('2026-12-01T15:00:00Z');

function setup() {
  const repo = new FakeRepo();
  repo.messages.set('m1', { id: 'm1', status: 'scheduled', send_at: null, approvalMatches: true });
  repo.destinations.push({ id: 'd1', message_id: 'm1', channel: 'community_post', target_type: 'cohort_feed', target_id: 'cohort-1', allowed: true });
  repo.drafts.set('m1:community_post', { title: null, body: 'Hello.' });
  const calls: unknown[] = [];
  const connector = {
    send: async (d: unknown) => { calls.push(d); return { provider_message_id: 'p1', reached: 1, already_done: false }; },
  };
  const deps = { repo, connector: () => connector, log: () => undefined } as unknown as WorkerDeps;
  return { repo, calls, deps };
}

describe('Comms Hub delivery: the stop reader fails to load', () => {
  it('sends nothing, ends the delivery skipped/kill_switch, and logs automated_send_stop.unloadable once with an error_class', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { repo, calls, deps } = setup();
      const r = await runDeliveryTick(deps, T0);
      expect(r.sent).toBe(0);
      expect(calls).toHaveLength(0);
      expect(repo.deliveries.map((d) => [d.status, d.error])).toEqual([['skipped', 'kill_switch']]);
      const lines = spy.mock.calls
        .map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } })
        .filter((l): l is Record<string, unknown> => !!l && l.event === 'automated_send_stop.unloadable');
      expect(lines).toHaveLength(1);
      expect(typeof lines[0].error_class).toBe('string');
      expect(lines[0].context).toEqual({ source: 'comms_hub_delivery' });
    } finally {
      spy.mockRestore();
    }
  });
});
