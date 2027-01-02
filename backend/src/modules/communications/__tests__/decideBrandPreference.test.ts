/**
 * The pure brand-preference decision shared by the send gate and the brand-change guard.
 */
jest.mock('../../../models', () => ({}));

import { decideBrandPreference } from '../brandPreferenceGate';

const allowEmailOnly = { email_allowed: true, sms_allowed: false, voice_allowed: false };

describe('decideBrandPreference', () => {
  it('a stated preference wins, in both directions, per channel', () => {
    expect(decideBrandPreference(allowEmailOnly, null, 'email')).toEqual({ allowed: true, reason: 'preference_allows' });
    expect(decideBrandPreference(allowEmailOnly, null, 'sms')).toEqual({ allowed: false, reason: 'preference_denies' });
    expect(decideBrandPreference(allowEmailOnly, null, 'voice')).toEqual({ allowed: false, reason: 'preference_denies' });
  });

  it('a preference beats a relationship that says otherwise', () => {
    expect(decideBrandPreference(allowEmailOnly, { consent_contact: false }, 'email').allowed).toBe(true);
  });

  it('no preference and no relationship is blocked', () => {
    expect(decideBrandPreference(null, null, 'email')).toEqual({ allowed: false, reason: 'no_relationship' });
  });

  it('falls back to relationship consent', () => {
    expect(decideBrandPreference(null, { consent_contact: true }, 'email')).toEqual({ allowed: true, reason: 'relationship_consent' });
    expect(decideBrandPreference(null, { consent_contact: false }, 'email')).toEqual({ allowed: false, reason: 'no_consent' });
  });
});
