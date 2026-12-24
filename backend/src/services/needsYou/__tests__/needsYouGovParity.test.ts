/**
 * AN3.1: the Gov "waiting on me" count equals the number of needs the /admin/my-gov-contracts page lists
 * (buildGovSection) for the SAME deps, including a contract whose needs cannot be read (skipped by both).
 * sectionDeps is replaced by one fake that both the count and the page builder read.
 */
const fakeDeps = {
  contracts: jest.fn(),
  needs: jest.fn(),
  needSince: jest.fn(async () => new Map<string, string>()),
  packageDocs: jest.fn(async () => []),
  submissions: jest.fn(async () => []),
  now: () => Date.parse('2026-12-23T15:00:00Z'),
};
jest.mock('../../factory/govSharathSectionData', () => ({ sectionDeps: () => fakeDeps }));

import { buildGovSection } from '../../factory/govSharathSection';
import { countGovWaiting } from '../needsYouCounters';

const contract = (id: string) => ({ deliveryProjectId: id, title: `Contract ${id}`, agency: null, closeDate: null, updatedAt: '2026-12-01T00:00:00Z' });
const need = (key: string) => ({ key, kind: 'question', title: `Need ${key}`, owner: 'lead', detail: '', scope: 'project' });

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

it('equals the page\'s needs list length, skipping an unreadable contract the way the page does', async () => {
  fakeDeps.contracts.mockResolvedValue([contract('p1'), contract('p2'), contract('p3')]);
  fakeDeps.needs.mockImplementation(async (id: string) => {
    if (id === 'p2') throw new Error('read failed');
    return id === 'p1' ? [need('a'), need('b')] : [need('c')];
  });
  const viewer = { email: 'lead@example.test', sections: ['gov_contracts'] };
  const page = await buildGovSection(fakeDeps as never);
  const n = await countGovWaiting(viewer);
  expect(page?.unreadable).toEqual(['Contract p2']);
  expect(n).toBe(page?.needs.length);
  expect(n).toBe(3);
});

it('is null when the gov workspace is not configured, as the page answers 503', async () => {
  fakeDeps.contracts.mockResolvedValue(null);
  expect(await buildGovSection(fakeDeps as never)).toBeNull();
  expect(await countGovWaiting({ email: 'x@example.test', sections: ['gov_contracts'] })).toBeNull();
});

it('is 0 with no live contracts', async () => {
  fakeDeps.contracts.mockResolvedValue([]);
  expect(await countGovWaiting({ email: 'x@example.test', sections: ['gov_contracts'] })).toBe(0);
});
