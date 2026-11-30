/**
 * EP1.6 Meetings (client): a viewer sees meetings and recaps but no book or move buttons; a contributor books
 * and moves through the slot picker; a taken slot reloads the times; the calendar down shows the server's plain
 * message; a recap appears only when the server sends one (published).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockMeetings = jest.fn();
const mockSlots = jest.fn();
const mockBook = jest.fn();
jest.mock('../../../../services/clientPortalApi', () => ({
  getClientMeetings: (...a: unknown[]) => mockMeetings(...a), getMeetingSlots: (...a: unknown[]) => mockSlots(...a), bookMeeting: (...a: unknown[]) => mockBook(...a),
}));

// eslint-disable-next-line import/first
import MeetingsScreen from '../MeetingsScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UP = { id: 'm1', startsAt: '2026-12-03T22:00:00.000Z', endsAt: '2026-12-03T22:30:00.000Z', link: 'https://meet/x', recap: null };
const PAST = [
  { id: 'p1', startsAt: '2026-11-24T22:00:00.000Z', endsAt: '2026-11-24T22:30:00.000Z', link: null,
    recap: { summary: 'Agreed the rounding rule.', decisions: ['Round to the dollar'], actions: [{ text: 'Send pay apps', owner: 'Dana', dueOn: '2026-12-04' }], recordingUrl: 'https://rec/1' } },
  { id: 'p2', startsAt: '2026-11-17T22:00:00.000Z', endsAt: '2026-11-17T22:30:00.000Z', link: null, recap: null },
];
const SLOTS = { earliest: '', timezone: 'America/Chicago', dates: [{ date: '2026-12-04', slots: [{ start: '2026-12-04T16:00:00.000Z', end: '' }, { start: '2026-12-04T16:30:00.000Z', end: '' }] }] };

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(role?: 'admin' | 'contributor' | 'viewer'): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<MeetingsScreen role={role} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const btn = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;
async function click(el?: HTMLElement): Promise<void> { await act(async () => { el!.click(); }); await settle(); }
beforeEach(() => { mockMeetings.mockResolvedValue({ upcoming: [UP], past: PAST }); mockSlots.mockResolvedValue(SLOTS); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP1.6 MeetingsScreen', () => {
  it('a viewer sees the meeting with Join and the published recap, but cannot book or move', async () => {
    await render('viewer');
    expect(q('[data-testid="upcoming-item"] a')!.getAttribute('href')).toBe('https://meet/x');
    expect(btn('Reschedule')).toBeUndefined();
    expect(btn('Book a meeting')).toBeUndefined();
    const recaps = container.querySelectorAll('[data-testid="past-item"]');
    expect(recaps[0].textContent).toContain('Round to the dollar');
    expect(recaps[0].textContent).toContain('Send pay apps (Dana, by Fri, Dec 4)');
    expect(recaps[1].textContent).toContain('The recap will appear here once your Colaberry team publishes it.');
  });

  it('a contributor moves a meeting: picks a time, confirms, the list reloads', async () => {
    mockBook.mockResolvedValue({ id: 'm2' });
    await render('contributor');
    await click(btn('Reschedule'));
    expect(q('[data-testid="slot-picker"]')!.textContent).toContain('Fri, Dec 4');
    const times = Array.from(q('[data-testid="slot-picker"]')!.querySelectorAll('button[aria-pressed]'));
    expect(times).toHaveLength(2);
    await click(times[0] as HTMLElement);
    await click(btn('Move to this time'));
    expect(mockBook).toHaveBeenCalledWith('2026-12-04T16:00:00.000Z', 'm1');
    expect(mockMeetings).toHaveBeenCalledTimes(2);
  });

  it('booking: a taken slot reloads the times; the calendar down shows the plain reason', async () => {
    mockMeetings.mockResolvedValue({ upcoming: [], past: [] });
    await render('admin');
    await click(btn('Book a meeting'));
    await click(q('[data-testid="slot-picker"] button[aria-pressed]') as HTMLElement);
    mockBook.mockRejectedValueOnce({ response: { status: 409, data: { code: 'slot_taken', error: 'x' } } });
    await click(btn('Book this time'));
    expect(container.textContent).toContain('That time was just taken. Pick another.');
    expect(mockSlots).toHaveBeenCalledTimes(2);
    await click(q('[data-testid="slot-picker"] button[aria-pressed]') as HTMLElement);
    mockBook.mockRejectedValueOnce({ response: { status: 503, data: { code: 'calendar_unavailable', error: 'The calendar is not answering right now. Please try again in a minute.' } } });
    await click(btn('Book this time'));
    expect(container.textContent).toContain('The calendar is not answering right now.');
  });

  it('empty and failed states', async () => {
    mockMeetings.mockResolvedValueOnce({ upcoming: [], past: [] });
    await render('viewer');
    expect(q('[data-testid="card-upcoming"]')!.textContent).toContain('No meeting booked.');
    expect(q('[data-testid="card-past"]')!.textContent).toContain('No past meetings yet.');
    act(() => root?.unmount()); container.remove();
    mockMeetings.mockRejectedValueOnce(new Error('500'));
    await render('viewer');
    expect(q('[data-testid="meetings-error"]')).not.toBeNull();
  });
});
