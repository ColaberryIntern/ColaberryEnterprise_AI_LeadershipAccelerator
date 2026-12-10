import { MAX_OCCUPANTS, roomPresence, type OccupantSources } from '../officeOccupants';
import type { Occupant } from '../voicePresenceStore';

/** WC3.4 (CC-20261205-sch1): who is in each office voice room, named by the member map. No database. */
const G = '111111111111111111', CH_A = '200000000000000001', CH_B = '200000000000000002';
const U1 = '300000000000000001', U2 = '300000000000000002', U3 = '300000000000000003';
const t = (s: number) => new Date(Date.UTC(2026, 11, 8, 15, 0, s));
const occ = (userId: string, displayName: string, at: Date, o: Partial<Occupant> = {}): Occupant => ({ userId, displayName, selfMute: false, serverMute: false, firstSeenAt: at, ...o });
const STAFF = [{ email: 'ali@colaberry.com', name: 'Ali Muwwakkil' }, { email: 'farhat@colaberry.com', name: 'Farhat Beig' }];
const ENR = new Map([['ali@colaberry.com', { id: 'e-ali' }], ['farhat@colaberry.com', { id: 'e-farhat' }]]);

function sources(rooms: Record<string, Occupant[]>, overrides = new Map<string, string>()): OccupantSources & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    occupants: async (g) => { calls.push('occupants:' + g); return rooms; },
    overrides: async () => { calls.push('overrides'); return overrides; },
    staff: async () => { calls.push('staff'); return STAFF; },
    enrollments: async (emails) => { calls.push('enrollments:' + emails.sort().join(',')); return new Map([...ENR].filter(([e]) => emails.includes(e))); },
  };
}

describe('roomPresence', () => {
  it('a mapped person gets the roster name and peerKey; an unmapped one the Discord name and no key; muted = self or server', async () => {
    const out = await roomPresence(G, sources({ [CH_A]: [occ(U1, 'farhat beig', t(5), { selfMute: true }), occ(U2, 'gamer_42', t(9), { serverMute: true })], [CH_B]: [occ(U3, 'Kes', t(1))] }));
    expect(out.get(CH_A)).toEqual({ since: t(5).toISOString(), occupants: [
      { name: 'Farhat Beig', mapped: true, peerKey: 'e-farhat', muted: true },
      { name: 'gamer_42', mapped: false, peerKey: null, muted: true }] });
    expect(out.get(CH_B)).toEqual({ since: t(1).toISOString(), occupants: [{ name: 'Kes', mapped: false, peerKey: null, muted: false }] });
  });
  it('since is the EARLIEST first_seen_at in the room, whatever the order given', async () => {
    const out = await roomPresence(G, sources({ [CH_A]: [occ(U1, 'a', t(30)), occ(U2, 'b', t(3)), occ(U3, 'c', t(20))] }));
    expect(out.get(CH_A)!.since).toBe(t(3).toISOString());
  });
  it('carry-forward 1: two people in rooms claiming one staff name are both shown by their Discord names', async () => {
    const out = await roomPresence(G, sources({ [CH_A]: [occ(U1, 'Ali Muwwakkil', t(1))], [CH_B]: [occ(U2, 'ali muwwakkil', t(2))] }));
    expect(out.get(CH_A)!.occupants).toEqual([{ name: 'Ali Muwwakkil', mapped: false, peerKey: null, muted: false }]);
    expect(out.get(CH_B)!.occupants).toEqual([{ name: 'ali muwwakkil', mapped: false, peerKey: null, muted: false }]);
  });
  it('carry-forward 2: an override off the roster is shown by the Discord name; one on it by the roster name', async () => {
    const out = await roomPresence(G, sources({ [CH_A]: [occ(U1, 'nick1', t(1)), occ(U2, 'nick2', t(2))] }, new Map([[U1, 'gone@colaberry.com'], [U2, 'ali@colaberry.com']])));
    expect(out.get(CH_A)!.occupants).toEqual([{ name: 'nick1', mapped: false, peerKey: null, muted: false }, { name: 'Ali Muwwakkil', mapped: true, peerKey: 'e-ali', muted: false }]);
  });
  it('a staff member with no enrollment is mapped with a null peerKey', async () => {
    const s = sources({ [CH_A]: [occ(U1, 'Ali Muwwakkil', t(1))] });
    s.enrollments = async () => new Map();
    expect((await roomPresence(G, s)).get(CH_A)!.occupants).toEqual([{ name: 'Ali Muwwakkil', mapped: true, peerKey: null, muted: false }]);
  });
  it('nobody in any room: an empty answer, and no roster, override or enrollment read', async () => {
    const s = sources({});
    expect((await roomPresence(G, s)).size).toBe(0);
    expect(s.calls).toEqual(['occupants:' + G]);
  });
  it('no staff in rooms: no enrollment read; an empty channel list is skipped', async () => {
    const s = sources({ [CH_A]: [occ(U1, 'gamer', t(1))], [CH_B]: [] });
    const out = await roomPresence(G, s);
    expect([...out.keys()]).toEqual([CH_A]);
    expect(s.calls.some((c) => c.startsWith('enrollments'))).toBe(false);
  });
  it('a blank Discord name shows as "Someone"; long names are cut; at most MAX_OCCUPANTS listed', async () => {
    const many = Array.from({ length: MAX_OCCUPANTS + 5 }, (_, i) => occ(String(400000000000000000n + BigInt(i)), i === 0 ? '   ' : 'x'.repeat(200), t(i)));
    const o = (await roomPresence(G, sources({ [CH_A]: many }))).get(CH_A)!.occupants;
    expect(o).toHaveLength(MAX_OCCUPANTS); expect(o[0].name).toBe('Someone'); expect(o[1].name).toHaveLength(80);
  });
  it('an unreadable time gives since null instead of throwing', async () => {
    expect((await roomPresence(G, sources({ [CH_A]: [occ(U1, 'a', new Date('nope'))] }))).get(CH_A)!.since).toBeNull();
  });
  it('a source that fails propagates (officeFor turns it into paused)', async () => {
    const s = sources({ [CH_A]: [occ(U1, 'a', t(1))] });
    s.staff = async () => { throw Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }); };
    await expect(roomPresence(G, s)).rejects.toThrow('down');
  });
});
