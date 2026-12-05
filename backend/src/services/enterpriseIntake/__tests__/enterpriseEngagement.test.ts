/**
 * EV1.1/EV1.2 (Ali Q1 A, Q3 A): the engagement comes from the form's service answer unless an admin overrides it,
 * each engagement shows its own set of screens, and the screen guard refuses (404) a screen outside the set.
 */
const mockFindOne = jest.fn();
const mockFindByPk = jest.fn();
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findOne: (...a: unknown[]) => mockFindOne(...a), findByPk: (...a: unknown[]) => mockFindByPk(...a) } }));

/* eslint-disable import/first */
import type { Request, Response } from 'express';
import { engagementFrom, engagementForOrg, screensForOrg, setEngagement, SCREENS_BY_ENGAGEMENT, ENGAGEMENT_PROMISE, ENGAGEMENTS, EngagementRefused } from '../enterpriseEngagement';
import { requirePortalScreen } from '../../clientPortal/clientPortalAccess';
/* eslint-enable import/first */

const intake = (v: Record<string, unknown>) => ({ ...v, update: jest.fn(async (p: Record<string, unknown>) => Object.assign(v, p)), get engagement_override() { return v.engagement_override; }, get service() { return v.service; } });

beforeEach(() => { jest.clearAllMocks(); mockFindOne.mockResolvedValue(null); mockFindByPk.mockResolvedValue(null); });

describe('engagementFrom', () => {
  it.each([
    [null, 'guide', 'guide'], [null, 'train', 'train'], [null, 'build', 'build'],
    ['train', 'build', 'train'], // the admin's choice beats the form
    [null, null, 'build'], [null, 'something-else', 'build'], ['bogus', 'guide', 'guide'], ['', '', 'build'],
  ])('override %p + service %p = %p', (o, s, want) => expect(engagementFrom(o, s)).toBe(want));
});

describe('screens per engagement', () => {
  it('Build has the project and no builds; Guide has builds and no project; Train has neither, nor files or questions', () => {
    expect(SCREENS_BY_ENGAGEMENT.build).toContain('project');
    expect(SCREENS_BY_ENGAGEMENT.build).not.toContain('builds');
    expect(SCREENS_BY_ENGAGEMENT.guide).toContain('builds');
    expect(SCREENS_BY_ENGAGEMENT.guide).not.toContain('project');
    for (const s of ['project', 'builds', 'files', 'questions']) expect(SCREENS_BY_ENGAGEMENT.train).not.toContain(s);
    for (const e of ENGAGEMENTS) { expect(SCREENS_BY_ENGAGEMENT[e][0]).toBe('home'); expect(SCREENS_BY_ENGAGEMENT[e]).toContain('training'); expect(ENGAGEMENT_PROMISE[e].length).toBeGreaterThan(10); }
  });

  it('a company with no intake keeps the full Build portal; otherwise the newest intake decides', async () => {
    expect(await engagementForOrg('org-1')).toBeNull();
    expect(await screensForOrg('org-1')).toEqual(SCREENS_BY_ENGAGEMENT.build);
    mockFindOne.mockResolvedValue(intake({ service: 'train', engagement_override: null }));
    expect(await screensForOrg('org-1')).toEqual(SCREENS_BY_ENGAGEMENT.train);
    expect(mockFindOne.mock.calls[0][0]).toMatchObject({ where: { org_id: 'org-1' } });
  });
});

describe('setEngagement', () => {
  it('sets, is idempotent, and null goes back to the form answer', async () => {
    const i = intake({ service: 'build', engagement_override: null });
    mockFindByPk.mockResolvedValue(i);
    expect(await setEngagement('x', 'guide')).toEqual({ engagement: 'guide', override: 'guide' });
    expect(await setEngagement('x', 'guide')).toEqual({ engagement: 'guide', override: 'guide' });
    expect(i.update).toHaveBeenCalledTimes(1);
    expect(await setEngagement('x', null)).toEqual({ engagement: 'build', override: null });
  });

  it('an unknown client is a 404 refusal', async () => {
    await expect(setEngagement('x', 'train')).rejects.toBeInstanceOf(EngagementRefused);
    await expect(setEngagement('x', 'train')).rejects.toMatchObject({ status: 404 });
  });
});

describe('requirePortalScreen', () => {
  const run = async (screen: string, orgId: string | null) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as unknown as Response;
    const next = jest.fn();
    await requirePortalScreen(screen)({ clientPortal: orgId ? { orgId, portalRole: 'admin' } : undefined } as unknown as Request, res, next);
    return { res, next };
  };

  it('passes a screen the engagement includes and 404s one it does not', async () => {
    mockFindOne.mockResolvedValue(intake({ service: 'guide', engagement_override: null }));
    expect((await run('builds', 'org-1')).next).toHaveBeenCalledWith();
    const hidden = await run('project', 'org-1');
    expect(hidden.next).not.toHaveBeenCalled();
    expect(hidden.res.status).toHaveBeenCalledWith(404);
  });

  it('with no portal context it refuses, and a lookup failure goes to the error handler', async () => {
    expect((await run('home', null)).res.status).toHaveBeenCalledWith(404);
    mockFindOne.mockRejectedValue(new Error('db down'));
    const r = await run('home', 'org-1');
    expect(r.next).toHaveBeenCalledWith(expect.any(Error));
  });
});
