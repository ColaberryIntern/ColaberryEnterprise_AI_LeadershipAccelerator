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
 * Plain text is read directly, only as many bytes as the character cap can use.
 *
 * Failure modes handled: parse error, out-of-memory in the worker, timeout, worker crash: each
 * rejects with a ClientFileExtractError (error_class ParseFailed); the caller logs it and keeps the
 * file. Not handled: a file that parses fine but is mostly images yields little text (no OCR).
 */
import { promises as fs } from 'fs';
import { Worker } from 'worker_threads';

/** The worker's own heap ceiling. Well under the backend's 2 GB, so a failed parse cannot starve it. */
export const EXTRACT_WORKER_HEAP_MB = 768;

export class ClientFileExtractError extends Error {
  error_class = 'ParseFailed';
  constructor(message: string) {
    super(message);
    this.name = 'ClientFileExtractError';
  }
}

// Plain JS, evaluated in the worker: it must not depend on the TypeScript build. The parser module
// is passed by absolute path, resolved in the parent, so dist and ts-jest resolve it the same way.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('worker_threads');
const parser = require(workerData.parserPath);
const parse = parser.parseOffice || (parser.OfficeParser && parser.OfficeParser.parseOffice);
Promise.resolve(parse(workerData.file))
  .then((ast) => {
    const text = String(typeof ast === 'string' ? ast : ast.toText()).trim();
    parentPort.postMessage({ text: text.slice(0, workerData.maxChars) });
  })
  .catch((e) => parentPort.postMessage({ error: String((e && e.message) || e).slice(0, 300) }));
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

function parseInWorker(file: string, maxChars: number, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(WORKER_SOURCE, {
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
      () => finish(() => reject(new ClientFileExtractError(`Reading the text took longer than ${Math.round(timeoutMs / 1000)}s`))),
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

export async function extractClientFileText(file: string, ext: string, maxChars: number, timeoutMs: number): Promise<string> {
  if (ext === '.txt') return readPlainText(file, maxChars);
  return parseInWorker(file, maxChars, timeoutMs);
}
