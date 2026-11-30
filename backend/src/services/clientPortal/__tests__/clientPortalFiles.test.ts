/**
 * EP1.5 the portal file store, on real temp files (the database is mocked):
 * bytes must match the type; files land under portal/<org>/ with a generated name; limits per company;
 * a duplicate keeps one copy; a failed insert leaves no orphan file; the temp upload is always deleted.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-files-'));
process.env.ENTERPRISE_INTAKE_UPLOAD_DIR = ROOT;

/* eslint-disable import/first */
import { storePortalFile, PortalFileRefused, portalDir, MAX_FILES_PER_ORG } from '../clientPortalFiles';
import { portalBytesMatch, portalFileExt } from '../../../config/clientPortalUpload';
/* eslint-enable import/first */

const ORG = '91111111-1111-4111-8111-111111111111';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const OPTS = { direction: 'from_client' as const, requestId: null, clientVisible: true, uploadedByEnrollmentId: 'e1', uploadedByAdminId: null };
let n = 0;
function tmpUpload(bytes: Buffer, name: string) {
  const tmpPath = path.join(os.tmpdir(), `cp-up-${process.pid}-${n += 1}`);
  fs.writeFileSync(tmpPath, bytes);
  return { tmpPath, originalName: name, size: bytes.length };
}
const stored = () => (fs.existsSync(portalDir(ORG)) ? fs.readdirSync(portalDir(ORG)) : []);
const usage = (count: number, bytes = 0) => [{ n: String(count), bytes: String(bytes) }];
const row = (over: Record<string, unknown> = {}) => [{ id: 'f1', original_name: 'pay-apps.pdf', size_bytes: PDF.length, mime: 'application/pdf', request_id: null, direction: 'from_client', client_visible: true, ...over }];

beforeEach(() => { mockQuery.mockReset(); fs.rmSync(portalDir(ORG), { recursive: true, force: true }); });
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

describe('EP1.5 portal file types', () => {
  it('accepts the bytes each type claims and refuses a disguised file', () => {
    expect(portalBytesMatch('.pdf', PDF)).toBe(true);
    expect(portalBytesMatch('.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe(true);
    expect(portalBytesMatch('.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(true);
    expect(portalBytesMatch('.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(portalBytesMatch('.csv', Buffer.from('job,amount\n1,200\n'))).toBe(true);
    expect(portalBytesMatch('.xlsx', PDF)).toBe(false);
    expect(portalBytesMatch('.png', PDF)).toBe(false);
    expect(portalBytesMatch('.csv', Buffer.from([0x4d, 0x5a, 0x00, 0x90]))).toBe(false); // an .exe renamed .csv
    expect(portalFileExt('report.PDF')).toBe('.pdf');
    expect(portalFileExt('tool.exe')).toBeNull();
  });
});

describe('EP1.5 storePortalFile', () => {
  it('stores under portal/<org>/ with a generated name, records the row, removes the temp upload', async () => {
    mockQuery.mockResolvedValueOnce(usage(0)).mockResolvedValueOnce(row());
    const up = tmpUpload(PDF, '../../etc/pay-apps.pdf');
    const r = await storePortalFile(ORG, up, OPTS);
    expect(r).toMatchObject({ created: true, file: { id: 'f1', originalName: 'pay-apps.pdf', mime: 'application/pdf' } });
    const files = stored();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(fs.existsSync(up.tmpPath)).toBe(false);
    const [sql, opts] = mockQuery.mock.calls[1];
    // direction is part of the key: a client upload can never collide with (and be answered by) a staff share.
    expect(sql).toMatch(/ON CONFLICT \(org_id, direction, COALESCE\(request_id, '0{8}-0{4}-0{4}-0{4}-0{12}'::uuid\), sha256\) DO NOTHING/);
    expect(opts.replacements).toMatchObject({ orgId: ORG, name: '.._.._etc_pay-apps.pdf'.replace(/^.*?pay/, 'pay'), visible: true, direction: 'from_client' });
    expect(opts.replacements.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a file whose bytes are not its type, and an empty file; nothing is stored', async () => {
    for (const [bytes, name, code] of [[Buffer.from('MZ\0\0'), 'jobs.xlsx', 'type'], [Buffer.alloc(0), 'empty.pdf', 'empty']] as const) {
      const up = tmpUpload(bytes, name);
      await expect(storePortalFile(ORG, up, OPTS)).rejects.toMatchObject({ code, status: 400 });
      expect(fs.existsSync(up.tmpPath)).toBe(false);
    }
    expect(stored()).toHaveLength(0);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('refuses at the company limits (count and bytes)', async () => {
    mockQuery.mockResolvedValueOnce(usage(MAX_FILES_PER_ORG));
    await expect(storePortalFile(ORG, tmpUpload(PDF, 'a.pdf'), OPTS)).rejects.toMatchObject({ code: 'too_many', status: 409 });
    mockQuery.mockResolvedValueOnce(usage(3, 2 * 1024 * 1024 * 1024));
    await expect(storePortalFile(ORG, tmpUpload(PDF, 'a.pdf'), OPTS)).rejects.toMatchObject({ code: 'quota', status: 409 });
    expect(stored()).toHaveLength(0);
  });

  it('the same file twice: the second returns the first row and keeps no second copy', async () => {
    mockQuery.mockResolvedValueOnce(usage(1)).mockResolvedValueOnce([]).mockResolvedValueOnce(row({ id: 'first' }));
    const r = await storePortalFile(ORG, tmpUpload(PDF, 'pay-apps.pdf'), OPTS);
    expect(r).toMatchObject({ created: false, file: { id: 'first' } });
    expect(stored()).toHaveLength(0);
    // The duplicate lookup is on the same side only: a client upload never finds a staff share.
    const [sql, opts] = mockQuery.mock.calls[2];
    expect(sql).toMatch(/WHERE org_id = :orgId AND direction = :direction AND /);
    expect(opts.replacements).toMatchObject({ orgId: ORG, direction: 'from_client' });
  });

  it('a failed insert leaves no stored file behind', async () => {
    mockQuery.mockResolvedValueOnce(usage(0)).mockRejectedValueOnce(new Error('db down'));
    await expect(storePortalFile(ORG, tmpUpload(PDF, 'a.pdf'), OPTS)).rejects.toThrow('db down');
    expect(stored()).toHaveLength(0);
  });

  it('one upload at a time per company', async () => {
    let release: (v: unknown) => void = () => undefined;
    mockQuery.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const first = storePortalFile(ORG, tmpUpload(PDF, 'a.pdf'), OPTS);
    await expect(storePortalFile(ORG, tmpUpload(PDF, 'b.pdf'), OPTS)).rejects.toBeInstanceOf(PortalFileRefused);
    // Release only once the first upload is really waiting on the database (it reads the file first).
    for (let i = 0; i < 200 && mockQuery.mock.calls.length === 0; i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(mockQuery).toHaveBeenCalledTimes(1);
    mockQuery.mockResolvedValueOnce(row());
    release(usage(0));
    await expect(first).resolves.toMatchObject({ created: true });
  });
});
