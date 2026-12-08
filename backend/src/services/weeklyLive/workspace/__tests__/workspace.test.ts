import { renderDeck } from '../../deck/deckRender';
import { sampleBlueprint } from '../../deck/__tests__/sampleBlueprint';
import { checklist, storyline, type ChecklistInput } from '../workspaceModel';

/** WL4.3 pure parts: the storyline read from any saved deck, and the computed before-air checklist. */
describe('storyline', () => {
  const html = renderDeck({ blueprint: sampleBlueprint(), title: 'T', episode: 'Week 8', dateLabel: 'Monday, December 7', siteUrl: 'https://s.test' }).html;

  it('reads every slide of a generated deck: title, minutes, what to say, clip, follow card, prompt, vote', () => {
    const s = storyline(html);
    expect(s).toHaveLength(16);
    expect(s.reduce((n, x) => n + x.min, 0)).toBe(60);
    expect(s[6]).toMatchObject({ title: 'Write the steps', prompt: 'Write the steps', vote: false });
    expect(s[10]).toMatchObject({ title: 'Trivia', vote: true, prompt: null });
    expect(s[3].clip).toMatch(/work that only happens when you remember/);
    expect(s[0].follow).toBe('Now: Stop Doing It Nightly');
    // The closing stance vote: the storyline is what the presenter reads from, so it has
    // to show up here too, not only in the deck.
    expect(s[13]).toMatchObject({ title: 'The same vote again', vote: true, prompt: null });
  });

  it('a hand-built deck in the same format works; anything else gives no storyline, not an error', () => {
    const hand = '<section class="slide"></section><script type="application/json" id="deckdata">[{"title":"Hi","min":2,"say":["Welcome"],"follow":{"heading":"Join"},"prompt":null,"reveal":""}]</script>';
    expect(storyline(hand)).toEqual([{ title: 'Hi', min: 2, do: '', say: ['Welcome'], read: '', clip: '', follow: 'Join', prompt: null, vote: false }]);
    expect(storyline('<script type="application/json" id="deckdata">{not json</script>')).toEqual([]);
    expect(storyline('<html>no data</html>')).toEqual([]);
    expect(storyline(null)).toEqual([]);
  });
});

describe('checklist', () => {
  const base: ChecklistInput = { meetingLink: 'https://colaberry.zoom.us/j/8563379136', zoomMeetingId: '8563379136', deckSaved: true, slides: 16, planOrigin: 'created', briefTodoUrl: 'https://3.basecamp.com/x', briefStatus: 'ready', proofReadyAt: '2026-11-30T12:00:00Z' };
  const states = (i: Partial<ChecklistInput>) => Object.fromEntries(checklist({ ...base, ...i }).map((c) => [c.key, c.state]));

  it('all done when everything is in place', () => expect(states({})).toEqual({ session: 'done', zoom: 'done', deck: 'done', brief: 'done', proof: 'done' }));
  it('computes each gap from real state', () => {
    expect(states({ zoomMeetingId: null })).toMatchObject({ zoom: 'todo' });
    expect(states({ deckSaved: false })).toMatchObject({ deck: 'todo' });
    expect(states({ briefTodoUrl: null })).toMatchObject({ brief: 'todo' });
    expect(states({ proofReadyAt: null })).toMatchObject({ proof: 'todo' });
  });
  it('a class promoted outside Studio is not blocked on a brief it will never have', () => {
    expect(states({ planOrigin: 'adopted', briefTodoUrl: null })).toMatchObject({ brief: 'manual' });
    expect(states({ planOrigin: null, briefTodoUrl: null })).toMatchObject({ brief: 'manual' });
  });
  it('says what to do next for an unsent brief', () => {
    expect(checklist({ ...base, briefTodoUrl: null, briefStatus: 'ready' }).find((c) => c.key === 'brief')!.detail).toMatch(/approve/);
    expect(checklist({ ...base, briefTodoUrl: null, briefStatus: null }).find((c) => c.key === 'brief')!.detail).toMatch(/Write the brief/);
  });
});
