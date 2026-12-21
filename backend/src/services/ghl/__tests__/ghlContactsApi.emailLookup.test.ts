/**
 * findContactByEmail must recognise a person GHL already holds under a SECONDARY address.
 *
 * Reproduces lead 12398 (2026-12-21): `/contacts/lookup` returned the contact, our primary-only
 * compare discarded it, the orchestrator then tried to CREATE, and GHL refused the duplicate with
 * a 400 on every attempt. The lead could never be linked.
 */
jest.mock('../ghlV2Transport', () => ({ ghlV2Fetch: jest.fn() }));

import { ghlV2Fetch } from '../ghlV2Transport';
import { findContactByEmail, emailMatches, type GhlContact } from '../ghlContactsApi';
import type { GhlCredential } from '../ghlCredentials';

const fetchMock = ghlV2Fetch as jest.MockedFunction<typeof ghlV2Fetch>;
const cred: GhlCredential = { token: 't', locationId: 'loc123', accountKey: 'school_of_data_analytics' };

function lookupReturns(contacts: GhlContact[]): void {
  fetchMock.mockResolvedValueOnce({ success: true, status: 200, data: { contacts } } as never);
}

afterEach(() => fetchMock.mockReset());

describe('findContactByEmail', () => {
  it('matches a contact whose SECONDARY address is the email (the lead 12398 case)', async () => {
    lookupReturns([{ id: 'c1', email: 'work@corp.com', additionalEmails: [{ email: 'Person@Home.com ' }] }]);
    const hit = await findContactByEmail('person@home.com', cred);
    expect(hit?.id).toBe('c1');
  });

  it('still matches on the primary address', async () => {
    lookupReturns([{ id: 'c1', email: 'Person@Home.com' }]);
    expect((await findContactByEmail(' person@home.com', cred))?.id).toBe('c1');
  });

  it('prefers a primary-address match over a secondary-address match', async () => {
    lookupReturns([
      { id: 'secondary', email: 'other@x.com', additionalEmails: [{ email: 'p@h.com' }] },
      { id: 'primary', email: 'p@h.com' },
    ]);
    expect((await findContactByEmail('p@h.com', cred))?.id).toBe('primary');
  });

  it('accepts additionalEmails given as bare strings', async () => {
    lookupReturns([{ id: 'c1', email: 'a@b.com', additionalEmails: ['p@h.com'] }]);
    expect((await findContactByEmail('p@h.com', cred))?.id).toBe('c1');
  });

  it('stays EXACT: a near-miss address on either field is not a match', async () => {
    lookupReturns([{ id: 'c1', email: 'p@h.co', additionalEmails: [{ email: 'pp@h.com' }] }]);
    expect(await findContactByEmail('p@h.com', cred)).toBeNull();
  });

  it('returns null when the lookup fails or is empty, and for input that is not an email', async () => {
    fetchMock.mockResolvedValueOnce({ success: false, status: 500 } as never);
    expect(await findContactByEmail('p@h.com', cred)).toBeNull();
    lookupReturns([]);
    expect(await findContactByEmail('p@h.com', cred)).toBeNull();
    expect(await findContactByEmail('not-an-email', cred)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is pure: the same lookup answered twice gives the same contact', async () => {
    const contacts = [{ id: 'c1', email: 'w@c.com', additionalEmails: [{ email: 'p@h.com' }] }];
    lookupReturns(contacts);
    lookupReturns(contacts);
    const a = await findContactByEmail('p@h.com', cred);
    const b = await findContactByEmail('p@h.com', cred);
    expect(a?.id).toBe('c1');
    expect(b?.id).toBe(a?.id);
  });
});

describe('emailMatches', () => {
  it('tolerates missing and malformed secondary entries', () => {
    expect(emailMatches({ id: 'c', additionalEmails: [{}, '', { email: undefined }] }, 'p@h.com')).toBe(false);
    expect(emailMatches({ id: 'c' }, 'p@h.com')).toBe(false);
  });
});
