/**
 * A withdrawn unsubscribe must stop suppressing, everywhere.
 *
 * `unsubscribe_events` is an append-only compliance audit table that is ALSO read as the
 * suppression list. A parser defect wrote rows for six people who never opted out, and the only
 * undo available before this change was DELETING audit rows. Withdrawal keeps the row and stops
 * the suppression.
 *
 * The risk this file exists to catch is a HALF-APPLIED fix. There are six places that read these
 * rows as a suppression decision. Three route through `isSuppressedForChannel`; three carry the
 * rule in their own SQL. A withdrawal that works in one and not the others reads as fixed and is
 * not, and nothing else in the suite would notice.
 *
 * Several tests below are source scans, which are weak on their own, so each is paired with a
 * CONTROL asserting a string that must be present. Without the control, a scan pointed at the
 * wrong file passes by reading nothing.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  isSuppressedForChannel,
  isWithdrawn,
  STANDING_UNSUBSCRIBE_SQL_PREDICATE,
  PER_CHANNEL_SUPPRESSION_CUTOFF,
  type SuppressionEvent,
} from '../channelSuppression';
import {
  MISFIRED_UNSUBSCRIBES,
  DELIBERATELY_LEFT_SUPPRESSED,
  containsRealOptOut,
  rejectWithdrawal,
  triggerText,
  MISFIRE_REASON_PREFIX,
} from '../unsubscribe/misfiredUnsubscribeRoster';

const AFTER_CUTOFF = new Date('2026-11-01T00:00:00Z');
const BEFORE_CUTOFF = new Date('2026-07-09T00:00:00Z');

function ev(over: Partial<SuppressionEvent> = {}): SuppressionEvent {
  return { channel: 'email', created_at: AFTER_CUTOFF, ...over };
}

describe('isWithdrawn', () => {
  it('a row with no withdrawal stands', () => {
    expect(isWithdrawn({ withdrawn_at: null })).toBe(false);
    expect(isWithdrawn({ withdrawn_at: undefined })).toBe(false);
    expect(isWithdrawn({})).toBe(false);
  });

  it('a row with a withdrawal date does not', () => {
    expect(isWithdrawn({ withdrawn_at: new Date() })).toBe(true);
    expect(isWithdrawn({ withdrawn_at: '2026-12-06T00:00:00Z' })).toBe(true);
  });
});

describe('isSuppressedForChannel ignores withdrawn rows', () => {
  it('CONTROL: a standing row still suppresses (so a pass below is not vacuous)', () => {
    expect(isSuppressedForChannel([ev()], 'email').suppressed).toBe(true);
  });

  it('a withdrawn row does not suppress', () => {
    expect(isSuppressedForChannel([ev({ withdrawn_at: new Date() })], 'email').suppressed).toBe(false);
  });

  it('drops withdrawn rows BEFORE the no-channel early return', () => {
    // This is the branch the bug actually lived behind. `checkLeadSendable(leadId)` with no channel
    // returns on the mere PRESENCE of rows, so a filter applied inside the loop would never run
    // and a withdrawn row would still suppress every channel.
    const r = isSuppressedForChannel([ev({ withdrawn_at: new Date() })], undefined);
    expect(r.suppressed).toBe(false);

    // CONTROL: the same call with the row standing must suppress, proving the branch is reached.
    expect(isSuppressedForChannel([ev()], undefined).suppressed).toBe(true);
  });

  it('drops withdrawn rows BEFORE the legacy-global cutoff check', () => {
    // A pre-cutoff row is read as "suppressed everywhere" regardless of channel, and that check
    // sits at the top of the loop. All six misfires are July 2026, i.e. pre-cutoff, so if
    // withdrawal were applied after this check the entire correction would be inert.
    const legacy = ev({ channel: 'sms', created_at: BEFORE_CUTOFF });
    expect(isSuppressedForChannel([legacy], 'email').suppressed).toBe(true); // CONTROL
    expect(isSuppressedForChannel([{ ...legacy, withdrawn_at: new Date() }], 'email').suppressed).toBe(false);
  });

  it('a withdrawn global-channel row does not suppress', () => {
    const all = ev({ channel: 'all' });
    expect(isSuppressedForChannel([all], 'email').suppressed).toBe(true); // CONTROL
    expect(isSuppressedForChannel([{ ...all, withdrawn_at: new Date() }], 'email').suppressed).toBe(false);
  });

  it('one withdrawn row does not rescue a lead who has a second standing one', () => {
    const r = isSuppressedForChannel(
      [ev({ withdrawn_at: new Date() }), ev({ channel: 'email' })],
      'email',
    );
    expect(r.suppressed).toBe(true);
  });

  it('withdrawing every row leaves the lead sendable', () => {
    const rows = [
      ev({ withdrawn_at: new Date(), created_at: BEFORE_CUTOFF }),
      ev({ withdrawn_at: new Date(), channel: 'all' }),
      ev({ withdrawn_at: new Date(), channel: 'email' }),
    ];
    expect(isSuppressedForChannel(rows, 'email').suppressed).toBe(false);
    expect(isSuppressedForChannel(rows, undefined).suppressed).toBe(false);
  });

  it('the cutoff constant has not been moved earlier', () => {
    // Moving it earlier would retroactively narrow historical opt-outs, which the module forbids.
    expect(PER_CHANNEL_SUPPRESSION_CUTOFF.toISOString()).toBe('2026-09-09T00:00:00.000Z');
  });
});

describe('the queries that bypass isSuppressedForChannel carry the rule themselves', () => {
  const root = path.join(__dirname, '..', '..');
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  it('the central send gate SELECTS withdrawn_at, or the filter is inert there', () => {
    const src = read('services/communicationSafetyService.ts');
    expect(src).toContain('export async function checkLeadSendable'); // CONTROL: this is the right file
    expect(src).toMatch(/attributes: \['channel', 'created_at', 'withdrawn_at'\]/);
  });

  it("Maya's nurture audience EXISTS clause only counts standing rows", () => {
    const src = read('scripts/previewMayaNurture.ts');
    expect(src).toContain('has_unsubscribe_event'); // CONTROL
    expect(src).toMatch(/FROM unsubscribe_events u\s*\n?\s*WHERE u\.lead_id = p\.lead_id AND u\.withdrawn_at IS NULL/);
  });

  it('the DA alumni audience NOT EXISTS only counts standing rows', () => {
    const src = read('scripts/ensureDaAlumniHolidayCampaign.ts');
    expect(src).toContain('data_analytics_bootcamp'); // CONTROL
    expect(src).toMatch(/unsubscribe_events u WHERE u\.lead_id = l\.id AND u\.withdrawn_at IS NULL/);
  });

  it('the weekly-live recap query selects withdrawn_at and carries it into the event', () => {
    const src = read('services/weeklyLive/recap/recapRecipients.ts');
    expect(src).toContain('loadLeadSuppressed'); // CONTROL
    expect(src).toContain('u.withdrawn_at');
    expect(src).toMatch(/withdrawn_at: r\.withdrawn_at/);
  });

  it('the consent backfill seed cannot re-revoke a withdrawn row', () => {
    const src = read('seeds/backfillConsentFromHistory.ts');
    expect(src).toContain('backfill:unsubscribe_event'); // CONTROL
    expect(src).toMatch(/where: \{ withdrawn_at: null \}/);
  });

  it('the exported SQL predicate matches what those queries actually use', () => {
    expect(STANDING_UNSUBSCRIBE_SQL_PREDICATE).toBe('withdrawn_at IS NULL');
    for (const f of ['scripts/previewMayaNurture.ts', 'scripts/ensureDaAlumniHolidayCampaign.ts']) {
      expect(read(f)).toContain(STANDING_UNSUBSCRIBE_SQL_PREDICATE);
    }
  });
});

describe('the roster of misfires', () => {
  it('is the six leads measured in production, two prospects and four staff', () => {
    expect(MISFIRED_UNSUBSCRIBES.map((m) => m.leadId).sort((a, b) => a - b)).toEqual([
      252, 2236, 3093, 4442, 8164, 22910,
    ]);
    expect(MISFIRED_UNSUBSCRIBES.filter((m) => m.who === 'prospect')).toHaveLength(2);
    expect(MISFIRED_UNSUBSCRIBES.filter((m) => m.who === 'staff')).toHaveLength(4);
  });

  it('every entry carries the evidence and a recovered status, not a guess', () => {
    for (const m of MISFIRED_UNSUBSCRIBES) {
      expect(m.wrote.length).toBeGreaterThan(10);
      expect(m.why.length).toBeGreaterThan(10);
      expect(['new', 'contacted']).toContain(m.restoreStatus);
    }
  });

  it('does not contain either lead who genuinely opted out', () => {
    const roster = MISFIRED_UNSUBSCRIBES.map((m) => m.leadId);
    for (const d of DELIBERATELY_LEFT_SUPPRESSED) {
      expect(roster).not.toContain(d.leadId);
    }
    expect(DELIBERATELY_LEFT_SUPPRESSED.map((d) => d.leadId).sort((a, b) => a - b)).toEqual([3486, 9241]);
  });
});

describe('containsRealOptOut', () => {
  it('catches the words the two excluded leads actually used', () => {
    expect(containsRealOptOut('Please remove me from this mailing list. Thank you')).toBe(true);
    expect(containsRealOptOut('Thank you for considering me but I am not interested.')).toBe(true);
  });

  it('does NOT fire on what the six actually wrote', () => {
    for (const m of MISFIRED_UNSUBSCRIBES) {
      expect(containsRealOptOut(m.wrote)).toBe(false);
    }
  });

  it('does not fire on a bare "unsubscribe", because our own footer contains it', () => {
    // Quoting our footer is how several of these misfires happened in the first place.
    expect(containsRealOptOut('Not relevant? Unsubscribe or reply "unsubscribe"')).toBe(false);
  });

  it('handles empty input', () => {
    expect(containsRealOptOut(null)).toBe(false);
    expect(containsRealOptOut(undefined)).toBe(false);
    expect(containsRealOptOut('')).toBe(false);
  });
});

describe('triggerText', () => {
  it('returns only the quoted part, never the prefix', () => {
    // The prefix contains the word "unsubscribe", so reading the whole reason finds opt-out
    // language in every row by construction. That mistake was made twice on this ticket.
    const reason = 'Inbox unsubscribe reply (body): "sure ali, i will look into it."';
    expect(triggerText(reason)).toBe('sure ali, i will look into it.');
    expect(containsRealOptOut(triggerText(reason))).toBe(false);
    expect(containsRealOptOut(reason)).toBe(false);
  });

  it('returns null when there is nothing quoted', () => {
    expect(triggerText('no quotes here')).toBeNull();
    expect(triggerText(null)).toBeNull();
  });
});

describe('rejectWithdrawal, the gate before any write', () => {
  const ok = {
    leadId: 252,
    source: 'inbox_reply',
    reason: `${MISFIRE_REASON_PREFIX}: "hi ali, i tried doing an rsvp, but it wouldn't let me."`,
    withdrawnAt: null,
  };

  it('CONTROL: a genuine roster row passes', () => {
    expect(rejectWithdrawal(ok)).toBeNull();
  });

  it('refuses a lead who is not on the roster', () => {
    expect(rejectWithdrawal({ ...ok, leadId: 9241 })).toBe('not_on_roster');
  });

  it('refuses a row from another source', () => {
    expect(rejectWithdrawal({ ...ok, source: 'unsub_link' })).toBe('wrong_source');
  });

  it('refuses a SUBJECT-path row, which is a genuine mail-client unsubscribe', () => {
    expect(
      rejectWithdrawal({ ...ok, reason: 'Inbox unsubscribe reply (subject): "unsubscribe"' }),
    ).toBe('wrong_surface');
  });

  it('is idempotent: an already-withdrawn row is refused', () => {
    expect(rejectWithdrawal({ ...ok, withdrawnAt: new Date() })).toBe('already_withdrawn');
  });

  it('THE SAFETY CONTROL: refuses even a roster lead whose own words are a real opt-out', () => {
    // If somebody were ever added to the roster by mistake and that person had genuinely opted
    // out, this is what stops the script reinstating them.
    expect(
      rejectWithdrawal({ ...ok, reason: `${MISFIRE_REASON_PREFIX}: "please remove me from this list"` }),
    ).toBe('contains_real_opt_out');
  });
});
