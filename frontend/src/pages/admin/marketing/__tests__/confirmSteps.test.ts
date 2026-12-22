import { confirmLadder, pendingTimeLabel } from '../composer/confirmSteps';
import type { ConfirmationSummary } from '../../../../services/contentComposerApi';

/**
 * The ladder out of the composer.
 *
 * Built from a real production case: item `eb29ad46`, "Reel 10", a 77 MB video attached, a time
 * set for 09:00 CDT, and four dead buttons. It was at revision 8 with validation never run, so
 * `clean` was false and nothing could fire. The reason was on screen, last and muted.
 */

function summary(over: Partial<ConfirmationSummary> = {}): ConfirmationSummary {
  return {
    item: { id: 'i-1', title: 'Reel 10', status: 'draft', contentType: 'video', revision: 8, poll: null },
    brand: { id: 'b-1', name: 'Colaberry Training', timezone: 'America/Chicago', timezoneSource: 'brand' },
    campaign: null,
    accounts: [],
    schedule: null,
    copy: [],
    assets: [],
    links: [],
    linkGaps: [],
    approval: { label: 'Not requested', itemStatus: 'draft', humanApproved: false, request: null },
    validation: { ran: false, ok: false, blockerCount: 0, blockers: [] },
    readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: false, publishLabel: 'Publish now', reasons: [] },
    ...over,
  } as ConfirmationSummary;
}

describe("Ali's actual post, as the server saw it", () => {
  const ladder = confirmLadder(summary({
    schedule: { utc: '2026-10-01T14:00:00.000Z', utcLabel: '14:00Z', local: { day: '2026-10-01', time: '9:00 AM', zone: 'CDT', offset: '-05:00', dayLabel: 'Thu, Oct 1' }, timezone: 'America/Chicago', differsFromUtc: true },
    readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: false, publishLabel: 'Publish now', reasons: ['Validation has not been run for this revision.'] },
  } as Partial<ConfirmationSummary>));

  it('says it is a draft and names the next step, rather than leaving it to be inferred', () => {
    expect(ladder.headline).toBe('This post is a draft. Next: validate.');
  });

  it('puts validation as the current step and explains the revision trap', () => {
    const v = ladder.steps.find((s) => s.key === 'validate')!;
    expect(v.state).toBe('current');
    // The part nobody could have guessed: an edit invalidates an earlier validation.
    expect(v.detail).toMatch(/any edit since the last run means it has to run again/);
  });

  it('marks the later steps BLOCKED, not merely incomplete', () => {
    expect(ladder.steps.find((s) => s.key === 'approve')!.state).toBe('blocked');
    expect(ladder.steps.find((s) => s.key === 'schedule')!.state).toBe('blocked');
  });

  it('offers no next action, because none of the four would have worked', () => {
    expect(ladder.nextAction).toBeNull();
    expect(ladder.nextLabel).toBeNull();
  });

  it('carries the server reasons rather than inventing its own', () => {
    expect(ladder.blockers).toEqual(['Validation has not been run for this revision.']);
  });
});

describe('once validation passes', () => {
  const ladder = confirmLadder(summary({
    validation: { ran: true, ok: true, blockerCount: 0, blockers: [] },
    readiness: { canSaveDraft: true, canSendForApproval: true, canSchedule: false, canPublishNow: false, publishLabel: 'Publish now', reasons: ['Publishing needs an approved item; this one is draft.'] },
  } as Partial<ConfirmationSummary>));

  it('moves the current step to approval and says a draft publishes nothing', () => {
    expect(ladder.steps.find((s) => s.key === 'validate')!.state).toBe('done');
    const a = ladder.steps.find((s) => s.key === 'approve')!;
    expect(a.state).toBe('current');
    expect(a.detail).toMatch(/Nothing publishes from a draft/);
  });

  it('names the one button worth pressing', () => {
    expect(ladder.nextAction).toBe('send_for_approval');
    expect(ladder.nextLabel).toBe('Send for approval');
  });
});

describe('validation that ran and failed', () => {
  it('counts the problems instead of claiming it never ran', () => {
    const l = confirmLadder(summary({ validation: { ran: true, ok: false, blockerCount: 3, blockers: [] } } as Partial<ConfirmationSummary>));
    expect(l.steps[0].detail).toBe('3 problems to fix, listed below.');
  });

  it('reads in the singular for one', () => {
    const l = confirmLadder(summary({ validation: { ran: true, ok: false, blockerCount: 1, blockers: [] } } as Partial<ConfirmationSummary>));
    expect(l.steps[0].detail).toBe('1 problem to fix, listed below.');
  });
});

describe('approved and waiting on a time', () => {
  const ladder = confirmLadder(summary({
    item: { id: 'i-1', title: 'Reel 10', status: 'approved', contentType: 'video', revision: 8, poll: null },
    validation: { ran: true, ok: true, blockerCount: 0, blockers: [] },
    approval: { label: 'Approved', itemStatus: 'approved', humanApproved: true, request: null },
    readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: true, publishLabel: 'Publish now', reasons: ['Set a time to schedule, or publish now.'] },
  } as Partial<ConfirmationSummary>));

  it('says to set a time and press Schedule, or post right now with the red button', () => {
    expect(ladder.steps.find((s) => s.key === 'schedule')!.detail).toBe('Set a time and press Schedule, or use the red button below to post right now.');
  });

  // Reversed 2026-12-22. This used to assert 'publish_now': with no saved time the blue ladder
  // button read "Publish now", and an operator who had typed next Monday into the box (but not
  // pressed "Set time") pressed it and posted immediately. The ladder never posts immediately.
  it('NEVER offers publishing now as the next step, even when it is the only thing enabled', () => {
    expect(ladder.nextAction).toBeNull();
    expect(ladder.nextLabel).toBeNull();
  });

  it('a future time typed but not yet saved makes Schedule the next step', () => {
    const typed = confirmLadder(summary({
      item: { id: 'i-1', title: 'Reel 10', status: 'approved', contentType: 'video', revision: 8, poll: null },
      validation: { ran: true, ok: true, blockerCount: 0, blockers: [] },
      approval: { label: 'Approved', itemStatus: 'approved', humanApproved: true, request: null },
      readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: true, publishLabel: 'Publish now', reasons: ['Set a time to schedule, or publish now.'] },
    } as Partial<ConfirmationSummary>), true);
    expect(typed.nextAction).toBe('schedule');
    expect(typed.steps.find((s) => s.key === 'schedule')!.detail).toBeNull();
  });

  // Was: the ladder button carried the server's publish label. Since 2026-12-22 the ladder never
  // offers an immediate post, handoff or direct; the label lives on the red button, where
  // ComposerConfirmation.test pins it.
  it('offers no immediate post for a handoff either', () => {
    const l = confirmLadder(summary({
      item: { id: 'i-1', title: 'R', status: 'approved', contentType: 'video', revision: 8, poll: null },
      validation: { ran: true, ok: true, blockerCount: 0, blockers: [] },
      approval: { label: 'Approved', itemStatus: 'approved', humanApproved: true, request: null },
      readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: true, publishLabel: 'Create handoff packages', reasons: [] },
    } as Partial<ConfirmationSummary>));
    expect(l.nextAction).toBeNull();
    expect(l.nextLabel).toBeNull();
  });
});

describe('scheduled, and beyond', () => {
  it('states the local time rather than "scheduled"', () => {
    const l = confirmLadder(summary({
      item: { id: 'i-1', title: 'R', status: 'scheduled', contentType: 'video', revision: 8, poll: null },
      validation: { ran: true, ok: true, blockerCount: 0, blockers: [] },
      approval: { label: 'Approved', itemStatus: 'scheduled', humanApproved: true, request: null },
      schedule: { utc: '2026-10-01T14:00:00.000Z', utcLabel: '14:00Z', local: { day: '2026-10-01', time: '9:00 AM', zone: 'CDT', offset: '-05:00', dayLabel: 'Thu, Oct 1' }, timezone: 'America/Chicago', differsFromUtc: true },
    } as Partial<ConfirmationSummary>));
    expect(l.headline).toBe('Scheduled for 9:00 AM CDT, Thu, Oct 1.');
    expect(l.steps.every((s) => s.state === 'done')).toBe(true);
  });

  it('a published post offers nothing to press', () => {
    const l = confirmLadder(summary({ item: { id: 'i-1', title: 'R', status: 'published', contentType: 'video', revision: 8, poll: null } } as Partial<ConfirmationSummary>));
    expect(l.headline).toBe('This post has gone out.');
    expect(l.nextAction).toBeNull();
  });

  it('a post mid-flight says so, rather than claiming it is done', () => {
    const l = confirmLadder(summary({ item: { id: 'i-1', title: 'R', status: 'publishing', contentType: 'video', revision: 8, poll: null } } as Partial<ConfirmationSummary>));
    expect(l.headline).toBe('This post is going out now.');
  });
});

describe('pendingTimeLabel', () => {
  const NOW = Date.parse('2026-12-22T15:00:00Z'); // 9:00 AM CST

  it('labels a future time typed in the box (Central)', () => {
    expect(pendingTimeLabel('2026-12-28T18:30', null, NOW)).toMatch(/6:30/);
  });

  it('is null for an empty box, an unreadable value, or a time already past', () => {
    expect(pendingTimeLabel('', null, NOW)).toBeNull();
    expect(pendingTimeLabel('not a time', null, NOW)).toBeNull();
    expect(pendingTimeLabel('2026-12-21T09:00', null, NOW)).toBeNull();
  });

  it('is null when the typed time is the one already saved - the server counts that itself', () => {
    expect(pendingTimeLabel('2026-12-28T18:30', '2026-12-29T00:30:00.000Z', NOW)).toBeNull();
  });
});
