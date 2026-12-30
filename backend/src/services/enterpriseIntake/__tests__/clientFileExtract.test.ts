/**
 * 2026-12-28: uploads went to 95 MB, so a document is parsed in a worker with its own heap. These run the
 * REAL worker (no mocks): a broken document and a timeout must reject with ParseFailed and leave the
 * process standing; plain text is read only as far as the cap.
 */
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import PDFDocument from 'pdfkit';
import { ClientFileExtractError, extractClientFileText, looksGarbled } from '../clientFileExtract';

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

/** Every glyph placed on its own with a hair of extra space: how design tools export a spec, and what broke the old reader. */
const spacedPdf = (lines: string[]): Promise<Buffer> => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);
  doc.font('Helvetica').fontSize(11);
  lines.forEach((line, n) => {
    let x = 50;
    for (const ch of line) {
      if (ch !== ' ') doc.text(ch, x, 60 + n * 20, { lineBreak: false });
      x += doc.widthOfString(ch) + 0.6;
    }
  });
  doc.end();
});

describe('a PDF whose letters are placed one by one (2026-12-29)', () => {
  const LINES = Array.from({ length: 8 }, (_, i) => `Section ${i + 1} the dispatcher reviews every draft before the message is sent`);

  it('comes back as whole words, through the real reader', async () => {
    const text = await extractClientFileText(await file('spec.pdf', await spacedPdf(LINES)), '.pdf', 10_000, 30_000);
    expect(text.replace(/\s+/g, ' ')).toContain('the dispatcher reviews every draft before the message is sent');
    expect(looksGarbled(text)).toBe(false);
  }, 40_000);

  it('leaves this process standing, however often it runs and however it ends', async () => {
    const good = await file('spec2.pdf', await spacedPdf(LINES));
    const bad = await file('broken2.pdf', Buffer.from('%PDF-1.7\nnot a pdf'));
    const out = await Promise.allSettled([good, good, bad, bad].map((p) => extractClientFileText(p, '.pdf', 10_000, 30_000)));
    expect(out.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected']);
    await expect(extractClientFileText(good, '.pdf', 10_000, 1)).rejects.toMatchObject({ error_class: 'ParseFailed', message: expect.stringContaining('longer than') });
    expect(await extractClientFileText(good, '.pdf', 40, 30_000)).toHaveLength(40);
  }, 60_000);
});

describe('looksGarbled', () => {
  const prose = 'The dispatcher and I review a draft before the message is sent to the crew. '.repeat(8);
  it('flags letter-spaced text and passes ordinary prose', () => {
    expect(looksGarbled('w a ter th e r o s e s , t r i m t h e h ed g e s '.repeat(8))).toBe(true);
    expect(looksGarbled(prose)).toBe(false);
  });
  it('does not judge a page with too few words, or an empty one', () => {
    expect(looksGarbled('w a t e r r o s e s')).toBe(false);
    expect(looksGarbled('')).toBe(false);
  });
});
