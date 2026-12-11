import { allowedFor, pillarLabel, centralParts, centralToIso, centralWhen, dayLabel, errorClass, errorText, pillFor, shiftWeek } from '../queueView';
import type { QueueSlot } from '../../../../../services/brandEngineApi';

/** BE2.2: the page's pure display rules. Central Time regardless of the machine's zone. */

const slot = (over: Partial<QueueSlot> = {}): QueueSlot => ({
  id: 's1', local_date: '2026-12-14', slot_key: 'am', scheduled_for: '2026-12-14T13:45:00.000Z', pillar: 'build_log', format: 'multi_image',
  state: 'drafted', item: { id: 'i1', status: 'draft', revision: 2, title: null, body: 'Text', scheduled_for: null }, ...over,
});

describe('BE2.2 queueView', () => {
  it('shows slot times in Central, across both sides of the clock change', () => {
    expect(centralWhen('2026-12-14T13:45:00.000Z')).toBe('Mon 7:45 AM CT'); // CST
    expect(centralWhen('2027-03-15T12:45:00.000Z')).toBe('Mon 7:45 AM CT'); // CDT
    expect(dayLabel('2026-12-14')).toBe('Mon 14');
    expect(pillarLabel('this_week_in_ai')).toBe('This week in AI');
    expect(pillarLabel('build_log')).toBe('Build log');
  });

  it('turns a typed Central time into an instant with its offset, and refuses the hour the clock skips', () => {
    expect(centralToIso('2026-12-15', '08:00')).toBe('2026-12-15T08:00:00-06:00');
    expect(centralToIso('2027-07-01', '08:00')).toBe('2027-07-01T08:00:00-05:00');
    expect(centralToIso('2027-03-14', '02:30')).toBeNull(); // spring forward: 2:30 AM does not happen
    expect(centralToIso('2026-12-15', '8:00')).toBeNull();
    expect(centralToIso('', '08:00')).toBeNull();
    expect(centralParts('2026-12-14T13:45:00.000Z')).toEqual({ date: '2026-12-14', time: '07:45' });
    expect(centralParts('2027-01-01T05:30:00.000Z')).toEqual({ date: '2026-12-31', time: '23:30' }); // year boundary
  });

  it('labels a post sent back by an edit as needing approval again; otherwise by its state', () => {
    expect(pillFor(slot(), false).text).toBe('Needs approval');
    expect(pillFor(slot(), true).text).toBe('Needs approval again');
    expect(pillFor(slot({ state: 'scheduled' }), true).text).toBe('Approved and queued');
    expect(pillFor(slot({ state: 'weird' }), false).text).toBe('weird');
  });

  it('offers only the buttons that can work', () => {
    expect(allowedFor(slot())).toEqual({ approve: true, edit: true, move: true, skip: true });
    expect(allowedFor(slot({ state: 'scheduled' })).approve).toBe(false);
    expect(allowedFor(slot({ state: 'open', item: null }))).toEqual({ approve: false, edit: false, move: true, skip: true });
    expect(allowedFor(slot({ state: 'published' }))).toEqual({ approve: false, edit: false, move: false, skip: false });
    expect(allowedFor(slot({ state: 'skipped', item: null })).skip).toBe(false);
  });

  it('shows the server refusal text, never the raw error', () => {
    const err = { response: { status: 409, data: { error: 'You approved revision 2; the post is now revision 3.', error_class: 'StaleRevision' } } };
    expect(errorText(err, 'fallback')).toBe('You approved revision 2; the post is now revision 3.');
    expect(errorClass(err)).toBe('StaleRevision');
    expect(errorText(new Error('Network Error'), 'fallback')).toBe('fallback');
    expect(errorClass(undefined)).toBeNull();
  });

  it('moves between weeks by whole weeks, across the year end', () => {
    expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04');
    expect(shiftWeek('2026-12-07', -1)).toBe('2026-11-30');
  });
});
