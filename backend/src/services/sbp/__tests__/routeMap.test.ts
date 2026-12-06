/**
 * The route: who hands work to whom, and how much falls off along the way.
 *
 * ## What this kind claims, and therefore what is tested
 *
 * Unlike every other visual here, the number this draws sits on the ARROW rather than on a row
 * or a box. Nothing on the page can be read against it, which puts it in the same risk class as
 * the band: it can be wrong rather than merely unhelpful. So these tests are mostly arithmetic
 * against hand-walked event streams.
 *
 * Four promises:
 * 1. A handoff is an actor change between two consecutive events of ONE work item, never across.
 * 2. Direction comes off the clock. Return traffic goes on the same arrow, not a second one.
 * 3. "Ended here" counts last-recorded-event, and is never reported as "stuck".
 * 4. Below three actors or two handoffs there is no route, because a handoff is a sentence.
 */
import { visualPlan, type RouteHop, type RouteNode, type VisualBlock } from '../demoVisual/visualPlan';
import { MAX_ROUTE_NODES, MIN_ROUTE_HOPS } from '../demoVisual/visualRules';
import type { DemoEvent, DemoSpec } from '../demoSpec/contract';
import { ev } from './visualFixtures';

/* ------------------------------------------------------------------ helpers */

/** An event by a named actor at a named minute. The only two things these tests vary. */
function at(id: string, workId: string, minute: string, kind: 'agent' | 'human' | 'system' = 'agent'): DemoEvent {
  return ev({
    event_id: `${workId}-${minute}-${id}`,
    work_id: workId,
    occurred_at: `2026-11-25T${minute}:00Z`,
    actor: { type: kind, id, label: `${id.charAt(0).toUpperCase()}${id.slice(1)} Actor`, verified: false },
  });
}

function spec(events: DemoEvent[]): DemoSpec {
  return {
    schema_version: 2,
    environment: 'demo',
    app: { name: 'Route', descriptor: 'route', persona: { name: 'Pat Quill', role: 'Manager' } },
    events,
    entities: {
      packet: {
        label: 'Packet', plural: 'Packets',
        fields: [{ key: 'ref', type: 'text' }],
        rows: [{ id: 'w1', ref: 'A' }, { id: 'w2', ref: 'B' }],
      },
    },
    screens: { who: { type: 'roster' } },
    nav: [{ group: 'Demo', items: [{ screen: 'who', label: 'Who', icon: 'shield' }] }],
  } as unknown as DemoSpec;
}

function routeOf(events: DemoEvent[]): VisualBlock | null {
  const sp = visualPlan(spec(events)).screens.find((s) => s.screen === 'who');
  return (sp && sp.blocks.find((b) => b.kind === 'route_map')) || null;
}

function skipOf(events: DemoEvent[]): { reason: string; detail: string } | null {
  const sp = visualPlan(spec(events)).screens.find((s) => s.screen === 'who');
  const sk = sp && sp.skipped.find((b) => b.kind === 'route_map');
  return sk ? { reason: sk.reason, detail: sk.detail } : null;
}

const hop = (r: VisualBlock | null, a: string, b: string): RouteHop | undefined => (
  (r && r.route ? r.route.hops : []).find((h) => (h.from === a && h.to === b) || (h.from === b && h.to === a))
);
const node = (r: VisualBlock | null, id: string): RouteNode | undefined => (
  (r && r.route ? r.route.nodes : []).find((n) => n.id === id)
);

/**
 * A hub and `others` actors around it, for the cap tests.
 *
 * Actor `a{i}` exchanges with the hub `others - i` times, so traffic falls strictly as i rises
 * and "busiest" is a fact rather than a tie the sort breaks for us. Each exchange is its OWN
 * work item, because two consecutive events by the same actor inside one item are not a
 * handoff: the fixture this replaced got that wrong and produced a flat traffic table while
 * claiming the opposite.
 */
function hubAnd(others: number): DemoEvent[] {
  const events: DemoEvent[] = [];
  for (let i = 0; i < others; i += 1) {
    for (let r = 0; r < others - i; r += 1) {
      events.push(at('hub', `w${i}-${r}`, '09:00'));
      events.push(at(`a${i}`, `w${i}-${r}`, '09:01', 'human'));
    }
  }
  return events;
}

/** A chain across three actors, used wherever the test is not about the shape itself. */
const CHAIN = [
  at('router', 'w1', '09:00'),
  at('first', 'w1', '09:10', 'human'),
  at('second', 'w1', '09:20', 'human'),
];

/* ------------------------------------------------------------------ the floor */

describe('a route is refused rather than drawn thin', () => {
  it('two actors is a handoff, and a handoff is a sentence', () => {
    const events = [at('router', 'w1', '09:00'), at('first', 'w1', '09:10', 'human')];
    expect(routeOf(events)).toBeNull();
    expect(skipOf(events)).toEqual({
      reason: 'below_minimum',
      detail: `2 actors and 1 handoffs; needs ${MIN_ROUTE_HOPS} handoffs`,
    });
  });

  it('the handoff floor IS the actor floor, which is why there is only one', () => {
    /*
     * FOUND BY MUTATION. A second clause refused a route below three actors, and breaking it
     * changed nothing any test could see, because a handoff is keyed on the unordered pair:
     * two distinct pairs cannot exist among fewer than three actors. The clause was arithmetic
     * that had already happened, so it is gone, and this pins the fact it relied on. If anyone
     * lowers the handoff floor to one, a two-box "route" becomes drawable and this fails first.
     */
    expect(MIN_ROUTE_HOPS).toBeGreaterThanOrEqual(2);

    // And the claim itself, walked rather than asserted: every two-actor stream refuses.
    const twoActors = [
      at('router', 'w1', '09:00'), at('first', 'w1', '09:10', 'human'),
      at('router', 'w1', '09:20'), at('first', 'w1', '09:30', 'human'),
      at('first', 'w2', '10:00', 'human'), at('router', 'w2', '10:10'),
    ];
    expect(skipOf(twoActors)!.detail).toContain('2 actors and 1 handoffs');
  });

  it('three actors who never hand off to each other is not a route', () => {
    // One event each, three separate work items. Three actors, zero handoffs.
    const events = [at('a', 'w1', '09:00'), at('b', 'w2', '09:10'), at('c', 'w3', '09:20')];
    expect(routeOf(events)).toBeNull();
    expect(skipOf(events)!.detail).toContain('0 handoffs');
  });

  it('the chain fixture really does clear both floors, or the suite below proves nothing', () => {
    const r = routeOf(CHAIN);
    expect(r).not.toBeNull();
    expect(r!.route!.nodes.length).toBeGreaterThanOrEqual(3);
    expect(r!.route!.hops.length).toBeGreaterThanOrEqual(MIN_ROUTE_HOPS);
  });
});

/* ------------------------------------------------------------------ what a handoff is */

describe('a handoff is an actor change inside ONE work item', () => {
  it('consecutive events by the same actor are not a handoff', () => {
    const events = [
      at('router', 'w1', '09:00'), at('router', 'w1', '09:05'), at('router', 'w1', '09:08'),
      at('first', 'w1', '09:10', 'human'), at('second', 'w1', '09:20', 'human'),
    ];
    const r = routeOf(events);
    expect(r!.route!.hops).toHaveLength(2);
    expect(hop(r, 'router', 'first')!.out).toBe(1);
  });

  it('two work items never hand off to each other, however close in time', () => {
    /*
     * THE DEFECT THIS GUARDS. Walking the event list in time order without grouping by work
     * item invents a handoff every time one packet's last step is followed by another packet's
     * first, which on a busy stream is most of the arrows on the page.
     */
    const events = [
      at('router', 'w1', '09:00'), at('first', 'w1', '09:01', 'human'),
      at('router', 'w2', '09:02'), at('second', 'w2', '09:03', 'human'),
    ];
    const r = routeOf(events);
    /*
     * `back: 0` is the assertion that carries this. `first` acts at 09:01 and `router` acts on
     * a DIFFERENT packet at 09:02; walking the stream ungrouped would read that as the work
     * coming home and record a return trip. Checking for an absent hop would not catch it,
     * because the pair legitimately exists in the forward direction.
     */
    expect(hop(r, 'router', 'first')).toMatchObject({ out: 1, back: 0 });
    expect(hop(r, 'router', 'second')).toMatchObject({ out: 1, back: 0 });
    expect(r!.route!.hops).toHaveLength(2);
  });

  it('an event whose time cannot be placed is left out rather than ordered by luck', () => {
    const events = [
      ...CHAIN,
      ev({ event_id: 'nope', work_id: 'w1', occurred_at: 'sometime', actor: { type: 'human', id: 'ghost', label: 'Ghost', verified: false } }),
    ];
    expect(node(routeOf(events), 'ghost')).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ direction */

describe('direction is read off the clock, and a return trip is the same arrow', () => {
  const OUT_AND_BACK = [
    at('router', 'w1', '09:00'),
    at('first', 'w1', '09:10', 'human'),
    at('router', 'w1', '09:20'),
    at('second', 'w1', '09:30', 'human'),
  ];

  it('the arrow points whichever way happened FIRST', () => {
    const h = hop(routeOf(OUT_AND_BACK), 'router', 'first')!;
    expect({ from: h.from, to: h.to }).toEqual({ from: 'router', to: 'first' });
  });

  it('work coming home is counted on the same arrow, not drawn as a second route', () => {
    const r = routeOf(OUT_AND_BACK);
    expect(hop(r, 'router', 'first')).toMatchObject({ out: 1, back: 1 });
    // Two pairs exchanged work, so two arrows, not four.
    expect(r!.route!.hops).toHaveLength(2);
  });

  it('a pair that only ever goes one way has no return count', () => {
    expect(hop(routeOf(CHAIN), 'router', 'first')).toMatchObject({ out: 1, back: 0 });
  });

  it('the fall-off along a chain is what the counts carry', () => {
    /*
     * The shape a real client spec showed: everything reaches the first approver, less reaches
     * the second, least reaches the last. If the arrows all carried the same number the picture
     * could not tell a working chain from a stalled one, so this is the assertion that matters.
     */
    const events = [
      at('router', 'w1', '09:00'), at('first', 'w1', '09:01', 'human'),
      at('router', 'w1', '09:02'), at('second', 'w1', '09:03', 'human'),
      at('router', 'w1', '09:04'), at('final', 'w1', '09:05', 'human'),
      at('router', 'w2', '10:00'), at('first', 'w2', '10:01', 'human'),
      at('router', 'w2', '10:02'), at('second', 'w2', '10:03', 'human'),
      at('router', 'w3', '11:00'), at('first', 'w3', '11:01', 'human'),
    ];
    const r = routeOf(events);
    expect(hop(r, 'router', 'first')!.out).toBe(3);
    expect(hop(r, 'router', 'second')!.out).toBe(2);
    expect(hop(r, 'router', 'final')!.out).toBe(1);
  });
});

/* ------------------------------------------------------------------ what came to rest */

describe('"ended here" counts the last recorded step, and claims nothing more', () => {
  it('counts work items whose final event belonged to that actor', () => {
    const events = [
      at('router', 'w1', '09:00'), at('first', 'w1', '09:10', 'human'), at('second', 'w1', '09:20', 'human'),
      at('router', 'w2', '10:00'), at('first', 'w2', '10:10', 'human'),
    ];
    const r = routeOf(events);
    expect(node(r, 'second')!.resting).toBe(1);
    expect(node(r, 'first')!.resting).toBe(1);
    expect(node(r, 'router')!.resting).toBe(0);
  });

  it('an actor in the middle of every chain rests nothing', () => {
    expect(node(routeOf(CHAIN), 'router')!.resting).toBe(0);
  });
});

/* ------------------------------------------------------------------ order, cap, determinism */

describe('the drawing is stable and bounded', () => {
  it('nodes are in the order the work first reaches them, not in order of volume', () => {
    /*
     * Ordered by traffic, the busiest hub sorted first and a chain that starts somewhere read
     * as one that starts in the middle. First appearance is the order the work moves.
     */
    const events = [
      at('start', 'w1', '09:00'),
      at('hub', 'w1', '09:01'),
      at('end', 'w1', '09:02', 'human'),
      at('hub', 'w1', '09:03'),
      at('end', 'w1', '09:04', 'human'),
    ];
    expect(routeOf(events)!.route!.nodes.map((n) => n.id)).toEqual(['start', 'hub', 'end']);
  });

  it('an actor keeps the kind the events give them', () => {
    const r = routeOf(CHAIN);
    expect(node(r, 'router')!.kind).toBe('agent');
    expect(node(r, 'first')!.kind).toBe('human');
  });

  it('at the cap exactly, nothing is dropped and nothing claims to have been', () => {
    // MAX_ROUTE_NODES actors: the last size that fits. Half of the boundary the cap turns on.
    const r = routeOf(hubAnd(MAX_ROUTE_NODES - 1));
    expect(r!.route!.nodes.length).toBe(MAX_ROUTE_NODES);
    expect(r!.capped).toBeNull();
  });

  it('one past the cap, it drops exactly one and says so', () => {
    /*
     * FOUND BY MUTATION. The old pair of cap tests used thirteen actors, so moving the
     * threshold by one changed nothing: thirteen is over either way. A cap is only tested at
     * the two sizes on each side of it.
     */
    const r = routeOf(hubAnd(MAX_ROUTE_NODES));
    expect(r!.route!.nodes.length).toBe(MAX_ROUTE_NODES);
    expect(r!.capped).toEqual({ shown: MAX_ROUTE_NODES, total: MAX_ROUTE_NODES + 1 });
    // The one dropped is the one the hub exchanged with least.
    expect(node(r, `a${MAX_ROUTE_NODES - 1}`)).toBeUndefined();
  });

  it('beyond the cap it keeps the BUSIEST, named one by one', () => {
    /*
     * FOUND BY MUTATION. This test used to assert only how many boxes survived, never which,
     * while its own comment claimed "busiest is decidable". It was not: the old fixture
     * repeated an actor consecutively inside one work item, which is not a handoff, so every
     * outer actor ended on identical traffic and the kept set was decided entirely by the
     * sort's alphabetical fallback. Reversing the sort passed. `hubAnd` gives each actor a
     * different, hand-countable amount of traffic, and the kept set is named in full.
     */
    const r = routeOf(hubAnd(12));
    expect(r!.capped).toEqual({ shown: MAX_ROUTE_NODES, total: 13 });
    expect(r!.route!.nodes.map((n) => n.id))
      .toEqual(['hub', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  });

  it('no arrow survives the cap pointing at a box that was dropped', () => {
    const r = routeOf(hubAnd(12));
    const kept = new Set(r!.route!.nodes.map((n) => n.id));
    const dangling = r!.route!.hops.filter((h) => !kept.has(h.from) || !kept.has(h.to));
    expect(dangling).toEqual([]);
    // And the sweep is not passing on an empty list: the hub survived, so its arrows did too.
    expect(r!.route!.hops.length).toBe(MAX_ROUTE_NODES - 1);
  });

  it('two events on the same instant order the same way every run', () => {
    const tied = [
      at('router', 'w1', '09:00'),
      at('first', 'w1', '09:10', 'human'),
      at('second', 'w1', '09:10', 'human'),
      at('third', 'w1', '09:20', 'human'),
    ];
    const once = JSON.stringify(routeOf(tied)!.route);
    expect(JSON.stringify(routeOf(tied)!.route)).toEqual(once);
  });

  it('every node an arrow names is a node the route draws', () => {
    const r = routeOf(CHAIN)!;
    const ids = new Set(r.route!.nodes.map((n) => n.id));
    for (const h of r.route!.hops) {
      expect(ids.has(h.from)).toBe(true);
      expect(ids.has(h.to)).toBe(true);
    }
    expect(r.items).toEqual(r.route!.nodes.map((n) => n.id));
  });
});
