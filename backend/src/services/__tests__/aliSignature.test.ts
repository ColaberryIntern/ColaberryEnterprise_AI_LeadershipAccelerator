jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({ Campaign: {} }));
jest.mock('../campaignService', () => ({ enrollLeadsInCampaign: jest.fn() }));

import { ALI_SIGNATURE } from '../aliPersonalOutreachService';

// The signature on Ali's executive_outreach campaigns (Red Carpet, Ali Personal Outreach).
describe('ALI_SIGNATURE', () => {
  it('carries the name, title, company, contact line and postal address', () => {
    expect(ALI_SIGNATURE).toContain('Ali Muwwakkil');
    expect(ALI_SIGNATURE).toContain('Managing Director | Forward Deployed Engineer');
    expect(ALI_SIGNATURE).toContain('We Build AI Systems. We Build AI Talent.');
    expect(ALI_SIGNATURE).toContain('ali@colaberry.com');
    expect(ALI_SIGNATURE).toContain('enterprise.colaberry.ai');
    // CAN-SPAM: the only postal address these emails carry.
    expect(ALI_SIGNATURE).toContain('200 Chisholm Place, Suite 200, Plano, TX 75075');
  });

  it('stays plain: no images, no links, no buttons, no dashes Ali bans', () => {
    expect(ALI_SIGNATURE).not.toMatch(/<img|<a\s|<table|<button|data:image/i);
    expect(ALI_SIGNATURE).not.toMatch(/[—–]/);
    expect(ALI_SIGNATURE.toLowerCase()).not.toContain('free');
  });
});
