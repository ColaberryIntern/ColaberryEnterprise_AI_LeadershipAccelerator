const rows: Array<Record<string, unknown>> = [];
jest.mock('../../../../models/AdmissionsOpsIdentityLink', () => ({
  __esModule: true,
  default: {
    bulkCreate: jest.fn(async (list: Array<Record<string, unknown>>) => {
      for (const r of list) if (!rows.some((x) => x.enterprise_ref === r.enterprise_ref && x.system === r.system && x.system_id === r.system_id)) rows.push({ id: `l${rows.length + 1}`, ...r });
    }),
    findAll: jest.fn(async () => rows.filter((r) => r.status === 'needs_review')),
    findByPk: jest.fn(async (id: string) => rows.find((r) => r.id === id) ?? null),
    update: jest.fn(async (vals: Record<string, unknown>, { where }: { where: { id: string; status: string } }) => {
      const r = rows.find((x) => x.id === where.id);
      if (!r || r.status !== where.status) return [0];
      Object.assign(r, vals);
      return [1];
    }),
  },
}));
const mockSources: Array<{ adapter: { id: string; connection: string }; findPerson: jest.Mock; linkedIds?: jest.Mock; sameName?: jest.Mock }> = [];
jest.mock('../../sources/sourceRegistry', () => ({
  allSources: () => mockSources,
  source: (id: string) => mockSources.find((s) => s.adapter.id === id),
}));

import { decide } from '../matcher';
import { decideLink, resolveIdentity, reviewQueue } from '../identityService';
import { SourceError, type SourcePersonRef } from '../../sources/sourceTypes';

const ref = (system_id: string, email: string | null, phone: string | null, display_name = 'Renee Okafor'): SourcePersonRef => ({ system: 'ghl', system_id, email, phone, display_name });
const ANCHOR = { email: 'renee.okafor@example.test', phone: '+1 555 010 0101' };

describe('AO3.3 matcher', () => {
  it('one exact email (any case) with an agreeing or missing phone links with high confidence', () => {
    expect(decide('ghl', ANCHOR, [ref('g1', 'Renee.Okafor@example.test', '5550100101')])).toEqual({ kind: 'link', system: 'ghl', system_id: 'g1', method: 'email', confidence: 'high' });
    expect(decide('ghl', ANCHOR, [ref('g1', 'renee.okafor@example.test', null)])).toMatchObject({ kind: 'link', method: 'email' });
  });
  it('a single phone-only match links with medium confidence', () => {
    expect(decide('ghl', ANCHOR, [ref('g2', null, '(555) 010-0101')])).toEqual({ kind: 'link', system: 'ghl', system_id: 'g2', method: 'phone', confidence: 'medium' });
  });
  it('queues anything uncertain: two email matches, an email whose phone differs, email and phone on different records', () => {
    expect(decide('ghl', ANCHOR, [ref('g1', ANCHOR.email, null), ref('g3', ANCHOR.email, null)])).toMatchObject({ kind: 'needs_review', candidates: ['g1', 'g3'] });
    expect(decide('ghl', ANCHOR, [ref('g1', ANCHOR.email, '5559999999')])).toMatchObject({ kind: 'needs_review', reason: 'email matches but the phone number differs' });
    expect(decide('ghl', ANCHOR, [ref('g1', ANCHOR.email, null), ref('g4', null, '5550100101')])).toMatchObject({ kind: 'needs_review', candidates: ['g1', 'g4'] });
    expect(decide('ghl', ANCHOR, [ref('g5', null, '5550100101'), ref('g6', null, '+15550100101')])).toMatchObject({ kind: 'needs_review', method: 'phone' });
    expect(decide('ghl', ANCHOR, [ref('g1', ANCHOR.email, null), ref('g3', ANCHOR.email, null)])).toMatchObject({ method: 'email' });
  });
  it('a name alone never links: same name, different email and phone, is none', () => {
    expect(decide('ghl', ANCHOR, [ref('g7', 'someone.else@example.test', '5550100999', 'Renee Okafor')])).toEqual({ kind: 'none', system: 'ghl' });
  });
  it('the same record found by both email and phone counts once', () => {
    expect(decide('ghl', ANCHOR, [ref('g1', ANCHOR.email, '5550100101'), ref('g1', ANCHOR.email, '5550100101')])).toMatchObject({ kind: 'link', system_id: 'g1' });
  });
  it('an anchor with no keys matches nothing', () => {
    expect(decide('ghl', { email: null, phone: null }, [ref('g1', ANCHOR.email, '5550100101')])).toEqual({ kind: 'none', system: 'ghl' });
  });
});

describe('AO3.3 resolveIdentity', () => {
  const ENT = '11111111-1111-4111-8111-111111111111';
  const platform = { adapter: { id: 'app_colaberry', connection: 'live' }, findPerson: jest.fn(), linkedIds: jest.fn(), sameName: jest.fn() };
  const ghl = { adapter: { id: 'ghl', connection: 'live' }, findPerson: jest.fn() };
  const paysimple = { adapter: { id: 'paysimple', connection: 'live' }, findPerson: jest.fn() };
  const tfc = { adapter: { id: 'tfc', connection: 'fixture' }, findPerson: jest.fn() };
  beforeEach(() => {
    rows.length = 0; mockSources.length = 0; mockSources.push(platform, ghl, paysimple, tfc); jest.clearAllMocks();
    platform.findPerson.mockResolvedValue([{ system: 'app_colaberry', system_id: ENT, email: ANCHOR.email, phone: ANCHOR.phone, display_name: 'Renee Okafor' }]);
    ghl.findPerson.mockResolvedValue([ref('g1', ANCHOR.email, null)]);
    paysimple.findPerson.mockRejectedValue(new SourceError('UpstreamUnavailable', 'down', 'paysimple'));
    platform.linkedIds.mockResolvedValue({});
    platform.sameName.mockResolvedValue([]);
  });

  it('links what matches, skips a system that is down (saying why), never links a fixture, and is idempotent', async () => {
    const r = await resolveIdentity(ENT);
    expect(r.systems).toEqual([
      { system: 'ghl', outcome: 'link', detail: null },
      { system: 'paysimple', outcome: 'skipped', detail: 'UpstreamUnavailable' },
      { system: 'tfc', outcome: 'skipped', detail: 'not connected' },
    ]);
    expect(tfc.findPerson).not.toHaveBeenCalled();
    expect(rows).toEqual([expect.objectContaining({ enterprise_ref: ENT, system: 'ghl', system_id: 'g1', status: 'linked', match_method: 'email' })]);
    await resolveIdentity(ENT);
    expect(rows).toHaveLength(1);
  });

  it('an unknown student is not found and nothing is written', async () => {
    platform.findPerson.mockResolvedValue([]);
    expect(await resolveIdentity(ENT)).toEqual({ enterprise_ref: ENT, found: false, systems: [] });
    expect(rows).toHaveLength(0);
  });

  it('uncertain matches go to the queue; a person confirms one; deciding again keeps the first decision', async () => {
    ghl.findPerson.mockResolvedValue([ref('g1', ANCHOR.email, null), ref('g3', ANCHOR.email, null)]);
    await resolveIdentity(ENT);
    const queue = await reviewQueue();
    expect(queue.map((q) => q.system_id)).toEqual(['g1', 'g3']);
    expect(await decideLink(queue[0].id, 'confirm', 'taiwo@example.test')).toEqual({ status: 'decided', id: queue[0].id, result: 'linked', already: false });
    expect(rows[0]).toMatchObject({ status: 'linked', match_method: 'manual', decided_by: 'taiwo@example.test' });
    expect(await decideLink(queue[0].id, 'reject', 'someone@example.test')).toMatchObject({ result: 'linked', already: true });
    expect(await decideLink('nope', 'reject', 'x')).toEqual({ status: 'not_found' });
  });
it('ID match: a PaySimple id stored on the enrollment links with system_id/high, before and instead of email', async () => {
    platform.linkedIds.mockResolvedValue({ paysimple: '4242' });
    paysimple.findPerson.mockImplementation(async (q: Record<string, string>) => ('systemId' in q && q.systemId === '4242'
      ? [{ system: 'paysimple', system_id: '4242', email: 'billing@example.test', phone: null, display_name: 'R. Okafor' }] : []));
    const r = await resolveIdentity(ENT);
    expect(r.systems).toContainEqual({ system: 'paysimple', outcome: 'link', detail: 'matched on the stored id' });
    expect(rows).toContainEqual(expect.objectContaining({ system: 'paysimple', system_id: '4242', match_method: 'system_id', confidence: 'high', status: 'linked' }));
    expect(paysimple.findPerson).not.toHaveBeenCalledWith({ email: ANCHOR.email });
    await resolveIdentity(ENT);
    expect(rows.filter((x) => x.system === 'paysimple')).toHaveLength(1);
  });

  it('a stored id that no longer exists falls back to email/phone matching', async () => {
    platform.linkedIds.mockResolvedValue({ paysimple: '9999' });
    paysimple.findPerson.mockImplementation(async (q: Record<string, string>) => ('email' in q
      ? [{ system: 'paysimple', system_id: '77', email: ANCHOR.email, phone: null, display_name: 'Renee Okafor' }] : []));
    await resolveIdentity(ENT);
    expect(rows).toContainEqual(expect.objectContaining({ system: 'paysimple', system_id: '77', match_method: 'email', status: 'linked' }));
  });

  it('same name, different email: never linked, exactly ONE queue item, and a re-run keeps it one', async () => {
    const OTHER = '22222222-2222-4222-8222-222222222222';
    platform.sameName.mockResolvedValue([{ system: 'app_colaberry', system_id: OTHER, email: 'someone.else@example.test', phone: '5550100999', display_name: 'Renee Okafor' }]);
    const r = await resolveIdentity(ENT);
    expect(r.systems[0]).toEqual({ system: 'app_colaberry', outcome: 'needs_review', detail: '1 possible duplicate by name' });
    expect(rows.filter((x) => x.system_id === OTHER && x.status === 'linked')).toHaveLength(0);
    const q1 = await reviewQueue();
    expect(q1).toEqual([expect.objectContaining({ enterprise_ref: ENT, system: 'app_colaberry', system_id: OTHER, reason: 'same name, different email: possible duplicate' })]);
    expect(rows.find((x) => x.system_id === OTHER)).toMatchObject({ match_method: 'name', confidence: 'low' });
    await resolveIdentity(ENT);
    expect(await reviewQueue()).toHaveLength(1);
  });

  it('a failure writing a link is thrown (a 500), not reported as the source being down', async () => {
    const { default: Link } = jest.requireMock('../../../../models/AdmissionsOpsIdentityLink') as { default: { bulkCreate: jest.Mock } };
    Link.bulkCreate.mockRejectedValueOnce(new Error('db write failed'));
    await expect(resolveIdentity(ENT)).rejects.toThrow('db write failed');
  });

  it('phone ambiguity rows are labelled phone, not email', async () => {
    ghl.findPerson.mockImplementation(async (q: Record<string, string>) => ('phone' in q ? [ref('g5', null, '5550100101'), ref('g6', null, '+15550100101')] : []));
    await resolveIdentity(ENT);
    expect(rows.filter((x) => x.system === 'ghl').map((x) => x.match_method)).toEqual(['phone', 'phone']);
  });

  it('if the name or stored-id read fails, matching still runs and the failure is logged, not swallowed', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    platform.linkedIds.mockRejectedValue(new SourceError('TimeoutError', 't', 'app_colaberry'));
    platform.sameName.mockRejectedValue(new SourceError('TimeoutError', 't', 'app_colaberry'));
    const r = await resolveIdentity(ENT);
    expect(r.systems[0]).toEqual({ system: 'ghl', outcome: 'link', detail: null });
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(String(warnSpy.mock.calls[0][0])).toContain('TimeoutError');
    warnSpy.mockRestore();
  });
});

