/**
 * EP1.5 client file routes through real Express and real multer (the services are mocked):
 * 401 / 403 / 404-off before any upload is read; a viewer cannot upload; wrong type 400; new file 201,
 * duplicate 200; an unknown request 404; temp files never left behind; downloads only through the wall,
 * with nosniff and no caching. Also pins the nginx location that raises exactly the two upload paths.
 */
import fs from 'fs';
import path from 'path';
import { PORTAL_FILE_TMP_DIR } from '../../config/clientPortalUpload';

const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockUpload = jest.fn();
const mockDownload = jest.fn();
// EP1.6 meeting modules load the intake booking engine; mock them here (this suite tests other routes).
jest.mock('../../services/clientPortal/clientMeetingsView', () => ({ clientMeetingsScreen: jest.fn() }));
jest.mock('../../services/clientPortal/clientPortalMeetings', () => ({ meetingSlots: jest.fn(), bookClientMeeting: jest.fn(), rescheduleClientMeeting: jest.fn() }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSchedule', () => ({ ScheduleRefused: class extends Error {}, CalendarUnavailable: class extends Error {} }));
let mockEngagement: () => string | null = () => null;
jest.mock('../../services/enterpriseIntake/enterpriseEngagement', () => {
  const actual = jest.requireActual('../../services/enterpriseIntake/enterpriseEngagement');
  return { ...actual, engagementForOrg: jest.fn(async () => mockEngagement()), screensForOrg: jest.fn(async () => actual.SCREENS_BY_ENGAGEMENT[mockEngagement() || 'build']) };
});
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
  EnterpriseIntake: { findByPk: jest.fn() },
}));
jest.mock('../../services/clientPortal/clientHome', () => ({ clientHome: jest.fn() }));
jest.mock('../../services/clientPortal/clientMilestones', () => ({ clientProject: jest.fn() }));
jest.mock('../../services/clientPortal/clientFilesView', () => ({
  clientFilesScreen: (...a: unknown[]) => mockScreen(...a),
  clientUpload: async (...a: unknown[]) => mockUpload(...a),
  clientDownload: (...a: unknown[]) => mockDownload(...a),
}));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalRoutes';
import { env } from '../../config/env';
import { PortalFileRefused } from '../../services/clientPortal/clientPortalFiles';
/* eslint-enable import/first */

const FILES = '/api/portal/client/files';
const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const PDF = Buffer.from('%PDF-1.7\n');
const RID = '22222222-3333-4444-8555-666666666666';
const tmpFiles = () => (fs.existsSync(PORTAL_FILE_TMP_DIR) ? fs.readdirSync(PORTAL_FILE_TMP_DIR) : []);
/**
 * Temp files this test left behind. Other suites upload into the same OS temp folder in parallel, so a file that
 * appears and vanishes is theirs, mid-upload. A real leak stays: wait up to 2 s for new files to go before failing.
 */
async function leftSince(before: string[]): Promise<string[]> {
  const known = new Set(before);
  let extra: string[] = [];
  for (let i = 0; i < 40; i += 1) {
    extra = tmpFiles().filter((f) => !known.has(f));
    if (extra.length === 0) return [];
    await new Promise((r) => setTimeout(r, 50));
  }
  return extra;
}
const app = express();
app.use(express.json());
app.use(routes);
app.use((err: Error, _q: express.Request, r: express.Response, _n: express.NextFunction) => { r.status(500).json({ error: err.message }); });

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}

beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockUpload.mockResolvedValue({ created: true, file: { id: 'f1' } });
});

describe('EP1.5 client file routes', () => {
  it('401 / 403 / 404-off on list, upload and download; nothing reaches the services', async () => {
    const DL = `${FILES}/${RID}/download`;
    for (const r of [() => request(app).get(FILES), () => request(app).post(FILES).attach('file', PDF, 'a.pdf'), () => request(app).get(DL)]) expect((await r()).status).toBe(401);
    // Outside any company: 403 on all three.
    expect((await request(app).get(FILES).set('Authorization', as('nobody'))).status).toBe(403);
    expect((await request(app).post(FILES).set('Authorization', as('nobody')).attach('file', PDF, 'a.pdf')).status).toBe(403);
    expect((await request(app).get(DL).set('Authorization', as('nobody'))).status).toBe(403);
    // Switch off: 404 on all three.
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    expect((await request(app).get(FILES).set('Authorization', as('owner'))).status).toBe(404);
    expect((await request(app).post(FILES).set('Authorization', as('owner')).attach('file', PDF, 'a.pdf')).status).toBe(404);
    expect((await request(app).get(DL).set('Authorization', as('owner'))).status).toBe(404);
    expect(mockScreen).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('a viewer can list but not upload', async () => {
    open('viewer');
    mockScreen.mockResolvedValue({ requests: [], shared: [], uploads: [] });
    expect((await request(app).get(FILES).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).post(FILES).set('Authorization', as('v')).attach('file', PDF, 'a.pdf')).status).toBe(403);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('a contributor uploads for a request: 201 new, 200 duplicate; company and person from the session; temp removed', async () => {
    open('contributor');
    const before = tmpFiles();
    const r1 = await request(app).post(FILES).set('Authorization', as('c1')).field('requestId', RID).attach('file', PDF, 'pay.pdf');
    expect(r1.status).toBe(201);
    const [orgId, who, rid, upload] = mockUpload.mock.calls[0];
    expect([orgId, who, rid, upload.originalName]).toEqual(['org-1', 'c1', RID, 'pay.pdf']);
    mockUpload.mockResolvedValueOnce({ created: false, file: { id: 'f1' } });
    expect((await request(app).post(FILES).set('Authorization', as('c1')).attach('file', PDF, 'pay.pdf')).status).toBe(200);
    expect(await leftSince(before)).toEqual([]);
  });

  it('refusals: wrong type 400 before the service; bad request id 400; unknown request 404; no file 400', async () => {
    open('owner');
    const exe = await request(app).post(FILES).set('Authorization', as('o')).attach('file', Buffer.from('MZ'), 'tool.exe');
    expect([exe.status, exe.body.code]).toEqual([400, 'type']);
    expect((await request(app).post(FILES).set('Authorization', as('o')).field('requestId', 'nope').attach('file', PDF, 'a.pdf')).status).toBe(400);
    mockUpload.mockRejectedValueOnce(new PortalFileRefused('not_found', 'That request was not found.', 404));
    expect((await request(app).post(FILES).set('Authorization', as('o')).field('requestId', RID).attach('file', PDF, 'a.pdf')).status).toBe(404);
    expect((await request(app).post(FILES).set('Authorization', as('o')).field('requestId', RID)).status).toBe(400);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it('over 25 MB: 413 too_large from multer, the service never runs, no temp file left', async () => {
    open('owner');
    const before = tmpFiles();
    const big = Buffer.concat([PDF, Buffer.alloc(25 * 1024 * 1024 + 10 - PDF.length, 0x20)]);
    const r = await request(app).post(FILES).set('Authorization', as('o')).attach('file', big, 'huge.pdf');
    expect([r.status, r.body.code]).toEqual([413, 'too_large']);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(await leftSince(before)).toEqual([]);
  });

  it('download: only what the wall returns, as an attachment, nosniff, no-store; else 404; bad id 400', async () => {
    open('viewer');
    const stored = path.join(PORTAL_FILE_TMP_DIR, 'download-test.pdf');
    fs.mkdirSync(PORTAL_FILE_TMP_DIR, { recursive: true });
    fs.writeFileSync(stored, PDF);
    mockDownload.mockResolvedValueOnce({ path: stored, name: 'pay apps.pdf', mime: 'application/pdf' });
    const ok = await request(app).get(`${FILES}/${RID}/download`).set('Authorization', as('v'));
    expect(ok.status).toBe(200);
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['cache-control']).toBe('private, no-store');
    expect(ok.headers['content-disposition']).toMatch(/^attachment; filename="pay apps.pdf"/);
    expect(mockDownload).toHaveBeenCalledWith('org-1', RID);
    mockDownload.mockResolvedValueOnce(null);
    expect((await request(app).get(`${FILES}/${RID}/download`).set('Authorization', as('v'))).status).toBe(404);
    expect((await request(app).get(`${FILES}/not-a-uuid/download`).set('Authorization', as('v'))).status).toBe(400);
    fs.unlinkSync(stored);
  });
});

describe('EP1.5 nginx', () => {
  it('raises exactly the two portal upload paths to 26m (multer cap 25 MB + 1m)', () => {
    const conf = fs.readFileSync(path.resolve(__dirname, '../../../../nginx/nginx.conf'), 'utf8');
    const block = /location ~ "\^\/api\/\(portal\/client\/files\|admin\/enterprise-clients\/\[0-9a-f-\]\{36\}\/portal\/files\)\$" \{[^}]*\}/.exec(conf);
    expect(block).not.toBeNull();
    expect(block![0]).toContain('client_max_body_size 26m;');
    const re = /^\/api\/(portal\/client\/files|admin\/enterprise-clients\/[0-9a-f-]{36}\/portal\/files)$/;
    expect(re.test('/api/portal/client/files')).toBe(true);
    expect(re.test('/api/admin/enterprise-clients/11111111-2222-4333-8444-555555555555/portal/files')).toBe(true);
    for (const other of ['/api/portal/client/files/x/download', '/api/portal/client/home', '/api/admin/enterprise-clients/x/portal/files']) expect(re.test(other)).toBe(false);
  });
});
