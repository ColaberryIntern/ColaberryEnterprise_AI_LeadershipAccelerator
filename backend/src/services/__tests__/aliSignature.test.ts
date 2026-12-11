jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({ Campaign: {} }));
jest.mock('../campaignService', () => ({ enrollLeadsInCampaign: jest.fn() }));

import * as fs from 'fs';
import * as path from 'path';

import { ALI_SIGNATURE } from '../aliPersonalOutreachService';
import { ALI_IDENTITY, ALI_TITLE_PATTERN } from '../../config/aliSignature';

// The signature on Ali's executive_outreach campaigns (Red Carpet, Ali Personal Outreach).
describe('ALI_SIGNATURE', () => {
  it('carries the name, title, company, contact line and postal address', () => {
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.name);
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.title);
    expect(ALI_SIGNATURE).toContain('We Build AI Systems. We Build AI Talent.');
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.email);
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.site);
    // CAN-SPAM: the only postal address these emails carry.
    expect(ALI_SIGNATURE).toContain('200 Chisholm Place, Suite 200, Plano, TX 75075');
  });

  it('carries the approved title, not the AI-less one it had until 2026-12-11', () => {
    // The exact approved string is pinned once, in config/__tests__/aliSignature.test.ts.
    // Writing it again here would be a hand-written signature, which the ratchet catches.
    expect(ALI_SIGNATURE).not.toContain('Forward Deployed Engineer');
    expect(ALI_SIGNATURE).not.toContain('AI Systems Architect');
    expect(ALI_TITLE_PATTERN.test(ALI_SIGNATURE)).toBe(true);
  });

  it('reads the identity rather than freezing a copy of it', () => {
    // This is the whole point of the change: if someone edits ALI_IDENTITY and this block
    // does not follow, the campaign signature has drifted again.
    for (const part of [ALI_IDENTITY.name, ALI_IDENTITY.title, ALI_IDENTITY.company]) {
      expect(ALI_SIGNATURE).toContain(part);
    }
  });

  it('interpolates the identity in source, rather than retyping the words', () => {
    // The assertions above pass either way, because a frozen copy of today's correct words
    // still contains today's correct words. Mutation M2 on 2026-12-11 proved that: typing
    // the right title out by hand survived every other check here AND the ratchet, because
    // the ratchet needs his NAME and his TITLE as literals in the SAME file, and this file
    // interpolates the name. So the structural read is the check that actually holds.
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'aliPersonalOutreachService.ts'),
      'utf8',
    );
    const block = src.slice(src.indexOf('export const ALI_SIGNATURE'));
    for (const field of ['name', 'title', 'company', 'email', 'site']) {
      expect(block).toContain('${ALI_IDENTITY.' + field + '}');
    }
    expect(block).not.toMatch(/Managing Director/);
    expect(block).not.toMatch(/Ali Muwwakkil/);
  });

  it('stays plain: no images, no links, no buttons, no dashes Ali bans', () => {
    expect(ALI_SIGNATURE).not.toMatch(/<img|<a\s|<table|<button|data:image/i);
    expect(ALI_SIGNATURE).not.toMatch(/[—–]/);
    expect(ALI_SIGNATURE.toLowerCase()).not.toContain('free');
  });
});
