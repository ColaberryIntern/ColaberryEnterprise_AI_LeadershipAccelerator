/**
 * clientFileExtract - the text of a client's uploaded document, read without risking the backend.
 *
 * 2026-12-28 (Ali: "They will have entire spec documents in most cases"): uploads went from 25 MB to
 * 95 MB. Parsing a 95 MB PDF or deck inside the backend process could take most of its 2 GB heap and
 * crash every other request with it. So PDF, Word and PowerPoint are parsed in a worker thread with
 * its OWN heap ceiling: a document too big to parse kills only the worker, and the upload is still
 * kept (with no text), exactly as an unreadable file always was. A timeout terminates the worker, so
 * the parse really stops (a Promise.race timeout would leave it running).
 *
 * 2026-12-29: PDFs moved from officeparser to pdf-parse, in a separate PROCESS. On the first real client's
 * specification officeparser put a space inside almost every word (44% of the words were single letters, 0.1%
 * with pdf-parse), so nothing downstream could use it. pdf-parse loads a native canvas library, and in a worker
 * thread that crashed the whole Node process about half the time (measured on Windows), which no handler can
 * catch. In a child process a native crash, an out-of-memory or a timeout costs that one file its text. The
 * child gets no environment variables beyond what Node needs to start, so a hostile PDF finds no secrets there.
 *
 * Plain text is read directly, only as many bytes as the character cap can use.
 *
 * Failure modes handled: parse error, out-of-memory, timeout and a crash of the worker or child: each
 * rejects with a ClientFileExtractError (error_class ParseFailed); the caller logs it and keeps the
 * file. Not handled: a file that parses fine but is mostly images yields little text (no OCR).
 */
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import { Worker } from 'worker_threads';

/** The worker's or child's own heap ceiling. Well under the backend's 2 GB, so a failed parse cannot starve it. */
export const EXTRACT_WORKER_HEAP_MB = 768;

export class ClientFileExtractError extends Error {
  error_class = 'ParseFailed';
  constructor(message: string) {
    super(message);
    this.name = 'ClientFileExtractError';
  }
}

// Both readers are plain JS strings: they must not depend on the TypeScript build. The parser module is passed
// by absolute path, resolved in the parent, so dist and ts-jest resolve it the same way.
const OFFICE_WORKER = `
const { parentPort, workerData } = require('worker_threads');
const parser = require(workerData.parserPath);
const parse = parser.parseOffice || (parser.OfficeParser && parser.OfficeParser.parseOffice);
parse(workerData.file)
  .then((ast) => {
    const text = (typeof ast === 'string' ? ast : ast.toText()).trim();
    parentPort.postMessage({ text: text.slice(0, workerData.maxChars) });
  })
  .catch((e) => parentPort.postMessage({ error: String((e && e.message) || e).slice(0, 300) }));
`;

// pdfjs prints warnings with console.log, which would mix into the answer on stdout.
const PDF_CHILD = `
console.log = console.warn = console.info = () => {};
const [, file, parserPath, maxChars] = process.argv;
const answer = (o) => process.stdout.write(JSON.stringify(o));
(async () => {
  const { PDFParse } = require(parserPath);
  const pdf = new PDFParse({ data: new Uint8Array(require('fs').readFileSync(file)) });
  try {
    answer({ text: (await pdf.getText({ pageJoiner: '' })).text.trim().slice(0, Number(maxChars)) });
  } finally {
    await pdf.destroy();
  }
})().catch((e) => answer({ error: String((e && e.message) || e).slice(0, 300) }));
`;

async function readPlainText(file: string, maxChars: number): Promise<string> {
  // UTF-8 is at most 4 bytes a character, so this many bytes always covers maxChars characters.
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min((await fh.stat()).size, maxChars * 4));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString('utf8').trim().slice(0, maxChars);
  } finally {
    await fh.close();
  }
}

const tooSlow = (timeoutMs: number) => new ClientFileExtractError(`Reading the text took longer than ${Math.round(timeoutMs / 1000)}s`);

function parseOfficeInWorker(file: string, maxChars: number, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(OFFICE_WORKER, {
      eval: true,
      workerData: { file, maxChars, parserPath: require.resolve('officeparser') },
      resourceLimits: { maxOldGenerationSizeMb: EXTRACT_WORKER_HEAP_MB },
    });
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(tooSlow(timeoutMs))),
      timeoutMs,
    );
    worker.once('message', (m: { text?: string; error?: string }) =>
      finish(() => (m.error !== undefined ? reject(new ClientFileExtractError(m.error)) : resolve(m.text || ''))));
    worker.once('error', (e: Error & { code?: string }) =>
      finish(() => reject(new ClientFileExtractError(
        e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'The document was too large to read as text' : String(e.message).slice(0, 300),
      ))));
    worker.once('exit', (code) =>
      finish(() => reject(new ClientFileExtractError(`The reader stopped early (exit ${code})`))));
  });
}

function parsePdfInChild(file: string, maxChars: number, timeoutMs: number): Promise<string> {
  const { PATH, SystemRoot, TEMP, TMPDIR } = process.env;
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [`--max-old-space-size=${EXTRACT_WORKER_HEAP_MB}`, '-e', PDF_CHILD, '--', file, require.resolve('pdf-parse'), String(maxChars)],
      // An escaped character is up to 6 bytes in JSON.
      { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: maxChars * 6 + 1024, windowsHide: true, env: { PATH, SystemRoot, TEMP, TMPDIR } },
      (err, stdout) => {
        let out: { text?: string; error?: string } | null = null;
        try { out = JSON.parse(stdout); } catch { /* no whole answer: the reason is in err */ }
        // A whole answer counts even if the native library then crashed on the way out.
        if (out?.text !== undefined) return resolve(out.text);
        if (out?.error !== undefined) return reject(new ClientFileExtractError(out.error));
        if (err?.killed) return reject(tooSlow(timeoutMs));
        return reject(new ClientFileExtractError(`The reader stopped early (${err?.signal || `exit ${err?.code ?? 0}`})`));
      },
    );
  });
}

export async function extractClientFileText(file: string, ext: string, maxChars: number, timeoutMs: number): Promise<string> {
  if (ext === '.txt') return readPlainText(file, maxChars);
  return ext === '.pdf' ? parsePdfInChild(file, maxChars, timeoutMs) : parseOfficeInWorker(file, maxChars, timeoutMs);
}

/** Too few words to judge: a short cover page is not evidence of a bad read. */
const GARBLED_MIN_WORDS = 50;
/** Ordinary prose sits near 0; the letter-spaced read that prompted this was 0.44. */
const GARBLED_SHARE = 0.15;

/**
 * True when text looks letter-spaced: a large share of its words are stray single letters.
 * "a" and "I" are words, so they are not counted.
 */
export function looksGarbled(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < GARBLED_MIN_WORDS) return false;
  const stray = words.filter((w) => /^\p{L}$/u.test(w) && !/^[aI]$/i.test(w)).length;
  return stray / words.length > GARBLED_SHARE;
}
