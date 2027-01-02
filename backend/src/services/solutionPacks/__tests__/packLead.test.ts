import { sharePackLead } from '../packLead';
import { fakeBridge, world } from './memoryPackWorld';

/** SP1.2: the optional "send me this" lead. One lead per session, whatever the double taps. */
const CID = '7c0e0000-0000-4000-8000-000000000002';
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));

describe('sharePackLead', () => {
  it('creates one lead attributed to the scanned source, and a double submit replays it', async () => {
    const w = world();
    const bridge = fakeBridge();
    const pack = w.packs.rows[0];
    const session = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: CID });
    const deps = { sessions: w.sessions, sourceById: (id: string) => w.sources.findById(id), store: w.store, bridge };
    const body = { name: 'Pat Example', email: 'pat@example.com', consent: true as const };
    const first = await sharePackLead(pack, session.id, body, 'Sample Agency', CID, deps);
    const again = await sharePackLead(pack, session.id, body, 'Sample Agency', CID, deps);
    expect(first).toMatchObject({ status: 'shared', replay: false });
    expect(again).toMatchObject({ status: 'shared', replay: true });
    if (first.status === 'shared' && again.status === 'shared') expect(again.leadId).toBe(first.leadId);
    expect(bridge.created).toHaveLength(1);
    expect(bridge.created[0]).toMatchObject({ email: 'pat@example.com', utm_source: 'solution_pack', utm_medium: 'qr', company: 'Sample Agency' });
    expect(w.store.events.filter((e) => e.name === 'pack_lead_shared')).toHaveLength(1);
  });

  it('an unknown session shares nothing', async () => {
    const w = world();
    const bridge = fakeBridge();
    const r = await sharePackLead(w.packs.rows[0], '5e550000-0000-4000-8000-000000000999', { name: 'A', email: 'a@example.com', consent: true }, null, CID,
      { sessions: w.sessions, sourceById: (id) => w.sources.findById(id), store: w.store, bridge });
    expect(r).toEqual({ status: 'no_session' });
    expect(bridge.created).toHaveLength(0);
  });
});
