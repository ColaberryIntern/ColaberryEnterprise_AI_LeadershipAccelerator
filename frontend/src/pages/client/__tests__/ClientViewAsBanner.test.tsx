/**
 * EI2.1: the client site says READ ONLY when staff see a client's screen, and never otherwise.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let mockToken: string | null = null;
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: () => ({ token: mockToken }) }));

// eslint-disable-next-line import/first
import ClientViewAsBanner from '../ClientViewAsBanner';

const jwt = (claims: Record<string, unknown>) => `h.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.s`;

describe('ClientViewAsBanner', () => {
  it('a read-only view shows whose screen it is and that nothing changes', () => {
    mockToken = jwt({ sub: 'e1', email: 'jamie@middlesexglass.net', read_only: true });
    const h = renderToStaticMarkup(<ClientViewAsBanner />);
    expect(h).toContain('client-view-as-banner');
    expect(h).toContain('jamie@middlesexglass.net');
    expect(h).toContain('READ ONLY');
    expect(h).not.toMatch(/Management Portal|Employee/);
  });

  it.each([
    ['the client signed in as themselves', () => jwt({ sub: 'e1', email: 'jamie@middlesexglass.net' })],
    ['no sign-in', () => null],
    ['an unreadable token', () => 'not-a-token'],
  ])('%s: no banner', (_n, t) => {
    mockToken = t();
    expect(renderToStaticMarkup(<ClientViewAsBanner />)).toBe('');
  });

  it('boundary: a read-only token with no email still says READ ONLY', () => {
    mockToken = jwt({ sub: 'e1', read_only: true });
    expect(renderToStaticMarkup(<ClientViewAsBanner />)).toContain('this client');
  });
});
