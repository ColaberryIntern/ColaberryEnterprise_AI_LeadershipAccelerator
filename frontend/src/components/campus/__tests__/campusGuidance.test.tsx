/**
 * Aleem's onboarding principles (applied 2026-12-04): the shared guidance layer. Principle 5, measurable: events go to the server with
 * the learner's own token and a fresh id, never while Viewing as or without a token, and a failure never reaches the learner.
 * Principle 3, never blocking: every surface can be hidden for good or snoozed; choices are per account; unreadable storage shows the
 * guidance. Principle 4: one dismiss control with real, named buttons.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockPost = jest.fn();
jest.mock('axios', () => ({ __esModule: true, default: { post: (...a: unknown[]) => mockPost(...a) } }));
// eslint-disable-next-line import/first
import {
  trackGuidance, GUIDANCE_EVENT_PATH, newEventId, isGuidanceHidden, hideGuidance, snoozeGuidance, guidanceKey, DAY_MS,
} from '../campusGuidance';
// eslint-disable-next-line import/first
import GuidanceDismiss from '../GuidanceDismiss';
// eslint-disable-next-line import/first
import { VIEW_AS_TOKEN_KEY, PARTICIPANT_TOKEN_KEY } from '../../../utils/participantToken';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenFor = (email: string) => `x.${btoa(JSON.stringify({ email }))}.y`;

beforeEach(() => { mockPost.mockReset(); mockPost.mockResolvedValue({ status: 204 }); window.localStorage.clear(); window.sessionStorage.clear(); });

describe('trackGuidance (principle 5)', () => {
  it('sends the event with the learner\'s token and a fresh v4 id', () => {
    window.localStorage.setItem(PARTICIPANT_TOKEN_KEY, 'tok');
    trackGuidance('tour_started', { surface: 'tour', tour: 'member', source: 'gate' });
    trackGuidance('tour_started', { surface: 'tour', tour: 'member', source: 'gate' });
    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(String(mockPost.mock.calls[0][0])).toMatch(new RegExp(`${GUIDANCE_EVENT_PATH}$`));
    const [a, b] = [mockPost.mock.calls[0][1], mockPost.mock.calls[1][1]];
    expect(a).toEqual({ event_id: expect.stringMatching(UUID), event: 'tour_started', surface: 'tour', tour: 'member', source: 'gate' });
    expect(a.event_id).not.toBe(b.event_id);
    expect(mockPost.mock.calls[0][2]).toEqual({ headers: { Authorization: 'Bearer tok' }, timeout: 8000 });
  });

  it('sends nothing while Viewing as, or without a token', () => {
    trackGuidance('offer_shown', { surface: 'tour_offer' });
    window.localStorage.setItem(PARTICIPANT_TOKEN_KEY, 'tok');
    window.sessionStorage.setItem(VIEW_AS_TOKEN_KEY, 'x.e30.y');
    trackGuidance('offer_shown', { surface: 'tour_offer' });
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('a failure is swallowed', async () => {
    window.localStorage.setItem(PARTICIPANT_TOKEN_KEY, 'tok');
    mockPost.mockRejectedValue(new Error('offline'));
    expect(() => trackGuidance('tour_paused', { surface: 'tour', stop: 2, total: 6 })).not.toThrow();
    await Promise.resolve();
  });

  it('builds a v4 id where the platform has no randomUUID (jsdom here), and uses randomUUID where it does', () => {
    expect(newEventId()).toMatch(UUID);
    const w = window as unknown as { crypto?: unknown };
    const keep = w.crypto;
    try {
      Object.defineProperty(window, 'crypto', { configurable: true, value: { randomUUID: () => '11111111-1111-4111-8111-111111111111' } });
      expect(newEventId()).toBe('11111111-1111-4111-8111-111111111111');
    } finally { Object.defineProperty(window, 'crypto', { configurable: true, value: keep }); }
  });
});

describe('put away (principle 3)', () => {
  it('hide is for good; snooze lasts the days asked and then the guidance is back', () => {
    const t0 = 1_800_000_000_000;
    expect(isGuidanceHidden('a', t0)).toBe(false);
    hideGuidance('a');
    expect(isGuidanceHidden('a', t0 + 400 * DAY_MS)).toBe(true);
    snoozeGuidance('b', 3, t0);
    expect(isGuidanceHidden('b', t0 + 3 * DAY_MS - 1)).toBe(true);
    expect(isGuidanceHidden('b', t0 + 3 * DAY_MS)).toBe(false);
  });

  it('choices are per account', () => {
    window.localStorage.setItem(PARTICIPANT_TOKEN_KEY, tokenFor('one@x.com'));
    hideGuidance('card');
    expect(guidanceKey('card')).toBe('colaberry.campus.guide.card.one@x.com');
    window.localStorage.setItem(PARTICIPANT_TOKEN_KEY, tokenFor('two@x.com'));
    expect(isGuidanceHidden('card')).toBe(false);
  });

  it('while Viewing as, a choice stays in this tab and never hides the learner\'s guidance in this browser', () => {
    window.sessionStorage.setItem(VIEW_AS_TOKEN_KEY, 'x.e30.y');
    hideGuidance('card');
    expect(isGuidanceHidden('card')).toBe(true);
    window.sessionStorage.clear();
    expect(isGuidanceHidden('card')).toBe(false);
  });

  it('unreadable storage shows the guidance', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    try { expect(isGuidanceHidden('x')).toBe(false); } finally { spy.mockRestore(); }
  });
});

describe('GuidanceDismiss (principles 3 and 4)', () => {
  let host: HTMLDivElement; let root: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it('a named × and, when asked, Remind me later; each calls its own handler and does not bubble', () => {
    const onHide = jest.fn(); const onLater = jest.fn(); const outer = jest.fn();
    act(() => { root.render(<div onClick={outer}><GuidanceDismiss what="this card" onHide={onHide} onLater={onLater} testId="g" /></div>); });
    const x = host.querySelector('[data-testid="g-hide"]') as HTMLButtonElement;
    const later = host.querySelector('[data-testid="g-later"]') as HTMLButtonElement;
    expect(x.getAttribute('aria-label')).toBe('Don\'t show this card again');
    expect(later.textContent).toBe('Remind me later');
    act(() => { later.click(); }); act(() => { x.click(); });
    expect(onLater).toHaveBeenCalledTimes(1); expect(onHide).toHaveBeenCalledTimes(1); expect(outer).not.toHaveBeenCalled();
  });

  it('without onLater there is only the ×', () => {
    act(() => { root.render(<GuidanceDismiss what="this card" onHide={jest.fn()} testId="g" />); });
    expect(host.querySelector('[data-testid="g-later"]')).toBeNull();
    expect(host.querySelector('[data-testid="g-hide"]')).not.toBeNull();
  });
});
