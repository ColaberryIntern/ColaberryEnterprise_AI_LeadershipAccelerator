/**
 * The runner's one safety-critical property: a GHL write to a missing field
 * returns success and stores nothing, so a run that cannot prove its first
 * write landed must STOP rather than report hundreds of silent no-ops.
 */
import { runJourneySummarySync } from '../runJourneySummarySync';
import { loadJourneyTargets } from '../journeySummaryData';
import {
  resolveWriteTarget,
  verifyWriteLanded,
  writeJourneySummary,
} from '../journeySummaryWriter';
import { JourneyTarget } from '../journeySummaryData';

jest.mock('../journeySummaryData');
jest.mock('../journeySummaryWriter');

const mockLoad = loadJourneyTargets as jest.MockedFunction<typeof loadJourneyTargets>;
const mockWrite = writeJourneySummary as jest.MockedFunction<typeof writeJourneySummary>;
const mockVerify = verifyWriteLanded as jest.MockedFunction<typeof verifyWriteLanded>;
const mockResolve = resolveWriteTarget as jest.MockedFunction<typeof resolveWriteTarget>;

const NOW = new Date('2026-11-28T12:00:00Z');

function target(leadId: number, over: Partial<JourneyTarget['input']> = {}): JourneyTarget {
  return {
    leadId,
    ghlContactId: `contact-${leadId}`,
    leadSource: 'open_house',
    input: {
      generatedAt: NOW,
      interest: 'AI leadership',
      signals: ['High intent'],
      events: [],
      nextStep: null,
      caution: null,
      ...over,
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockWrite.mockResolvedValue({ status: 'written' });
  mockVerify.mockResolvedValue(true);
  mockResolve.mockResolvedValue({
    credential: { token: 'pit-k', locationId: 'JFWwp8q7l6T12NWTIOKG', accountKey: 'default' },
    field: 'ent_lead_journey_summary',
    accountKey: 'school_of_data_analytics',
  });
  // Silence the structured log lines so test output stays readable.
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => { jest.restoreAllMocks(); });

describe('runJourneySummarySync', () => {
  it('writes a card for every lead that has one', async () => {
    mockLoad.mockResolvedValue([target(1), target(2), target(3)]);
    const r = await runJourneySummarySync({ now: NOW });
    expect(r.written).toBe(3);
    expect(r.failed).toBe(0);
    expect(r.abortedReason).toBeNull();
  });

  describe('the canary', () => {
    /**
     * Two sub-accounts, both configured and both working. Keyed on the lead's source here only
     * because these fixtures predate brand routing; the production resolver is brand-first and
     * is handed the whole lead. Used by the
     * tests below that care about how many DESTINATIONS a run touches.
     */
    const twoAccounts = () => {
      mockResolve.mockImplementation(async (lead) =>
        lead.source === 'ccpp_alumni'
          ? { credential: { token: 'pit-k2', locationId: 'JFWwp8q7l6T12NWTIOKG', accountKey: 'agent_cory_ai' }, field: 'ent_lead_journey_summary', accountKey: 'agent_cory_ai' }
          : { credential: { token: 'pit-k1', locationId: 'ttBtJmxoLwjf18lIvvVD', accountKey: 'school_of_data_analytics' }, field: 'ent_lead_journey_summary', accountKey: 'school_of_data_analytics' });
    };

    it('verifies once per sub-account, not once per lead', async () => {
      mockLoad.mockResolvedValue([target(1), target(2), target(3)]);
      await runJourneySummarySync({ now: NOW });
      expect(mockVerify).toHaveBeenCalledTimes(1);
    });

    it('verifies BOTH sub-accounts when one run writes to two of them', async () => {
      // The gap this closes. One v1 key is one sub-account, and the journey field has to
      // exist in each separately, so a single verification per run vouches only for
      // whichever account the first written lead happened to belong to.
      twoAccounts();
      mockLoad.mockResolvedValue([
        target(1, {}),
        target(2, {}),
        { ...target(3), leadSource: 'ccpp_alumni' },
        { ...target(4), leadSource: 'ccpp_alumni' },
      ]);

      const r = await runJourneySummarySync({ now: NOW });

      expect(mockVerify).toHaveBeenCalledTimes(2);
      expect(r.written).toBe(4);
      expect(r.abortedReason).toBeNull();
      // Each verification used its OWN account's key, which is the pairing that stops a
      // credential and a field drifting to different sub-accounts.
      // The credential is a pair now, so compare the account each verification was aimed at.
      const accountsVerified = mockVerify.mock.calls.map((c) => c[3].accountKey).sort();
      expect(accountsVerified).toEqual(['agent_cory_ai', 'school_of_data_analytics']);
      // And each carried its OWN location, which is what proves the two reads went to two
      // different sub-accounts rather than twice to one.
      expect(mockVerify.mock.calls.map((c) => c[3].locationId).sort())
        .toEqual(['JFWwp8q7l6T12NWTIOKG', 'ttBtJmxoLwjf18lIvvVD']);
    });

    it('CATCHES a SECOND sub-account that does not store the card, which it used to miss', async () => {
      // The bug, stated as a test. The first account stores the card and verifies; the second
      // returns success and stores nothing. Under one-canary-per-run the first verification
      // passed and every later write to the broken account was counted as written.
      twoAccounts();
      mockVerify.mockImplementation(async (_contactId, _field, _expected, credential) => credential.token === 'pit-k1');
      mockLoad.mockResolvedValue([
        target(1, {}),
        { ...target(2), leadSource: 'ccpp_alumni' },
        { ...target(3), leadSource: 'ccpp_alumni' },
      ]);

      const r = await runJourneySummarySync({ now: NOW });

      expect(r.abortedReason).toBe('canary_write_did_not_persist');
      // It got through the healthy account's lead and stopped on the broken account's first
      // one, rather than running the whole pool blind.
      expect(r.considered).toBe(2);
      expect(mockVerify).toHaveBeenCalledTimes(2);
    });

    /**
     * THIS TEST'S PREMISE CHANGED, AND THE OLD BEHAVIOUR IS NOW A BUG.
     *
     * It used to assert "resolves each lead source once, not once per written lead", because
     * the destination was a function of the SOURCE and `getSetting` has no in-process cache,
     * so resolving per lead meant a database read per contact over a pool of roughly a
     * thousand.
     *
     * Routing is brand-first now, and a brand is a property of the LEAD. Two leads sharing the
     * source `website` can belong to Colaberry Training and to AI Flotation, and so to
     * different sub-accounts. A cache keyed on source would have handed the second brand's
     * card to the first brand's CRM: a silent cross-account write, which is the exact failure
     * this module's header exists to prevent.
     *
     * So the cache is gone and the cost is accepted. What must still hold is the thing the
     * cache was never responsible for: the CANARY fires once per real destination, however
     * many leads resolve to it.
     */
    it('resolves per LEAD, because two leads with one source can be two brands', async () => {
      twoAccounts();
      mockLoad.mockResolvedValue([
        target(1), target(2), target(3),
        { ...target(4), leadSource: 'ccpp_alumni' },
        { ...target(5), leadSource: 'ccpp_alumni' },
      ]);

      await runJourneySummarySync({ now: NOW });

      // Once per lead, not once per source.
      expect(mockResolve).toHaveBeenCalledTimes(5);
      // And it is asked about the LEAD, so brand routing has something to route on.
      expect(mockResolve.mock.calls.map((c) => c[0])).toEqual([
        { id: 1, source: 'open_house' },
        { id: 2, source: 'open_house' },
        { id: 3, source: 'open_house' },
        { id: 4, source: 'ccpp_alumni' },
        { id: 5, source: 'ccpp_alumni' },
      ]);
      // The canary still fires once per destination, which is the property that mattered.
      expect(mockVerify).toHaveBeenCalledTimes(2);
    });

    it('treats the same field in two accounts as two destinations', async () => {
      // Keying the canary on the field alone would collapse these into one and verify only
      // the first, which is the same blindness in a different disguise.
      twoAccounts();
      mockLoad.mockResolvedValue([target(1), { ...target(2), leadSource: 'ccpp_alumni' }]);
      await runJourneySummarySync({ now: NOW });
      expect(mockVerify).toHaveBeenCalledTimes(2);
    });

    it('ABORTS the run when the first write did not persist', async () => {
      // This is the whole point: updateContact said success, the value is not
      // there, so the field is probably missing from this sub-account.
      mockVerify.mockResolvedValue(false);
      mockLoad.mockResolvedValue([target(1), target(2), target(3)]);

      const r = await runJourneySummarySync({ now: NOW });

      expect(r.abortedReason).toBe('canary_write_did_not_persist');
      expect(r.considered).toBe(1);
      expect(mockWrite).toHaveBeenCalledTimes(1);
    });

    it('does not abort when the write landed', async () => {
      mockLoad.mockResolvedValue([target(1), target(2)]);
      const r = await runJourneySummarySync({ now: NOW });
      expect(r.abortedReason).toBeNull();
      expect(mockWrite).toHaveBeenCalledTimes(2);
    });
  });

  describe('honest counting', () => {
    it('counts an empty card instead of writing one', async () => {
      mockLoad.mockResolvedValue([
        target(1, { interest: null, signals: [] }),
        target(2),
      ]);
      const r = await runJourneySummarySync({ now: NOW });
      expect(r.emptyCards).toBe(1);
      expect(r.written).toBe(1);
      expect(mockWrite).toHaveBeenCalledTimes(1);
    });

    it('separates a missing route from a missing field', async () => {
      mockWrite
        .mockResolvedValueOnce({ status: 'skipped', reason: 'no_route' })
        .mockResolvedValueOnce({ status: 'skipped', reason: 'no_field' });
      mockLoad.mockResolvedValue([target(1), target(2)]);

      const r = await runJourneySummarySync({ now: NOW });

      expect(r.skippedNoRoute).toBe(1);
      expect(r.skippedNoField).toBe(1);
      expect(r.written).toBe(0);
    });

    it('records a failure without ending the pass', async () => {
      mockWrite
        .mockResolvedValueOnce({ status: 'failed', errorClass: 'TimeoutError', detail: 'slow' })
        .mockResolvedValueOnce({ status: 'written' });
      mockLoad.mockResolvedValue([target(1), target(2)]);
      jest.spyOn(console, 'error').mockImplementation(() => {});

      const r = await runJourneySummarySync({ now: NOW });

      expect(r.failed).toBe(1);
      expect(r.written).toBe(1);
      expect(r.abortedReason).toBeNull();
    });
  });

  describe('safety rails', () => {
    it('writes nothing in a dry run', async () => {
      mockLoad.mockResolvedValue([target(1), target(2)]);
      const r = await runJourneySummarySync({ now: NOW, dryRun: true });
      expect(mockWrite).not.toHaveBeenCalled();
      expect(r.written).toBe(0);
      expect(r.considered).toBe(2);
    });

    it('honors a limit, so a first live run can be small', async () => {
      mockLoad.mockResolvedValue([target(1), target(2), target(3), target(4)]);
      const r = await runJourneySummarySync({ now: NOW, limit: 2 });
      expect(r.considered).toBe(2);
      expect(mockWrite).toHaveBeenCalledTimes(2);
    });

    it('is safe on an empty pool', async () => {
      mockLoad.mockResolvedValue([]);
      const r = await runJourneySummarySync({ now: NOW });
      expect(r.considered).toBe(0);
      expect(r.written).toBe(0);
      expect(r.abortedReason).toBeNull();
    });
  });

  it('is idempotent: the same pool twice produces the same counts', async () => {
    mockLoad.mockResolvedValue([target(1), target(2)]);
    const a = await runJourneySummarySync({ now: NOW });
    const b = await runJourneySummarySync({ now: NOW });
    expect(b.written).toBe(a.written);
    expect(b.emptyCards).toBe(a.emptyCards);
    expect(b.failed).toBe(a.failed);
  });
});
