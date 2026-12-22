import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ComposerConfirmation from '../composer/ComposerConfirmation';
import type { ComposerAction, ConfirmationSummary } from '../../../../services/contentComposerApi';

/**
 * Spec 8.1 step 10: the final confirmation shows brand, accounts, time, copy, assets, links and
 * approval status. (The spec said "local AND UTC time"; on 2026-09-18 Ali ruled that marketing
 * times show only Central, so the UTC cell is gone and its absence is asserted below.) Each is located by its own block and asserted by the
 * VALUE inside it, because a block that renders with nothing in it is precisely the failure
 * a confirmation screen exists to prevent.
 *
 * The time assertion is the one that matters most: it checks the Central CLOCK READING, not
 * just a label, because a surface that printed the UTC string under a "Central" heading would
 * pass a "label exists" check and mislead the operator about when the post goes out.
 */

let container: HTMLDivElement;
let root: Root;

const SUMMARY: ConfirmationSummary = {
  item: { id: 'ci-1', title: 'Free AI class - November', status: 'approved', contentType: 'image', revision: 3, poll: null },
  brand: { id: 'b-1', name: 'Colaberry', timezone: 'America/Chicago', timezoneSource: 'brand' },
  campaign: { id: 'c-1', name: 'Nov Open House', slug: 'colaberry-awareness-2026-11' },
  accounts: [
    { provider: 'linkedin_organization', displayName: 'LinkedIn Page', mode: 'direct', reasons: [], account: null },
    { provider: 'meta_instagram', displayName: 'Instagram', mode: 'handoff', reasons: ['Instagram app review is pending.'], account: null },
  ],
  schedule: {
    utc: '2026-11-03T15:00:00.000Z',
    utcLabel: '2026-11-03 15:00 UTC',
    local: { day: '2026-11-03', time: '9:00 AM', zone: 'CST', offset: '-06:00', dayLabel: 'Tue, Nov 3' },
    timezone: 'America/Chicago',
    differsFromUtc: true,
  },
  copy: [
    { provider: 'linkedin_organization', text: 'Join us Thursday.', source: 'edited', stale: false, chars: 17 },
    { provider: 'meta_instagram', text: 'Join us Thursday. Link in bio.', source: 'generated', stale: true, chars: 30 },
  ],
  assets: [{ id: 'm-1', filename: 'class.jpg', mimeType: 'image/jpeg', altText: 'Students at a whiteboard', position: 0 }],
  links: [{ provider: 'linkedin_organization', shortUrl: 'https://enterprise.colaberry.ai/r/ABCD2345', finalUrl: 'https://learn.colaberry.com/free?utm_source=linkedin', utm: { utm_source: 'linkedin' } }],
  linkGaps: ['meta_instagram'],
  approval: { label: 'Approved', itemStatus: 'approved', humanApproved: true, request: { status: 'approved', requested_by: 'sohail@colaberry.com', requested_at: '2026-10-30T12:00:00.000Z', decided_by: 'ali@colaberry.com', decided_at: '2026-10-30T14:00:00.000Z', decision_note: null } },
  validation: { ran: true, ok: true, blockerCount: 0, blockers: [] },
  readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: true, canPublishNow: true, publishLabel: 'Publish now', reasons: [] },
};

function render(summary: ConfirmationSummary, onAction: (a: ComposerAction) => void = () => undefined, busy = false) {
  act(() => { root.render(<ComposerConfirmation summary={summary} busy={busy} onAction={onAction} />); });
}

function block(testId: string): HTMLElement {
  const el = container.querySelector(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`missing block ${testId}`);
  return el as HTMLElement;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

describe('the confirmation surface renders every field the spec names', () => {
  it('brand, with its timezone', () => {
    render(SUMMARY);
    const b = block('confirm-brand').textContent ?? '';
    expect(b).toContain('Colaberry');
    expect(b).toContain('America/Chicago');
    expect(b).toContain('Nov Open House');
  });

  it('accounts, with the publish mode and the fact that none is connected', () => {
    render(SUMMARY);
    const li = block('confirm-account-linkedin_organization').textContent ?? '';
    expect(li).toContain('LinkedIn Page');
    expect(li).toContain('Direct publish');
    expect(li).toContain('Account: none connected - connect one on the Brands page');
    const ig = block('confirm-account-meta_instagram').textContent ?? '';
    expect(ig).toContain('Handoff required');
    expect(ig).toContain('Instagram app review is pending.');
  });

  it('shows the time in Central only - the Central clock reading, and no UTC anywhere', () => {
    render(SUMMARY);
    const t = block('confirm-time').textContent ?? '';
    // 15:00Z on Nov 3 is 9:00 AM CST (after the Nov 1 fall-back).
    expect(block('confirm-time-central').textContent).toBe('Tue, Nov 3, 9:00 AM CST');
    expect(t).toContain('Central');
    expect(t).not.toContain('UTC');
    expect(t).not.toContain('15:00');
    expect(container.querySelector('[data-testid="confirm-time-utc"]')).toBeNull();
  });

  it('copy per provider, with provenance and staleness', () => {
    render(SUMMARY);
    const li = block('confirm-copy-linkedin_organization').textContent ?? '';
    expect(li).toContain('Join us Thursday.');
    expect(li).toContain('Edited by hand');
    expect(li).toContain('17 chars');
    const ig = block('confirm-copy-meta_instagram').textContent ?? '';
    expect(ig).toContain('Generated');
    expect(ig).toContain('Stale');
  });

  it('assets, with alt text', () => {
    render(SUMMARY);
    const a = block('confirm-assets').textContent ?? '';
    expect(a).toContain('class.jpg');
    expect(a).toContain('image/jpeg');
    expect(a).toContain('Students at a whiteboard');
  });

  it('links, and which provider has none', () => {
    render(SUMMARY);
    const l = block('confirm-links').textContent ?? '';
    expect(l).toContain('https://enterprise.colaberry.ai/r/ABCD2345');
    expect(l).toContain('learn.colaberry.com/free');
    expect(l).toContain('No link for: meta_instagram');
  });

  it('approval status, with who decided', () => {
    render(SUMMARY);
    const a = block('confirm-approval').textContent ?? '';
    expect(a).toContain('Approved');
    expect(a).toContain('ali@colaberry.com');
  });
});

describe('absence is stated, never blank', () => {
  it('no links reads as a warning, not an empty list', () => {
    render({ ...SUMMARY, links: [], linkGaps: ['linkedin_organization', 'meta_instagram'] });
    expect(block('confirm-links').textContent).toContain('No tracked links');
  });

  it('no schedule says so rather than inventing a time', () => {
    render({ ...SUMMARY, schedule: null });
    const t = block('confirm-time').textContent ?? '';
    expect(t).toContain('No time set');
    expect(container.querySelector('[data-testid="confirm-time-utc"]')).toBeNull();
  });

  it('a brand configured in another zone still shows Central, read from the instant', () => {
    // The server's brand-local reading says 3:00 PM UTC; the screen must ignore it and render
    // the instant itself in Central.
    render({
      ...SUMMARY,
      brand: { id: 'b-2', name: 'UTC brand', timezone: 'UTC', timezoneSource: 'brand' },
      schedule: { ...SUMMARY.schedule!, local: { day: '2026-11-03', time: '3:00 PM', zone: 'UTC', offset: '+00:00', dayLabel: 'Tue, Nov 3' }, timezone: 'UTC', differsFromUtc: false },
    });
    expect(block('confirm-time-central').textContent).toBe('Tue, Nov 3, 9:00 AM CST');
    expect(block('confirm-time').textContent).not.toContain('UTC');
  });

  it('a validation that has not run is labelled as not run, not as passed', () => {
    render({ ...SUMMARY, validation: { ran: false, ok: false, blockerCount: 0, blockers: [] } });
    expect(block('confirm-validation').textContent).toContain('Not run for this revision');
  });
});

describe('actions follow the server readiness verdict', () => {
  function buttons(): Record<string, HTMLButtonElement> {
    const out: Record<string, HTMLButtonElement> = {};
    for (const b of Array.from(block('confirm-actions').querySelectorAll('button'))) out[b.textContent ?? ''] = b;
    return out;
  }

  it('enabled exactly as readiness says, and clicking sends the action', () => {
    const seen: ComposerAction[] = [];
    render(SUMMARY, (a) => seen.push(a));
    const b = buttons();
    expect(b['Save draft'].disabled).toBe(false);
    expect(b['Send for approval'].disabled).toBe(true);
    expect(b['Schedule'].disabled).toBe(false);
    expect(b['Publish now'].disabled).toBe(false);
    act(() => { b['Publish now'].click(); });
    expect(seen).toEqual(['publish_now']);
  });

  it('a refusal prints its reasons AT THE TOP, not under the buttons', () => {
    // This read `confirm-reasons` - a muted list below the four buttons, at the very bottom of
    // the longest section on the page. Ali set a time, found every button dead, and could not
    // see why: "section 4 is very very busy. I can't see all what's going on." The reasons now
    // sit in the status block above everything, which is where the question is asked.
    render({
      ...SUMMARY,
      readiness: { canSaveDraft: true, canSendForApproval: true, canSchedule: false, canPublishNow: false, publishLabel: 'Publish now', reasons: ['Publishing needs an approved item; this one is draft.'] },
    });
    expect(buttons()['Publish now'].disabled).toBe(true);
    expect(block('confirm-blockers').textContent).toContain('Publishing needs an approved item; this one is draft.');
    // And the status block comes before the action row in the document, not after it.
    const status = block('confirm-status');
    const actions = block('confirm-actions');
    expect(status.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names where the post stands and the one step to take next', () => {
    // The shared fixture is an APPROVED item; this case is Ali's real one - a draft whose
    // validation never ran - so status and approval are pinned here too rather than inherited.
    render({
      ...SUMMARY,
      item: { ...SUMMARY.item, status: 'draft' },
      approval: { label: 'Not requested', itemStatus: 'draft', humanApproved: false, request: null },
      validation: { ran: false, ok: false, blockerCount: 0, blockers: [] },
      readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: false, publishLabel: 'Publish now', reasons: ['Validation has not been run for this revision.'] },
    });
    expect(block('confirm-headline').textContent).toMatch(/Next: validate/);
    // Validation is the current rung; approval and scheduling are explicitly blocked behind it.
    expect(block('confirm-step-validate').getAttribute('data-state')).toBe('current');
    expect(block('confirm-step-approve').getAttribute('data-state')).toBe('blocked');
  });

  it('the publish button carries the server label, so seven handoffs never read as Publish', () => {
    render({ ...SUMMARY, readiness: { ...SUMMARY.readiness, publishLabel: 'Create handoff packages' } });
    const b = buttons();
    expect(b['Create handoff packages']).toBeDefined();
    expect(b['Publish now']).toBeUndefined();
  });

  it('busy disables everything regardless of readiness', () => {
    render(SUMMARY, () => undefined, true);
    for (const b of Object.values(buttons())) expect(b.disabled).toBe(true);
  });
});

describe('connected account', () => {
  it('names the account a direct provider publishes from, and says plainly when there is none', () => {
    render({ ...SUMMARY, accounts: [
      { provider: 'linkedin_member', displayName: 'LinkedIn (personal profile)', mode: 'direct', reasons: [], account: { id: 'acct-1', provider: 'linkedin_member', displayName: 'Sohail Khan', handle: null, status: 'connected' } },
      { provider: 'linkedin_organization', displayName: 'LinkedIn Page (organization)', mode: 'direct', reasons: [], account: null },
      { provider: 'x', displayName: 'X', mode: 'handoff', reasons: ['No live connector'], account: null },
    ] });
    expect(container.querySelector('[data-testid="confirm-account-name-linkedin_member"]')!.textContent).toBe('Account: Sohail Khan');
    expect(container.querySelector('[data-testid="confirm-account-name-linkedin_organization"]')!.textContent).toMatch(/none connected - connect one on the Brands page/);
    expect(container.querySelector('[data-testid="confirm-account-name-x"]')!.textContent).toBe('Account: not needed (handoff)');
  });
});

describe('poll', () => {
  it('shows the question, the options in order, and the voting window when the item is a poll', () => {
    render({ ...SUMMARY, item: { ...SUMMARY.item, contentType: 'poll', poll: { question: 'Which skill first?', options: ['Prompting', 'Agents'], durationDays: 7 } } });
    const field = container.querySelector('[data-testid="confirm-poll"]')!;
    expect(field).not.toBeNull();
    expect(field.textContent).toMatch(/Which skill first\?/);
    expect(Array.from(field.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['Prompting', 'Agents']);
    expect(field.textContent).toMatch(/Voting open 7 days\./);
  });

  it('shows no poll field for a post that is not a poll', () => {
    render(SUMMARY);
    expect(container.querySelector('[data-testid="confirm-poll"]')).toBeNull();
  });
});

/**
 * The way out of a blocked step.
 *
 * Reported 2026-10-02: "I can't publish or schedule or send for approval." The buttons were
 * correctly disabled and the ladder correctly said validation had not run - but it said "Press
 * Validate under Channels", and the step rail had made Channels a separate screen. The reason was
 * right there and there was no way to act on it.
 */
describe('a blocked step offers the way out', () => {
  const needsValidation: ConfirmationSummary = {
    ...SUMMARY,
    validation: { ran: false, ok: false, blockerCount: 0, blockers: [] },
  } as ConfirmationSummary;

  function renderWithNav(summary: ConfirmationSummary, onGoToStep: (s: 'setup' | 'channels' | 'preview') => void) {
    act(() => {
      root.render(
        <ComposerConfirmation summary={summary} busy={false} onAction={() => undefined} onGoToStep={onGoToStep} />,
      );
    });
  }

  it('offers a button to the step that clears it', () => {
    renderWithNav(needsValidation, () => undefined);
    const btn = container.querySelector('[data-testid="confirm-goto-validate"]');
    expect(btn).not.toBeNull();
    expect(btn!.textContent).toBe('Go to Channels and validate');
  });

  it('takes the operator to Channels, which is where Validate lives', () => {
    const go = jest.fn();
    renderWithNav(needsValidation, go);
    act(() => { (container.querySelector('[data-testid="confirm-goto-validate"]') as HTMLButtonElement).click(); });
    expect(go).toHaveBeenCalledWith('channels');
  });

  it('offers nothing once validation has passed - the rung is no longer current', () => {
    renderWithNav(
      { ...SUMMARY, validation: { ran: true, ok: true, blockerCount: 0, blockers: [] } } as ConfirmationSummary,
      () => undefined,
    );
    expect(container.querySelector('[data-testid="confirm-goto-validate"]')).toBeNull();
  });

  it('renders exactly as before when no navigation handler is supplied', () => {
    // The prop is optional: every existing caller and test must be unaffected.
    render(needsValidation);
    expect(container.querySelector('[data-testid="confirm-goto-validate"]')).toBeNull();
    expect(container.querySelector('[data-testid="confirm-ladder"]')).not.toBeNull();
  });
});

/**
 * 2026-12-22: Sohail typed Monday 28 Dec into the time box, did not press "Set time", and pressed
 * the blue ladder button, which read "Publish now". The post went to Facebook and Instagram at once.
 */
describe('a chosen future time cannot be published early by accident', () => {
  const NO_SAVED_TIME: ConfirmationSummary = {
    ...SUMMARY,
    schedule: null,
    item: { ...SUMMARY.item, status: 'approved' },
    readiness: { canSaveDraft: true, canSendForApproval: false, canSchedule: false, canPublishNow: true, publishLabel: 'Publish now', reasons: ['Set a time to schedule, or publish now.'] },
  };

  function renderWith(summary: ConfirmationSummary, props: { pendingTimeLabel?: string | null; confirmPublishNow?: (m: string) => boolean }, onAction: (a: ComposerAction) => void) {
    act(() => { root.render(<ComposerConfirmation summary={summary} busy={false} onAction={onAction} {...props} />); });
  }

  function actionButtons(): Record<string, HTMLButtonElement> {
    const out: Record<string, HTMLButtonElement> = {};
    for (const b of Array.from(block('confirm-actions').querySelectorAll('button'))) out[b.textContent ?? ''] = b;
    return out;
  }

  it('with no time at all, the blue ladder button is not "Publish now"', () => {
    renderWith(NO_SAVED_TIME, {}, () => undefined);
    expect(container.querySelector('[data-testid="confirm-next-action"]')).toBeNull();
  });

  it('a typed, unsaved future time enables Schedule and makes it the ladder button', () => {
    const seen: ComposerAction[] = [];
    renderWith(NO_SAVED_TIME, { pendingTimeLabel: 'Mon Dec 28, 6:30 PM CST' }, (a) => seen.push(a));
    expect(actionButtons()['Schedule'].disabled).toBe(false);
    const next = block('confirm-next-action');
    expect(next.textContent).toBe('Schedule');
    act(() => { (next as HTMLButtonElement).click(); });
    expect(seen).toEqual(['schedule']);
    // The server's "Set a time" reason no longer applies once a time is typed.
    expect(container.textContent).not.toContain('Set a time to schedule, or publish now.');
  });

  it('the red button asks first while a future time is chosen, and a "no" posts nothing', () => {
    const seen: ComposerAction[] = [];
    const asked: string[] = [];
    renderWith(NO_SAVED_TIME, { pendingTimeLabel: 'Mon Dec 28, 6:30 PM CST', confirmPublishNow: (m) => { asked.push(m); return false; } }, (a) => seen.push(a));
    act(() => { actionButtons()['Publish now'].click(); });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('RIGHT NOW, not at Mon Dec 28, 6:30 PM CST');
    expect(seen).toEqual([]);
  });

  it('a "yes" posts now, deliberately', () => {
    const seen: ComposerAction[] = [];
    renderWith(NO_SAVED_TIME, { pendingTimeLabel: 'Mon Dec 28, 6:30 PM CST', confirmPublishNow: () => true }, (a) => seen.push(a));
    act(() => { actionButtons()['Publish now'].click(); });
    expect(seen).toEqual(['publish_now']);
  });

  it('a SAVED future time also triggers the question', () => {
    const asked: string[] = [];
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    renderWith({ ...SUMMARY, schedule: { ...SUMMARY.schedule!, utc: future } }, { confirmPublishNow: (m) => { asked.push(m); return false; } }, () => undefined);
    act(() => { actionButtons()['Publish now'].click(); });
    expect(asked).toHaveLength(1);
  });

  it('the red button carries the server label, so a handoff is never called a publish', () => {
    renderWith({ ...NO_SAVED_TIME, readiness: { ...NO_SAVED_TIME.readiness, publishLabel: 'Create handoff packages' } }, {}, () => undefined);
    expect(actionButtons()['Create handoff packages']).toBeDefined();
    expect(actionButtons()['Publish now']).toBeUndefined();
  });

  it('with no future time, publishing now asks nothing', () => {
    const asked: string[] = [];
    const seen: ComposerAction[] = [];
    renderWith(NO_SAVED_TIME, { confirmPublishNow: (m) => { asked.push(m); return true; } }, (a) => seen.push(a));
    act(() => { actionButtons()['Publish now'].click(); });
    expect(asked).toEqual([]);
    expect(seen).toEqual(['publish_now']);
  });
});
