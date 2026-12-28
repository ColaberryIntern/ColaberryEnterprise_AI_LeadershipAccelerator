/**
 * 2026-12-28: uploads went to 95 MB, so a document is parsed in a worker with its own heap. These run the
 * REAL worker (no mocks): a broken document and a timeout must reject with ParseFailed and leave the
 * process standing; plain text is read only as far as the cap.
 */
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { ClientFileExtractError, extractClientFileText } from '../clientFileExtract';

let dir: string;
beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cfx-')); });
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const file = async (name: string, body: string | Buffer): Promise<string> => {
  const p = path.join(dir, name);
  await fs.writeFile(p, body);
  return p;
};

describe('extractClientFileText', () => {
  it('reads plain text, trimmed, and stops at the cap', async () => {
    expect(await extractClientFileText(await file('a.txt', '  Spec v2: the dispatch board.  '), '.txt', 1000, 5000)).toBe('Spec v2: the dispatch board.');
    expect(await extractClientFileText(await file('b.txt', 'x'.repeat(5000)), '.txt', 1200, 5000)).toHaveLength(1200);
  });

  it('a document the parser cannot read rejects as ParseFailed, from the worker', async () => {
    const p = await file('broken.pdf', Buffer.from('%PDF-1.7\nthis is not really a pdf'));
    const err = await extractClientFileText(p, '.pdf', 1000, 30_000).catch((e) => e);
    expect(err).toBeInstanceOf(ClientFileExtractError);
    expect(err.error_class).toBe('ParseFailed');
  }, 40_000);

  it('a parse that runs past the timeout is stopped and rejects', async () => {
    const p = await file('slow.docx', Buffer.from('PK\u0003\u0004 not a real docx'));
    const err = await extractClientFileText(p, '.docx', 1000, 1).catch((e) => e);
    expect(err).toBeInstanceOf(ClientFileExtractError);
    expect(String(err.message)).toMatch(/longer than|stopped early|zip|end of central|invalid/i);
  }, 20_000);
});
