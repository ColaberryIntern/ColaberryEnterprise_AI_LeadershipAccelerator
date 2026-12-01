import * as models from '../index';
import BroadcastOccurrence from '../BroadcastOccurrence';

/**
 * 10547711405 — `BroadcastOccurrence` reaches callers through `models/index.ts`.
 *
 * It did not, and the cost was paid every time anyone had to operate a broadcast. Every service
 * in `services/broadcast/` imports the model file directly, so nothing in the repo noticed the
 * barrel omission - but a script or a console loading the compiled output had to know to
 * `require('/app/dist/models/BroadcastOccurrence')` and then unwrap `.default`, because the
 * obvious `require('/app/dist/models').BroadcastOccurrence` was `undefined`. That was discovered
 * mid-test on 25 November, and again on 30 November, in both cases by a refused call while a
 * class was waiting.
 *
 * This follows growthJourneyModelsBarrel.test.ts for the same reason it exists: a dropped
 * re-export leaves every other suite green, because the services bypass the barrel entirely.
 */
const barrel = models as unknown as Record<string, unknown>;

describe('BroadcastOccurrence is reachable from the models barrel', () => {
  it('is exported by the index', () => {
    expect(barrel.BroadcastOccurrence).toBeDefined();
  });

  it('is the SAME model instance as the direct import, not a second registration', () => {
    // Two Sequelize registrations of one table is a worse bug than the missing export: hooks
    // and associations would attach to whichever copy the caller happened to reach.
    expect(barrel.BroadcastOccurrence).toBe(BroadcastOccurrence);
  });

  it('is bound to broadcast_occurrences', () => {
    const model = barrel.BroadcastOccurrence as { getTableName: () => unknown };
    expect(typeof model.getTableName).toBe('function');
    expect(String(model.getTableName())).toBe('broadcast_occurrences');
  });
});
