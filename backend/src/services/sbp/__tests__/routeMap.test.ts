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
import { MAX_ROUTE_NODES, MIN_ROUTE_ACTORS, MIN_ROUTE_HOPS } from '../demoVisual/visualRules';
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
      detail: `2 actors and 1 handoffs; needs ${MIN_ROUTE_ACTORS} actors and ${MIN_ROUTE_HOPS} handoffs`,
    });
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
    expect(r!.route!.nodes.length).toBeGreaterThanOrEqual(MIN_ROUTE_ACTORS);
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

  it('beyond the cap it keeps the busiest and says how many were left off', () => {
    const events: DemoEvent[] = [];
    // A hub that touches twelve others, so the cap has to choose.
    for (let i = 0; i < 12; i += 1) {
      const m = String(9 + Math.floor(i / 6)).padStart(2, '0');
      events.push(at('hub', `w${i}`, `${m}:0${i % 6}`));
      // The hub exchanges more with the lower-numbered actors, so "busiest" is decidable.
      for (let k = 0; k <= i % 3; k += 1) {
        events.push(at(`a${i}`, `w${i}`, `${m}:1${(i + k) % 6}`, 'human'));
        events.push(at('hub', `w${i}`, `${m}:2${(i + k) % 6}`));
      }
    }
    const r = routeOf(events);
    expect(r!.route!.nodes.length).toBe(MAX_ROUTE_NODES);
    expect(r!.capped).toMatchObject({ shown: MAX_ROUTE_NODES, total: 13 });
  });

  it('no arrow survives the cap pointing at a box that was dropped', () => {
    const events: DemoEvent[] = [];
    for (let i = 0; i < 12; i += 1) {
      const m = String(9 + Math.floor(i / 6)).padStart(2, '0');
      events.push(at('hub', `w${i}`, `${m}:0${i % 6}`));
      events.push(at(`a${i}`, `w${i}`, `${m}:1${i % 6}`, 'human'));
    }
    const r = routeOf(events);
    const kept = new Set(r!.route!.nodes.map((n) => n.id));
    const dangling = r!.route!.hops.filter((h) => !kept.has(h.from) || !kept.has(h.to));
    expect(dangling).toEqual([]);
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
