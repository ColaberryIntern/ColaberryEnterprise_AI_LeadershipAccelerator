/**
 * "What you approve is exactly what posts": minting a tracked link changes where the post sends people, so it is a
 * RECORDED edit. Found by the Release 4 pre-deploy audit (pair 6): the composer's "Generate tracked links" button set
 * `variant.link_url` without recording an edit, so an approved or scheduled post kept its approval and the publisher
 * added a link nobody approved. Real services, in-memory fake persistence (./fakeModels), no adapter calls.
 */

jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('./fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });

import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from './fakeModels';
import { generateItemVariants, validateItem } from '../../content/composerService';
import { generateItemLinks } from '../../content/composerLinkService';
import { schedule, sendForApproval } from '../../content/composerActionService';
import { decideApproval } from '../../content/contentApprovalService';

const models = mockedModels as unknown as FakeModelSet;

const T0 = new Date('2026-11-01T12:00:00Z');
const WHEN = new Date('2026-11-03T15:00:00Z');
const AUTHOR = { adminId: 'a-sohail', email: 'sohail@colaberry.com' };
const REVIEWER = { adminId: 'a-ali', email: 'ali@colaberry.com' };
const FIRST = 'https://enterprise.colaberry.ai/free-class';
const SECOND = 'https://enterprise.colaberry.ai/other-page';

async function scheduledPost(): Promise<string> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
  await models.BrandDomain.create({ brand_id: brand.id, hostname: 'enterprise.colaberry.ai', purpose: 'app' });
  const campaign = await models.Campaign.create({ tenant_id: 't-1', brand_id: brand.id, name: 'Nov Open House', utm_campaign_slug: 'colaberry-awareness-2026-11' });
  const item = await models.ContentItem.create({
    tenant_id: 't-1', brand_id: brand.id, campaign_id: campaign.id, title: 'AI class',
    canonical_body: 'Join our AI class this Thursday at 6pm CT.', content_type: 'text', status: 'draft', revision: 1,
  });
  await generateItemVariants(item.id, ['linkedin_organization', 'x']);
  await generateItemLinks(item.id, FIRST, AUTHOR.adminId, AUTHOR);
  expect((await validateItem(item.id)).ok).toBe(true);
  await sendForApproval(item.id, AUTHOR);
  await decideApproval(item.id, 'approved', REVIEWER, 'Looks good.');
  const scheduled = await schedule(item.id, WHEN, T0);
  expect(scheduled.item.status).toBe('scheduled');
  return item.id;
}

const pendingJobs = (itemId: string) => models.PublishingJob.rows.filter((j) => j.content_item_id === itemId && ['pending', 'retrying'].includes(j.state));

beforeEach(() => { resetAll(models); });

describe('generating tracked links after approval', () => {
  it('a NEW link on a scheduled post withdraws the approval, cancels its jobs and sends it back to draft', async () => {
    const id = await scheduledPost();
    expect(pendingJobs(id).length).toBeGreaterThan(0);
    const revision = (await models.ContentItem.findByPk(id))!.revision;

    const links = await generateItemLinks(id, SECOND, AUTHOR.adminId, AUTHOR);
    expect(links.every((l) => !l.reused)).toBe(true);

    const item = (await models.ContentItem.findByPk(id))!;
    expect(item.status).toBe('draft');
    expect(item.human_approved).toBeFalsy();
    expect(item.revision).toBe(revision + 1);
    expect(pendingJobs(id)).toHaveLength(0); // nothing left to publish the unapproved link
  });

  it('a failure partway through still records the edit: an approved post never keeps a link nobody approved', async () => {
    const id = await scheduledPost();
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    const real = models.TrackedLink.create.bind(models.TrackedLink);
    let calls = 0;
    const spy = jest.spyOn(models.TrackedLink, 'create').mockImplementation((async (...args: Parameters<typeof real>) => {
      calls += 1;
      if (calls === 2) throw new Error('connection lost'); // the second variant's link fails after the first was rewritten
      return real(...args);
    }) as typeof real);
    try {
      await expect(generateItemLinks(id, SECOND, AUTHOR.adminId, AUTHOR)).rejects.toThrow('connection lost');
    } finally {
      spy.mockRestore();
    }
    const item = (await models.ContentItem.findByPk(id))!;
    expect(item.status).toBe('draft');
    expect(item.human_approved).toBeFalsy();
    expect(item.revision).toBe(revision + 1);
    expect(pendingJobs(id)).toHaveLength(0);
  });

  it('clicking again with the SAME destination changes nothing: same links, approval and jobs kept, no new revision', async () => {
    const id = await scheduledPost();
    const before = (await models.ContentItem.findByPk(id))!;
    const revision = before.revision;
    const jobs = pendingJobs(id).length;

    const links = await generateItemLinks(id, FIRST, AUTHOR.adminId, AUTHOR);
    expect(links.every((l) => l.reused)).toBe(true);

    const item = (await models.ContentItem.findByPk(id))!;
    expect(item.status).toBe('scheduled');
    expect(item.revision).toBe(revision);
    expect(pendingJobs(id)).toHaveLength(jobs);
  });

  it('a first link on a draft records the edit (revision bumps) but has no approval to withdraw', async () => {
    const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
    await models.BrandDomain.create({ brand_id: brand.id, hostname: 'enterprise.colaberry.ai', purpose: 'app' });
    const campaign = await models.Campaign.create({ tenant_id: 't-1', brand_id: brand.id, name: 'C', utm_campaign_slug: 'colaberry-awareness-2026-11' });
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, campaign_id: campaign.id, title: 'T', canonical_body: 'Body.', content_type: 'text', status: 'draft', revision: 1 });
    await generateItemVariants(item.id, ['x']);
    const revision = (await models.ContentItem.findByPk(item.id))!.revision; // generating variants is itself an edit
    await generateItemLinks(item.id, FIRST, AUTHOR.adminId, AUTHOR);
    const after = (await models.ContentItem.findByPk(item.id))!;
    expect(after.status).toBe('draft');
    expect(after.revision).toBe(revision + 1);
  });
  it('imported history is read-only: no links are minted for it', async () => {
    const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
    await models.BrandDomain.create({ brand_id: brand.id, hostname: 'enterprise.colaberry.ai', purpose: 'app' });
    const campaign = await models.Campaign.create({ tenant_id: 't-1', brand_id: brand.id, name: 'C', utm_campaign_slug: 'colaberry-awareness-2026-11' });
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, campaign_id: campaign.id, title: 'T', canonical_body: 'Body.', content_type: 'text', status: 'draft', revision: 1 });
    await generateItemVariants(item.id, ['x']);
    await models.ContentItem.update({ metadata: { readOnly: true, provenance: 'linkedin_import' } }, { where: { id: item.id } });
    await expect(generateItemLinks(item.id, FIRST, AUTHOR.adminId, AUTHOR)).rejects.toMatchObject({ errorClass: 'ReadOnlyImport' });
    expect(models.TrackedLink.rows).toHaveLength(0);
  });
});
