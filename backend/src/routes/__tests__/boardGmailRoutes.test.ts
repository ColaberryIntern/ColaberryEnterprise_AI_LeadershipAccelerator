jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
jest.mock('../../services/board/boardPresence', () => ({ liveCount: jest.fn(), checkIn: jest.fn(), reposFor: jest.fn() }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { gmailClientConfig } from '../board/boardGmailRoutes';
import { resolveBoardIdentity } from '../../services/board/boardIdentity';
import { verifyBoardToken } from '../../services/board/boardSessionService';

/**
 * SYNAPSE Gmail sign-in for shared Claude accounts (CC-20261201-4x3a, 2026-12-04): the Desktop OAuth client is served only
 * to a signed-in, Enterprise-known @colaberry.com board, never cached, and a missing config is a clear 503.
 */
const app = express();
app.use(express.json());
app.use(router);

const ID = '123456789-abcdef.apps.googleusercontent.com', SECRET = 'GOCSPX-test-only';
const who = (email: string, known = true) => ({ email, name: 'Bea', known, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] });
const signIn = (email: string, known = true) => {
  (verifyBoardToken as jest.Mock).mockResolvedValue({ email, sessionId: 's1' });
  (resolveBoardIdentity as jest.Mock).mockResolvedValue(who(email, known));
};
const get = (auth = true) => { const r = request(app).get('/api/board/gmail/client'); return auth ? r.set('Authorization', 'Bearer t') : r; };

let warn: jest.SpyInstance, err: jest.SpyInstance;
const saved = { ...process.env };
beforeEach(() => {
  setBoardReady(true);
  process.env.SYNAPSE_GMAIL_CLIENT_ID = ID; process.env.SYNAPSE_GMAIL_CLIENT_SECRET = SECRET;
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { process.env = { ...saved }; warn.mockRestore(); err.mockRestore(); });

describe('GET /api/board/gmail/client', () => {
  it('gives a signed-in @colaberry.com staff board the client, and says not to cache it', async () => {
    signIn('bea@colaberry.com');
    const r = await get();
    expect(r.status).toBe(200); expect(r.body).toEqual({ clientId: ID, clientSecret: SECRET });
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('refuses with no sign-in, a non-Colaberry email, or an email Enterprise does not know', async () => {
    signIn('bea@colaberry.com');
    expect((await get(false)).status).toBe(401);
    for (const [email, known] of [['bea@gmail.com', true], ['bea@colaberry.com.evil.io', true], ['bea@colaberry.com', false]] as const) {
      signIn(email, known);
      const r = await get();
      expect([email, known, r.status, r.body.error_class, r.body.clientSecret]).toEqual([email, known, 403, 'NotColaberry', undefined]);
    }
  });

  it('not set up yet (or set up wrong) is a clear 503 GmailNotConfigured, logged, with nothing of the config in the answer', async () => {
    signIn('bea@colaberry.com');
    for (const env of [{ SYNAPSE_GMAIL_CLIENT_ID: '' }, { SYNAPSE_GMAIL_CLIENT_SECRET: '' }, { SYNAPSE_GMAIL_CLIENT_ID: 'not-a-google-client' }]) {
      Object.assign(process.env, env);
      const r = await get();
      expect([r.status, r.body.error_class, JSON.stringify(r.body).includes('GOCSPX')]).toEqual([503, 'GmailNotConfigured', false]);
      process.env.SYNAPSE_GMAIL_CLIENT_ID = ID; process.env.SYNAPSE_GMAIL_CLIENT_SECRET = SECRET;
    }
    expect(warn.mock.calls.flat().join(' ')).toMatch(/board_gmail_client_not_configured/);
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/GOCSPX/);
  });

  it('reads the config the same way each time (idempotent) and trims stray spaces', () => {
    const env = { SYNAPSE_GMAIL_CLIENT_ID: ` ${ID} `, SYNAPSE_GMAIL_CLIENT_SECRET: `${SECRET}\n` } as NodeJS.ProcessEnv;
    expect(gmailClientConfig(env)).toEqual({ clientId: ID, clientSecret: SECRET });
    expect(gmailClientConfig(env)).toEqual(gmailClientConfig(env));
    expect(gmailClientConfig({} as NodeJS.ProcessEnv)).toBeNull();
  });
});
