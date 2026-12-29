jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({ Campaign: {} }));
jest.mock('../campaignService', () => ({ enrollLeadsInCampaign: jest.fn() }));

import * as fs from 'fs';
import * as path from 'path';

import { ALI_SIGNATURE } from '../aliPersonalOutreachService';
import { ALI_CARD, ALI_IDENTITY, ALI_TITLE_PATTERN, aliSignatureText } from '../../config/aliSignature';

/** The signature as the reader sees it: <br> back to newlines, the leading "--" rule dropped. */
const asText = (html: string): string =>
  html.replace(/<br>\n?/g, '\n').replace(/^\s*--\n/, '').trim();

// The signature on Ali's executive_outreach campaigns (Red Carpet, Ali Personal Outreach).
describe('ALI_SIGNATURE', () => {
  it('is the canonical full text, followed by the company and postal address', () => {
    // Since 2026-12-29 the campaign signature is the short card text itself, so the mass
    // emails and Ali's own mail say the same words. Only the address is added here.
    expect(asText(ALI_SIGNATURE)).toBe(
      `${aliSignatureText('full')}\n${ALI_IDENTITY.company} &middot; 200 Chisholm Place, Suite 200, Plano, TX 75075`,
    );
  });

  it('carries the name, title, tagline, contact line, card link and postal address', () => {
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.name);
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.title);
    expect(ALI_SIGNATURE).toContain('We Build AI Systems. We Build AI Talent.');
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.email);
    expect(ALI_SIGNATURE).toContain(ALI_IDENTITY.site);
    expect(ALI_SIGNATURE).toContain(ALI_CARD.url);
    // CAN-SPAM: the only postal address these emails carry, with the sender's company in front of it.
    expect(ALI_SIGNATURE).toContain(`${ALI_IDENTITY.company} &middot; 200 Chisholm Place, Suite 200, Plano, TX 75075`);
  });

  it('carries none of the lines removed on 2026-12-29', () => {
    for (const gone of [
      'Reimagining how humans and AI work together.',
      'AI training, business process redesign',
      'Transform Your Business with AI',
      'Become a Forward Deployed AI Engineer',
    ]) {
      expect(ALI_SIGNATURE).not.toContain(gone);
    }
  });

  it('carries the approved title, not the AI-less one it had until 2026-12-11', () => {
    // The exact approved string is pinned once, in config/__tests__/aliSignature.test.ts.
    // Writing it again here would be a hand-written signature, which the ratchet catches.
    expect(ALI_SIGNATURE).not.toContain('Forward Deployed Engineer');
    expect(ALI_SIGNATURE).not.toContain('AI Systems Architect');
    expect(ALI_TITLE_PATTERN.test(ALI_SIGNATURE)).toBe(true);
  });

  it('reads the canonical text in source, rather than retyping the words', () => {
    // The assertions above pass either way, because a frozen copy of today's correct words
    // still contains today's correct words. Mutation M2 on 2026-12-11 proved that: typing
    // the right title out by hand survived every other check here AND the ratchet, because
    // the ratchet needs his NAME and his TITLE as literals in the SAME file. So the
    // structural read is the check that actually holds.
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'aliPersonalOutreachService.ts'),
      'utf8',
    );
    const block = src.slice(src.indexOf('export const ALI_SIGNATURE'));
    expect(block).toContain("${aliSignatureText('full')");
    expect(block).not.toMatch(/Managing Director/);
    expect(block).not.toMatch(/Ali Muwwakkil/);
    expect(block).not.toMatch(/We Build AI/);
  });

  it('stays plain: no images, no links, no buttons, no dashes Ali bans', () => {
    // The card URL is written as text, never an <a>: Ali chose a signature with no extra
    // tracked links for cold email on 2026-12-09.
    expect(ALI_SIGNATURE).not.toMatch(/<img|<a\s|<table|<button|data:image/i);
    expect(ALI_SIGNATURE).not.toMatch(/[—–]/);
    expect(ALI_SIGNATURE.toLowerCase()).not.toContain('free');
  });
});
