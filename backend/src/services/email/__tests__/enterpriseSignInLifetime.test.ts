import { buildEnterpriseSignInHtml, linkLifetimeNote } from '../enterpriseClientEmails';

/** SC8.3: the enterprise sign-in email states the link's real lifetime (the card signup's is 15 minutes). */
describe('enterprise sign-in email: link lifetime', () => {
  it('words the lifetime in minutes under an hour and hours otherwise; 24 hours by default', () => {
    expect(linkLifetimeNote()).toBe('This link works for 24 hours.');
    expect(linkLifetimeNote(15 * 60 * 1000)).toBe('This link works for 15 minutes.');
    expect(linkLifetimeNote(60 * 1000)).toBe('This link works for 1 minute.');
    expect(linkLifetimeNote(60 * 60 * 1000)).toBe('This link works for 1 hour.');
    expect(linkLifetimeNote(0)).toBe('This link works for 24 hours.');
  });

  it('the email carries the 15-minute note when given, and the 24-hour note otherwise', () => {
    const link = 'https://enterprise.colaberry.ai/portal/verify?token=t';
    const short = buildEnterpriseSignInHtml({ fullName: 'Dana Reyes', orgName: 'Reyes Builders', lifetimeMs: 15 * 60 * 1000 }, link);
    expect(short).toContain('This link works for 15 minutes.');
    expect(short).not.toContain('24 hours');
    expect(buildEnterpriseSignInHtml({ fullName: 'Dana Reyes', orgName: 'Reyes Builders' }, link)).toContain('This link works for 24 hours.');
  });
});
