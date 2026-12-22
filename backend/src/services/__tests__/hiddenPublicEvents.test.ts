import { normalizeHiddenIds, readHiddenPublicEventIds, withoutHidden, HIDDEN_PUBLIC_EVENTS_SETTING } from '../hiddenPublicEvents';
import type { OpenHouseView } from '../openHouseTypes';

/**
 * Ali, 2026-12-22: no sessions on Christmas or New Year's Day; the Eventbrite owner is out, so the
 * two AI Friday events are hidden from our side.
 */
const view = (id: string, title: string): OpenHouseView => ({
  id, title, description: null, starts_at: new Date('2026-12-25T15:00:00Z'), ends_at: null,
  timezone: 'America/Chicago', registration_url: null, meeting_link: null, image_url: null,
  signup_count: null, is_registered: false,
} as OpenHouseView);

const XMAS = view('1996990410074', 'AI Friday Trends, Tools And Practical Insights');
const NEW_YEAR = view('2003925317569', 'AI Friday Trends, Tools And Practical Insights');
const WED = view('1993959943868', 'AI Strategy And Collaboration Session');

it('hides exactly the listed events and keeps the rest in order', () => {
  expect(withoutHidden([XMAS, WED, NEW_YEAR], new Set(['1996990410074', '2003925317569']))).toEqual([WED]);
});

it('an empty list hides nothing', () => {
  const all = [XMAS, WED];
  expect(withoutHidden(all, new Set())).toBe(all);
});

it('reads ids stored as strings or numbers and ignores anything else', () => {
  expect([...normalizeHiddenIds(['1996990410074', 2003925317569, '', '  ', null, {}, Number.NaN])])
    .toEqual(['1996990410074', '2003925317569']);
  expect(normalizeHiddenIds(undefined).size).toBe(0);
  expect(normalizeHiddenIds('1996990410074').size).toBe(0);
});

it('reads the hidden_public_event_ids setting', async () => {
  const read = jest.fn(async () => ['1996990410074']);
  expect([...(await readHiddenPublicEventIds(read))]).toEqual(['1996990410074']);
  expect(read).toHaveBeenCalledWith(HIDDEN_PUBLIC_EVENTS_SETTING);
});

it('fails open: an unreadable setting hides nothing and says so in the log', async () => {
  const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const hidden = await readHiddenPublicEventIds(async () => { throw new Error('db down'); });
  expect(hidden.size).toBe(0);
  expect(String(err.mock.calls[0]?.[0])).toContain('"event":"hidden_public_events_unreadable"');
  err.mockRestore();
});
