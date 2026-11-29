const mockLinks = jest.fn();
jest.mock('../../../../models/AdmissionsOpsIdentityLink', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockLinks(...a) } }));
// Every system answers from its fixture, marked connected so the search reads it (the real registry keeps fixtures
// "not connected"; the last describe uses that real shape).
let mockLiveIds = new Set<string>();
jest.mock('../../sources/sourceRegistry', () => {
  const { FIXTURE_ADAPTERS } = jest.requireActual('../../sources/fixtureAdapters');
  const { guarded } = jest.requireActual('../../sources/sourceRegistry');
  return { allSources: () => FIXTURE_ADAPTERS.map((a: { id: string }) => guarded({ ...a, connection: mockLiveIds.has(a.id) ? 'live' : 'fixture' })) };
});

import { SearchParams, classify, likeContains, tfcNumber } from '../searchQuery';
import { searchStudents } from '../studentSearch';

const ALL = ['ghl', 'app_colaberry', 'retool', 'tfc', 'paysimple', 'gmail', 'zendesk', 'sheets'];
beforeEach(() => { jest.clearAllMocks(); mockLinks.mockResolvedValue([]); mockLiveIds = new Set(ALL); });

describe('AO4.1 search input', () => {
  it('auto picks the key from the shape of the text', () => {
    expect(classify('Renee.Okafor@example.test', 'auto')).toBe('email');
    expect(classify('(555) 010-0101', 'auto')).toBe('phone');
    expect(classify('11111111-1111-4111-8111-111111111111', 'auto')).toBe('student_id');
    expect(classify('TFC-10422', 'auto')).toBe('tfc_contract');
    expect(classify('Renee', 'auto')).toBe('name');
    expect(classify('555 0101', 'auto')).toBe('name'); // too few digits to be a phone
    expect(classify('anything', 'ghl_contact')).toBe('ghl_contact');
    expect(tfcNumber('tfc 10422')).toBe('10422');
  });
  it('empty, whitespace-only and over-long queries are refused; 200 characters is the limit', () => {
    expect(SearchParams.safeParse({ q: '' }).success).toBe(false);
    expect(SearchParams.safeParse({ q: '   ' }).success).toBe(false);
    expect(SearchParams.safeParse({ q: 'x'.repeat(500) }).success).toBe(false);
    expect(SearchParams.safeParse({ q: 'x'.repeat(200) }).success).toBe(true);
    expect(SearchParams.safeParse({ q: 'Renee', by: 'sql' }).success).toBe(false);
    expect(SearchParams.safeParse({ q: 'Renee', extra: '1' }).success).toBe(false);
  });
  it('a name pattern escapes every LIKE wildcard, so % and _ match only themselves', () => {
    expect(likeContains('Renee')).toBe('%renee%');
    expect(likeContains('50%_off\\')).toBe('%50\\%\\_off\\\\%');
    expect(likeContains('a')).toBeNull();
  });
});

describe('AO4.1 universal search: each key finds the fixture person', () => {
  const finds = async (q: string, by: Parameters<typeof searchStudents>[1]) => (await searchStudents(q, by)).hits.map((h) => `${h.system}:${h.system_id}`);
  it.each([
    ['name', 'renee', 'auto'],
    ['email', 'RENEE.OKAFOR@example.test', 'auto'],
    ['phone', '+1 (555) 010-0101', 'auto'],
    ['student ID', 'app_colaberry-renee-okafor', 'student_id'],
    ['GHL contact ID', 'ghl-renee-okafor', 'ghl_contact'],
    ['TFC contract number', 'tfc-renee-okafor', 'tfc_contract'],
  ] as const)('%s', async (_label, q, by) => {
    const hits = await finds(q, by);
    expect(hits.some((h) => h.endsWith('renee-okafor'))).toBe(true);
    expect(hits.some((h) => h.includes('marcus-bell'))).toBe(false);
  });

  it('a hit in another system carries the Enterprise student only through a CONFIRMED link', async () => {
    mockLinks.mockResolvedValue([{ enterprise_ref: 'ent-renee', system: 'ghl', system_id: 'ghl-renee-okafor' }]);
    const r = await searchStudents('renee.okafor@example.test', 'auto');
    expect(r.hits.find((h) => h.system === 'ghl')?.enterprise_ref).toBe('ent-renee');
    expect(r.hits.find((h) => h.system === 'app_colaberry')?.enterprise_ref).toBe('app_colaberry-renee-okafor');
    expect(r.hits.find((h) => h.system === 'paysimple')).toBeUndefined(); // PaySimple's fixture has no Renee
    expect(mockLinks.mock.calls[0][0].where.status).toBe('linked');
  });

  it('injection payloads are inert: treated as text, finding nobody, harming nothing', async () => {
    for (const q of ["' OR '1'='1", "'; DROP TABLE enrollments; --", '%', '_', '<script>alert(1)</script>']) {
      const r = await searchStudents(q, 'name');
      expect(r.hits).toEqual([]);
      expect(r.query).toBe(q);
    }
  });
});

describe('AO4.1 universal search: what is not connected says so', () => {
  it('a system that fails is listed as skipped with its class and logged; the others still answer', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fx = jest.requireActual('../../sources/fixtureAdapters').FIXTURE_ADAPTERS.find((a: { id: string }) => a.id === 'ghl');
    const spy = jest.spyOn(fx, 'searchName').mockRejectedValue(new (jest.requireActual('../../sources/sourceTypes').SourceError)('AuthError', 'bad key', 'ghl'));
    const r = await searchStudents('renee', 'name');
    expect(r.skipped).toEqual([{ system: 'ghl', error_class: 'AuthError' }]);
    expect(r.hits.some((h) => h.system === 'app_colaberry')).toBe(true);
    expect(String(warn.mock.calls[0][0])).toContain('admissions_ops_search_system_failed');
    spy.mockRestore(); warn.mockRestore();
  });

  it('a TFC contract search answers "not connected" while TFC is a fixture, and finds nobody', async () => {
    mockLiveIds = new Set(['ghl', 'app_colaberry', 'paysimple']); // the production shape today
    const r = await searchStudents('TFC-10422', 'auto');
    expect(r).toMatchObject({ by: 'tfc_contract', hits: [], not_connected: ['tfc'], skipped: [] });
  });
  it('a fixture is never searched, so a sample person cannot appear as a real result', async () => {
    mockLiveIds = new Set(['ghl']);
    const r = await searchStudents('renee', 'name');
    expect(r.hits.every((h) => h.system === 'ghl')).toBe(true);
    expect(r.not_connected).toEqual(['app_colaberry', 'gmail', 'paysimple', 'retool', 'sheets', 'tfc', 'zendesk']);
  });
});
